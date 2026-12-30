// What the extension knows about the loaded session, kept in step with `staged serve`.
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');
const { Client, RequestError, ServerError } = require('./client');
const { isHidden, setHidden } = require('./hidden');
const { asOpened } = require('./lines');

/** @typedef {import('./lines').Hunk} Hunk */
/** @typedef {import('./lines').Side} Side */
/** @typedef {{ref: string, commit: string}} Revision */
/** @typedef {{path: string, original: string, status: string, summary: string, staged: string | null, workspace: string, added: number, removed: number}} ProposedFile */
/** @typedef {{id: string, file: string, side: Side, comment: string, status: 'open' | 'addressing' | 'resolved', current_start: number, current_end: number, outdated: boolean, created_at: number}} Feedback */
/** @typedef {{session: string, workspace: string, branch: string | null, reverse: boolean, done_at: number | null, since: Revision | null, base: Revision | null, summary: string, intent: {text: string, refs: string[]}, files: ProposedFile[], comments: Feedback[], undo: {target: string, paths: string[]} | null, sandbox_missing?: string[]}} LoadedSession */
/** @typedef {{session: string, changes: number, branch: string | null, reverse: boolean, done_at: number | null, since: Revision | null, summary: string, intent: {text: string, refs: string[]}, open_comments: number}} SessionRow */
/** @typedef {{path: string, version: string, binary: boolean, partial: boolean, hunks: Hunk[]}} FileDiff */
/** @typedef {{file: ProposedFile, side: Side}} Place */
/** @typedef {'starting' | 'ready' | 'failed' | 'noFolder'} State */

/** Workspace state keys: the chosen session, the sidebar page, and whether files show as folders. */
const CHOSEN = 'staged.session';
const PAGE = 'staged.page';
const TREE = 'staged.tree';
/** Workspace state key: by session, the files, folders or whole session whose annotations are off. */
const HIDDEN = 'staged.hidden';

/** The loaded session and its diffs; fires `onDidChange` after every reload. */
class Model {
	/**
	 * @param {vscode.Memento} memory
	 * @param {vscode.LogOutputChannel} log
	 * @param {() => string} command the CLI to run
	 * @param {() => Promise<void>} prepare makes sure there is a CLI; may change `command`
	 */
	constructor(memory, log, command, prepare) {
		this.memory = memory;
		this.command = command;
		this.prepare = prepare;
		this.log = log;
		/** @type {vscode.EventEmitter<void>} */
		this.changed = new vscode.EventEmitter();
		this.onDidChange = this.changed.event;
		/** @type {State} */
		this.state = 'starting';
		/** @type {SessionRow[]} */
		this.sessions = [];
		/** @type {LoadedSession | undefined} */
		this.session = undefined;
		/** @type {Map<string, Promise<FileDiff>>} */
		this.diffs = new Map();
		/** @type {Map<string, Place>} */
		this.places = new Map();
		/** @type {Client | undefined} */
		this.client = undefined;
		/** @type {Promise<void> | undefined} */
		this.running = undefined;
		this.again = false;
		/** Why the last reload failed, if it did. @type {string | undefined} */
		this.failure = undefined;
		this.connect();
	}

	/** Points the model at the first workspace folder and the configured CLI. */
	connect() {
		this.client?.dispose();
		this.client = undefined;
		const folder = vscode.workspace.workspaceFolders?.find((item) => item.uri.scheme === 'file');
		if (!folder) return;
		this.folder = folder.uri.fsPath;
		this.realFolder = fs.realpathSync(this.folder);
		this.client = new Client({
			command: this.command(),
			cwd: this.folder,
			log: (text) => this.log.info(text),
			onChanged: () => void this.refresh()
		});
	}

	/** Reloads from disk. Calls made during a reload share one more reload after it. */
	refresh() {
		if (this.running) {
			this.again = true;
			return this.running;
		}
		this.running = (async () => {
			try {
				do {
					this.again = false;
					await this.load();
				} while (this.again);
			} finally {
				// Cleared in the same step as the last check of `again`, so no call falls between the two.
				this.running = undefined;
			}
		})();
		return this.running;
	}

	/** Asks for the sessions and the one to show. */
	async fetch() {
		if (!this.client) throw new Error('Open a folder first.');
		const { sessions, active } = await this.client.request('sessions');
		this.sessions = sessions;
		/** @param {string | undefined} id */
		const known = (id) => (this.sessions.some((row) => row.session === id) ? id : undefined);
		// Stay on the session under review; an agent starting another one must not swap it out.
		// The CLI falls back to a done session when nothing is open; here that is only shown when chosen.
		const open = this.sessions.filter((row) => row.done_at === null).map((row) => row.session);
		const id =
			known(this.memory.get(CHOSEN)) ||
			known(this.session?.session) ||
			(open.includes(active) ? active : open[0]);
		this.session = id ? await this.client.request('session', { session: id }) : undefined;
	}

	/** One reload; failures become `failure`, and the `failed` state when nothing can be shown. */
	async load() {
		try {
			const before = this.command();
			await this.prepare();
			if (this.command() !== before) this.connect();
			if (!this.client) {
				this.state = 'noFolder';
				this.session = undefined;
			} else {
				await this.fetch().catch((error) => {
					if (!(error instanceof RequestError)) throw error;
					// The server may be older than the files: it keeps running when the CLI is updated.
					this.log.info(`Restarting the server after: ${error.message}`);
					this.connect();
					return this.fetch();
				});
				this.state = 'ready';
			}
			this.failure = undefined;
		} catch (error) {
			this.log.error(String(error));
			this.failure = /** @type {Error} */ (error).message;
			if (error instanceof ServerError || !this.session) {
				this.state = 'failed';
				this.session = undefined;
			}
		}
		this.diffs.clear();
		this.places.clear();
		for (const file of this.session?.files || []) {
			this.places.set(this.uri(file, 'workspace').toString(), { file, side: 'workspace' });
			if (file.staged)
				this.places.set(this.uri(file, 'staged').toString(), { file, side: 'staged' });
		}
		this.changed.fire();
	}

	/**
	 * Loads a session and shows its page. Rejects, staying where it was, when the session cannot be loaded.
	 * @param {string} id
	 */
	async choose(id) {
		await this.memory.update(CHOSEN, id);
		await this.refresh();
		const loaded = this.session?.session;
		// Another session may have been chosen meanwhile; that call reports for itself.
		if (this.state === 'ready' && loaded !== id && this.memory.get(CHOSEN) === id) {
			await this.memory.update(CHOSEN, loaded);
			throw new Error(`Cannot open session ${id}: ${this.failure || 'it is gone.'}`);
		}
		await this.show('session');
	}

	/** Lets go of the loaded session, so the next reload picks an open one. */
	async leave() {
		await this.memory.update(CHOSEN, undefined);
		this.session = undefined;
		await this.show('sessions');
	}

	/**
	 * The sidebar page: every session, or the loaded one.
	 * @returns {'sessions' | 'session'}
	 */
	get page() {
		return this.session ? this.memory.get(PAGE, 'session') : 'sessions';
	}

	/** @param {'sessions' | 'session'} page */
	async show(page) {
		await this.memory.update(PAGE, page);
		this.changed.fire();
	}

	/** Whether the files show as a folder tree instead of grouped by status. */
	get tree() {
		return this.memory.get(TREE, false);
	}

	/** @param {boolean} on */
	async setTree(on) {
		await this.memory.update(TREE, on);
		this.changed.fire();
	}

	/** @returns {import('./hidden').Marks} */
	get marks() {
		return (
			this.memory.get(HIDDEN, /** @type {Record<string, any>} */ ({}))[
				this.session?.session || ''
			] || {}
		);
	}

	/**
	 * Whether annotations are off for a file.
	 * @param {string} file
	 */
	hidden(file) {
		return isHidden(this.marks, file);
	}

	/**
	 * Turns annotations off or on.
	 * @param {string[]} keys files, folders ending in `/`, or `''` for the whole session
	 * @param {boolean} hidden
	 */
	async setHidden(keys, hidden) {
		if (!this.session) return;
		const marks = keys.reduce((all, key) => setHidden(all, key, hidden), this.marks);
		const known = new Set(this.sessions.map((row) => row.session));
		const others = Object.entries(this.memory.get(HIDDEN, {})).filter(([id]) => known.has(id));
		await this.memory.update(HIDDEN, {
			...Object.fromEntries(others),
			[this.session.session]: marks
		});
		this.changed.fire();
	}

	/**
	 * Sends a request about the loaded session, or another one named in the params.
	 * @param {string} method
	 * @param {Record<string, unknown>} [params]
	 * @returns {Promise<any>}
	 */
	request(method, params = {}) {
		const session = params.session || this.session?.session;
		if (!this.client || !session) return Promise.reject(new Error('No staged session is loaded.'));
		return this.client.request(method, { ...params, session });
	}

	/**
	 * One file's hunks, asked for once per reload.
	 * @param {ProposedFile} file
	 * @returns {Promise<FileDiff>}
	 */
	diff(file) {
		let diff = this.diffs.get(file.path);
		if (!diff) {
			diff = this.request('diff', { file: file.path });
			this.diffs.set(file.path, diff);
			// A failure must not stay cached; callers still see it on the promise they hold.
			diff.catch(() => this.diffs.delete(file.path));
		}
		return diff;
	}

	/**
	 * The document for one side of a file, whether or not it exists.
	 * @param {ProposedFile} file
	 * @param {Side} side
	 */
	uri(file, side) {
		if (side === 'staged') return vscode.Uri.file(file.staged || file.workspace);
		return vscode.Uri.file(asOpened(file.workspace, this.realFolder || '', this.folder || ''));
	}

	/**
	 * The proposed file and side a document shows, if any.
	 * @param {vscode.Uri | undefined} uri
	 */
	place(uri) {
		return uri && this.places.get(uri.toString());
	}

	/**
	 * What a comment in a document is on: a side of a proposed file, or any other file in the session's workspace.
	 * @param {vscode.Uri} uri
	 * @returns {{file: string, side: Side, proposed: boolean} | undefined}
	 */
	target(uri) {
		const place = this.place(uri);
		if (place) return { file: place.file.path, side: place.side, proposed: true };
		if (!this.session || uri.scheme !== 'file') return undefined;
		const real = asOpened(uri.fsPath, this.folder || '', this.realFolder || '');
		const parts = path.relative(this.session.workspace, real).split(path.sep);
		const inside = parts[0] && parts[0] !== '..' && !path.isAbsolute(parts.join(path.sep));
		if (!inside || parts.includes('.git')) return undefined;
		return { file: parts.join('/'), side: 'workspace', proposed: false };
	}

	/**
	 * The document a comment is on; none when it was on a proposal that is gone.
	 * @param {Feedback} comment
	 */
	commentUri(comment) {
		const file = this.file(comment.file);
		if (file) return this.uri(file, comment.side);
		if (!this.session || comment.side !== 'workspace') return undefined;
		const real = path.join(this.session.workspace, ...comment.file.split('/'));
		return vscode.Uri.file(asOpened(real, this.realFolder || '', this.folder || ''));
	}

	/** @param {string} path */
	file(path) {
		return this.session?.files.find((file) => file.path === path);
	}

	dispose() {
		this.client?.dispose();
		this.changed.dispose();
	}
}

module.exports = { Model };
