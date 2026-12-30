const assert = require('node:assert/strict');
const { test } = require('node:test');
const { STATUSES, unresolved } = require('../lib/feedback');
const { menus, commands } = require('../package.json').contributes;

/** The status each command of the cycle sets. */
const SETS = {
	'staged.comment.address': 'addressing',
	'staged.comment.resolve': 'resolved',
	'staged.comment.reopen': 'open'
};

test('one button steps a comment from open to addressing to resolved and back', () => {
	for (const [menu, key, groups] of [
		['view/item/context', 'viewItem', ['inline@2', '1@2']],
		['comments/comment/title', 'comment', ['inline@3']]
	]) {
		const steps = menus[menu].filter((item) => item.command in SETS);
		assert.equal(steps.length, groups.length * Object.keys(STATUSES).length);
		for (const group of groups) {
			const next = (status) => {
				const shown = steps.filter(
					(item) =>
						item.group === group &&
						item.when.endsWith(` ${key} == ${STATUSES[status].contextValue}`)
				);
				assert.equal(shown.length, 1, `${menu} ${group} ${status}`);
				return SETS[shown[0].command];
			};
			assert.deepEqual(['open', 'addressing', 'resolved'].map(next), [
				'addressing',
				'resolved',
				'open'
			]);
		}
	}
});

test('each step and each status has its own icon', () => {
	const icons = commands.filter((item) => item.command in SETS).map((item) => item.icon);
	assert.equal(new Set(icons).size, 3);
	assert.equal(new Set(Object.values(STATUSES).map((status) => status.icon)).size, 3);
});

test('comments being addressed still count', () => {
	const comments = ['open', 'addressing', 'resolved'].map((status) => ({ status }));
	assert.deepEqual(
		unresolved(comments).map((comment) => comment.status),
		['open', 'addressing']
	);
	assert.deepEqual(unresolved([]), []);
});
