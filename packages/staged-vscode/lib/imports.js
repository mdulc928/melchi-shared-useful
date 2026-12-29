// Offers to make imports resolve in staged files, whose folder has no packages or TypeScript config of its own.
const vscode = require('vscode');

/** @typedef {import('./model').Model} Model */

/** Workspace state key: by session, what was missing when the user was last asked. */
const ASKED = 'staged.importsAsked';
const SET_UP = 'Set Up Imports';

/** Runs `staged sandbox --auto`, which decides what is needed; the server says what is still missing. */
class Imports {
	/**
	 * @param {Model} model
	 * @param {vscode.Memento} memory
	 * @param {(args: string[]) => Promise<string>} cli
	 */
	constructor(model, memory, cli) {
		this.model = model;
		this.memory = memory;
		this.cli = cli;
	}

	/** Asks when a staged script is on screen, and again only when the session comes to need something else. */
	async offer() {
		const { session, sessions } = this.model;
		const missing = session?.sandbox_missing?.join('\n');
		if (!session || !missing) return;
		const shown = vscode.window.visibleTextEditors.some(
			({ document }) =>
				/^(java|type)script(react)?$/.test(document.languageId) &&
				this.model.place(document.uri)?.side === 'staged'
		);
		/** @type {Record<string, string>} */
		const asked = this.memory.get(ASKED, {});
		if (!shown || asked[session.session] === missing) return;
		const known = Object.entries(asked).filter(([id]) =>
			sessions.some((row) => row.session === id)
		);
		await this.memory.update(ASKED, {
			...Object.fromEntries(known),
			[session.session]: missing
		});
		const answer = await vscode.window.showInformationMessage(
			"Imports in this session's staged files can't be resolved. Link the workspace's packages and TypeScript config?",
			SET_UP
		);
		if (answer) await vscode.commands.executeCommand('staged.setUpImports', session.session);
	}

	/** @param {string} [id] the session asked about, which may no longer be the one shown */
	async setUp(id = this.model.session?.session) {
		if (!id) throw new Error('No staged session is loaded.');
		const { changed } = JSON.parse(await this.cli(['sandbox', '--auto', '-s', id, '--json']));
		await this.model.refresh();
		vscode.window.showInformationMessage(
			changed.length ? `Set up imports: ${changed.join(', ')}.` : 'Imports are already set up.'
		);
	}
}

module.exports = { Imports };
