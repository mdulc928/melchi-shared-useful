// Staged for VS Code: review, comment on and apply staged sessions. The CLI's `serve` command does the work.
const os = require('node:os');
const path = require('node:path');
const vscode = require('vscode');
const { CONFIRM, RequestError } = require('./lib/client');
const { Comments } = require('./lib/comments');
const { Imports } = require('./lib/imports');
const { Inline, plainEditors } = require('./lib/inline');
const { hunkBeside, mapLine, selectedLines, sessionGroups, sessionName } = require('./lib/lines');
const { runCli } = require('./lib/cli');
const { Model } = require('./lib/model');
const { fileSummary, overview } = require('./lib/overview');
const { agents, setUp } = require('./lib/setup');
const { TEXT, Texts } = require('./lib/texts');
const { Tools } = require('./lib/tools');
const { FeedbackTree, FilesTree, SessionsTree } = require('./lib/trees');
const { View } = require('./lib/view');

/** @typedef {import('./lib/model').ProposedFile} ProposedFile */
/** @typedef {import('./lib/model').Feedback} Feedback */

/** Scheme for the missing side of a new or deleted file. */
const EMPTY = 'staged-empty';
/** Scheme for the session's intent and summaries. */
const INFO = 'staged-info';
/** Global state key: whether the skills were offered after the CLI was set up. */
const OFFERED = 'staged.skillsOffered';

/** @param {vscode.ExtensionContext} context */
function activate(context) {
	const log = vscode.window.createOutputChannel('Staged', { log: true });

	/** The configured CLI; `staged` means nobody chose one. */
	const configured = () => vscode.workspace.getConfiguration('staged').get('path', '') || 'staged';
	/** The copy this extension set up, when there is no other. @type {import('./lib/setup').Installed | undefined} */
	let managed;
	/** @type {Promise<void> | undefined} */
	let prepared;
	/** The CLI to run. */
	const command = () => (configured() === 'staged' && managed?.command) || configured();

	/** Sets up the CLI for someone who has none. A failure is tried again on the next reload. */
	const prepare = () => {
		if (configured() !== 'staged') return Promise.resolve();
		prepared ??= (async () => {
			managed = await setUp({
				bundle: context.asAbsolutePath('cli'),
				version: context.extension.packageJSON.version,
				home: os.homedir(),
				env: process.env,
				windows: process.platform === 'win32'
			});
			const variables = context.environmentVariableCollection;
			variables.clear();
			if (!managed) return;
			log.info(`Using the CLI that comes with the extension: ${managed.command}`);
			variables.description = 'Adds the staged command';
			variables.append('PATH', path.delimiter + managed.bin);
			void offerSkills();
		})().catch((error) => {
			prepared = undefined;
			throw error;
		});
		return prepared;
	};

	/** Agents need the skills to stage anything, so ask once after the CLI was set up. */
	const offerSkills = async () => {
		if (context.globalState.get(OFFERED)) return;
		await context.globalState.update(OFFERED, true);
		const found = agents(os.homedir()).filter((agent) => agent.used);
		const names = found.map((agent) => agent.name).join(', ') || 'your agent';
		const answer = await vscode.window.showInformationMessage(
			`Staged is set up. Add its /stage and /unstage skills to ${names}?`,
			'Add Skills…'
		);
		if (answer) await vscode.commands.executeCommand('staged.installSkills');
	};

	const model = new Model(context.workspaceState, log, command, prepare);
	/**
	 * @param {string[]} args
	 * @param {string} [input]
	 * @param {AbortSignal} [signal]
	 */
	const cli = (args, input, signal) => {
		if (!model.folder) return Promise.reject(new Error('Open a folder first.'));
		return runCli({ command: command(), cwd: model.folder, args, input, signal });
	};
	const texts = new Texts(model, cli);
	const inline = new Inline(model);
	const comments = new Comments(model, () => (inline.enabled ? plainEditors() : []));
	const status = vscode.window.createStatusBarItem(
		'staged.session',
		vscode.StatusBarAlignment.Left,
		50
	);
	status.name = 'Staged Session';
	status.command = 'staged.switchSession';
	const infoChanged = new vscode.EventEmitter();
	const trees = { sessions: new SessionsTree(model), files: new FilesTree(model) };
	const sessionsView = vscode.window.createTreeView('staged.sessions', {
		treeDataProvider: trees.sessions
	});
	const filesView = vscode.window.createTreeView('staged.files', { treeDataProvider: trees.files });
	const feedbackView = vscode.window.createTreeView('staged.feedback', {
		treeDataProvider: new FeedbackTree(model)
	});
	/** @type {Set<string> | undefined} */
	let seen;
	let quiet = 0;

	/**
	 * A view of text as a page: a native view cuts each row of text short instead of wrapping it.
	 * @param {string} id
	 * @param {string[]} commands those its links may run
	 * @param {() => string} html
	 */
	const panel = (id, commands, html) => {
		/** @type {vscode.WebviewView | undefined} */
		let shown;
		const draw = () => {
			const page = html();
			// Assigning the page again would scroll it back to the top.
			if (shown && shown.webview.html !== page) shown.webview.html = page;
		};
		context.subscriptions.push(
			vscode.window.registerWebviewViewProvider(id, {
				resolveWebviewView: (view) => {
					shown = view;
					view.webview.options = { enableCommandUris: commands, localResourceRoots: [] };
					view.onDidDispose(() => {
						if (shown === view) shown = undefined;
					});
					draw();
				}
			})
		);
		return { draw, page: () => shown?.webview.html };
	};
	const sessionPanel = panel(
		'staged.overview',
		['staged.showSessions', 'staged.copySessionId'],
		() => overview(model.session, model.sessions.length)
	);
	/** Path of the file last selected in the list or opened in an editor. @type {string | undefined} */
	let reading;
	const summaryPanel = panel('staged.summary', [], () =>
		fileSummary(reading === undefined ? undefined : model.file(reading))
	);
	/** @param {ProposedFile | undefined} file */
	const read = (file) => {
		if (file) reading = file.path;
		summaryPanel.draw();
	};

	/** The proposed file the active tab shows, if any. */
	const shownFile = () => {
		const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		const uris =
			tab instanceof vscode.TabInputTextDiff
				? [tab.modified, tab.original]
				: tab instanceof vscode.TabInputText
					? [tab.uri]
					: [];
		return uris.map((uri) => model.place(uri)).find(Boolean)?.file;
	};

	const view = new View(model, () => shownFile()?.path);
	const imports = new Imports(model, context.workspaceState, cli);

	/** Redraws everything that depends on open editors. */
	const draw = () => {
		inline.draw().catch((error) => log.error(String(error)));
		comments.draw().catch((error) => log.error(String(error)));
		imports.offer().catch((error) => log.error(String(error)));
	};

	/**
	 * The workspace files whose annotations are hidden, or shown, as a context key takes them.
	 * @param {boolean} hidden
	 */
	const annotated = (hidden) =>
		(model.session?.files || [])
			.filter((file) => model.hidden(file.path) === hidden)
			.map((file) => [model.uri(file, 'workspace').toString(), true]);

	/** Updates context keys, the status bar and the views after a reload. */
	const update = () => {
		const session = model.session;
		const open = session?.comments.filter((comment) => comment.status === 'open').length || 0;
		/** @type {Record<string, unknown>} */
		const keys = {
			state: model.state,
			hasSession: Boolean(session),
			canUndo: Boolean(session?.undo),
			openFeedback: open > 0,
			page: model.page,
			tree: model.tree,
			sessionDone: Boolean(session?.done_at),
			reversed: Boolean(session?.reverse),
			based: Boolean(session?.base),
			resources: Object.fromEntries([...model.places.keys()].map((key) => [key, true])),
			inline: inline.enabled,
			sessionHidden: Boolean(session?.files.length) && !annotated(false).length,
			shownFiles: Object.fromEntries(annotated(false)),
			hiddenFiles: Object.fromEntries(annotated(true))
		};
		for (const [key, value] of Object.entries(keys))
			vscode.commands.executeCommand('setContext', 'staged.' + key, value);
		sessionsView.message = model.state === 'failed' ? model.failure : undefined;
		filesView.description =
			[
				session?.done_at && 'Done',
				session?.reverse &&
					(session.since ? `Since ${session.since.ref.slice(0, 12)}` : 'Reversed'),
				session?.base && `Merges against ${session.base.ref}`
			]
				.filter(Boolean)
				.join(' · ') || undefined;
		sessionPanel.draw();
		// A reload must not swap out the file being read.
		read(reading !== undefined && model.file(reading) ? undefined : shownFile());
		feedbackView.badge = open ? { value: open, tooltip: `${open} open` } : undefined;
		const pending = session?.files.filter((file) => file.status !== 'APPLIED').length || 0;
		status.text = `$(diff-multiple) ${session ? sessionName(session, 24) : 'staged'} · ${pending}${open ? ` $(comment) ${open}` : ''}`;
		status.tooltip =
			session &&
			`Staged session ${session.session}\n${pending} pending, ${open} open feedback\nClick to switch`;
		if (session) status.show();
		else status.hide();
		announce();
		infoChanged.fire(infoUri);
		draw();
	};

	/** Offers a session an agent created since the last reload, without leaving the current one. */
	const announce = () => {
		if (model.state !== 'ready') return;
		const fresh =
			seen &&
			model.sessions.filter(
				(row) =>
					!seen?.has(row.session) && row.session !== model.session?.session && row.done_at === null
			);
		seen = new Set(model.sessions.map((row) => row.session));
		for (const row of quiet ? [] : fresh || []) {
			vscode.window
				.showInformationMessage(`New staged session: ${sessionName(row)}`, 'Review')
				.then((answer) => {
					if (answer) model.choose(row.session);
				});
		}
	};

	/**
	 * Sends a request that changes something, putting any question from the server to the user, then reloads.
	 * @param {string} method
	 * @param {Record<string, unknown>} [params]
	 * @param {string} [action] label of the button that confirms
	 * @returns {Promise<any>} undefined when the user says no
	 */
	const change = async (method, params, action = 'Continue') => {
		try {
			return await model.request(method, params);
		} catch (error) {
			if (!(error instanceof RequestError) || error.code !== CONFIRM) throw error;
			if (
				(await vscode.window.showWarningMessage(error.message, { modal: true }, action)) !== action
			)
				return undefined;
			return await model.request(method, { ...params, yes: true });
		} finally {
			await model.refresh();
		}
	};

	/**
	 * Saves open edits to the given files first: the CLI reads and writes the files on disk.
	 * @param {ProposedFile[]} files
	 * @returns {Promise<boolean>} false when the user cancels
	 */
	const saved = async (files) => {
		const uris = new Set(
			files.flatMap((file) => [model.uri(file, 'workspace'), model.uri(file, 'staged')]).map(String)
		);
		return savedDocuments(
			vscode.workspace.textDocuments.filter((document) => uris.has(document.uri.toString()))
		);
	};

	/**
	 * Saves those of the documents that have unsaved edits, after asking.
	 * @param {vscode.TextDocument[]} documents
	 * @returns {Promise<boolean>} false when the user cancels
	 */
	const savedDocuments = async (documents) => {
		const dirty = documents.filter((document) => document.isDirty);
		if (!dirty.length) return true;
		const names = dirty.map((document) => vscode.workspace.asRelativePath(document.uri)).join(', ');
		if (
			(await vscode.window.showWarningMessage(`Save ${names} first?`, { modal: true }, 'Save')) !==
			'Save'
		)
			return false;
		const results = await Promise.all(dirty.map((document) => document.save()));
		await model.refresh();
		return results.every(Boolean);
	};

	/**
	 * Runs work that makes sessions of its own, which need no announcement.
	 * @template T
	 * @param {() => Promise<T>} work
	 */
	const quietly = async (work) => {
		quiet += 1;
		try {
			return await work();
		} finally {
			await model.refresh();
			quiet -= 1;
		}
	};

	/**
	 * The proposed file a command is about: a tree item, an editor's resource, or the active editor.
	 * @param {unknown} from
	 */
	const fileOf = (from) => {
		if (from && typeof from === 'object' && 'path' in from && !(from instanceof vscode.Uri)) {
			const file = model.file(String(from.path));
			if (file) return file;
		}
		// While a comment box has focus it is the active editor, so fall back to the file its tab shows.
		const file =
			from instanceof vscode.Uri
				? model.place(from)?.file
				: model.place(vscode.window.activeTextEditor?.document.uri)?.file || shownFile();
		if (!file) throw new Error('This is not a proposed file in the staged session.');
		return file;
	};

	/**
	 * Hides or shows annotations.
	 * @param {string[]} keys files, folders ending in `/`, or `''` for the whole session
	 * @param {boolean} hidden
	 */
	const annotate = async (keys, hidden) => {
		await model.setHidden(keys, hidden);
		if (hidden) inline.closeHidden();
	};

	/**
	 * What to hide or show: a row of the file list, or the file in the editor.
	 * @param {unknown} from
	 */
	const annotatedBy = (from) => {
		if (from && typeof from === 'object' && 'folder' in from) return [String(from.folder)];
		if (from && typeof from === 'object' && 'group' in from)
			return /** @type {import('./lib/trees').StatusGroup} */ (from).files.map((file) => file.path);
		return [fileOf(from).path];
	};

	/**
	 * The session a command is about: a row of the list, or the loaded one.
	 * @param {unknown} from
	 */
	const sessionOf = (from) => {
		const id =
			from && typeof from === 'object' && 'session' in from ? from.session : model.session?.session;
		const row = model.sessions.find((item) => item.session === id);
		if (!row) throw new Error('No staged session is loaded.');
		return row;
	};

	/**
	 * Opens a file's diff, old side on the left, optionally at a 1-based line of the right side.
	 * @param {ProposedFile} file
	 * @param {number} [line]
	 */
	const openDiff = async (file, line) => {
		const empty = vscode.Uri.from({ scheme: EMPTY, path: '/' + file.path });
		const workspace = model.uri(file, 'workspace');
		const exists = await vscode.workspace.fs.stat(workspace).then(
			() => true,
			() => false
		);
		const sides = [exists ? workspace : empty, file.staged ? model.uri(file, 'staged') : empty];
		const names = ['Workspace', 'Staged'];
		if (model.session?.reverse) [sides, names].forEach((pair) => pair.reverse());
		const selection = line ? new vscode.Range(line - 1, 0, line - 1, 0) : undefined;
		await vscode.commands.executeCommand(
			'vscode.diff',
			sides[0],
			sides[1],
			`${file.path} (${names.join(' ↔ ')})`,
			{ selection }
		);
	};

	/**
	 * Moves the cursor to the next or previous hunk of the active editor.
	 * @param {1 | -1} step
	 */
	const move = async (step) => {
		const editor = vscode.window.activeTextEditor;
		const place = model.place(editor?.document.uri);
		if (!editor || !place) return;
		const { hunks } = await model.diff(place.file);
		const hunk = hunkBeside(hunks, place.side, editor.selection.active.line + 1, step);
		if (!hunk) return;
		const range = inline.lineRange(
			editor.document,
			place.side === 'staged' ? hunk.staged_start : hunk.workspace_start
		);
		editor.selection = new vscode.Selection(range.start, range.start);
		editor.revealRange(range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
	};

	/**
	 * Applies or pulls one hunk.
	 * @param {'apply' | 'pull'} method
	 * @param {unknown} from
	 */
	const moveHunk = async (method, from) => {
		const { diff, hunk } = await inline.resolve(from);
		if (!diff.partial) throw new Error(`${diff.path} moves as a whole file; use Apply File.`);
		const file = model.file(diff.path);
		if (file && (await saved([file]))) {
			await change(method, { file: diff.path, hunk: hunk.index, version: diff.version }, 'Apply');
		}
	};

	/**
	 * The changed lines selected in the active editor, on either side of a diff.
	 * @returns {Promise<{diff: import('./lib/model').FileDiff, lines: [import('./lib/lines').Side, number][]} | undefined>} undefined when the user cancels
	 */
	const selection = async () => {
		const editor = vscode.window.activeTextEditor;
		const place = model.place(editor?.document.uri);
		if (!editor || !place) throw new Error('Select lines in a proposed file.');
		const { start, end } = editor.selection;
		if (!(await saved([place.file]))) return undefined;
		const diff = await model.diff(model.file(place.file.path) || place.file);
		if (!diff.partial) throw new Error(`${diff.path} moves as a whole file.`);
		// A selection that stops at the start of a line does not include that line.
		const last = end.line > start.line && end.character === 0 ? end.line : end.line + 1;
		const lines = selectedLines(diff.hunks, place.side, start.line + 1, last);
		if (!lines.length) throw new Error('The selection has no changed lines.');
		return { diff, lines };
	};

	/**
	 * Applies or pulls only the selected changed lines.
	 * @param {'apply' | 'pull'} method
	 */
	const moveLines = async (method) => {
		const chosen = await selection();
		if (!chosen) return;
		const result = await change(
			method,
			{ file: chosen.diff.path, lines: chosen.lines, version: chosen.diff.version },
			'Apply'
		);
		if (result)
			vscode.window.setStatusBarMessage(
				`$(check) ${method === 'apply' ? 'Applied' : 'Kept your side of'} ${result.lines} changed line${result.lines === 1 ? '' : 's'}`,
				3000
			);
	};

	/**
	 * The line of `side` that matches the cursor, when the active editor shows this file.
	 * @param {ProposedFile} file
	 * @param {import('./lib/lines').Side} side
	 */
	const cursorLine = async (file, side) => {
		const editor = vscode.window.activeTextEditor;
		const place = model.place(editor?.document.uri);
		if (!editor || place?.file.path !== file.path) return undefined;
		const line = editor.selection.active.line + 1;
		return place.side === side ? line : mapLine((await model.diff(file)).hunks, line, place.side);
	};

	/** The side a diff shows on the right. */
	const rightSide = () => (model.session?.reverse ? 'workspace' : 'staged');

	/**
	 * Puts feedback on the clipboard as a prompt for the agent.
	 * @param {{id?: string, file?: string}} which
	 */
	const copy = async (which) => {
		const { text } = await model.request('prompt', which);
		await vscode.env.clipboard.writeText(text);
		vscode.window.setStatusBarMessage(
			`$(check) Copied ${which.id || 'open feedback'} for the agent`,
			3000
		);
	};

	const tools = new Tools({
		model,
		memory: context.workspaceState,
		cli,
		command,
		change,
		saved,
		savedDocuments,
		quietly,
		fileOf,
		sessionOf,
		selection,
		hunkOf: (from) => inline.resolve(from)
	});

	/** @type {Record<string, (...args: any[]) => unknown>} */
	const handlers = {
		refresh: () => {
			prepared = undefined; // The CLI may have been installed or removed since.
			return model.refresh();
		},
		installSkills: async () => {
			const chosen = await vscode.window.showQuickPick(
				agents(os.homedir()).map((agent) => ({
					label: agent.name,
					description: `~/${agent.skills}`,
					picked: agent.used,
					id: agent.id
				})),
				{ canPickMany: true, placeHolder: 'Agents to add the /stage and /unstage skills to' }
			);
			if (!chosen?.length) return;
			for (const { id } of chosen)
				await runCli({
					command: command(),
					cwd: model.folder || os.homedir(),
					args: ['install-skill', '--tool', id]
				});
			vscode.window.showInformationMessage(
				`Added /stage and /unstage to ${chosen.map((item) => item.label).join(', ')}. Agents that are running may need a restart.`
			);
		},
		switchSession: async () => {
			await model.refresh();
			if (!model.sessions.length)
				return vscode.window.showInformationMessage('No staged sessions for this workspace.');
			const items = sessionGroups(model.sessions, model.session?.session).flatMap((group) => [
				{ label: group.name, kind: vscode.QuickPickItemKind.Separator, id: '' },
				...group.items.map(({ row, facts }) => ({
					label: sessionName(row),
					detail: facts,
					id: row.session
				}))
			]);
			const picked = await vscode.window.showQuickPick(items, {
				placeHolder: 'Session to review',
				matchOnDetail: true
			});
			return picked && model.choose(picked.id);
		},
		showSessions: () => model.show('sessions'),
		openSession: (from) => model.choose(sessionOf(from).session),
		viewAsTree: () => model.setTree(true),
		viewByStatus: () => model.setTree(false),
		copySessionId: async (from) => {
			const { session } = sessionOf(from);
			await vscode.env.clipboard.writeText(session);
			vscode.window.setStatusBarMessage(`$(check) Copied session ID ${session}`, 3000);
		},
		markDone: async (from) => {
			const row = sessionOf(from);
			const id = row.session;
			const loaded = id === model.session?.session;
			const files = `${row.changes} proposed file${row.changes === 1 ? '' : 's'}`;
			const [keep, clear, remove] = ['Keep Session', 'Clear Proposals', 'Delete Session'];
			const answer = await vscode.window.showInformationMessage(
				`Mark “${sessionName(row)}” as done?`,
				{
					modal: true,
					detail:
						`Keep it to look back at it later under Done.\n\n${row.changes ? `Clear it to discard its ${files} and keep its intent and feedback.\n\n` : ''}` +
						'Delete it to remove everything it holds.\n\nYour workspace files stay as they are.'
				},
				keep,
				...(row.changes ? [clear] : []),
				remove
			);
			if (!answer) return;
			try {
				// The answer above is the confirmation, so the server need not ask again.
				if (answer === remove)
					await model.request('clean', { session: id, whole: true, yes: true });
				if (answer === clear) await model.request('clean', { session: id, all: true, yes: true });
				if (answer !== remove) await model.request('done', { session: id });
				if (loaded) await model.leave();
			} finally {
				await model.refresh();
			}
		},
		reopenSession: (from) => change('done', { session: sessionOf(from).session, done: false }),
		openDiff: async (from) => {
			const file = fileOf(from);
			return openDiff(file, await cursorLine(file, rightSide()));
		},
		openWorkspaceFile: (from) =>
			vscode.window.showTextDocument(model.uri(fileOf(from), 'workspace')),
		openStagedFile: async (from) => {
			const file = fileOf(from);
			if (!file.staged)
				throw new Error(`${file.path} is a proposed deletion and has no staged file.`);
			const line = await cursorLine(file, 'staged');
			const selection = line ? new vscode.Range(line - 1, 0, line - 1, 0) : undefined;
			return vscode.window.showTextDocument(model.uri(file, 'staged'), { selection });
		},
		applyFile: async (from) => {
			const file = fileOf(from);
			return (await saved([file])) && change('apply', { file: file.path }, 'Apply');
		},
		applyAll: async () => {
			const files = model.session?.files || [];
			const pending = files.filter((file) => file.status !== 'APPLIED').length;
			if (!pending)
				return vscode.window.showInformationMessage('Every proposed file is already applied.');
			const question = `Apply ${pending} proposed file${pending === 1 ? '' : 's'} to the workspace?`;
			if (
				(await vscode.window.showWarningMessage(
					question,
					{ modal: true, detail: 'You can undo this.' },
					'Apply'
				)) !== 'Apply'
			)
				return undefined;
			return (await saved(files)) && change('apply', {}, 'Apply');
		},
		applyHunk: (from) => moveHunk('apply', from),
		pullHunk: (from) => moveHunk('pull', from),
		applyLines: () => moveLines('apply'),
		pullLines: () => moveLines('pull'),
		editHunk: async (from) => {
			const { diff, hunk } = await inline.resolve(from);
			const file = model.file(diff.path);
			if (!file?.staged)
				throw new Error(`${diff.path} is a proposed deletion and has no staged lines to edit.`);
			inline.edit(
				await vscode.workspace.openTextDocument(model.uri(file, 'workspace')),
				diff,
				hunk
			);
		},
		'hunk.save': async (comment) => {
			const { key, ref } = inline.blockOf(comment);
			const file = model.file(ref.path);
			if (!file || !(await saved([file]))) return;
			const text = typeof comment.body === 'string' ? comment.body : comment.body.value;
			const before = (await model.diff(file)).hunks[ref.index];
			await model.request('edit', { file: ref.path, hunk: ref.index, version: ref.version, text });
			inline.close(key);
			await model.refresh();
			// Show the result in the same place, unless the edit made the hunk disappear.
			const current = model.file(ref.path);
			const diff = current && (await model.diff(current));
			const hunk = diff?.hunks.find((item) => item.workspace_start === before?.workspace_start);
			if (current && diff && hunk)
				inline.toggle(
					await vscode.workspace.openTextDocument(model.uri(current, 'workspace')),
					diff,
					hunk
				);
		},
		'hunk.cancel': async (comment) => {
			inline.close(inline.blockOf(comment).key);
		},
		pullFile: async (from) => {
			const file = fileOf(from);
			return (await saved([file])) && change('pull', { file: file.path });
		},
		undo: async () => {
			const undo = model.session?.undo;
			if (!undo) return vscode.window.showInformationMessage('Nothing to undo in this session.');
			const question = `Undo the last ${undo.target === 'staging' ? 'change to the staged files' : 'apply'}?`;
			if (
				(await vscode.window.showWarningMessage(
					question,
					{ modal: true, detail: undo.paths.join('\n') },
					'Undo'
				)) !== 'Undo'
			)
				return undefined;
			const files = (model.session?.files || []).filter((file) => undo.paths.includes(file.path));
			return (await saved(files)) && change('undo', {}, 'Undo Anyway');
		},
		discardFile: (from) => change('clean', { file: fileOf(from).path }, 'Discard'),
		discardSession: async (from) => {
			const { session } = sessionOf(from);
			const loaded = session === model.session?.session;
			if ((await change('clean', { session, whole: true }, 'Delete')) && loaded) {
				await model.leave();
				await model.refresh();
			}
		},
		nextHunk: () => move(1),
		previousHunk: () => move(-1),
		toggleInline: () =>
			vscode.workspace
				.getConfiguration('staged')
				.update('inlineHunks', !inline.enabled, vscode.ConfigurationTarget.Global),
		toggleHunk: async (from) => {
			const { diff, hunk } = await inline.resolve(from);
			const file = model.file(diff.path);
			if (file)
				inline.toggle(
					await vscode.workspace.openTextDocument(model.uri(file, 'workspace')),
					diff,
					hunk
				);
		},
		hideAnnotations: (from) => annotate(annotatedBy(from), true),
		showAnnotations: (from) => annotate(annotatedBy(from), false),
		toggleAnnotations: () => {
			const { path: file } = fileOf(undefined);
			return annotate([file], !model.hidden(file));
		},
		hideSessionAnnotations: () => annotate([''], true),
		showSessionAnnotations: () => annotate([''], false),
		peekFile: async (from) => {
			const file = fileOf(from);
			const diff = await model.diff(file);
			const uri = model.uri(file, 'workspace');
			const exists = await vscode.workspace.fs.stat(uri).then(
				() => true,
				() => false
			);
			// A new or binary file has no workspace text to peek from.
			if (!exists || diff.binary) return openDiff(file);
			if (!inline.enabled)
				throw new Error('Turn on inline hunks (staged.inlineHunks) to peek at changes.');
			const editor = await vscode.window.showTextDocument(uri);
			if (!(await saved([file]))) return undefined;
			const current = await model.diff(model.file(file.path) || file);
			inline.toggleAll(editor.document, current);
			if (current.hunks.length)
				editor.revealRange(
					inline.lineRange(editor.document, current.hunks[0].workspace_start),
					vscode.TextEditorRevealType.InCenterIfOutsideViewport
				);
			return undefined;
		},
		openHunkDiff: async (from) => {
			const { diff, hunk } = await inline.resolve(from);
			const file = model.file(diff.path);
			return (
				file &&
				openDiff(file, rightSide() === 'workspace' ? hunk.workspace_start : hunk.staged_start)
			);
		},
		comment: () => vscode.commands.executeCommand('workbench.action.addComment'),
		commentHunk: async (from) => {
			const { diff, hunk } = await inline.resolve(from);
			const file = model.file(diff.path);
			return file && comments.startOnHunk(model.uri(file, 'workspace'), diff.path, hunk);
		},
		'comment.submit': async (reply) => {
			await comments.submit(reply);
			await model.refresh();
		},
		'comment.edit': (comment) => comments.setMode(comment, vscode.CommentMode.Editing),
		'comment.cancel': (comment) => {
			comments.setMode(comment, vscode.CommentMode.Preview);
			return comments.draw();
		},
		'comment.save': async (comment) => {
			const text = typeof comment.body === 'string' ? comment.body : comment.body.value;
			await model.request('comment.edit', { id: comment.id, comment: text });
			comments.setMode(comment, vscode.CommentMode.Preview);
			await model.refresh();
		},
		'comment.resolve': (comment) => change('comment.resolve', { id: comment.id }),
		'comment.reopen': (comment) => change('comment.resolve', { id: comment.id, resolved: false }),
		'comment.delete': async (comment) => {
			if (
				(await vscode.window.showWarningMessage(
					`Delete feedback ${comment.id}?`,
					{ modal: true },
					'Delete'
				)) !== 'Delete'
			)
				return undefined;
			return change('comment.delete', { id: comment.id });
		},
		'comment.copy': (comment) => copy({ id: comment.id }),
		'comment.reveal': (/** @type {Feedback} */ comment) => {
			const file = model.file(comment.file);
			const uri = model.commentUri(comment);
			if (!uri) throw new Error(`${comment.file} is no longer part of the session.`);
			if (file && comment.side === rightSide()) return openDiff(file, comment.current_start);
			const range = new vscode.Range(comment.current_start - 1, 0, comment.current_start - 1, 0);
			return vscode.window.showTextDocument(uri, { selection: range });
		},
		copyAll: () => copy({}),
		copyFile: (from) => copy({ file: fileOf(from).path }),
		resolveAll: async () => {
			if (
				(await vscode.window.showWarningMessage(
					'Resolve all feedback in this session?',
					{ modal: true },
					'Resolve All'
				)) !== 'Resolve All'
			)
				return undefined;
			return change('comment.resolve');
		},
		showSummary: () => vscode.commands.executeCommand('markdown.showPreview', infoUri),
		setUpImports: (id) => imports.setUp(typeof id === 'string' ? id : undefined),
		...tools.handlers()
	};

	const infoUri = vscode.Uri.from({ scheme: INFO, path: '/Staged session.md' });
	for (const [name, handler] of Object.entries(handlers)) {
		context.subscriptions.push(
			vscode.commands.registerCommand('staged.' + name, async (...args) => {
				try {
					return await handler(...args);
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					log.error(`${name}: ${message}`);
					vscode.window.showErrorMessage(message);
					return undefined;
				}
			})
		);
	}
	context.subscriptions.push(
		log,
		model,
		inline,
		comments,
		texts,
		tools,
		view,
		status,
		infoChanged,
		sessionsView,
		filesView,
		feedbackView,
		model.onDidChange(update),
		filesView.onDidChangeSelection(({ selection: [row] }) => {
			if (row && 'path' in row) read(row);
		}),
		vscode.window.tabGroups.onDidChangeTabs(() => read(shownFile())),
		vscode.window.tabGroups.onDidChangeTabGroups(() => read(shownFile())),
		vscode.workspace.registerFileSystemProvider(TEXT, texts, { isCaseSensitive: true }),
		vscode.languages.registerCodeLensProvider({ scheme: 'file' }, inline),
		vscode.workspace.registerTextDocumentContentProvider(EMPTY, {
			provideTextDocumentContent: () => ''
		}),
		vscode.workspace.registerTextDocumentContentProvider(INFO, {
			onDidChange: infoChanged.event,
			provideTextDocumentContent: () => sessionInfo(model.session)
		}),
		vscode.window.onDidChangeVisibleTextEditors(draw),
		vscode.window.tabGroups.onDidChangeTabs(draw),
		vscode.workspace.onDidSaveTextDocument((document) => {
			const saved = document.uri.toString();
			const commented = model.session?.comments.some(
				(comment) => model.commentUri(comment)?.toString() === saved
			);
			if (commented || model.place(document.uri)) void model.refresh();
		}),
		vscode.workspace.onDidChangeTextDocument(({ document }) => {
			// Entering or leaving the unsaved state hides or restores the hunks.
			if (model.place(document.uri)?.side === 'workspace') void inline.draw();
		}),
		vscode.workspace.onDidChangeWorkspaceFolders(() => {
			model.connect();
			return model.refresh();
		}),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('staged.path')) {
				prepared = undefined;
				model.connect();
				void model.refresh();
			} else if (event.affectsConfiguration('staged.inlineHunks')) update();
		})
	);
	const ready = model.refresh();
	return {
		model,
		comments,
		inline,
		trees,
		tools,
		ready,
		page: sessionPanel.page,
		summary: summaryPanel.page
	};
}

/**
 * The session's intent and summaries as Markdown.
 * @param {import('./lib/model').LoadedSession | undefined} session
 */
function sessionInfo(session) {
	if (!session) return 'No staged session is loaded.';
	const { intent, summary, files } = session;
	return [
		`# Session ${session.session}`,
		intent.text && `## Intent\n\n${intent.text}`,
		intent.refs.length && intent.refs.map((ref) => `- ${ref}`).join('\n'),
		summary && `## Summary\n\n${summary}`,
		'## Files\n\n' +
			files
				.map(
					(file) =>
						`- \`${file.path}\` ${file.status.toLowerCase()}${file.summary ? ': ' + file.summary : ''}`
				)
				.join('\n')
	]
		.filter(Boolean)
		.join('\n\n');
}

module.exports = { activate };
