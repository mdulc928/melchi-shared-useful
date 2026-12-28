const assert = require('node:assert/strict');
const { test } = require('node:test');
const { isHidden, setHidden } = require('../lib/hidden');

test('the nearest choice decides whether a file is hidden', () => {
	const marks = { '': true, 'src/': false, 'src/lib/': true, 'src/lib/a.js': false };
	const hidden = (file) => isHidden(marks, file);
	assert.deepEqual(
		[
			'top.js',
			'src/b.js',
			'src/lib/b.js',
			'src/lib/deep/c.js',
			'src/lib/a.js',
			'src/library.js'
		].map(hidden),
		[true, false, true, true, false, false]
	);
	assert.equal(isHidden({}, 'constructor'), false);
});

test('choosing for a folder or session replaces the choices inside it', () => {
	let marks = setHidden({}, 'src/a.js', true);
	marks = setHidden(marks, 'srcs/b.js', true);
	assert.deepEqual(setHidden(marks, 'src/', true), { 'src/': true, 'srcs/b.js': true });
	assert.deepEqual(setHidden(marks, 'src/', false), { 'srcs/b.js': true });
	assert.deepEqual(setHidden(marks, '', true), { '': true });
	marks = setHidden({ '': true }, 'src/a.js', false);
	assert.deepEqual(marks, { '': true, 'src/a.js': false });
	assert.deepEqual(setHidden(marks, 'src/a.js', true), { '': true }); // back to what the session says
});
