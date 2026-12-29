// Tells `staged serve` what this window shows, so an agent can ask for it with `staged serve --view`.
const vscode = require('vscode');
const { RequestError } = require('./client');

/** @typedef {import('./model').Model} Model */

/** JSON-RPC's code for a method the server does not have. */
const UNKNOWN_METHOD = -32601;
/** How long the cursor has to rest before it is reported. */
const REST_MS = 150;

/** Reports positions only, never text, and only when they change. */
class View {
	/**
	 * @param {Model} model
	 * @param {() => string | undefined} shownFile path of the proposed file the active tab shows
	 */
	constructor(model, shownFile) {
		this.model = model;
		this.shownFile = shownFile;
		/** The editor the user was last in. @type {vscode.TextEditor | undefined} */
		this.last = undefined;
		/** @type {NodeJS.Timeout | undefined} */
		this.timer = undefined;
		/** What was reported last, and to which server process. @type {{to: unknown, text: string} | undefined} */
		this.sent = undefined;
		/** The client whose CLI is too old to take a view. @type {unknown} */
		this.refused = undefined;
		const report = () => this.report();
		this.listeners = [
			model.onDidChange(report),
			vscode.window.onDidChangeActiveTextEditor(report),
			vscode.window.onDidChangeTextEditorSelection(report),
			vscode.window.onDidChangeWindowState(report),
			vscode.window.tabGroups.onDidChangeTabs(report),
			vscode.workspace.onDidSaveTextDocument(report)
		];
	}

	/** The editor the user is in, or was in before moving to a comment box or a chat that is an editor tab. */
	editor() {
		const active = vscode.window.activeTextEditor;
		if (active && active.document.uri.scheme !== 'comment') this.last = active;
		else if (this.last && !vscode.window.visibleTextEditors.includes(this.last))
			this.last = undefined;
		return this.last;
	}

	/** What the window shows, as `view` takes it. */
	current() {
		const { model } = this;
		const editor = this.editor();
		const target = editor && model.target(editor.document.uri);
		const where =
			editor && target
				? {
						file: target.file,
						side: target.side,
						start_line: editor.selection.start.line + 1,
						end_line: editor.selection.end.line + 1,
						unsaved: editor.document.isDirty
					}
				: { file: this.shownFile() };
		return {
			editor: vscode.env.appName,
			focused: vscode.window.state.focused,
			page: model.page,
			session: model.session?.session,
			...where
		};
	}

	/** Reports the view once the cursor rests. */
	report() {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.send(), REST_MS);
	}

	async send() {
		const { model } = this;
		const { client } = model;
		if (!client || model.state !== 'ready' || this.refused === client) return;
		const view = this.current();
		const text = JSON.stringify(view);
		// A restarted server knows nothing yet, so it is told again.
		if (client.process && this.sent?.to === client.process && this.sent.text === text) return;
		try {
			await client.request('view', view);
			this.sent = { to: client.process, text };
		} catch (error) {
			if (error instanceof RequestError && error.code === UNKNOWN_METHOD) this.refused = client;
			// Only an agent misses it, and the next move reports again.
			model.log.debug(`view: ${error instanceof Error ? error.message : error}`);
		}
	}

	dispose() {
		clearTimeout(this.timer);
		for (const listener of this.listeners) listener.dispose();
	}
}

module.exports = { View };
