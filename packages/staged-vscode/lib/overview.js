// The sidebar's pages of text. Session: the way back to all sessions, the session's ID, what was asked and what the
// proposal does. File Summary: what changes in one file.

/** @typedef {{kind: 'text' | 'item' | 'heading', text: string}} Block one paragraph, list item or heading */

const CLOSES = /** @type {Record<string, string>} */ ({ '(': ')', '[': ']', '{': '}' });

/**
 * Cuts text at the places a pattern matches outside brackets, quotes and code.
 * @param {string} text
 * @param {RegExp} pattern sticky
 */
function cut(text, pattern) {
	const parts = [];
	/** @type {string[]} */
	const open = [];
	let from = 0;
	for (let at = 0; at < text.length; at += 1) {
		const char = text[at];
		const [before, after] = [text[at - 1] || ' ', text[at + 1] || ' '];
		pattern.lastIndex = at;
		const found = open.length ? null : pattern.exec(text);
		if (found) {
			parts.push(text.slice(from, at));
			from = at + found[0].length;
			at = from - 1;
		} else if (char === open[open.length - 1]) {
			// An apostrophe inside a word does not end a quote.
			if (char !== "'" || !/\w/.test(after)) open.pop();
		} else if (open[open.length - 1] !== '`') {
			if (CLOSES[char]) open.push(CLOSES[char]);
			else if (char === '`' || (/["']/.test(char) && /[\s([]/.test(before))) open.push(char);
		}
	}
	// Something never closed, so what looked nested may not be.
	return open.length ? [text] : [...parts, text.slice(from)];
}

/**
 * A paragraph as blocks. "Topic: one; two; three." is a list written inline, so it becomes one.
 * @param {string} text
 * @returns {Block[]}
 */
function inlineList(text) {
	/** @type {Block[]} */
	const blocks = [];
	for (const sentence of cut(text, /(?<=[.!?]['")\]]?)\s+(?=[A-Z])/y)) {
		const parts = cut(sentence, /;\s+/y).map((part) => part.trim());
		const [lead, ...rest] = cut(parts[0], /:\s+/y);
		const items = [parts[0].slice(lead.length + 1).trim(), ...parts.slice(1)];
		const marked = items.every((item) => /^\(\w+\)\s/.test(item));
		const last = blocks[blocks.length - 1];
		if (rest.length && (items.length > 2 || (items.length === 2 && marked))) {
			blocks.push({ kind: 'text', text: lead + ':' });
			for (const item of items)
				blocks.push({ kind: 'item', text: item.replace(/^and\s+|(?<!\.)\.$/g, '') });
		} else if (last?.kind === 'text' && !last.text.endsWith(':')) last.text += ' ' + sentence;
		else blocks.push({ kind: 'text', text: sentence });
	}
	return blocks;
}

/**
 * Text as paragraphs, list items and headings: those written as Markdown, and lists written inline.
 * @param {string} text
 * @returns {Block[]}
 */
function blocks(text) {
	/** @type {Block[]} */
	const found = [];
	let joined = false;
	for (const line of text.split(/\r?\n/)) {
		const heading = /^\s*#{1,6}\s+(.+)/.exec(line);
		const item = /^\s*(?:[-*•]|\d+[.)])\s+(.+)/.exec(line);
		const last = found[found.length - 1];
		if (!line.trim()) joined = false;
		else if (heading) {
			found.push({ kind: 'heading', text: heading[1].trim() });
			joined = false;
		} else if (item) {
			// A `;` that separated the items when they were one sentence says nothing in a list.
			found.push({ kind: 'item', text: item[1].trim().replace(/\s*;$/, '') });
			joined = true;
		} else if (joined && last) last.text += ' ' + line.trim();
		else {
			found.push({ kind: 'text', text: line.trim() });
			joined = true;
		}
	}
	return found.flatMap((block) => (block.kind === 'text' ? inlineList(block.text) : [block]));
}

/** @param {string} text */
const escaped = (text) =>
	text.replace(/[&<>"']/g, (char) => `&#${/** @type {number} */ (char.codePointAt(0))};`);

/**
 * What to call a link: `project !12` or `project #12` for a merge request, pull request or issue, else its address.
 * @param {string} url
 */
function linkName(url) {
	const known =
		/^https?:\/\/[^/]+\/(?:[^?#]*\/)?(?!-\/)([^/?#]+)\/(?:-\/)?(merge_requests|pull|issues|work_items)\/(\d+)[^#]*(#.+)?$/.exec(
			url
		);
	if (!known) return url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
	const [, project, kind, number, comment] = known;
	return `${project} ${kind === 'merge_requests' ? '!' : '#'}${number}${comment ? ' (comment)' : ''}`;
}

/** @param {string} url */
const link = (url) =>
	`<a href="${escaped(url)}" title="${escaped(url)}">${escaped(linkName(url))}</a>`;

/**
 * One block's text as HTML, with its code, bold text and links.
 * @param {string} text
 */
const inline = (text) =>
	text
		.split(/(`[^`]+`|\*\*[^*]+\*\*|https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])/)
		.map((part, index) => {
			if (index % 2 === 0) return escaped(part);
			if (part[0] === '`') return `<code>${escaped(part.slice(1, -1))}</code>`;
			return part[0] === '*' ? `<strong>${escaped(part.slice(2, -2))}</strong>` : link(part);
		})
		.join('');

/** @param {string} text */
function html(text) {
	const rows = blocks(text);
	return rows
		.map(({ kind, text: content }, index) => {
			if (kind === 'heading') return `<h3>${inline(content)}</h3>`;
			if (kind === 'text') return `<p>${inline(content)}</p>`;
			const first = rows[index - 1]?.kind !== 'item' ? '<ul>' : '';
			return `${first}<li>${inline(content)}</li>${rows[index + 1]?.kind !== 'item' ? '</ul>' : ''}`;
		})
		.join('');
}

const STYLE = `
body { padding: 6px 12px 10px 18px; font: var(--vscode-font-size)/1.45 var(--vscode-font-family); color: var(--vscode-sideBar-foreground, var(--vscode-foreground)); overflow-wrap: anywhere; }
a { color: var(--vscode-textLink-foreground); text-decoration: none; }
a:hover { text-decoration: underline; }
a:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
.back { display: inline-block; margin-bottom: 4px; }
.id { margin-bottom: 0; }
.back span, .id, h2 { color: var(--vscode-descriptionForeground); }
h2 { margin: 10px 0 3px; font-size: 0.85em; font-weight: 600; }
h3 { margin: 8px 0 3px; font-size: 1em; font-weight: 600; }
p { margin: 0 0 6px; }
ul { margin: 0 0 6px; padding-left: 16px; }
li { margin-bottom: 4px; }
li::marker { color: var(--vscode-descriptionForeground); }
code { font: 0.92em var(--vscode-editor-font-family); color: var(--vscode-textPreformat-foreground); background: var(--vscode-textPreformat-background); border-radius: 3px; padding: 0 3px; }
`;

/**
 * A panel as a page. It has no scripts: its buttons are command links.
 * @param {string} body
 */
const page = (body) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>`;

/**
 * The Session panel.
 * @param {{session: string, intent: {text: string, refs: string[]}, summary: string} | undefined} session
 * @param {number} count how many sessions there are
 */
function overview(session, count) {
	const refs = session?.intent.refs || [];
	const sections = [
		['Intent', html(session?.intent.text || '')],
		[
			'References',
			refs.length && `<ul>${refs.map((ref) => `<li>${inline(ref)}</li>`).join('')}</ul>`
		],
		['Summary', html(session?.summary || '')]
	].filter(([, body]) => body);
	const id =
		session &&
		`<p class="id">ID <code>${escaped(session.session)}</code> <a href="command:staged.copySessionId" title="Copy Session ID">Copy</a></p>`;
	return page(
		[
			`<a class="back" href="command:staged.showSessions">← All Sessions <span>${count}</span></a>`,
			id,
			...sections.map(([title, body]) => `<h2>${title}</h2>${body}`),
			!sections.length && '<p>No intent or summary yet.</p>'
		]
			.filter(Boolean)
			.join('\n')
	);
}

/**
 * The File Summary panel.
 * @param {{path: string, summary: string} | undefined} file
 */
function fileSummary(file) {
	if (!file) return page('<p>Select a file to read what changes in it.</p>');
	return page(
		`<h2>${escaped(file.path)}</h2>\n${html(file.summary) || '<p>No summary for this file.</p>'}`
	);
}

module.exports = { blocks, fileSummary, linkName, overview };
