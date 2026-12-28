// Copies the pinned staged CLI into cli/, which is what the extension ships and sets up for people without one.
const fs = require('node:fs');
const path = require('node:path');

const from = path.dirname(require.resolve('@melchi/staged/package.json'));
const to = path.join(__dirname, '..', 'cli');
fs.rmSync(to, { recursive: true, force: true });
for (const name of ['staged', 'SKILL.md', 'UNSTAGE.md', 'LICENSE', 'completions'])
	fs.cpSync(path.join(from, name), path.join(to, name), { recursive: true });
