// The staged CLI the tests run against.
const fs = require('node:fs');
const path = require('node:path');

// npm puts this workspace's own bins first on PATH, and packages/staged there has no `serve`.
const installed = (process.env.PATH || '')
	.split(path.delimiter)
	.filter((folder) => !folder.includes('node_modules'))
	.map((folder) => path.join(folder, 'staged'))
	.find((file) => fs.existsSync(file));

/** `STAGED_CLI`, else the `staged` installed on PATH. */
const CLI = process.env.STAGED_CLI || installed || 'staged';

module.exports = { CLI };
