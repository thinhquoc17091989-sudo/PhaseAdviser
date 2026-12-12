// @doppel:begin block=settings-page req=R43 design=codegeist-phase-advisor/evidence
// No imports: the settings page (browser) and the agent action both use it.

const arr = (v) => (Array.isArray(v) ? v : []);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const dateOf = (at) => (typeof at === 'string' && at.length >= 10 ? at.slice(0, 10) : null);

// @doppel:req R43 -- the check in plain lines: one card per source, its state and what was found
/**
 * Cards for the settings page: { id, title, state: 'connected'|'missing'|'error', lines, links, via }.
 * `via` says where each piece comes from: [{ from: 'Confluence'|'Jira'|'Repository'|'Teamwork Graph', what, on }].
 */
export function describeSources(s = {}) {
  const cards = [];
  const a = s.architecture ?? {};
  cards.push({
    id: 'architecture',
    title: 'Architecture',
    state: a.error ? 'error' : a.connected ? 'connected' : 'missing',
    lines: a.error ? [`Confluence: ${a.error}`]
      : a.connected ? [
        `Confluence page "${a.title ?? 'architecture'}"${a.version != null ? `, version ${a.version}` : ''}.`,
        `${plural(a.views ?? 0, 'view', 'views')}, ${plural(a.parts ?? 0, 'part', 'parts')}, ${plural(a.requirements ?? 0, 'requirement', 'requirements')}${a.behaviourViews ? `, ${plural(a.behaviourViews, 'part', 'parts')} with an inside view` : ''}.`,
        a.approved?.commit
          ? `Approved${a.approved.by ? ` by ${a.approved.by}` : ''}${dateOf(a.approved.at) ? ` on ${dateOf(a.approved.at)}` : ''} at commit ${a.approved.commit.slice(0, 7)}.`
          : 'No approval recorded on the page.',
      ]
        : [a.note ?? 'No architecture found for this project.'],
    links: a.link ? [{ label: 'Open the architecture', href: a.link }] : [],
    via: [{ from: 'Confluence', what: 'the approved architecture page, published by Doppelgeist after each approval', on: a.connected === true }],
  });
  const l = s.lessons ?? {};
  const where = Array.isArray(l.spaces) ? `spaces ${l.spaces.join(', ')}` : 'all spaces';
  cards.push({
    id: 'lessons',
    title: 'Lessons learnt',
    state: l.error ? 'error' : (l.pages ?? 0) + (l.issues ?? 0) > 0 ? 'connected' : 'missing',
    lines: l.error ? [`Confluence: ${l.error}`] : [
      `${plural(l.pages ?? 0, 'page', 'pages')} in ${where} labelled ${arr(l.labels).join(', ')}.`,
      ...(l.examples?.length ? [`For example: ${l.examples.join('; ')}.`] : []),
      ...(l.issues !== undefined ? [`${plural(l.issues, 'resolved issue', 'resolved issues')} in this project with those labels.`] : []),
      ...(l.issuesError ? [`Jira: ${l.issuesError}`] : []),
      ...((l.pages ?? 0) + (l.issues ?? 0) === 0 ? ['Nothing recorded yet: the expert will say no lesson is recorded.'] : []),
    ],
    links: [],
    via: [
      { from: 'Confluence', what: 'pages with the lesson labels', on: !l.error },
      { from: 'Jira', what: 'resolved issues with the lesson labels', on: l.issues !== undefined },
    ],
  });
  const c = s.code ?? {};
  const tw = s.teamworkGraph ?? { connected: false, what: 'commit dates and who changed a part: not connected yet' };
  cards.push({
    id: 'code',
    title: 'Code',
    state: c.connected ? 'connected' : 'missing',
    lines: [
      c.repoUrl ? `Repository ${c.repoUrl}${c.repoFrom === 'architecture' ? ', named by the architecture (set one here to use another)' : ''}.` : 'No repository set.',
      `${plural(c.files ?? 0, 'file', 'files')} mapped to ${plural(c.partsWithCode ?? 0, 'part', 'parts')} in the architecture.`,
      ...(c.issuesWithCode !== undefined ? [`${plural(c.issuesWithCode, 'issue', 'issues')} of this project with linked commits or pull requests in Jira.`] : []),
      ...(c.issuesWithCodeError ? [`Jira development information: ${c.issuesWithCodeError}`] : []),
      ...(c.note ? [c.note] : []),
    ],
    links: [
      ...(c.commitLink ? [{ label: `Approved commit ${String(c.commit).slice(0, 7)}`, href: c.commitLink }] : []),
      ...(c.example?.link ? [{ label: c.example.file, href: c.example.link }] : []),
    ],
    via: [
      { from: 'Confluence', what: 'which files belong to which part, from the architecture', on: (c.files ?? 0) > 0 },
      { from: 'Repository', what: 'the files themselves, opened at the approved commit', on: Boolean(c.repoUrl) },
      { from: 'Jira', what: 'commits, pull requests and builds linked to each issue (development information)', on: c.issuesWithCode !== undefined },
      { from: 'Teamwork Graph', what: tw.what, on: tw.connected === true },
    ],
  });
  const k = s.knowledge ?? {};
  cards.push({
    id: 'knowledge',
    title: 'Other knowledge',
    state: 'connected',
    lines: [Array.isArray(k.spaces) ? `Confluence spaces ${k.spaces.join(', ')}.` : 'All Confluence spaces the person asking can see.'],
    links: [],
    via: [{ from: 'Confluence', what: 'search of design notes and standards pages', on: true }],
  });
  return cards;
}

// @doppel:req R43 -- one line for the panel: which sources the expert uses and where they come from (the settings, not a live check)
/**
 * `knowledge` is the stored settings ({ lessons, knowledge, code }); `teamworkGraph` whether the graph is connected;
 * `repoUrl` the repository in use when the settings name none (the one the architecture names).
 */
export function sourceSummary(knowledge = {}, { teamworkGraph = false, repoUrl = null } = {}) {
  const spaces = (xs) => (arr(xs).length ? `spaces ${arr(xs).join(', ')}` : 'all spaces');
  const repo = String(knowledge?.code?.repoUrl || repoUrl || '');
  const HOSTS = { 'github.com': 'GitHub', 'gitlab.com': 'GitLab', 'bitbucket.org': 'Bitbucket' };
  const m = /^https:\/\/([^/]+)\/(.+)$/.exec(repo);
  const repoName = m ? `${HOSTS[m[1]] ?? m[1]} ${m[2].split('/').pop()}` : '';
  return [
    { source: 'Architecture', from: 'Confluence (approved page)', on: true },
    { source: 'Lessons learnt', from: `Confluence (${spaces(knowledge?.lessons?.spaces)})${knowledge?.lessons?.jira === false ? '' : ', Jira'}`, on: true },
    { source: 'Code', from: `${repoName ? `${repoName}, ` : 'no repository set, '}Jira development information`, on: Boolean(repoName) },
    { source: 'Other knowledge', from: `Confluence (${spaces(knowledge?.knowledge?.spaces)})`, on: true },
    { source: 'Teamwork Graph', from: teamworkGraph ? 'connected' : 'not connected', on: teamworkGraph === true },
  ];
}

// @doppel:end block=settings-page
