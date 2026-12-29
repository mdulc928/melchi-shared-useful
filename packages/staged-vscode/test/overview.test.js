const assert = require('node:assert/strict');
const { test } = require('node:test');
const { blocks, fileSummary, linkName, overview } = require('../lib/overview');

/** Blocks as short rows: `- ` for an item, `# ` for a heading. */
const rows = (text) =>
	blocks(text).map(({ kind, text }) => ({ text: '', item: '- ', heading: '# ' })[kind] + text);

test('turns a list written inline into items', () => {
	assert.deepEqual(
		rows('Review of Chart.tsx: why a formula (L165; L170); why print is here; why.'),
		['Review of Chart.tsx:', '- why a formula (L165; L170)', '- why print is here', '- why']
	);
	assert.deepEqual(
		rows(
			"Ann on data.ts: (L237) 'Feels bad. It doesn't help; it hurts...'; (L299) return minor units. Refactor it; keep behavior."
		),
		[
			'Ann on data.ts:',
			"- (L237) 'Feels bad. It doesn't help; it hurts...'",
			'- (L299) return minor units',
			'Refactor it; keep behavior.'
		]
	);
});

test('leaves prose as it was written', () => {
	for (const text of [
		'Draw the cycle red. Only while it is selected.',
		'Joins and modals differ: they should feel alike; today they do not.',
		"The side's cycle isn't reset; the median (of 3; nearest) is used.",
		'An unclosed (bracket: one; two; three'
	])
		assert.deepEqual(rows(text), [text]);
	assert.deepEqual(rows(' \n '), []);
});

test('reads Markdown lists, headings and paragraphs', () => {
	assert.deepEqual(rows('# Goal\nFix\nthe chart\n\n- one\n  more\n2. two\n\nThen stop.'), [
		'# Goal',
		'Fix the chart',
		'- one more',
		'- two',
		'Then stop.'
	]);
});

test('names links to requests and issues', () => {
	const project = 'https://git.example.com/group/app';
	assert.equal(linkName(project + '/-/merge_requests/12'), 'app !12');
	assert.equal(linkName(project + '/-/merge_requests/12#note_a1'), 'app !12 (comment)');
	assert.equal(linkName('https://github.com/acme/app/pull/4/files'), 'app #4');
	assert.equal(linkName('https://example.com/page/'), 'example.com/page');
});

test('writes text into the page without letting it add markup', () => {
	const page = overview(
		{
			session: 'fix-<b>',
			intent: {
				text: '<img src=x> `a<b` **now** see https://example.com/a?b=1&c="x.',
				refs: ['javascript:alert(1)', 'command:staged.applyAll', 'https://github.com/a/b/issues/3']
			},
			summary: ''
		},
		10
	);
	assert.match(page, /href="command:staged\.showSessions">← All Sessions <span>10</);
	assert.match(page, /&#60;img src=x&#62; <code>a&#60;b<\/code> <strong>now<\/strong>/);
	assert.match(page, /<a href="https:\/\/example\.com\/a\?b=1&#38;c="/);
	assert.deepEqual(
		[...page.matchAll(/href="([a-z]+:[^"]{0,20})/g)].map((found) => found[1].split(/[/.]/)[0]),
		['command:staged', 'command:staged', 'https:', 'https:']
	);
	assert.match(page, /<code>fix-&#60;b&#62;<\/code> <a href="command:staged\.copySessionId"/);
	assert.doesNotMatch(page, /<h2>Summary/);
	assert.match(overview(undefined, 0), /No intent or summary yet/);
});

test("shows one file's summary as text", () => {
	const page = fileSummary({ path: 'src/<a>.js', summary: 'Use `sum()`\nfor totals.\n\n- one' });
	assert.match(page, /<h2>src\/&#60;a&#62;\.js<\/h2>/);
	assert.match(page, /<p>Use <code>sum\(\)<\/code> for totals\.<\/p><ul><li>one<\/li><\/ul>/);
	assert.match(fileSummary({ path: 'a', summary: ' ' }), /No summary for this file/);
	assert.match(fileSummary(undefined), /Select a file/);
});

test('a Markdown list loses the semicolons left from its sentence', () => {
	assert.deepEqual(blocks('Review:\n- one (L1); \n- run `a;`\n- two.'), [
		{ kind: 'text', text: 'Review:' },
		{ kind: 'item', text: 'one (L1)' },
		{ kind: 'item', text: 'run `a;`' },
		{ kind: 'item', text: 'two.' }
	]);
});
