// Which files have their annotations turned off: a choice for a file, a folder or the whole session.

/** @typedef {Record<string, boolean>} Marks choices by file path, by folder ending in `/`, or by `''` for the session */

/**
 * Whether a file or folder is hidden: its own choice, else that of the nearest folder above it, else the session's.
 * @param {Marks} marks
 * @param {string} key
 */
function isHidden(marks, key) {
	for (;;) {
		if (Object.hasOwn(marks, key)) return marks[key];
		if (!key) return false;
		key = key.slice(0, key.lastIndexOf('/', key.length - 2) + 1);
	}
}

/**
 * Hides or shows a file, folder or session. A folder's or session's choice replaces the ones made inside it.
 * @param {Marks} marks
 * @param {string} key
 * @param {boolean} hidden
 * @returns {Marks}
 */
function setHidden(marks, key, hidden) {
	const covers = !key || key.endsWith('/');
	const next = Object.fromEntries(
		Object.entries(marks).filter(([other]) => (covers ? !other.startsWith(key) : other !== key))
	);
	if (isHidden(next, key) !== hidden) next[key] = hidden;
	return next;
}

module.exports = { isHidden, setHidden };
