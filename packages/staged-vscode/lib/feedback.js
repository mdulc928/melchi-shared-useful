// The states of a comment: open, addressing (being worked on, or partly handled) and resolved.

/** @typedef {import('./model').Feedback} Feedback */
/** @typedef {{contextValue: string, icon: string, color?: string, label?: string}} Shown */

/**
 * How each status looks. The menus in package.json match `contextValue` to offer the step to the next status.
 * @type {Record<Feedback['status'], Shown>}
 */
const STATUSES = {
	open: { contextValue: 'feedbackOpen', icon: 'comment' },
	addressing: {
		contextValue: 'feedbackAddressing',
		icon: 'tools',
		color: 'charts.yellow',
		label: 'addressing'
	},
	resolved: {
		contextValue: 'feedbackResolved',
		icon: 'pass',
		color: 'testing.iconPassed',
		label: 'resolved'
	}
};

/**
 * The comments that still need something done.
 * @template {{status: Feedback['status']}} T
 * @param {T[]} comments
 */
const unresolved = (comments) => comments.filter((comment) => comment.status !== 'resolved');

module.exports = { STATUSES, unresolved };
