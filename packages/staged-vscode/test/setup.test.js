// Sets up the CLI in cli/ (see scripts/bundle.js) for a made-up home folder, and runs it.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { Client } = require('../lib/client');
const { agents, setUp } = require('../lib/setup');

const windows = process.platform === 'win32';
const bundle = path.join(__dirname, '..', 'cli');

/** A home folder, and a PATH without any `staged`. */
function computer(t) {
	const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'staged-setup-')));
	t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
	const names = ['staged', 'staged.cmd', 'staged.exe', 'staged.bat'];
	const folders = (process.env.PATH || '')
		.split(path.delimiter)
		.filter((folder) => !names.some((name) => fs.existsSync(path.join(folder, name))));
	const env = {
		...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^path$/i.test(key))),
		PATH: folders.join(path.delimiter),
		HOME: home,
		USERPROFILE: home,
		APPDATA: path.join(home, 'roaming'),
		LOCALAPPDATA: path.join(home, 'local'),
		XDG_CONFIG_HOME: path.join(home, 'config'),
		XDG_DATA_HOME: path.join(home, 'data')
	};
	delete env.STAGED_ROOT;
	return { bundle, version: '1.10.0', home, env, windows };
}
const settings = (host) => path.join(host.home, windows ? 'roaming' : 'config', 'staged');
const write = (file, text, mode = 0o755) => {
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, text, { mode });
};

test('sets up a working CLI on a computer without one', async (t) => {
	const host = computer(t);
	const installed = await setUp(host);
	assert.ok(installed.command.startsWith(settings(host)));
	const help = execFileSync(windows ? `"${installed.command}"` : installed.command, ['--help'], {
		env: host.env,
		cwd: host.home,
		shell: windows,
		encoding: 'utf8'
	});
	assert.match(help, /staged/);
	if (!windows) {
		const link = path.join(host.home, '.local/bin/staged');
		assert.equal(fs.realpathSync(link), fs.realpathSync(installed.command));
		// The link puts it on PATH; it is still the managed copy.
		host.env.PATH = path.dirname(link) + path.delimiter + host.env.PATH;
	}
	assert.deepEqual(await setUp(host), installed);

	const kept = process.env;
	process.env = host.env;
	t.after(() => (process.env = kept));
	execFileSync('git', ['init', '-q', 'repo'], { cwd: host.home });
	const client = new Client({
		command: installed.command,
		cwd: path.join(host.home, 'repo'),
		log: () => {},
		onChanged: () => {}
	});
	assert.deepEqual((await client.request('sessions')).sessions, []); // checks the protocol first
	const closed = new Promise((resolve) => client.process.once('close', resolve));
	client.dispose();
	await closed;
});

test('leaves the staged someone already has alone', async (t) => {
	const host = computer(t);
	const own = path.join(host.home, 'own', windows ? 'staged.cmd' : 'staged');
	write(own, 'mine');
	host.env.PATH = path.dirname(own) + path.delimiter + host.env.PATH;
	assert.equal(await setUp(host), undefined);
	assert.ok(!fs.existsSync(settings(host)));
	assert.ok(!fs.existsSync(path.join(host.home, '.local')));
});

test('never replaces a staged that is not on PATH', async (t) => {
	const host = computer(t);
	const other = windows
		? path.join(settings(host), 'bin', 'staged.cmd')
		: path.join(host.home, '.local/bin/staged');
	write(other, 'someone else’s');
	const installed = await setUp(host);
	assert.equal(fs.readFileSync(other, 'utf8'), 'someone else’s');
	assert.equal(installed.command === other, windows);
});

test('updates its copy and unedited skills, and never goes back a version', async (t) => {
	const host = computer(t);
	const old = path.join(host.home, 'old-bundle');
	fs.cpSync(bundle, old, { recursive: true });
	fs.appendFileSync(path.join(old, 'SKILL.md'), 'old\n');
	fs.appendFileSync(path.join(old, 'staged'), '# old\n');
	await setUp({ ...host, bundle: old, version: '1.9.0' });
	const skill = (folder) => path.join(host.home, folder, 'skills/stage/SKILL.md');
	const cli = (name) => fs.readFileSync(path.join(settings(host), 'cli', name), 'utf8');
	const shipped = (name) => fs.readFileSync(path.join(bundle, name), 'utf8');
	write(skill('.claude'), cli('SKILL.md'));
	write(skill('.cursor'), cli('SKILL.md') + 'edited\n');

	await setUp(host);
	assert.equal(cli('staged'), shipped('staged'));
	assert.equal(fs.readFileSync(skill('.claude'), 'utf8'), shipped('SKILL.md'));
	assert.match(fs.readFileSync(skill('.cursor'), 'utf8'), /edited\n$/);
	assert.ok(!fs.existsSync(path.join(host.home, '.agents')));

	await setUp({ ...host, bundle: old, version: '1.9.0' }); // another editor with an older extension
	assert.equal(cli('staged'), shipped('staged'));
});

test('knows its own Windows launcher by another spelling of its folder', async (t) => {
	const host = { ...computer(t), windows: true };
	const other = path.join(host.home, 'other-name');
	fs.symlinkSync(path.join(host.home, 'roaming'), other, 'junction');
	const cli = path.join(host.home, 'roaming/staged/cli/staged');
	write(cli, 'old');
	const launcher = path.join(host.home, 'roaming/staged/bin/staged.cmd');
	const engine = path.join(other, 'staged', 'cli', 'staged');
	write(launcher, `@echo off\r\n"${process.execPath}" "${engine}" %*\r\n`);
	await setUp(host);
	assert.equal(fs.readFileSync(cli, 'utf8'), fs.readFileSync(path.join(bundle, 'staged'), 'utf8'));
	assert.ok(fs.readFileSync(launcher, 'utf8').includes(engine));
});

test('says what is missing without Python', async (t) => {
	const host = computer(t);
	host.env.PATH = path.join(host.home, 'empty');
	await assert.rejects(setUp(host), /Python 3\.8 or newer/);
	assert.ok(!fs.existsSync(settings(host)));
});

test('finds the agents in use', (t) => {
	const { home } = computer(t);
	fs.mkdirSync(path.join(home, '.cursor'));
	assert.deepEqual(
		agents(home)
			.filter((agent) => agent.used)
			.map((agent) => agent.id),
		['cursor']
	);
});
