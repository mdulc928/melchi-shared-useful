// Sets up the staged CLI the extension ships, for people who have none of their own.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** @typedef {{bundle: string, version: string, home: string, env: NodeJS.ProcessEnv, windows: boolean}} Host */
/** @typedef {{command: string, bin: string}} Installed the CLI to run, and its folder for terminals' PATH */
/** @typedef {{id: string, name: string, folder: string, skills: string}} Agent folders are relative to the home folder */

/** The agents `staged install-skill` knows, and the folder that shows one is in use. @type {Agent[]} */
const AGENTS = [
	{ id: 'claudecode', name: 'Claude Code', folder: '.claude', skills: '.claude/skills' },
	{ id: 'cursor', name: 'Cursor', folder: '.cursor', skills: '.cursor/skills' },
	{ id: 'codex', name: 'Codex', folder: '.codex', skills: '.agents/skills' },
	{
		id: 'windsurf',
		name: 'Windsurf',
		folder: '.codeium/windsurf',
		skills: '.codeium/windsurf/skills'
	},
	{
		id: 'antigravity',
		name: 'Antigravity',
		folder: '.gemini/antigravity',
		skills: '.gemini/config/skills'
	},
	{ id: 'zed', name: 'Zed', folder: '.config/zed', skills: '.agents/skills' }
];

/** Records which extension version wrote the copy, because every editor on the computer shares it. */
const VERSION = '.version';

/** @param {string} file */
const read = (file) => {
	try {
		return fs.readFileSync(file);
	} catch {
		return undefined;
	}
};

/**
 * Whether version `a` is newer than `b`.
 * @param {string} a
 * @param {string} b
 */
const newer = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/**
 * Where the copy goes: the CLI's own settings folder, which outlives an update of the extension.
 * @param {Host} host
 */
function places({ home, env, windows }) {
	const settings = windows
		? path.join(env.APPDATA || home, 'staged')
		: path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'staged');
	const cli = path.join(settings, 'cli');
	const bin = windows ? path.join(settings, 'bin') : cli;
	return { cli, bin, command: path.join(bin, windows ? 'staged.cmd' : 'staged') };
}

/**
 * The `staged` a terminal would run, if any.
 * @param {Host} host
 */
function onPath({ env, windows }) {
	const names = windows ? ['staged.exe', 'staged.cmd', 'staged.bat'] : ['staged'];
	for (const folder of (env.PATH || '').split(path.delimiter).filter(Boolean))
		for (const name of names) {
			const file = path.join(folder, name);
			try {
				fs.accessSync(file, fs.constants.X_OK);
				if (fs.statSync(file).isFile()) return file;
			} catch {
				// Not here.
			}
		}
	return undefined;
}

/**
 * Whether two paths lead to the same file. Compared on disk, because Windows has short and long names for one folder.
 * @param {string} a
 * @param {string} b
 */
function isSame(a, b) {
	try {
		return fs.realpathSync.native(a) === fs.realpathSync.native(b);
	} catch {
		return false;
	}
}

/**
 * The Python and the CLI a Windows launcher runs, or nothing when it is not one `staged install-launcher` wrote.
 * @param {string} command
 */
function launcher(command) {
	const [, python, engine] = /^"(.+)" "(.+)" %\*/m.exec(String(read(command) || '')) || [];
	const plain = (/** @type {string} */ text) => text.replace(/%%/g, '%');
	return python ? { python: plain(python), engine: plain(engine) } : undefined;
}

/**
 * Whether a command runs the copy this module manages.
 * @param {string} command
 * @param {Host} host
 */
const isManaged = (command, host) =>
	isSame(
		(host.windows && launcher(command)?.engine) || command,
		path.join(places(host).cli, 'staged')
	);

/**
 * @param {string} command
 * @param {string[]} args
 * @param {Host} host
 * @returns {Promise<string>}
 */
const execute = (command, args, { env, home }) =>
	new Promise((resolve, reject) =>
		execFile(
			command,
			args,
			{ env, cwd: home, windowsHide: true, timeout: 20000 },
			(error, stdout, stderr) =>
				error ? reject(new Error(stderr.trim() || error.message)) : resolve(stdout.trim())
		)
	);

/**
 * The Python the CLI will run on.
 * @param {Host} host
 */
async function findPython(host) {
	// Elsewhere the CLI starts itself with `python3`, so no other name would do.
	const candidates = host.windows ? [['py', '-3'], ['python3'], ['python']] : [['python3']];
	for (const [command, ...args] of candidates) {
		const code = 'import sys; sys.version_info >= (3, 8) or sys.exit(1); print(sys.executable)';
		const found = await execute(command, [...args, '-c', code], host).catch(() => '');
		if (found) return found;
	}
	throw new Error('Staged needs Python 3.8 or newer. Install it, then choose Try Again.');
}

/**
 * Every file under a folder, relative to it.
 * @param {string} folder
 * @returns {string[]}
 */
const filesIn = (folder) =>
	fs
		.readdirSync(folder, { withFileTypes: true })
		.flatMap((entry) =>
			entry.isDirectory()
				? filesIn(path.join(folder, entry.name)).map((file) => path.join(entry.name, file))
				: [entry.name]
		);

/**
 * Writes a file in one step, so a CLI starting at that moment never reads half of it.
 * @param {string} file
 * @param {Buffer | string} content
 */
function replace(file, content) {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	const draft = `${file}.${process.pid}`;
	fs.writeFileSync(draft, content, { mode: path.basename(file) === 'staged' ? 0o755 : 0o644 });
	fs.renameSync(draft, file);
}

/**
 * Makes sure there is a CLI to run. Someone's own `staged` is left alone; without one, the shipped copy is put in
 * place, and brought up to date after the extension is.
 * @param {Host} host
 * @returns {Promise<Installed | undefined>} the managed copy, or nothing to run `staged` from PATH
 */
async function setUp(host) {
	const { cli, bin, command } = places(host);
	const own = onPath(host);
	if ((own && !isManaged(own, host)) || !fs.existsSync(path.join(host.bundle, 'staged')))
		return undefined;
	if (host.windows && fs.existsSync(command) && !isManaged(command, host)) {
		// Someone's own launcher, unless the CLI it runs is gone.
		const engine = launcher(command)?.engine;
		if (!engine || fs.existsSync(engine)) return { command, bin };
	}
	const python = await findPython(host);

	const changed = filesIn(host.bundle).filter((file) => {
		const now = read(path.join(cli, file));
		return !now?.equals(fs.readFileSync(path.join(host.bundle, file)));
	});
	if (changed.length && !newer(String(read(path.join(cli, VERSION)) || ''), host.version)) {
		const before = read(path.join(cli, 'SKILL.md'));
		// Skills someone has edited stay as they are.
		const outdated = AGENTS.filter(({ skills }) => {
			const skill = read(path.join(host.home, skills, 'stage', 'SKILL.md'));
			return before && skill?.equals(before);
		});
		for (const file of changed)
			replace(path.join(cli, file), fs.readFileSync(path.join(host.bundle, file)));
		replace(path.join(cli, VERSION), host.version);
		for (const { id } of outdated) await installSkills(python, id, host);
	}

	if (host.windows) {
		// It names a Python, which an upgrade may have removed.
		if (!isManaged(command, host) || !fs.existsSync(launcher(command)?.python || ''))
			await execute(python, [path.join(cli, 'staged'), 'install-launcher'], host);
	} else {
		// Terminals outside the editor find it here when this folder is on their PATH. Whatever is there already stays.
		const link = path.join(host.home, '.local', 'bin', 'staged');
		try {
			fs.mkdirSync(path.dirname(link), { recursive: true });
			fs.symlinkSync(command, link);
		} catch {
			// Taken, or not writable; the editor and its terminals do not need it.
		}
	}
	return { command, bin };
}

/**
 * Teaches an agent /stage and /unstage.
 * @param {string} python
 * @param {string} agent
 * @param {Host} host
 */
const installSkills = (python, agent, host) =>
	execute(python, [path.join(places(host).cli, 'staged'), 'install-skill', '--tool', agent], host);

/**
 * The known agents, each with whether this person seems to use it.
 * @param {string} home
 */
const agents = (home) =>
	AGENTS.map((agent) => ({ ...agent, used: fs.existsSync(path.join(home, agent.folder)) }));

module.exports = { agents, setUp };
