import { createReviewState } from './review-state.js';

// @doppel:begin block=change-flag req=R15,R46 design=codegeist-phase-advisor/auto-advice

export const flagMessage = (count) =>
  `${count} open risk${count === 1 ? '' : 's'}, see the Phase Advisor panel`;

const issueKeyOf = (req) => {
  const k = req?.context?.extension?.issue?.key ?? req?.payload?.issueKey;
  return typeof k === 'string' && k.trim() ? k.trim() : null;
};

/**
 * Resolver behind the issue-view background script. Reads and writes Forge storage only:
 * it never writes to Jira, so it neither comments nor blocks a transition.
 */
export function createChangeFlagResolvers({ reviewState = createReviewState() } = {}) {
  return {
    // @doppel:req R46 -- a recorded transition without a flagged marker and with open risks shows one flag and sets the marker; no open risk, no flag
    async checkFlag(req) {
      const issue = issueKeyOf(req);
      if (!issue) return { show: false, reason: 'no-issue' };
      const transition = await reviewState.getTransition(issue);
      const id = transition?.transitionKey;
      if (typeof id !== 'string' || !id) return { show: false, reason: 'no-transition' };
      // @doppel:req R46 -- at most once per issue and transition
      if (await reviewState.getFlagged(issue, id)) return { show: false, reason: 'already-flagged' };
      const count = await reviewState.openRiskCount(issue);
      if (!(count > 0)) return { show: false, reason: 'no-open-risk' };
      await reviewState.setFlagged(issue, id, { issueKey: issue, transition: id, shownAt: Date.now(), openCount: count });
      return { show: true, count, message: flagMessage(count) };
    },
  };
}

// @doppel:end block=change-flag
