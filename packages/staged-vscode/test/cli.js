/** The staged CLI the tests run against: `STAGED_CLI`, else `staged` on PATH. */
const CLI = process.env.STAGED_CLI || 'staged';

module.exports = { CLI };
