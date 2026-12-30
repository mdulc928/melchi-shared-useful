// The views in the Staged sidebar: the list of sessions, and one session's files and feedback.
const path = require('node:path');
const vscode = require('vscode');
const { STATUSES, unresolved } = require('./feedback');
const { folderTree, sessionName } = require('./lines');

/** @typedef {import('./model').Model} Model */
/** @typedef {import('./model').ProposedFile} ProposedFile */
/** @typedef {import('./model').Feedback} Feedback */
/** @typedef {import('./model').SessionRow} SessionRow */
/** @typedef {{group: string, files: ProposedFile[]}} StatusGroup */
/** @typedef {import('./lines').Folder<ProposedFile>} Folder */
/** @typedef {{done: SessionRow[]}} DoneGroup */
/** @typedef {{commentsOn: string, comments: Feedback[]}} FeedbackGroup */

/** Theme colour and icon per status, as in the CLI's own output. */
const STATUS = /** @type {Record<string, {icon: string, color: string}>} */ ({
	'NEW FILE': { icon: 'diff-added', color: 'gitDecoration.addedResourceForeground' },
	MODIFIED: { icon: 'diff-modified', color: 'gitDecoration.modifiedResourceForeground' },
	RENAMED: { icon: 'diff-renamed', color: 'gitDecoration.renamedResourceForeground' },
	RELOCATED: { icon: 'diff-renamed', color: 'gitDecoration.renamedResourceForeground' },
	DELETED: { icon: 'diff-removed', color: 'gitDecoration.deletedResourceForeground' },
	MISSING: { icon: 'warning', color: 'list.warningForeground' },
	APPLIED: { icon: 'pass-filled', color: 'testing.iconPassed' }
});

/**
 * `NEW FILE` as `New file`.
 * @param {string} status
 */
const sentence = (status) => status[0] + status.slice(1).toLowerCase();

/**
 * @param {Feedback} comment
 */
const lineRange = (comment) =>
	comment.current_start === comment.current_end
		? `L${comment.current_start}`
		: `L${comment.current_start}–${comment.current_end}`;

/**
 * This worktree's sessions by intent: open ones first, finished ones in a group of their own.
 * @implements {vscode.TreeDataProvider<SessionRow | DoneGroup>}
 */
class SessionsTree {
	/** @param {Model} model */
	constructor(model) {
		this.model = model;
		this.onDidChangeTreeData = /** @type {vscode.Event<any>} */ (model.onDidChange);
	}

	/** @param {SessionRow | DoneGroup} [element] */
	getChildren(element) {
		if (!element) {
			const done = this.model.sessions.filter((row) => row.done_at !== null);
			return [
				...this.model.sessions.filter((row) => row.done_at === null),
				...(done.length ? [{ done }] : [])
			];
		}
		return 'done' in element ? element.done : [];
	}

	/** @param {SessionRow | DoneGroup} element */
	getTreeItem(element) {
		if ('done' in element) {
			const item = new vscode.TreeItem('Done', vscode.TreeItemCollapsibleState.Collapsed);
			item.id = 'done';
			item.description = String(element.done.length);
			return item;
		}
		const {
			session,
			changes,
			open_comments: open,
			branch,
			reverse,
			done_at: done,
			intent,
			summary
		} = element;
		const current = session === this.model.session?.session;
		const item = new vscode.TreeItem(sessionName(element));
		item.id = 'session:' + session;
		item.description = [
			`${changes} file${changes === 1 ? '' : 's'}`,
			open && `● ${open}`,
			reverse && 'reversed'
		]
			.filter(Boolean)
			.join('  ');
		item.tooltip = [
			intent.text || summary,
			`Session ${session}`,
			branch && `Branch ${branch}`,
			element.since && `Changes since ${element.since.ref}`,
			done && `Done ${new Date(done * 1000).toLocaleString()}`
		]
			.filter(Boolean)
			.join('\n\n');
		item.iconPath =
			done !== null
				? new vscode.ThemeIcon('pass-filled', new vscode.ThemeColor('testing.iconPassed'))
				: new vscode.ThemeIcon(
						current ? 'circle-filled' : 'circle-outline',
						current ? new vscode.ThemeColor('charts.blue') : undefined
					);
		item.contextValue = done !== null ? 'sessionDone' : 'sessionOpen';
		item.command = { command: 'staged.openSession', title: 'Open Session', arguments: [element] };
		return item;
	}
}

/**
 * Proposed files, grouped by status in the order the CLI lists them or as a folder tree.
 * @implements {vscode.TreeDataProvider<StatusGroup | Folder | ProposedFile>}
 */
class FilesTree {
	/** @param {Model} model */
	constructor(model) {
		this.model = model;
		this.onDidChangeTreeData = /** @type {vscode.Event<any>} */ (model.onDidChange);
	}

	/** @param {StatusGroup | Folder | ProposedFile} [element] */
	getChildren(element) {
		if (element) {
			if ('files' in element) return element.files;
			return 'folder' in element ? element.children : [];
		}
		const files = this.model.session?.files || [];
		/** @type {StatusGroup[]} */
		const groups = [];
		for (const file of files) {
			const group = groups.find((item) => item.group === file.status);
			if (group) group.files.push(file);
			else groups.push({ group: file.status, files: [file] });
		}
		return this.model.tree ? folderTree(files) : groups;
	}

	/**
	 * Counts for one file or everything in a folder or group: added and removed lines, and unresolved comments.
	 * @param {ProposedFile[]} files
	 */
	counts(files) {
		const paths = new Set(files.map((file) => file.path));
		const added = files.reduce((sum, file) => sum + file.added, 0);
		const removed = files.reduce((sum, file) => sum + file.removed, 0);
		const open = unresolved(this.model.session?.comments || []).filter((c) =>
			paths.has(c.file)
		).length;
		return { open, shown: [added && `+${added}`, removed && `−${removed}`, open && `● ${open}`] };
	}

	/** @param {StatusGroup | Folder | ProposedFile} element */
	getTreeItem(element) {
		if ('files' in element || 'folder' in element) {
			const [label, id, files] =
				'files' in element
					? [sentence(element.group), 'group:' + element.group, element.files]
					: [element.label, 'folder:' + element.folder, element.covers];
			const item = new vscode.TreeItem(label, vscode.TreeItemCollapsibleState.Expanded);
			item.id = id;
			item.description = [files.length, ...this.counts(files).shown].filter(Boolean).join('  ');
			if ('folder' in element) item.iconPath = vscode.ThemeIcon.Folder;
			const hidden = files.every((file) => this.model.hidden(file.path));
			item.contextValue = `${'folder' in element ? 'folder' : 'group'}.${hidden ? 'hidden' : 'shown'}`;
			return item;
		}
		const { path: file, status, summary, original } = element;
		const { open, shown } = this.counts([element]);
		const folder = path.posix.dirname(file);
		const item = new vscode.TreeItem(path.posix.basename(file));
		item.id = 'file:' + file;
		item.description = [...shown, !this.model.tree && folder !== '.' && folder]
			.filter(Boolean)
			.join('  ');
		item.tooltip = [
			`${original === file ? file : `${original} → ${file}`} (${status.toLowerCase()})`,
			this.model.hidden(file) && 'Annotations hidden',
			summary
		]
			.filter(Boolean)
			.join('\n\n');
		item.iconPath = new vscode.ThemeIcon(
			STATUS[status]?.icon || 'file',
			new vscode.ThemeColor(STATUS[status]?.color || 'foreground')
		);
		item.contextValue = [
			'file',
			element.staged && 'staged',
			status !== 'APPLIED' && 'pending',
			open && 'commented',
			this.model.hidden(file) ? 'hidden' : 'shown'
		]
			.filter(Boolean)
			.join('.');
		item.command = { command: 'staged.openDiff', title: 'Open Diff', arguments: [element] };
		return item;
	}
}

/**
 * Feedback grouped by file.
 * @implements {vscode.TreeDataProvider<FeedbackGroup | Feedback>}
 */
class FeedbackTree {
	/** @param {Model} model */
	constructor(model) {
		this.model = model;
		this.onDidChangeTreeData = /** @type {vscode.Event<any>} */ (model.onDidChange);
	}

	/** @param {FeedbackGroup | Feedback} [element] */
	getChildren(element) {
		if (element) return 'comments' in element ? element.comments : [];
		/** @type {Map<string, Feedback[]>} */
		const files = new Map();
		for (const comment of this.model.session?.comments || []) {
			files.set(comment.file, [...(files.get(comment.file) || []), comment]);
		}
		return [...files]
			.sort(([a], [b]) => a.localeCompare(b))
			.map(([commentsOn, comments]) => ({
				commentsOn,
				comments: comments.sort((a, b) => a.current_start - b.current_start)
			}));
	}

	/** @param {FeedbackGroup | Feedback} element */
	getTreeItem(element) {
		if ('comments' in element) {
			const item = new vscode.TreeItem(
				element.commentsOn,
				vscode.TreeItemCollapsibleState.Expanded
			);
			item.id = 'feedback:' + element.commentsOn;
			if (!this.model.file(element.commentsOn)) item.description = 'not staged';
			return item;
		}
		const status = STATUSES[element.status];
		const item = new vscode.TreeItem(element.comment.split('\n')[0]);
		item.id = element.id;
		item.description = [
			element.id,
			lineRange(element),
			element.status === 'addressing' && status.label,
			element.outdated && 'outdated'
		]
			.filter(Boolean)
			.join(' · ');
		item.tooltip = element.comment;
		item.iconPath = new vscode.ThemeIcon(
			status.icon,
			status.color ? new vscode.ThemeColor(status.color) : undefined
		);
		item.contextValue = status.contextValue;
		item.command = {
			command: 'staged.comment.reveal',
			title: 'Go to Feedback',
			arguments: [element]
		};
		return item;
	}
}

module.exports = { SessionsTree, FilesTree, FeedbackTree, lineRange };
