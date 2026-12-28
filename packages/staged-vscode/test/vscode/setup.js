// Runs inside VS Code on a computer without a `staged`: a new home folder, and a PATH that has none.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vscode = require('vscode');
const { report, until } = require('./harness');

exports.run = async () => {
	const extension = /** @type {vscode.Extension<any>} */ (
		vscode.extensions.getExtension('melchi.staged-vscode')
	);
	const { model, ready } = await extension.activate();
	await ready;
	const copy = path.join(String(process.env.XDG_CONFIG_HOME), 'staged/cli/staged');
	await report([
		[
			'sets up the CLI and loads the session with it',
			async () => {
				assert.ok(os.homedir().includes('staged-vsc-'), os.homedir());
				assert.equal(model.state, 'ready', model.failure);
				assert.equal(model.command(), copy);
				assert.equal(model.session.session, 'first');
				assert.equal(fs.realpathSync(path.join(os.homedir(), '.local/bin/staged')), copy);
			}
		],
		[
			'has staged in the editor’s terminals',
			async () => {
				const found = path.join(os.homedir(), 'found.txt');
				vscode.window.createTerminal({
					shellPath: '/bin/sh',
					shellArgs: ['-c', `command -v staged > '${found}'`]
				});
				const text = () => (fs.existsSync(found) ? fs.readFileSync(found, 'utf8').trim() : '');
				assert.equal(await until('the terminal', text), copy);
			}
		],
		[
			'adds the skills to the agents chosen',
			async () => {
				const show = vscode.window.showQuickPick;
				/** @type {any[]} */
				let picked = [];
				vscode.window.showQuickPick = /** @type {any} */ (
					async (/** @type {any[]} */ items) => (picked = items.filter((item) => item.picked))
				);
				await vscode.commands.executeCommand('staged.installSkills');
				vscode.window.showQuickPick = show;
				assert.deepEqual(
					picked.map((item) => item.label),
					['Claude Code']
				);
				for (const name of ['stage', 'unstage'])
					assert.ok(fs.existsSync(path.join(os.homedir(), '.claude/skills', name, 'SKILL.md')));
			}
		]
	]);
};
