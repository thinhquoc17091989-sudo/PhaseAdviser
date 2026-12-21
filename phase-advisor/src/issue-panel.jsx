import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Checkbox, Code, DynamicTable, Em, Frame, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, Pressable, ProgressBar, RadioGroup, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Text, TextArea, Textfield, Tooltip, User, xcss,
} from '@forge/react';
import { events, invoke, rovo, router } from '@forge/bridge';
import { EVENTS, nextFilter, rowsOfBlock } from './diagram-focus.js';
import { pieces, plainText } from './marks.js';
import { viewOfRow } from './views.js';
import { judgedNotRelevant, MAX_COMMENT } from './talk.js';

// @doppel:begin block=issue-panel req=R35,R43,R44,R45,R53 design=codegeist-phase-advisor/evidence/analysis

const SEVERITY_APPEARANCE = { high: 'removed', medium: 'moved', low: 'default' };
const SEVERITIES = ['high', 'medium', 'low'];
export const DIAGRAM_FRAME = 'diagram-frame';

// a clickable row (questions and lessons): a soft background under the pointer; a selected row keeps its blue, a shade darker
const rowStyle = xcss({ borderRadius: 'border.radius', width: '100%', ':hover': { backgroundColor: 'color.background.neutral.subtle.hovered' } });
const rowSelectedStyle = xcss({ borderRadius: 'border.radius', width: '100%', ':hover': { backgroundColor: 'color.background.selected.hovered' } });
// a quiet grey box: the architecture facts, and the line saying what the diagram shows
const boxStyle = xcss({ borderRadius: 'border.radius.200', width: '100%' });
const fullWidth = xcss({ width: '100%' });
// the lozenge column of a row: the same width on every row, so the questions line up
// minWidth too: a long question would squeeze a plain width, and each row would start its question elsewhere
const lozengeColumn = xcss({ width: '96px', minWidth: '96px' });
// the card under an opened row: a thin border, rounded; its facts as a label column and a value
const cardStyle = xcss({ borderColor: 'color.border', borderStyle: 'solid', borderWidth: 'border.width', borderRadius: 'border.radius.200', width: '100%', overflow: 'hidden' });
const factLabel = xcss({ width: '96px', minWidth: '96px' });
const factValue = xcss({ flexGrow: 1 });
// a thin grey line: between the rows, and between the parts of a card
const hairline = xcss({ height: '1px', width: '100%' });
export const Hairline = () => <Box xcss={hairline} backgroundColor="color.background.neutral.hovered" />;
// the time column of the timeline
const timeColumn = xcss({ width: '96px', minWidth: '96px' });
// the number of a why, and the bar of needed fields in the lesson window
const whyNumber = xcss({ width: '28px', minWidth: '28px' });
const meterStyle = xcss({ width: '120px', minWidth: '120px' });
// the order of the tabs: the two phases, then the timeline
const STAGE_ORDER = ['build', 'verify', 'timeline'];
// the tab of the details window to open on
const DETAIL_TAB = { todo: 0, evidence: 1, code: 2, comments: 3 };
// No public URL of the repository is known, so the document is named by its path in the repository, not linked.
const EXCHANGE_FORMAT_DOC = 'https://github.com/thinhquoc17091989-sudo/PhaseAdviser/blob/main/docs/architecture-format.md';

// After the details close, Rovo opens this much later, so the modal is gone before Rovo's panel comes up.
const ROVO_AFTER_CLOSE_MS = 400;
// The resolver accepts notes of up to 2000 characters.
const MAX_NOTE = 2000;
// @doppel:req R43 -- the two phases of the work, by name: design and code (requirements, design, implementation),
// then verify (test, review, deliver)
export const STAGE_LABEL = { build: 'Design & code', verify: 'Verify' };

const list = (v) => (Array.isArray(v) ? v : []);

// @doppel:req R43 -- names in a risk sentence by kind: ▣ component in bold, ⇄ interface as inline code, ▤ data in italics
const MARK_STYLE = { c: Strong, i: Code, d: Em };
/** The children of a Text for a marked sentence (src/marks.js); plain text stays as it is. */
export function marked(s) {
  return pieces(s).map((p, i) => {
    if (!p.kind) return p.text;
    const Style = MARK_STYLE[p.kind];
    return <React.Fragment key={i}>{`${p.symbol} `}<Style>{p.text}</Style></React.Fragment>;
  });
}
/** A risk title where only text fits (a heading, a modal title): the names keep their symbols. */
const titleText = (row) => plainText(row.fullTitleMarks ?? row.fullTitle ?? row.title, { symbols: true });

// @doppel:req R2,R43 -- "Ask Phase Advisor": the Rovo agent opens with a question about the risk the user is reading
export const SETTINGS_MODULE = 'phase-advisor-settings';
export const ROVO_AGENT = Object.freeze({ type: 'forge', agentKey: 'phase-advisor-agent', agentName: 'Phase Advisor' });
/** The question the Rovo chat opens with: the risk by its title, so the agent's explain-risk finds it. */
export function askPrompt(issueKey, row) {
  const key = issueKey ?? 'this issue';
  // no row: the general question from the top of the panel
  if (!row) return `Explain the risks on ${key} in plain words: what the change touches, which risk matters most and why, what our lessons learnt say about this change, and what I should check first.`;
  // a lesson learnt: by its title, so the agent finds it in the lessons get-cr-risks returns
  if (row.lesson) {
    const name = String(row.lesson.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
    return `Explain the lesson learnt "${name}" on ${key}: what went wrong then, why it matches this change, whether it really applies here, what the team said about it, and what I should check.`;
  }
  const title = String(row.fullTitle ?? row.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  return `Explain the risk "${title}" on ${key}: what it means, why it applies to this change, which parts and files it is about, what we learnt before on these parts, and what I should check.`;
}

// How long Rovo's chat takes to come up after it is opened: the question is sent after this.
export const ROVO_CHAT_UP_MS = 1500;

// @doppel:req R2,R43 -- one click asks: Rovo's chat, opened while it is closed, drops the question sent with it while it
// loads (the second click worked, as the chat was then up). So the chat is opened first with the agent only, and the
// question follows once it is up. With the chat already open, the first call only starts an empty conversation.
/** `open` is rovo.open, `wait(ms)` a pause; resolves when the question is sent, rejects with the reason it could not be. */
export async function askRovo(open, prompt, wait = (ms) => new Promise((r) => setTimeout(r, ms))) {
  await open({ ...ROVO_AGENT });
  await wait(ROVO_CHAT_UP_MS);
  await open({ ...ROVO_AGENT, prompt });
}

// @doppel:req R2,R43 -- the expert is one click away at the top of the panel, not only inside a risk
// Below the architecture box: the two buttons only. Settings shows what the expert uses on hover and opens
// the project settings page on click (refresh, sources, rule packs). Only a missing repository gets its own line:
// without it no code line can be opened.
// The age of the held lookups sits at the right end of the same row: "Read 12 minutes ago · Refresh".
export function AskLine({ onAsk = null, sources = [], onSources = null, error = null, lookups = null, busy = false, refreshing = false, onRefresh = null }) {
  const items = list(sources);
  const held = lookups && typeof lookups === 'object' ? lookups : null;
  if (!onAsk && !onSources && !held) return null;
  const uses = items.length ? `Uses ${items.map((s) => `${s.source}: ${s.from}`).join(' · ')}` : 'The sources the expert uses';
  const noRepo = items.some((s) => s.source === 'Code' && s.on === false);
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center" spread="space-between" shouldWrap>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {onAsk ? <Button appearance="discovery" spacing="compact" onClick={() => onAsk(null)}>Ask Phase Advisor</Button> : null}
          {onSources ? (
            <Tooltip content={`${uses}. Click to change them, or how often they are read again.`}>
              <Button appearance="subtle" spacing="compact" iconBefore="settings" onClick={onSources}>Settings</Button>
            </Tooltip>
          ) : null}
        </Inline>
        {held ? (
          <Inline space="space.050" alignBlock="center">
            {refreshing ? <RefreshingNote /> : <Text size="small" color="color.text.subtlest">{held.readAgo ? `Read ${held.readAgo} ago` : 'Read just now'}</Text>}
            {onRefresh ? (
              <Tooltip content="Read the architecture and the lessons again now">
                <Button appearance="subtle" spacing="compact" iconBefore="refresh" isDisabled={busy || refreshing} onClick={() => onRefresh()}>{refreshing ? 'Refreshing...' : 'Refresh'}</Button>
              </Tooltip>
            ) : null}
          </Inline>
        ) : null}
      </Inline>
      {noRepo ? <Text size="small" color="color.text.subtle">No repository set, so code lines cannot be opened. Add it under Settings.</Text> : null}
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
    </Stack>
  );
}

/** A link for a fact source: model facts open the architecture page, change request facts the issue. */
export function sourceLink(source) {
  if (source?.kind === 'model' && source.pageId) {
    return { href: `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(source.pageId)}`, label: `architecture${source.element ? `: ${source.element}` : ''}${source.version != null ? ` (v${source.version})` : ''}` };
  }
  if (source?.kind === 'cr' && source.issueKey) {
    return { href: `/browse/${encodeURIComponent(source.issueKey)}`, label: `${source.issueKey}${source.field ? `: ${source.field}` : ''}` };
  }
  if (source?.kind === 'user') return { href: null, label: 'you' };
  return { href: null, label: source?.element ?? source?.field ?? 'unknown source' };
}

const dateOf = (at) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? String(at) : d.toISOString().slice(0, 10);
};

/** One evidence cell: text, or { text, source } shown as a link to the CR or the architecture. */
function EvidenceCell({ cell }) {
  if (cell && typeof cell === 'object') {
    const s = sourceLink(cell.source);
    return s.href ? <Link href={s.href} openNewTab>{cell.text}</Link> : <Text>{cell.text}</Text>;
  }
  return <Text>{String(cell ?? '')}</Text>;
}

// @doppel:req R43 -- the evidence of a row as a small table; rows without one list their facts with source links
export function Evidence({ row }) {
  const ev = row.evidence;
  if (ev && list(ev.rows).length) {
    return (
      <DynamicTable
        head={{ cells: list(ev.columns).map((c, i) => ({ key: `h${i}`, content: c })) }}
        rows={ev.rows.map((cells, r) => ({ key: `r${r}`, cells: cells.map((c, i) => ({ key: `c${r}-${i}`, content: <EvidenceCell cell={c} /> })) }))}
      />
    );
  }
  return list(row.facts).map((f, i) => {
    const s = sourceLink(f.source);
    return (
      <Inline key={i} space="space.100" alignBlock="center" shouldWrap>
        <Text>{f.text}</Text>
        {s.href ? <Link href={s.href} openNewTab>{s.label}</Link> : <Text size="small" color="color.text.subtle">({s.label})</Text>}
      </Inline>
    );
  });
}

/** The note stored with Mark handled: the typed note plus the ticked checks. */
export function noteWithChecks(note, checked) {
  const ticked = list(checked);
  const text = String(note ?? '').trim();
  if (ticked.length === 0) return text.slice(0, MAX_NOTE);
  return `${text ? `${text}\n` : ''}Checked: ${ticked.join('; ')}`.slice(0, MAX_NOTE);
}

// @doppel:req R43 -- where the risk is in the code: the lines at the approved commit, how sure, and links to open them
// A table: what it is (a part's name or a requirement's words), the file linked to its lines on the repository's site
// with how sure the place is, and github.dev (VS Code in the browser, the one editor link Jira lets through).
export function CodePlaces({ places, more = 0 }) {
  const ps = list(places);
  return (
    <Stack space="space.100">
      <Text size="small" color="color.text.subtle">At the approved commit. Lines marked in the code unless a label says otherwise.</Text>
      <DynamicTable
        head={{ cells: [{ key: 'about', content: 'Part' }, { key: 'where', content: 'Where' }, { key: 'open', content: 'Open in' }] }}
        rows={ps.map((p) => ({
          key: `${p.kind}|${p.req ?? p.block}|${p.file}|${p.from}`,
          cells: [
            { key: 'about', content: <Text>{p.about}</Text> },
            {
              key: 'where',
              content: (
                <Inline space="space.075" alignBlock="center" shouldWrap>
                  {p.link ? <Link href={p.link} openNewTab>{p.file}</Link> : <Text>{p.file}</Text>}
                  {p.lines ? <Text size="small" color="color.text.subtle">{p.lines}</Text> : null}
                  {p.note ? <Lozenge appearance={p.how === 'phrase' ? 'moved' : 'default'}>{p.note}</Lozenge> : null}
                </Inline>
              ),
            },
            { key: 'open', content: p.dev ? <Link href={p.dev} openNewTab>github.dev</Link> : <Text color="color.text.subtlest">-</Text> },
          ],
        }))}
      />
      {more > 0 ? <Text size="small" color="color.text.subtle">{`and ${more} more ${more === 1 ? 'place' : 'places'}; ask Phase Advisor for all of them`}</Text> : null}
      {ps.every((p) => !p.link) ? <Text size="small" color="color.text.subtle">No repository set, so these lines cannot be opened. A project admin adds it under Settings.</Text> : null}
    </Stack>
  );
}

// @doppel:req R43 -- the details of one row: why it matters, what to check (ticked into the note), the evidence, code and tests
// Shared by the details modal and the full screen view (which shows them under the diagram instead of a second modal).
export function RowDetails({ row, note, onNote, checked = [], onCheck = () => {}, error = null, onAsk = null, startTab = null, talk = null }) {
  const files = list(row.files);
  const tests = list(row.tests);
  const open = row.state === 'open';
  const arch = row.architecture?.pageId ? sourceLink({ kind: 'model', pageId: row.architecture.pageId, version: row.architecture.version }) : null;
  const checks = list(row.checks);
  const places = list(row.places);
  const evidenceCount = list(row.evidence?.rows).length || list(row.facts).length;
  const codeCount = places.length || files.length;
  return (
    <Stack space="space.150">
      {/* under the title: severity, one label, and why it matters in one line */}
      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Lozenge appearance={SEVERITY_APPEARANCE[row.severity] ?? 'default'}>{row.severity ?? 'risk'}</Lozenge>
        {row.chip ? <Lozenge>{row.chip}</Lozenge> : null}
        {row.why ? <Text size="small" color="color.text.subtle">{row.why}</Text> : null}
      </Inline>
      {row.before ? <Text><Strong>Before release:</Strong>{' '}{marked(row.beforeMarks ?? row.before)}</Text> : null}
      {/* @doppel:req R44 -- the answer given in the phase before, to start from */}
      {open && row.earlier?.handled ? (
        <SectionMessage appearance="information" title={`Answered in ${STAGE_LABEL[row.earlier.stage] ?? row.earlier.stage}`}>
          <Text>{marked(row.earlier.titleMarks ?? row.earlier.title)}</Text>
          <Text>{`${row.earlier.handled.by ?? 'Someone'}${row.earlier.handled.at ? ` on ${dateOf(row.earlier.handled.at)}` : ''}: ${row.earlier.handled.note || 'no note'}`}</Text>
          {row.earlier.handled.note ? (
            <Inline><Button spacing="compact" onClick={() => onNote(withEarlierAnswer(note, row.earlier))}>Use as evidence</Button></Inline>
          ) : null}
        </SectionMessage>
      ) : null}
      {row.state === 'closed' ? (
        <SectionMessage appearance="information" title="No longer applies">
          <Text>The current architecture no longer gives this risk.</Text>
        </SectionMessage>
      ) : null}
      {row.state === 'handled' ? (
        <SectionMessage appearance="success" title="Handled">
          <Text>{`Marked handled${row.handled?.by ? ` by ${row.handled.by}` : ''}${row.handled?.at ? ` on ${dateOf(row.handled.at)}` : ''}.${row.handled?.note ? ` Note: ${row.handled.note}` : ''}`}</Text>
        </SectionMessage>
      ) : null}
      {/* @doppel:req R43 -- three tabs instead of one long scroll; "What to do" (the checks and the note) opens first */}
      <Tabs id={`risk-${row.id}`} defaultSelected={DETAIL_TAB[startTab] ?? 0}>
        <TabList>
          <Tab>{`What to do${checks.length ? ` (${checks.length})` : ''}`}</Tab>
          <Tab>{`Evidence${evidenceCount ? ` (${evidenceCount})` : ''}`}</Tab>
          <Tab>{`Code${codeCount ? ` (${codeCount})` : ''}`}</Tab>
          <Tab>{`Comments${talkCount(row.talk) ? ` (${talkCount(row.talk)})` : ''}`}</Tab>
        </TabList>
        <TabPanel>
          <Box paddingBlock="space.150" xcss={fullWidth}>
            <Stack space="space.100">
              {open && checks.length ? <Text size="small" color="color.text.subtle">Tick what was done; the ticks go into the note when you mark it handled.</Text> : null}
              {checks.length === 0 ? <Text>No checks listed.</Text>
                : open ? checks.map((c) => (
                  <Checkbox key={c} label={c} isChecked={list(checked).includes(c)} onChange={() => onCheck(c)} />
                ))
                  : checks.map((c) => <Text key={c}>{`- ${c}`}</Text>)}
              {open ? <TextArea label="Note" placeholder="Anything else that was checked or decided" value={note} onChange={(e) => onNote(e.target?.value ?? String(e ?? ''))} /> : null}
              {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.150" xcss={fullWidth}>
            <Stack space="space.100">
              <Inline space="space.100" alignBlock="center" spread="space-between" shouldWrap>
                <Text size="small" color="color.text.subtle">{`From the approved architecture${row.architecture?.version != null ? `, v${row.architecture.version}` : ''}`}</Text>
                {arch ? <Link href={arch.href} openNewTab>Open the architecture</Link> : null}
              </Inline>
              {/* with an evidence table the table says it, once; the list is for rows without one */}
              {row.fullDetail && row.fullDetail !== row.detail && !list(row.evidence?.rows).length ? (
                // @doppel:req R43 -- the row shows the description cut short; the details show all of it, one item per line
                <Stack space="space.050">
                  {String(row.fullDetailMarks ?? row.fullDetail).split(' · ').map((item) => <Text key={item}>{'- '}{marked(item)}</Text>)}
                </Stack>
              ) : null}
              <Evidence row={row} />
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.150" xcss={fullWidth}>
            <Stack space="space.100">
              {places.length ? <CodePlaces places={places} more={row.morePlaces} />
                : <Text>{`Code: ${files.length ? files.join(', ') : 'not mapped'} · Tests: ${tests.length ? tests.join(', ') : 'not mapped'}`}</Text>}
              {list(row.links).length ? (
                // @doppel:req R43 -- the files in the repository at the approved commit
                <Inline space="space.150" alignBlock="center" shouldWrap>
                  {places.length ? <Text size="small" color="color.text.subtle">{list(row.links).every((l) => tests.includes(l.file)) ? 'Tests:' : 'Other files:'}</Text> : null}
                  {list(row.links).map((l) => <Link key={l.link} href={l.link} openNewTab>{l.file}</Link>)}
                </Inline>
              ) : null}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.150" xcss={fullWidth}>
            <Thread
              comments={row.talk?.comments} talk={talk} kind="risk" id={row.id}
              target={{ riskIds: list(row.riskIds), question: String(row.fullTitleMarks ?? row.fullTitle ?? '').slice(0, 1000) || null }}
              hint="Comments stay when the question is handled or comes back"
            />
          </Box>
        </TabPanel>
      </Tabs>
      {/* in full screen (no modal footer) the expert is asked from here, and the rule is named here */}
      {onAsk ? (
        <Inline space="space.100" alignBlock="center" spread="space-between">
          <Text size="small" color="color.text.subtlest">{ruleLine(row)}</Text>
          <Button appearance="discovery" spacing="compact" onClick={() => onAsk(row)}>Ask Phase Advisor</Button>
        </Inline>
      ) : null}
    </Stack>
  );
}

/** The note with the earlier phase's answer added, once. */
export function withEarlierAnswer(note, earlier) {
  const line = `From ${STAGE_LABEL[earlier?.stage] ?? earlier?.stage ?? 'before'}: ${earlier?.handled?.note ?? ''}`;
  const cur = String(note ?? '');
  if (cur.includes(line)) return cur;
  return cur.trim() ? `${cur.trim()}\n${line}` : line;
}

/** "Rule INT-3 · interfaces": the rule and its pack, in small print. */
export const ruleLine = (row) => [row?.rule && `Rule ${row.rule}`, row?.pack].filter(Boolean).join(' · ');

export function RowModal({ row, note, onNote, checked = [], onCheck, onMark, onClose, busy = false, error = null, onAsk = null, startTab = null, talk = null }) {
  return (
    <ModalTransition>
      <Modal onClose={onClose} width="large">
        <ModalHeader><ModalTitle>{titleText(row)}</ModalTitle></ModalHeader>
        {/* the Ask button sits in the footer, so it stays in sight however far the details are scrolled */}
        <ModalBody><RowDetails row={row} note={note} onNote={onNote} checked={checked} onCheck={onCheck} error={error} startTab={startTab} talk={talk} /></ModalBody>
        <ModalFooter>
          {/* the rule on the left; Ask, Close and Mark handled in one row on the right */}
          <Box xcss={fullWidth}>
            <Inline space="space.100" alignBlock="center" spread="space-between">
              <Text size="small" color="color.text.subtlest">{ruleLine(row)}</Text>
              <Inline space="space.100" alignBlock="center">
                {onAsk ? <Button appearance="discovery" onClick={() => onAsk(row)}>Ask Phase Advisor</Button> : null}
                <Button appearance="subtle" onClick={onClose}>Close</Button>
                {row.state === 'open' ? <Button appearance="primary" isDisabled={busy} onClick={() => onMark(row)}>Mark handled</Button> : null}
                {row.state === 'handled' && talk?.onReopen ? <Button isDisabled={busy} onClick={() => talk.onReopen(row)}>Reopen</Button> : null}
              </Inline>
            </Inline>
          </Box>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// @doppel:req R43 -- one short row: what state it is in (its severity while open, Handled, Gone) and the question.
// The rest (what to do, the facts, the code) opens in a card under it; `progress` is "1/2" once checks are ticked.
export function RiskRow({ row, selected = false, open: unfolded = false, progress = null, onOpen }) {
  const open = row.state === 'open';
  const label = open ? (row.severity ?? 'risk') : row.state === 'handled' ? 'Handled' : 'Gone';
  const appearance = open ? (SEVERITY_APPEARANCE[row.severity] ?? 'default') : row.state === 'handled' ? 'success' : 'default';
  return (
    <Pressable
      onClick={() => onOpen(row.id)}
      padding="space.075"
      backgroundColor={selected || unfolded ? 'color.background.selected' : 'color.background.neutral.subtle'}
      xcss={selected || unfolded ? rowSelectedStyle : rowStyle}
    >
      {/* The row is a button, whose content is centred by default: everything is laid out from the start. */}
      <Inline space="space.100" alignBlock="start" alignInline="start" grow="fill">
        <Box xcss={lozengeColumn}><Inline alignInline="start"><Lozenge appearance={appearance}>{label}</Lozenge></Inline></Box>
        <Box xcss={factValue}>
          <Text align="start" weight="medium" as={row.state === 'closed' ? 'strike' : undefined}>{marked(row.titleMarks ?? row.title)}</Text>
        </Box>
        {/* @doppel:req R43 -- on the right only what asks for attention: changed since the last visit, checks begun, an AI suggestion */}
        {row.change?.fresh || progress || row.suggestion || talkCount(row.talk) ? (
          <Inline space="space.050" alignBlock="center">
            {talkCount(row.talk) ? <Text size="small" color="color.text.subtlest">{commentWords(talkCount(row.talk))}</Text> : null}
            {row.change?.fresh ? <Tooltip content={`Changed: ${row.change.what}`}><Text size="small" color="color.text.discovery">●</Text></Tooltip> : null}
            {progress ? <Text size="small" color="color.text.subtlest">{progress}</Text> : null}
            {row.suggestion && row.chip ? <Lozenge>{row.chip}</Lozenge> : null}
          </Inline>
        ) : null}
      </Inline>
    </Pressable>
  );
}

/** "1/2" when some of an open row's checks are ticked, else null. */
export function progressOf(row, checked) {
  const checks = list(row?.checks);
  const n = list(checked).filter((c) => checks.includes(c)).length;
  return row?.state === 'open' && n > 0 ? `${n}/${checks.length}` : null;
}

// one fact of the card: a small grey label on the left, the value beside it
function Fact({ label, children }) {
  return (
    <Inline space="space.150" alignBlock="start" alignInline="start" grow="fill">
      <Box xcss={factLabel}><Text size="small" color="color.text.subtlest">{label}</Text></Box>
      <Box xcss={factValue}>{children}</Box>
    </Inline>
  );
}

// @doppel:req R43 -- the code of a row in one line: two places (or files) linked at the approved commit, and a button
// "All code (n)" that opens the Code tab of the details
export function CodeFact({ row, onMore = () => {} }) {
  const places = list(row?.places);
  if (places.length) {
    const two = places.slice(0, 2);
    return (
      <Inline space="space.100" alignBlock="center" shouldWrap>
        {two.map((p) => (
          <Inline key={`${p.file}|${p.from}`} space="space.050" alignBlock="center">
            {p.link ? <Link href={p.link} openNewTab>{p.file}</Link> : <Text>{p.file}</Text>}
            {p.lines ? <Text size="small" color="color.text.subtlest">{p.lines}</Text> : null}
          </Inline>
        ))}
        <Button spacing="compact" onClick={onMore}>{`All code (${places.length + (Number(row.morePlaces) || 0)})`}</Button>
      </Inline>
    );
  }
  const files = list(row?.files);
  if (!files.length) return <Text size="small" color="color.text.subtlest">Not mapped</Text>;
  const linkOf = (f) => list(row.links).find((l) => l.file === f)?.link ?? null;
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      {files.slice(0, 2).map((f) => (linkOf(f) ? <Link key={f} href={linkOf(f)} openNewTab>{f}</Link> : <Text key={f}>{f}</Text>))}
      <Button spacing="compact" onClick={onMore}>{`All code (${files.length})`}</Button>
    </Inline>
  );
}

// @doppel:req R43,R44 -- the card under an opened row: what to do (ticks kept per row), then the facts as a label list
// (why, about, before release, the answer of the phase before, the answer, the code), then one main button. The
// buttons open the details window, where the note is written and the mark saved; the earlier answer comes along.
export function RowCard({ row, checked = [], onCheck = () => {}, onDetails = () => {}, onAsk = null, onTab = null, onSkip = null }) {
  const open = row.state === 'open';
  const checks = list(row.checks);
  const ticked = list(checked).filter((c) => checks.includes(c));
  const earlier = row.earlier ?? null;
  const reuse = open && earlier?.handled?.note;
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.0">
        <Box padding="space.150">
          <Stack space="space.075">
            <Text size="small" weight="semibold" color="color.text.subtle">
              {checks.length ? `What to do · ${open ? ticked.length : checks.length} of ${checks.length} done` : 'What to do'}
            </Text>
            {checks.length === 0 ? <Text size="small" color="color.text.subtlest">No checks listed.</Text>
              : open ? checks.map((c) => <Checkbox key={c} label={c} isChecked={ticked.includes(c)} onChange={() => onCheck(c)} />)
                : checks.map((c) => <Text key={c} color="color.text.subtle">{`✓ ${c}`}</Text>)}
          </Stack>
        </Box>
        <Hairline />
        <Box padding="space.150">
          <Stack space="space.100">
            {/* @doppel:req R43 -- the latest change that touched the question, with the way to the timeline */}
            {row.change ? (
              <Fact label="Changed">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Text color="color.text.discovery">{`${timeOf(row.change.at)} · ${row.change.what}`}</Text>
                  {onTab ? <Button appearance="subtle" spacing="compact" onClick={() => onTab('timeline')}>See timeline</Button> : null}
                </Inline>
              </Fact>
            ) : null}
            {row.why ? <Fact label="Why"><Text>{row.why}</Text></Fact> : null}
            {row.chip && !row.suggestion ? <Fact label="Parts"><Text>{row.chip}</Text></Fact> : null}
            {row.detail ? <Fact label="About"><Text>{marked(row.detailMarks ?? row.detail)}</Text></Fact> : null}
            {open && row.before ? <Fact label="Before release"><Text>{marked(row.beforeMarks ?? row.before)}</Text></Fact> : null}
            {/* @doppel:req R44 -- the answer given in the phase before, to start from */}
            {earlier ? (
              <Fact label={STAGE_LABEL[earlier.stage] ?? earlier.stage}>
                {earlier.handled ? <AnswerLine mark={earlier.handled} /> : <Text color="color.text.subtlest">Not answered</Text>}
              </Fact>
            ) : null}
            {row.state === 'handled' && row.handled ? <Fact label="Answer"><AnswerLine mark={row.handled} /></Fact> : null}
            {row.state === 'closed' ? <Fact label="Gone"><Text>The current architecture no longer gives this risk.</Text></Fact> : null}
            <Fact label="Code"><CodeFact row={row} onMore={() => onDetails(row.id, { tab: 'code' })} /></Fact>
          </Stack>
        </Box>
        <Box padding="space.100" backgroundColor="color.background.neutral">
          <Inline space="space.100" alignBlock="center" spread="space-between">
            {onAsk ? <Button appearance="subtle" spacing="compact" onClick={() => onAsk(row)}>Ask Phase Advisor</Button> : <Box />}
            <Inline space="space.100" alignBlock="center">
              <Button appearance="subtle" spacing="compact" onClick={() => onDetails(row.id, { tab: 'comments' })}>{`Comments${talkCount(row.talk) ? ` (${talkCount(row.talk)})` : ''}`}</Button>
              {!open ? <Button spacing="compact" onClick={() => onDetails(row.id)}>Open details</Button> : null}
              {/* @doppel:req R43,R44 -- one click, no note: the question is set aside, and the timeline says who did it */}
              {open && onSkip ? <Button appearance="subtle" spacing="compact" onClick={() => onSkip(row)}>Skip</Button> : null}
              {reuse ? <Button spacing="compact" onClick={() => onDetails(row.id)}>Mark handled…</Button> : null}
              {reuse ? <Button appearance="primary" spacing="compact" onClick={() => onDetails(row.id, { fill: 'earlier' })}>{`Use ${STAGE_LABEL[earlier.stage] ?? 'earlier'} answer…`}</Button> : null}
              {open && !reuse ? <Button appearance="primary" spacing="compact" onClick={() => onDetails(row.id)}>Mark handled…</Button> : null}
            </Inline>
          </Inline>
        </Box>
      </Stack>
    </Box>
  );
}

const ACCOUNT_ID = /^[0-9a-f]{24}$|^\d+:[0-9a-f-]{36}$/i;
/** Who answered, when, and the note: "✓ <person>, 4 Dec 2026: note"; with `stage`, the phase it was answered in. */
export function AnswerLine({ mark, stage = null }) {
  const by = mark?.by ?? null;
  const rest = [mark?.at ? shortDate(mark.at) : null, mark?.note || null].filter(Boolean).join(': ');
  return (
    <Inline space="space.050" alignBlock="center" shouldWrap>
      <Text size="small" color={mark?.skipped ? 'color.text.subtle' : 'color.text.success'}>
        {mark?.skipped ? (stage ? `Skipped in ${STAGE_LABEL[stage] ?? stage} by` : 'Skipped by') : (stage ? `✓ ${STAGE_LABEL[stage] ?? stage} ·` : '✓')}
      </Text>
      {by && ACCOUNT_ID.test(by) ? <User accountId={by} /> : <Text size="small" color={mark?.skipped ? 'color.text.subtle' : 'color.text.success'}>{by ?? 'Someone'}</Text>}
      {rest ? <Text size="small" color="color.text.subtle">{rest}</Text> : null}
    </Inline>
  );
}

// ---- comments on lessons and questions (src/talk.js): who, when, the phase, a tag, the text

const TALK_TAG = { handled: ['success', 'Marked handled'], skipped: ['default', 'Skipped'] };
const VERDICT_TAG = { relevant: ['success', 'Relevant'], not: ['default', 'Not relevant'] };
/** How many comments a thread has: the comments, and the handled marks that carry a note. */
export const talkCount = (talk) => list(talk?.comments).filter((c) => !c.tag || c.text).length;
export const commentWords = (n) => `${n} comment${n === 1 ? '' : 's'}`;
/** The key a comment being written is held under: one per lesson, one per question row. */
export const draftKey = (kind, id) => `${kind}:${id}`;

/** The comments of a lesson or a question, oldest first. A handled mark shows as a comment with its tag. */
export function CommentList({ comments = [] }) {
  const cs = list(comments);
  if (!cs.length) return <Text size="small" color="color.text.subtlest">No comments yet.</Text>;
  return (
    <Stack space="space.100">
      {cs.map((c) => {
        const tag = c.tag ? TALK_TAG[c.tag] : c.verdict ? VERDICT_TAG[c.verdict] : null;
        const when = [c.at ? shortDate(c.at) : null, c.stage ? (STAGE_LABEL[c.stage] ?? c.stage) : null].filter(Boolean).join(' · ');
        return (
          <Stack key={c.id} space="space.025">
            <Inline space="space.050" alignBlock="center" shouldWrap>
              {c.by && ACCOUNT_ID.test(c.by) ? <User accountId={c.by} /> : <Text size="small" weight="medium">{c.by ?? 'Someone'}</Text>}
              {when ? <Text size="small" color="color.text.subtlest">{when}</Text> : null}
              {tag ? <Lozenge appearance={tag[0]}>{tag[1]}</Lozenge> : null}
            </Inline>
            {c.text ? <Text>{c.text}</Text> : <Text size="small" color="color.text.subtlest">No note.</Text>}
          </Stack>
        );
      })}
    </Stack>
  );
}

/** The box to add a comment; the panel holds the text, per lesson or question, until it is sent. */
export function CommentBox({ value = '', onChange = () => {}, onSubmit = () => {}, busy = false, hint = null, error = null }) {
  return (
    <Stack space="space.075">
      <TextArea label="Add a comment" placeholder="Add a comment…" value={value} onChange={(e) => onChange(String(e?.target?.value ?? e ?? '').slice(0, MAX_COMMENT))} />
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <Inline space="space.100" alignBlock="center" spread="space-between">
        <Text size="small" color="color.text.subtlest">{hint ?? ''}</Text>
        <Button appearance="primary" spacing="compact" isDisabled={busy || !String(value).trim()} onClick={onSubmit}>Comment</Button>
      </Inline>
    </Stack>
  );
}

/** "Relevant to BIKE-5?" with the viewer's answer; a second click on the chosen answer takes it back. */
export function RelevanceLine({ issueKey = null, mine = null, busy = false, onChoose = () => {} }) {
  const pick = (v, word) => (
    <Button spacing="compact" appearance={mine === v ? 'primary' : 'default'} isDisabled={busy} onClick={() => onChoose(mine === v ? null : v)}>
      {mine === v ? `✓ ${word}` : word}
    </Button>
  );
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text size="small" weight="bold" color="color.text.subtle">{`Relevant to ${issueKey ?? 'this change'}?`}</Text>
      {pick('relevant', 'Relevant')}
      {pick('not', 'Not relevant')}
    </Inline>
  );
}

/** A thread with its header and, when the panel can save, the box under it. */
export function Thread({ comments = [], talk = null, kind, id, target, hint = null }) {
  const key = draftKey(kind, id);
  return (
    <Stack space="space.100">
      <Text size="small" weight="bold" color="color.text.subtle">{`Comments${list(comments).length ? ` (${talkCount({ comments })})` : ''}`}</Text>
      <CommentList comments={comments} />
      {talk?.onComment ? (
        <CommentBox
          value={talk.drafts?.[key] ?? ''} busy={talk.busy === true} hint={hint}
          error={talk.error?.key === key ? talk.error.message : null}
          onChange={(t) => talk.onDraft(key, t)} onSubmit={() => talk.onComment(key, target)}
        />
      ) : null}
    </Stack>
  );
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "4 Dec 2026" */
export const shortDate = (at) => {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? String(at) : `${d.getUTCDate()} ${MONTHS_SHORT[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

const joinNames = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

// @doppel:req R43 -- one line on top: what the change touches and the open rows per severity
export function SummaryLine({ panel }) {
  const s = panel?.summary;
  if (!s || list(s.touches).length === 0) return <Text>{panel?.headline ?? ''}</Text>;
  return (
    <Inline space="space.100" alignBlock="center" spread="space-between" shouldWrap>
      <Text weight="semibold">
        {`Touches ${joinNames(list(s.touches))}${s.neighbours ? ` · ${s.neighbours} neighbour${s.neighbours === 1 ? '' : 's'}` : ''}`}
      </Text>
      <Inline space="space.050">
        {SEVERITIES.map((sev) => (
          <Lozenge key={sev} appearance={s.open?.[sev] ? SEVERITY_APPEARANCE[sev] : 'default'}>{`${s.open?.[sev] ?? 0} ${sev}`}</Lozenge>
        ))}
      </Inline>
    </Inline>
  );
}

/** The project key of the panel: given, else the issue key without its number. */
const projectKeyOf = (panel) => panel?.projectKey ?? (String(panel?.issueKey ?? '').includes('-') ? panel.issueKey.slice(0, panel.issueKey.lastIndexOf('-')) : null);

// @doppel:req R43,R38 -- messages for no pages, an unreadable model, unknown labels, no match and skipped rules
// No architecture: what Phase Advisor needs, the two ways to get it (the example in Settings, or your own), and
// what a published page needs to be found, for someone who published one a moment ago.
export function statusMessage(panel, { onSettings = null } = {}) {
  if (panel?.status === 'no-pages') {
    const key = projectKeyOf(panel);
    return (
      <SectionMessage appearance="information" title={key ? `No architecture for ${key} yet` : 'No architecture yet'}>
        <Stack space="space.100">
          <Text>{`Phase Advisor checks each change against the project's architecture in Confluence, and none was found${key ? ` for ${key}` : ''}.`}</Text>
          <Inline space="space.150" alignBlock="center" shouldWrap>
            {onSettings ? <Button appearance="primary" spacing="compact" onClick={() => onSettings()}>Load the example in Settings</Button> : null}
            <Link href={EXCHANGE_FORMAT_DOC} openNewTab>How to publish your own</Link>
          </Inline>
          <Text size="small" color="color.text.subtle">{`Published already? The page needs the label phase-advisor-architecture, and ${key ? `${key.toLowerCase()} as a second label, or ${key} in its title or as its space key` : 'the project key as a second label, in its title or as its space key'}. Then press Refresh now.`}</Text>
        </Stack>
      </SectionMessage>
    );
  }
  if (panel?.status === 'invalid-model') {
    return (
      <SectionMessage appearance="warning" title="The architecture could not be read">
        <Text>{panel.message ?? 'The published architecture is not valid schema version 1.'}</Text>
      </SectionMessage>
    );
  }
  return null;
}

// @doppel:req R45 -- the update notice, or the frozen line "analysed against v<n>, commit <short>" with the page history and commit links
// The page history and commit links sit in the architecture box (ArchitectureBox).
export function HistoryBlock({ history }) {
  if (!history || (!history.notice && !history.line)) return null;
  return (
    <Stack space="space.050">
      {/* the update shows as "updated from v<n>" in the architecture box; only an older record without the numbers keeps this box */}
      {history.notice && !history.update ? <SectionMessage appearance="information"><Text>{history.notice}</Text></SectionMessage> : null}
      {history.line ? <Text size="small" color="color.text.subtle">{history.line}</Text> : null}
    </Stack>
  );
}

// @doppel:req R43,R45 -- the architecture the risks were checked against, in one grey box:
// "v3 · updated from v2 · Approved 12 Dec 2026 by …", then "3 views, 16 parts checked · Commit e8bfdd0 · Page history"
export function ArchitectureBox({ panel }) {
  const h = panel?.history ?? {};
  const fresh = String(panel?.freshness ?? '');
  const commit = / · commit (\S+)$/.exec(fresh)?.[1] ?? null;
  const approved = fresh.replace(/ · commit \S+$/, '').replace(/^Architecture approved/, 'Approved');
  const version = panel?.architectureVersion ?? h.update?.to ?? null;
  const checked = panel?.snapshot?.checked ?? null;
  return (
    <Box padding="space.100" backgroundColor="color.background.neutral" xcss={boxStyle}>
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {version != null ? <Lozenge>{`v${version}`}</Lozenge> : null}
          {h.update?.from != null ? <Lozenge appearance="new">{`updated from v${h.update.from}`}</Lozenge> : null}
          {approved ? <Text size="small" color="color.text.subtle">{approved}</Text> : null}
        </Inline>
        <Inline space="space.100" alignBlock="center" shouldWrap>
          {checked ? <Text size="small" color="color.text.subtle">{checked}</Text> : null}
          {h.commitUrl ? <Link href={h.commitUrl} openNewTab>{commit ? `Commit ${commit}` : 'Commit'}</Link>
            : commit ? <Text size="small" color="color.text.subtle">{`Commit ${commit}`}</Text> : null}
          {h.historyUrl ? <Link href={h.historyUrl} openNewTab>Page history</Link> : null}
        </Inline>
      </Stack>
    </Box>
  );
}
// @doppel:req R43,R45 -- the code linked to the change in Jira; a warning when it moved on after the approved architecture
export function CodeLine({ panel }) {
  const code = panel?.code;
  if (!code || (code.none && !code.stale && list(code.lines).length === 0)) return null;
  return (
    <Stack space="space.050">
      {code.stale ? (
        <SectionMessage appearance="warning" title="The code moved on after the approved architecture">
          <Text>{code.stale}</Text>
        </SectionMessage>
      ) : null}
      <Text size="small" color="color.text.subtle">{`Code in Jira: ${list(code.lines).join(' ')}`}</Text>
    </Stack>
  );
}

export const CHANGE_KINDS = ['behaviour', 'data', 'interface', 'UI'];
const MAX_DESCRIPTION = 2000;

// ------------------------------------------------------------ lessons learnt, the AI sketch, the new-part card
// docs/ai-strategy.html sections 5 and 8. All AI output here is a suggestion; nothing counts until a person says so.

// @doppel:req R43 -- the blocks the AI thinks the behaviour passes through, after the ones the change touches
export function PathLine({ path = [] }) {
  if (!list(path).length) return null;
  return (
    <Text size="small" color="color.text.subtle">
      {`Likely path (AI sketch): ${list(path).map((p) => p.name ?? p.id).join(' → ')}`}
    </Text>
  );
}

/** "This may need a new part" (suggested), or the person's confirmed answer, with Yes / No / Clear. */
export function NewPartCard({ card, busy = false, onDecide = null }) {
  if (!card) return null;
  if (card.state === 'confirmed') {
    return (
      <SectionMessage appearance="discovery" title={`New part: ${card.name}`}>
        <Stack space="space.050">
          <Text>Confirmed: the architecture needs this part. Add it in the architecture tool and publish it for review.</Text>
          {card.inArchitecture ? <Text>{`Now in the architecture: a part named "${card.name}" is published. Clear this when it is done.`}</Text> : null}
          {card.changed ? <Text>The change request changed since this was confirmed. Check it still holds.</Text> : null}
          {onDecide ? <Inline><Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => onDecide('clear', card.name)}>Clear</Button></Inline> : null}
        </Stack>
      </SectionMessage>
    );
  }
  return (
    <SectionMessage appearance="information" title={`This may need a new part: ${card.name}`}>
      <Stack space="space.050">
        <Text>{`AI suggestion. The change request asks: “${card.quote}”, and no part of the architecture does that yet.`}</Text>
        {list(card.connectsTo).length ? <Text>{`It would connect to: ${list(card.connectsTo).map((c) => c.name ?? c.id).join(', ')}.`}</Text> : null}
        {onDecide ? (
          <Inline space="space.100">
            <Button appearance="primary" spacing="compact" isDisabled={busy} onClick={() => onDecide('yes', card.name)}>Yes, it is new</Button>
            <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => onDecide('no', card.name)}>No</Button>
          </Inline>
        ) : null}
      </Stack>
    </SectionMessage>
  );
}

const HOW_ORDER = ['direct', 'path', 'neighbour'];
const HOW_SHORT = { direct: 'changed part', path: 'on the path', neighbour: 'neighbour' };
const FOUND_WORDS = { review: 'Found in a review', test: 'Found in a test', field: 'Found in the field' };

/** What a lesson row shows on its right: the part and the strongest reason ("▣ Dock network · same situation"). */
export function lessonMeta(c) {
  const best = HOW_ORDER.map((h) => list(c?.blocks).find((b) => b.how === h)).find(Boolean);
  const why = c?.quote ? 'same situation' : (HOW_SHORT[best?.how] ?? null);
  return [best ? `▣ ${best.name ?? best.id}` : null, why].filter(Boolean).join(' · ');
}

// where a lesson was found, as its tag: a field bug weighs most (red), then a test (yellow), then a review (blue)
const FOUND_TAG = { field: ['removed', 'Field'], test: ['moved', 'Test'], review: ['inprogress', 'Review'] };
/** The tag of a lesson row: [appearance, text]; a lesson without a known "found in" keeps the plain Lesson tag. */
export const lessonTag = (c) => FOUND_TAG[c?.foundIn] ?? ['new', 'Lesson'];

// @doppel:req R43 -- one line per lesson, like a question row: where it was found, the title, the part and the reason
export function LessonRow({ concern, open = false, onOpen = () => {} }) {
  const [appearance, tag] = lessonTag(concern);
  const notRelevant = judgedNotRelevant(concern?.talk);
  const n = talkCount(concern?.talk);
  return (
    <Pressable
      onClick={() => onOpen(open ? null : concern.id)}
      padding="space.050"
      backgroundColor={open ? 'color.background.selected' : 'color.background.neutral.subtle'}
      xcss={open ? rowSelectedStyle : rowStyle}
    >
      <Inline space="space.100" alignBlock="baseline" alignInline="start" grow="fill">
        <Box xcss={lozengeColumn}><Inline alignInline="start"><Lozenge appearance={appearance}>{tag}</Lozenge></Inline></Box>
        <Box xcss={factValue}><Text align="start" weight="medium" maxLines={1} color={notRelevant ? 'color.text.subtlest' : undefined}>{concern.title}</Text></Box>
        {notRelevant ? <Lozenge>Not relevant</Lozenge> : null}
        {n ? <Text size="small" color="color.text.subtlest">{commentWords(n)}</Text> : null}
        <Text size="small" color="color.text.subtlest">{`${lessonMeta(concern)} ${open ? '⌄' : '›'}`}</Text>
      </Inline>
    </Pressable>
  );
}

/** The card under an opened lesson row: why it matches, what to watch for, the cause then, the check, the page. */
// @doppel:req R2,R43 -- the card ends like a question card: Ask Phase Advisor on the left, the page on the right
export function LessonCard({ concern, talk = null, onAsk = null }) {
  const foot = [FOUND_WORDS[concern.foundIn] ?? null, concern.source ?? null, concern.example ? 'example' : null].filter(Boolean).join(' · ');
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.0">
        <Box padding="space.150">
          <Stack space="space.100">
            <Fact label="Why it matches"><Stack space="space.025">{list(concern.reasons).map((r, i) => <Text key={i}>{r}</Text>)}</Stack></Fact>
            {concern.when ? <Fact label="Watch for"><Text>{concern.when}</Text></Fact> : null}
            {concern.cause ? <Fact label="Cause then"><Text>{concern.cause}</Text></Fact> : null}
            {concern.check ? <Fact label="Check"><Text>{concern.check}</Text></Fact> : null}
            {foot ? <Text size="small" color="color.text.subtlest">{foot}</Text> : null}
            {/* is this lesson about this change? one answer per person; the comments say why */}
            {talk?.onRelevance || list(concern.talk?.comments).length ? <Hairline /> : null}
            {talk?.onRelevance ? <RelevanceLine issueKey={talk.issueKey ?? null} mine={concern.talk?.mine ?? null} busy={talk.busy === true} onChoose={(v) => talk.onRelevance(concern.id, v)} /> : null}
            {talk?.onRelevance || list(concern.talk?.comments).length ? (
              <Thread comments={concern.talk?.comments} talk={talk} kind="lesson" id={concern.id} target={{ lessonId: concern.id }} hint={talk?.issueKey ? `Saved with ${talk.issueKey}, as you` : null} />
            ) : null}
          </Stack>
        </Box>
        {onAsk || concern.link ? (
          <Box padding="space.100" backgroundColor="color.background.neutral">
            <Inline space="space.100" alignBlock="center" spread="space-between">
              {onAsk ? <Button appearance="subtle" spacing="compact" onClick={() => onAsk(concern)}>Ask Phase Advisor</Button> : <Box />}
              {concern.link ? <Link href={concern.link} openNewTab>Open the lesson ↗</Link> : null}
            </Inline>
          </Box>
        ) : null}
      </Stack>
    </Box>
  );
}

// @doppel:req R43 -- the lessons that match the change, above the tabs: one line each, one card open at a time
export function LessonsBlock({ concerns = [], lessonCount = null, path = [], openId = undefined, onOpen = () => {}, onAddLesson = null, talk = null, onAsk = null }) {
  const cs = list(concerns);
  const notRelevant = cs.filter((c) => judgedNotRelevant(c.talk)).length;
  // all lessons start closed; a click opens one
  const shownId = openId ?? null;
  return (
    <Stack space="space.075">
      <Stack space="space.050">
        <Inline space="space.100" alignBlock="center" spread="space-between">
          <Inline space="space.075" alignBlock="baseline">
            <Heading size="xsmall">Lessons learnt</Heading>
            {cs.length ? <Text color="color.text.subtlest">{`· ${cs.length} match${cs.length === 1 ? 'es' : ''} this change${notRelevant ? ` · ${notRelevant} not relevant` : ''}`}</Text> : null}
          </Inline>
          {onAddLesson ? <Button appearance="discovery" iconBefore="add" spacing="compact" onClick={onAddLesson}>Add a lesson</Button> : null}
        </Inline>
        {/* the line under the header: thin, the same grey as the tab line */}
        <Hairline />
      </Stack>
      <PathLine path={path} />
      {cs.length ? (
        <Stack space="space.025">
          {cs.map((c) => (
            <Stack key={c.id} space="space.050">
              <LessonRow concern={c} open={c.id === shownId} onOpen={onOpen} />
              {c.id === shownId ? <LessonCard concern={c} talk={talk} onAsk={onAsk} /> : null}
            </Stack>
          ))}
        </Stack>
      ) : (
        <Text size="small" color="color.text.subtle">{lessonCount === 0 ? 'No lessons learnt yet for this project. Add the first one from a 5-why or a fixed bug.' : 'No lesson learnt is about the parts this change touches.'}</Text>
      )}
    </Stack>
  );
}

// ---- the Add a lesson window: the whole lesson in one form, the 5-why helper beside it

const FOUND_OPTIONS = [{ name: 'lesson-found-in', value: 'review', label: 'Review' }, { name: 'lesson-found-in', value: 'test', label: 'Test' }, { name: 'lesson-found-in', value: 'field', label: 'Field' }];
/** The 7 fields a good lesson needs, in the order of the form. */
export const LESSON_NEEDED = [
  ['title', 'Title'], ['happened', 'What went wrong'], ['foundIn', 'Found in'], ['blocks', 'Parts'],
  ['whys', 'A why'], ['when', 'When it could happen again'], ['check', 'The check'],
];
const helperStyle = xcss({ width: '300px', minWidth: '300px', borderRadius: 'border.radius.200' });

/** An empty lesson form; the parts the change touches are ticked. */
export function emptyLesson(issueKey = null, blocks = []) {
  return { title: '', happened: '', foundIn: '', blocks: [...list(blocks)], whys: ['', '', '', '', ''], when: '', check: '', kinds: [], reviewedBy: '', source: issueKey };
}

/** The needed fields still empty, by name. */
export function lessonMissing(f = {}) {
  const has = (s) => typeof s === 'string' && s.trim() !== '';
  return LESSON_NEEDED.filter(([k]) => {
    if (k === 'foundIn') return !['review', 'test', 'field'].includes(f.foundIn);
    if (k === 'blocks') return !list(f.blocks).length;
    if (k === 'whys') return !list(f.whys).some(has);
    return !has(f[k]);
  }).map(([, label]) => label);
}

/** The form as the resolver takes it. */
export function lessonPayload(f = {}) {
  return { ...f, whys: list(f.whys).map((w) => String(w ?? '').trim()).filter(Boolean) };
}

/** A field label, with an AI tag while the field holds what the AI filled in. */
function FieldLabel({ text, needed = false, ai = false }) {
  return (
    <Inline space="space.050" alignBlock="center">
      <Text size="small" weight="bold" color="color.text.subtle">{`${text}${needed ? ' *' : ''}`}</Text>
      {ai ? <Lozenge appearance="new">AI</Lozenge> : null}
    </Inline>
  );
}

function WhyHelper({ wizard, busy, onMode, onFiveWhy, onDraft, onAsk }) {
  const mode = wizard.mode ?? 'paste';
  return (
    <Box xcss={helperStyle} padding="space.150" backgroundColor="color.background.discovery">
      <Stack space="space.100">
        <Heading size="xsmall">✦ 5-why helper</Heading>
        <Inline space="space.050">
          <Button spacing="compact" appearance={mode === 'paste' ? 'discovery' : 'subtle'} onClick={() => onMode('paste')}>Paste a 5-why</Button>
          <Button spacing="compact" appearance={mode === 'ask' ? 'discovery' : 'subtle'} onClick={() => onMode('ask')}>Ask me</Button>
        </Inline>
        {mode === 'paste' ? (
          <Stack space="space.100">
            <Text size="small">Paste the 5-why your project reviewed. The AI fills the form; you check every field.</Text>
            <TextArea label="5-why text" minimumRows={14} resize="vertical" placeholder="Paste the whole 5-why here: the problem, each why with its answer, the cause and the fix" value={wizard.fiveWhy ?? ''} onChange={(e) => onFiveWhy(e?.target?.value ?? '')} />
            <Button appearance="discovery" isDisabled={busy || !String(wizard.fiveWhy ?? '').trim()} onClick={onDraft}>✦ Fill the form</Button>
          </Stack>
        ) : (
          <Stack space="space.100">
            <Text size="small">No 5-why yet? Write what went wrong, then answer one why at a time. The AI asks the next why from your last answer.</Text>
            {wizard.question ? <Text color="color.text.discovery">{`Next: ${wizard.question}`}</Text> : null}
            <Button appearance="discovery" isDisabled={busy} onClick={onAsk}>✦ Ask the next why</Button>
          </Stack>
        )}
        <Text size="small" color="color.text.subtlest">The AI only suggests. A part it names must be in the architecture and quoted from your text.</Text>
      </Stack>
    </Box>
  );
}

function LessonForm({ wizard, blocks, onField }) {
  const f = wizard.fields;
  const ai = new Set(list(wizard.ai));
  const options = list(blocks).map((b) => ({ label: b.name ?? b.id, value: b.id }));
  const whys = list(f.whys);
  const lastFilled = whys.map((w) => String(w).trim() !== '').lastIndexOf(true);
  const nextEmpty = whys.findIndex((w) => !String(w).trim());
  return (
    <Box xcss={factValue}>
      <Stack space="space.150">
        <Stack space="space.050">
          <FieldLabel text="Title" needed ai={ai.has('title')} />
          <Textfield id="lesson-title" placeholder="One line someone would search for later" value={f.title} onChange={(e) => onField('title', e?.target?.value ?? '')} />
        </Stack>
        <Stack space="space.050">
          <FieldLabel text="What went wrong" needed ai={ai.has('happened')} />
          <TextArea id="lesson-happened" placeholder="What the tester or the customer saw" value={f.happened} onChange={(e) => onField('happened', e?.target?.value ?? '')} />
        </Stack>
        <Inline space="space.300" alignBlock="start">
          <Stack space="space.050">
            <FieldLabel text="Found in" needed ai={ai.has('foundIn')} />
            <RadioGroup name="lesson-found-in" options={FOUND_OPTIONS} value={f.foundIn} onChange={(e) => onField('foundIn', e?.target?.value ?? '')} />
          </Stack>
          <Stack space="space.050">
            <FieldLabel text="Kind of change" ai={ai.has('kinds')} />
            <Inline space="space.150">
              {CHANGE_KINDS.map((k) => <Checkbox key={k} label={k} isChecked={list(f.kinds).includes(k)} onChange={() => onField('kinds', list(f.kinds).includes(k) ? list(f.kinds).filter((x) => x !== k) : [...list(f.kinds), k])} />)}
            </Inline>
          </Stack>
        </Inline>
        <Stack space="space.050">
          <FieldLabel text="Parts of the architecture" needed ai={ai.has('blocks')} />
          <Select inputId="lesson-parts" isMulti options={options} value={options.filter((o) => list(f.blocks).includes(o.value))} onChange={(v) => onField('blocks', list(v).map((o) => o.value))} />
          <Text size="small" color="color.text.subtlest">The parts this change touches are ticked to start with.</Text>
        </Stack>
        <Stack space="space.050">
          <FieldLabel text="Why did it happen" needed ai={ai.has('whys')} />
          {whys.map((w, i) => (
            <Inline key={i} space="space.100" alignBlock="center">
              <Box xcss={whyNumber}><Lozenge appearance={i === lastFilled ? 'success' : 'default'}>{String(i + 1)}</Lozenge></Box>
              <Box xcss={factValue}>
                <Textfield
                  id={`lesson-why-${i + 1}`}
                  placeholder={i === nextEmpty && wizard.question ? wizard.question : (i === 0 ? 'Why did it happen?' : '')}
                  value={w}
                  onChange={(e) => onField('whys', whys.map((x, j) => (j === i ? (e?.target?.value ?? '') : x)))}
                />
              </Box>
            </Inline>
          ))}
          <Text size="small" color="color.text.subtlest">Stop when the cause is clear. The last one filled (green) is the cause.</Text>
        </Stack>
        <Stack space="space.050">
          <FieldLabel text="When could it happen again" needed ai={ai.has('when')} />
          <TextArea id="lesson-when" placeholder="The situation, not this bug. E.g. a part reports a value it has not read yet" value={f.when} onChange={(e) => onField('when', e?.target?.value ?? '')} />
          <Text size="small" color="color.text.subtlest">Future changes are matched on this sentence. Write it so it fits more than this one case.</Text>
        </Stack>
        <Stack space="space.050">
          <FieldLabel text="What would have found it earlier" needed ai={ai.has('check')} />
          <TextArea id="lesson-check" placeholder="The check or test, so the next team can run it" value={f.check} onChange={(e) => onField('check', e?.target?.value ?? '')} />
        </Stack>
        <Inline space="space.200" alignBlock="start" grow="fill">
          <Box xcss={factValue}>
            <Stack space="space.050">
              <FieldLabel text="Source" />
              <Textfield id="lesson-source" value={f.source ?? ''} onChange={(e) => onField('source', e?.target?.value ?? '')} />
            </Stack>
          </Box>
          <Box xcss={factValue}>
            <Stack space="space.050">
              <FieldLabel text="Reviewed by" />
              <Textfield id="lesson-reviewed" placeholder="Team or review" value={f.reviewedBy ?? ''} onChange={(e) => onField('reviewedBy', e?.target?.value ?? '')} />
            </Stack>
          </Box>
        </Inline>
      </Stack>
    </Box>
  );
}

// @doppel:req R43 -- Add a lesson: the whole lesson in one form; the 5-why helper fills it or asks the next why
export function LessonModal({ wizard, blocks = [], busy = false, onField = () => {}, onFiveWhy = () => {}, onMode = () => {}, onDraft = () => {}, onAsk = () => {}, onSave = () => {}, onClose = () => {} }) {
  if (!wizard) return null;
  const saved = wizard.page != null;
  const missing = lessonMissing(wizard.fields);
  const done = LESSON_NEEDED.length - missing.length;
  return (
    <ModalTransition>
      <Modal onClose={onClose} width="x-large">
        <ModalHeader>
          <Stack space="space.025">
            <ModalTitle>{saved ? 'Lesson saved' : 'Add a lesson learnt'}</ModalTitle>
            {!saved ? <Text size="small" color="color.text.subtle">{`${wizard.fields?.source ? `From ${wizard.fields.source} · ` : ''}saved as a page in Confluence, labelled lessons-learnt`}</Text> : null}
          </Stack>
        </ModalHeader>
        <ModalBody>
          {saved ? (
            <Stack space="space.100">
              <Text>{`Saved as "${wizard.page?.title ?? 'the lesson'}". It now counts for every change request on these parts.`}</Text>
              {wizard.page?.link ? <Link href={wizard.page.link} openNewTab>Open the page</Link> : null}
            </Stack>
          ) : (
            <Stack space="space.150">
              <Inline space="space.200" alignBlock="start" grow="fill">
                <WhyHelper wizard={wizard} busy={busy} onMode={onMode} onFiveWhy={onFiveWhy} onDraft={onDraft} onAsk={onAsk} />
                <LessonForm wizard={wizard} blocks={blocks} onField={onField} />
              </Inline>
              {wizard.error ? <SectionMessage appearance="error"><Text>{wizard.error}</Text></SectionMessage> : null}
            </Stack>
          )}
        </ModalBody>
        <ModalFooter>
          {saved ? <Button appearance="primary" onClick={onClose}>Close</Button> : (
            <Box xcss={fullWidth}>
              <Inline space="space.100" alignBlock="center" spread="space-between">
                <Inline space="space.100" alignBlock="center">
                  <Box xcss={meterStyle}><ProgressBar value={done / LESSON_NEEDED.length} appearance={missing.length ? 'default' : 'success'} ariaLabel="Needed fields filled" /></Box>
                  <Text size="small" color="color.text.subtle">{missing.length ? `${done} of ${LESSON_NEEDED.length} needed fields · missing: ${missing.join(', ')}` : `A good lesson: all ${LESSON_NEEDED.length} needed fields`}</Text>
                </Inline>
                <Inline space="space.100">
                  <Button appearance="subtle" onClick={onClose}>Cancel</Button>
                  <Button appearance="primary" isDisabled={busy || missing.length > 0} onClick={onSave}>Save lesson</Button>
                </Inline>
              </Inline>
            </Box>
          )}
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// @doppel:req R44,R53 -- attachments that were not read, with the reason; pictures apart, with what to do about them
export function NotReadList({ notRead }) {
  const items = list(notRead);
  if (items.length === 0) return null;
  const pictures = items.filter((a) => a.picture);
  const others = items.filter((a) => !a.picture);
  return (
    <SectionMessage appearance="information" title="Not read">
      {pictures.length ? (
        <Text>{`${pictures.length === 1 ? 'A picture is' : 'Pictures are'} not read: ${pictures.map((a) => a.filename ?? 'picture').join(', ')}. If ${pictures.length === 1 ? 'it shows' : 'one shows'} something the change depends on, write what it shows in one sentence in the description.`}</Text>
      ) : null}
      {others.map((a, i) => <Text key={a.id ?? i}>{`${a.filename ?? 'attachment'}: ${a.reason ?? 'not read'}`}</Text>)}
    </SectionMessage>
  );
}

/** The views from the top one down to `viewId` in the picker outline. */
export function pickPath(outline, viewId) {
  const views = list(outline?.views);
  const out = [];
  for (let v = views.find((x) => x.id === viewId), guard = 0; v && guard < 20; guard++) {
    out.unshift(v);
    v = v.parent ? views.find((x) => x.id === v.parent) : null;
  }
  return out;
}

/** What the frame needs in pick mode: the view's image, the picked parts, and the parts that open into a view. */
export function pickPayload(panel, { viewId = null, images = {}, picked = [] } = {}) {
  const outline = panel?.pick ?? {};
  const id = viewId ?? outline.start ?? null;
  const view = list(outline.views).find((v) => v.id === id) ?? null;
  return {
    mode: 'pick',
    issueKey: panel?.issueKey ?? null,
    viewId: id,
    image: images?.[id] ?? null,
    picked: list(picked),
    opens: list(view?.opens).map((o) => o.block),
  };
}

const SUGGESTION_WHY = { 'file name': (s) => `the file name ${s.quote}` };
const suggestionReason = (s) => (SUGGESTION_WHY[s.why]?.(s) ?? (s.quote ? `"${s.quote}"` : 'possible'));

// @doppel:req R43,R53 -- the part picker: likely parts first, then the diagram, one view at a time, with search as a fallback
export function PartPicker({ panel, picked = [], viewId = null, image = null, loading = false, error = null, onTogglePart = () => {}, onSetParts = () => {}, onPickView = () => {} }) {
  const outline = panel?.pick ?? {};
  const id = viewId ?? outline.start ?? null;
  const path = pickPath(outline, id);
  const view = path[path.length - 1] ?? null;
  const names = new Map(list(panel?.checklist).map((b) => [b.id, b.name ?? b.id]));
  const titles = new Map(list(outline.views).map((v) => [v.id, v.title ?? v.id]));
  const option = (b) => ({ label: `${b.name ?? b.id}${b.view && titles.has(b.view) ? ` · ${titles.get(b.view)}` : ''}`, value: b.id });
  const options = [...list(panel?.checklist)].sort((a, b) => String(titles.get(a.view) ?? '').localeCompare(String(titles.get(b.view) ?? '')) || String(a.name).localeCompare(String(b.name))).map(option);
  const likely = list(panel?.suggestions).filter((s) => names.has(s.id));
  if (names.size === 0) return <Text>The published architecture has no parts.</Text>;
  return (
    <Stack space="space.100">
      <Heading size="small">Which parts does the change affect?</Heading>
      {likely.length ? (
        <Stack space="space.050">
          <Text size="small" color="color.text.subtle">Likely, not confirmed:</Text>
          {likely.map((s) => (
            <Inline key={s.id} space="space.100" alignBlock="center">
              <Button spacing="compact" appearance={picked.includes(s.id) ? 'primary' : 'default'} onClick={() => onTogglePart(s.id)}>
                {`${picked.includes(s.id) ? '✓' : '+'} ${s.name ?? names.get(s.id)}`}
              </Button>
              <Text size="small" color="color.text.subtle">{suggestionReason(s)}</Text>
            </Inline>
          ))}
        </Stack>
      ) : null}
      <Text size="small" color="color.text.subtle">Click the parts in the diagram. A part with its own diagram opens with the button below.</Text>
      {path.length > 1 ? (
        <Inline space="space.050" alignBlock="center" shouldWrap>
          {path.map((v, i) => (i < path.length - 1
            ? <Button key={v.id} appearance="subtle" spacing="compact" onClick={() => onPickView(v.id)}>{`${v.title} ›`}</Button>
            : <Text key={v.id} weight="bold">{v.title}</Text>))}
        </Inline>
      ) : null}
      {error ? <SectionMessage appearance="warning"><Text>{`The diagram could not be shown: ${error}. Find the parts by name below.`}</Text></SectionMessage>
        : loading || !image ? <Text size="small" color="color.text.subtle">{loading ? 'Loading the diagram…' : 'This view has no diagram. Find the parts by name below.'}</Text>
          : <Frame resource={DIAGRAM_FRAME} />}
      {list(view?.opens).length ? (
        <Inline space="space.050" alignBlock="center" shouldWrap>
          {view.opens.map((o) => (
            <Button key={o.view} spacing="compact" onClick={() => onPickView(o.view)}>{`Open ${names.get(o.block) ?? titles.get(o.view) ?? o.view} ›`}</Button>
          ))}
        </Inline>
      ) : null}
      <Select
        label="Picked parts" name="picked-parts" isMulti isSearchable isClearable
        placeholder="Type to find a part by name"
        options={options}
        value={options.filter((o) => picked.includes(o.value))}
        onChange={(v) => onSetParts(list(Array.isArray(v) ? v : v ? [v] : []).map((o) => o?.value).filter(Boolean))}
      />
    </Stack>
  );
}

// @doppel:req R43,R44,R53 -- "Not enough to judge impact": depth, what is missing, the part picker, the kinds of change and a short description
export function InsufficientForm({ panel, form, busy = false, error = null, pick = {}, onTogglePart = () => {}, onSetParts = () => {}, onPickView = () => {}, onToggleKind = () => {}, onDescription = () => {}, onSave = () => {}, onDecideNewPart = null }) {
  const selectedBlocks = list(form?.blocks);
  const selectedKinds = list(form?.changeKinds);
  return (
    <Stack space="space.150">
      <NewPartCard card={panel?.newPart ?? null} busy={busy} onDecide={onDecideNewPart} />
      <SectionMessage appearance="warning" title={panel?.message ?? 'Not enough to judge impact'}>
        <Text>{`Depth: ${panel?.depth ?? 'Generic'}`}</Text>
        {list(panel?.missing).map((m, i) => <Text key={i}>{`Missing: ${m}`}</Text>)}
      </SectionMessage>
      <NotReadList notRead={panel?.notRead} />
      <PartPicker
        panel={panel} picked={selectedBlocks} viewId={pick.viewId ?? null} image={pick.image ?? null} loading={!!pick.loading} error={pick.error ?? null}
        onTogglePart={onTogglePart} onSetParts={onSetParts} onPickView={onPickView}
      />
      <Heading size="small">Kind of change</Heading>
      <Inline space="space.200">
        {CHANGE_KINDS.map((k) => <Checkbox key={k} label={k} isChecked={selectedKinds.includes(k)} onChange={() => onToggleKind(k)} />)}
      </Inline>
      <TextArea label="Short description" value={form?.description ?? ''} onChange={(e) => onDescription((e?.target?.value ?? String(e ?? '')).slice(0, MAX_DESCRIPTION))} />
      {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
      <Inline><Button appearance="primary" isDisabled={busy || (selectedBlocks.length === 0 && selectedKinds.length === 0)} onClick={onSave}>Save and analyse</Button></Inline>
    </Stack>
  );
}

/**
 * The whole panel as a tree; all state comes in through props so the tree can be rendered without hooks.
 *   openId      row whose details are open
 *   selectedId  row the diagram focuses on (stays after the details close)
 *   filter      block clicked in the diagram; only its rows are listed
 */
// Open rows under small HIGH / MEDIUM / LOW labels.
function RowGroups({ rows, selectedId, onOpen }) {
  return SEVERITIES.map((sev) => {
    const rs = rows.filter((r) => r.severity === sev);
    if (rs.length === 0) return null;
    return (
      <Stack key={sev} space="space.050">
        <Text size="small" weight="bold" color="color.text.subtlest">{sev.toUpperCase()}</Text>
        {rs.map((r) => <RiskRow key={r.id} row={r} selected={r.id === selectedId} onOpen={onOpen} />)}
      </Stack>
    );
  });
}

// @doppel:req R43 -- what the diagram is limited to, in words: one part's risks, or the parts of the risk last opened
export function FilterLine({ filter, selectedId, blockName, openCount, inside = null, selectedTitle = null, onShowAll, onView = () => {} }) {
  if (!filter && !selectedId) return null;
  const short = (s) => (s.length > 70 ? `${s.slice(0, 69).replace(/\s+\S*$/, '')}…` : s);
  // a grey strip, only while a part or a risk is picked, with one button to show everything again
  return (
    <Box padding="space.100" backgroundColor="color.background.neutral" xcss={boxStyle}>
      <Inline space="space.100" alignBlock="center" spread="space-between" shouldWrap>
        <Text size="small">
          {filter ? `Risks on ${blockName} (${openCount} open)`
            : selectedTitle ? `On the diagram: ${short(selectedTitle)}`
              : 'On the diagram: the parts of the risk you opened'}
        </Text>
        <Inline space="space.050" alignBlock="center">
          {filter && inside ? <Button appearance="subtle" spacing="compact" onClick={() => onView(inside.id)}>{`Open ${inside.title} ›`}</Button> : null}
          <Button appearance="subtle" spacing="compact" onClick={onShowAll}>{filter ? 'Show all' : 'Show all risks'}</Button>
        </Inline>
      </Inline>
    </Box>
  );
}

/** The view the panel shows: the chosen one, else the first. */
export const currentView = (panel, viewId) => list(panel?.views).find((v) => v.id === viewId) ?? list(panel?.views)[0] ?? panel?.view ?? null;

// @doppel:req R43 -- one button per touched view, with its open risks; shown when the change touches more than one view
export function ViewSwitcher({ panel, viewId, onView = () => {} }) {
  const views = list(panel?.views);
  if (views.length < 2) return null;
  const shown = currentView(panel, viewId);
  return (
    <Inline space="space.050" alignBlock="center" shouldWrap>
      <Text size="small" color="color.text.subtle">{`${views.length} views touched:`}</Text>
      {views.map((v) => (
        <Button key={v.id} spacing="compact" appearance={v.id === shown?.id ? 'primary' : 'subtle'} onClick={() => onView(v.id)}>
          {`${v.title}${v.open ? ` · ${v.open} open` : ''}`}
        </Button>
      ))}
    </Inline>
  );
}

// @doppel:req R43,R45 -- what the risks were checked against, and a warning when the diagrams do not match the approved architecture
/** While Refresh runs: a spinner and what is happening, so a press is seen to do something (the AI makes it take seconds). */
export function RefreshingNote() {
  return (
    <Inline space="space.050" alignBlock="center">
      <Spinner size="small" label="Refreshing" />
      <Text size="small" color="color.text.subtle">Reading the architecture and lessons again...</Text>
    </Inline>
  );
}

/** "Architecture and lessons read 12 minutes ago. Refresh now": shown only when this open used held lookups. */
export function RefreshLine({ lookups = null, busy = false, refreshing = false, onRefresh = null }) {
  if (!lookups || typeof lookups !== 'object') return null;
  return (
    <Inline space="space.100" alignBlock="center">
      {refreshing ? <RefreshingNote /> : <Text size="small" color="color.text.subtle">{lookups.readAgo ? `Architecture and lessons read ${lookups.readAgo} ago.` : 'Architecture and lessons read just now.'}</Text>}
      {onRefresh ? <Button appearance="subtle" spacing="compact" isDisabled={busy || refreshing} onClick={() => onRefresh()}>{refreshing ? 'Refreshing...' : 'Refresh now'}</Button> : null}
    </Inline>
  );
}

export function SnapshotLine({ panel }) {
  const s = panel?.snapshot;
  if (!s) return null;
  return (
    <Stack space="space.050">
      {/* the line itself sits in the architecture box, short; an older panel without it keeps the long line here */}
      {s.line && !s.checked ? <Text size="small" color="color.text.subtle">{s.line}</Text> : null}
      {list(s.warnings).length ? (
        <SectionMessage appearance="warning" title="The diagrams may not match the approved architecture">
          {s.warnings.map((w, i) => <Text key={i}>{w}</Text>)}
          <Text>To fix: publish the architecture again from Doppelgeist; it writes the diagrams and the architecture together. The risks are still right: they come from the architecture itself, the diagrams are only the picture.</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

// @doppel:req R43 -- full screen: the same Frame in a wide modal, with the open rows of the clicked block below it
// A risk clicked in full screen shows its details under the diagram (no second modal), with Back to the list.
export function FullScreen({
  panel, rows, filter, selectedId, blockName, openRow = null, note = '', checked = [], busy = false, error = null, viewId = null, inside = null,
  onOpen, onBack, onNote, onCheck, onMark, onShowAll, onExit, onView = () => {}, onAsk = null, talk = null,
}) {
  return (
    <ModalTransition>
      <Modal onClose={onExit} width="95%" label="Architecture diagram">
        <ModalHeader><ModalTitle>{`Architecture · ${currentView(panel, viewId)?.title ?? ''}`}</ModalTitle></ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <ViewSwitcher panel={panel} viewId={viewId} onView={onView} />
            <Frame resource={DIAGRAM_FRAME} />
            {openRow ? (
              <Stack space="space.100">
                <Inline><Button appearance="subtle" spacing="compact" onClick={onBack}>‹ Back to the list</Button></Inline>
                <Heading size="small">{titleText(openRow)}</Heading>
                <RowDetails row={openRow} note={note} onNote={onNote} checked={checked} onCheck={onCheck} error={error} onAsk={onAsk} talk={talk} />
              </Stack>
            ) : (
              <Stack space="space.150">
                <FilterLine filter={filter} selectedId={selectedId} selectedTitle={rows.find((r) => r.id === selectedId)?.title ?? null} blockName={blockName} openCount={rows.length} inside={inside} onShowAll={onShowAll} onView={onView} />
                {filter ? <RowGroups rows={rows} selectedId={selectedId} onOpen={onOpen} /> : (
                  <Text size="small" color="color.text.subtle">Click a block to list its open risks.</Text>
                )}
              </Stack>
            )}
          </Stack>
        </ModalBody>
        <ModalFooter>
          {openRow?.state === 'open' ? <Button appearance="primary" isDisabled={busy} onClick={() => onMark(openRow)}>Mark handled</Button> : null}
          <Button appearance="subtle" onClick={onExit}>Close</Button>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

/** "13 Dec, 09:10" in the viewer's time zone. */
export const timeOf = (at) => {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  const two = (n) => String(n).padStart(2, '0');
  return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}, ${two(d.getHours())}:${two(d.getMinutes())}`;
};

// @doppel:req R43,R45 -- the timeline, newest first: when, what happened to the ticket, and what it did to the questions;
// what came after this person's last visit has a dot
export function TimelineList({ events = [] }) {
  const es = list(events);
  if (es.length === 0) return <Text size="small" color="color.text.subtle">Nothing recorded yet. Changes to the ticket show here from the next analysis on.</Text>;
  return (
    <Stack space="space.0">
      {es.map((e, i) => (
        <Box key={`${e.at}-${i}`} padding="space.075">
          <Inline space="space.150" alignBlock="start" alignInline="start" grow="fill">
            <Box xcss={timeColumn}><Text size="small" color="color.text.subtlest">{timeOf(e.at)}</Text></Box>
            <Stack space="space.025">
              {list(e.what).map((w, j) => (
                <Text key={`w${j}`} weight="semibold">{`${e.fresh && j === 0 ? '● ' : ''}${w}`}</Text>
              ))}
              {list(e.effects).map((x, j) => <Text key={`x${j}`} size="small" color="color.text.subtle">{x}</Text>)}
            </Stack>
          </Inline>
        </Box>
      ))}
    </Stack>
  );
}

// @doppel:req R43,R44 -- one tab per phase, Design & code then Verify; the tab of the current phase is selected and
// says "now". It lists the questions of now (open, AI suggestions, handled, gone) as short rows; a click opens a row's
// card under it. The other tab lists, in verify, what design and code asked and the answers; in design and code, what
// verify will ask.
const counted = (parts) => parts.filter(([n]) => n > 0).map(([n, w]) => `${n} ${w}`).join(' · ');

// @doppel:req R43 -- who moved the ticket to its stage and when: a person with the button, a reopen, or kept from before
export function MoveLine({ stage = 'build', move = null }) {
  if (!move?.at) return null;
  const when = shortDate(move.at);
  const subtle = (t) => <Text size="small" color="color.text.subtle">{t}</Text>;
  if (move.reason === 'reopened') return subtle(`Reopened on ${when}: back to ${STAGE_LABEL.build}`);
  if (move.reason === 'kept' || !move.by) return subtle(`${STAGE_LABEL[stage] ?? stage} since ${when}`);
  return (
    <Inline space="space.050" alignBlock="center" shouldWrap>
      {subtle(stage === 'verify' ? 'Verify started by' : 'Moved back by')}
      {ACCOUNT_ID.test(move.by) ? <User accountId={move.by} /> : subtle(move.by)}
      {subtle(`on ${when}`)}
    </Inline>
  );
}

// @doppel:req R43 -- the one control that moves the stage, for everyone: on the tab of the other stage. A tab only looks.
function StageButton({ to, busy = false, onStage = null }) {
  if (!onStage) return null;
  const verify = to === 'verify';
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Button appearance={verify ? 'primary' : 'default'} spacing="compact" isDisabled={busy} onClick={() => onStage(to)}>
        {verify ? 'Start verifying' : 'Back to design & code'}
      </Button>
      <Text size="small" color="color.text.subtle">
        {verify ? 'Moves this ticket to Verify for everyone. The Design & code answers are kept.' : 'Moves this ticket back for everyone. The Verify answers are kept.'}
      </Text>
    </Inline>
  );
}

export function PhaseTabs({
  stage = 'build', rows = [], statusName = null, filter = null, selectedId = null, rowOpenId = null, tab = null,
  timeline = null, freshCount = 0,
  checkedOf = () => [], onTab = () => {}, onToggleRow = () => {}, onDetails = () => {}, onCheck = () => {}, onAsk = null,
  showLow = false, onShowLow = () => {}, onSkip = null,
  stageMove = null, onStage = null, busy = false,
}) {
  const rs = list(rows);
  const nowRows = rs.filter((r) => !r.later);
  const openRule = nowRows.filter((r) => r.state === 'open' && !r.suggestion);
  const openAi = nowRows.filter((r) => r.state === 'open' && r.suggestion);
  const handled = nowRows.filter((r) => r.state === 'handled');
  const gone = nowRows.filter((r) => r.state === 'closed');
  const openCount = openRule.length + openAi.length;
  // @doppel:req R43 -- low questions fold into one line under the others, unless one of them is open or selected
  const main = openRule.filter((r) => r.severity !== 'low');
  const lows = openRule.filter((r) => r.severity === 'low');
  const showLows = showLow || lows.some((r) => r.id === rowOpenId || r.id === selectedId);
  // an opened row's card starts under its question, as the question does (no line between rows: a 1px line drawn on a
  // scaled screen comes out one or two pixels thick, so the rows looked uneven)
  const rowList = (xs) => xs.map((r) => (
    <Stack key={r.id} space="space.050">
      <RiskRow row={r} selected={r.id === selectedId} open={r.id === rowOpenId} progress={progressOf(r, checkedOf(r.id))} onOpen={onToggleRow} />
      {r.id === rowOpenId ? (
        <Box paddingInlineStart="space.075" paddingBlockEnd="space.100">
          <Inline space="space.100" alignBlock="start" alignInline="start" grow="fill">
            <Box xcss={lozengeColumn} />
            <Box xcss={factValue}>
              <RowCard row={r} checked={checkedOf(r.id)} onCheck={(c) => onCheck(c, r.id)} onDetails={onDetails} onAsk={onAsk} onTab={onTab} onSkip={onSkip} />
            </Box>
          </Inline>
        </Box>
      ) : null}
    </Stack>
  ));
  const current = (
    <Stack space="space.050">
      <Text size="small" color="color.text.subtle">
        {['Now', statusName, counted([[openCount, 'open'], [handled.length, 'handled'], [gone.length, 'gone']]) || 'Nothing to ask'].filter(Boolean).join(' · ')}
      </Text>
      <MoveLine stage={stage} move={stageMove} />
      {rowList(main)}
      {lows.length && main.length ? (
        <Box paddingInlineStart="space.075">
          <Inline space="space.100" alignBlock="center">
            <Box xcss={lozengeColumn} />
            <Button appearance="subtle" spacing="compact" onClick={() => onShowLow(!showLows)}>{showLows ? `Hide ${lows.length} low` : `Show ${lows.length} low`}</Button>
          </Inline>
        </Box>
      ) : null}
      {showLows || !main.length ? rowList(lows) : null}
      {rowList([...openAi, ...handled, ...gone])}
      {openCount === 0 ? <Text size="small" color="color.text.subtle">{filter ? 'Nothing open on this part.' : 'Nothing open.'}</Text> : null}
    </Stack>
  );
  const ruleRows = rs.filter((r) => !r.suggestion);
  let otherLabel;
  let other;
  if (stage === 'verify') {
    const asked = ruleRows.filter((r) => r.earlier);
    const answered = asked.filter((r) => r.earlier.handled);
    otherLabel = asked.length ? `${STAGE_LABEL.build} (${answered.length}/${asked.length})` : STAGE_LABEL.build;
    const back = <StageButton to="build" busy={busy} onStage={onStage} />;
    other = asked.length ? (
      <Stack space="space.050">
        {back}
        {asked.map((r) => (
          <Box key={r.id} padding="space.075">
            <Inline space="space.100" alignBlock="start">
              <Box xcss={lozengeColumn}><Lozenge appearance={r.earlier.handled ? 'success' : 'default'}>{r.earlier.handled ? 'Handled' : 'Not answered'}</Lozenge></Box>
              <Stack space="space.025">
                <Text>{marked(r.earlier.titleMarks ?? r.earlier.title)}</Text>
                {r.earlier.handled ? <AnswerLine mark={r.earlier.handled} /> : null}
              </Stack>
            </Inline>
          </Box>
        ))}
      </Stack>
    ) : <Stack space="space.050">{back}<Text size="small" color="color.text.subtle">Nothing was asked in design and code.</Text></Stack>;
  } else {
    const coming = ruleRows.filter((r) => r.next && !r.later);
    const laterRows = rs.filter((r) => r.later && r.state === 'open');
    const n = coming.length + laterRows.length;
    otherLabel = n ? `${STAGE_LABEL.verify} (${n})` : STAGE_LABEL.verify;
    const start = <StageButton to="verify" busy={busy} onStage={onStage} />;
    other = n ? (
      <Stack space="space.050">
        {start}
        <Text size="small" color="color.text.subtle">{`Asked once verifying starts: ${n} question${n === 1 ? '' : 's'}.`}</Text>
        {coming.map((r) => (
          <Box key={r.id} padding="space.075">
            <Inline space="space.100" alignBlock="start">
              <Box xcss={lozengeColumn}><Lozenge>Later</Lozenge></Box>
              <Stack space="space.025">
                <Text color="color.text.subtle">{marked(r.next.titleMarks ?? r.next.title)}</Text>
                {r.next.before ? <Text size="small" color="color.text.subtlest">{'Before release: '}{marked(r.next.beforeMarks ?? r.next.before)}</Text> : null}
              </Stack>
            </Inline>
          </Box>
        ))}
        {rowList(laterRows)}
      </Stack>
    ) : <Stack space="space.050">{start}<Text size="small" color="color.text.subtle">Nothing more to ask in verify.</Text></Stack>;
  }
  // short labels, plain text (a tab shows text only): the phase of now by its name, the others with a count
  const nowLabel = STAGE_LABEL[stage] ?? STAGE_LABEL.build;
  const tabs = stage === 'verify'
    ? [{ key: 'build', label: otherLabel, body: other }, { key: 'verify', label: nowLabel, body: current }]
    : [{ key: 'build', label: nowLabel, body: current }, { key: 'verify', label: otherLabel, body: other }];
  if (Array.isArray(timeline)) tabs.push({ key: 'timeline', label: freshCount ? `Timeline (${freshCount} new)` : 'Timeline', body: <TimelineList events={timeline} /> });
  const selected = Math.max(0, STAGE_ORDER.indexOf(tab ?? stage));
  return (
    <Tabs id="phase-tabs" selected={selected} onChange={(i) => onTab(STAGE_ORDER[i] ?? stage)}>
      <TabList>{tabs.map((t) => <Tab key={t.key}>{t.label}</Tab>)}</TabList>
      {tabs.map((t) => (
        <TabPanel key={t.key}>
          <Box paddingBlock="space.100" xcss={fullWidth}>{t.body}</Box>
        </TabPanel>
      ))}
    </Tabs>
  );
}

export function PanelView({
  panel, openId = null, selectedId = null, filter = null, expanded = false, viewId = null, tab = null, rowOpenId = null, detailTab = null,
  note = '', checked = [], checkedOf = null, busy = false, markError = null, form = null, formError = null,
  onOpen = () => {}, onClose = () => {}, onNote = () => {}, onCheck = () => {}, onMark = () => {}, onShowAll = () => {}, onTab = () => {}, onToggleRow = () => {},
  showLow = false, onShowLow = () => {}, onSkip = null, onStage = null,
  onExpand = () => {}, onView = () => {}, onAsk = null, askError = null, onSources = null,
  pick = {}, onTogglePart, onSetParts, onPickView, onToggleKind, onDescription, onSave,
  onDecideNewPart = null, onAddLesson = null, onRefresh = null, refreshing = false, lessonWizard = null, lessonProps = {}, lessonOpenId = undefined, onLessonOpen = () => {},
  talk = null,
}) {
  if (panel?.status === 'insufficient') {
    return (
      <Stack space="space.100">
        <InsufficientForm
          panel={panel} form={form ?? { blocks: [], changeKinds: panel.changeKinds, description: panel.description }}
          busy={busy} error={formError} pick={pick}
          onTogglePart={onTogglePart} onSetParts={onSetParts} onPickView={onPickView}
          onToggleKind={onToggleKind} onDescription={onDescription} onSave={onSave}
          onDecideNewPart={onDecideNewPart}
        />
        <RefreshLine lookups={panel?.lookups ?? null} busy={busy} refreshing={refreshing} onRefresh={onRefresh} />
      </Stack>
    );
  }
  const message = statusMessage(panel, { onSettings: onSources });
  const ok = panel?.status === 'ok';
  const rows = list(panel?.rows);
  const open = rows.find((r) => r.id === openId) ?? null;
  const shown = filter ? rowsOfBlock(rows, filter, { all: true }) : rows;
  // the open rows of the current phase (the full screen lists them for a clicked part)
  const openRows = shown.filter((r) => r.state === 'open' && !r.later && !r.suggestion);
  const stage = panel?.stage ?? 'build';
  const blockName = filter ? (panel?.blockNames?.[filter] ?? filter) : null;
  const notRun = list(panel?.notRun);
  const view = currentView(panel, viewId);
  // a block with an inside view: "Open <view> ›" next to its filter
  const inside = filter ? list(panel?.views).find((v) => v.detailOf === filter && v.id !== view?.id) ?? null : null;
  return (
    <Stack space="space.150">
      {ok ? <SummaryLine panel={panel} /> : null}
      {message}
      {ok ? <ViewSwitcher panel={panel} viewId={view?.id} onView={onView} /> : null}
      {ok && view ? (
        !view.image ? <Text>{`The view "${view.title ?? view.id}" has no diagram image.`}</Text>
          // One Frame per module: while the diagram is in full screen, the panel shows a line instead.
          : expanded ? (
            <Inline space="space.100" alignBlock="center">
              <Text size="small" color="color.text.subtle">The diagram is open in full screen.</Text>
              <Button appearance="subtle" spacing="compact" onClick={() => onExpand(false)}>Close full screen</Button>
            </Inline>
          ) : <Frame resource={DIAGRAM_FRAME} />
      ) : null}
      {ok ? <ArchitectureBox panel={panel} /> : null}
      {ok ? <AskLine onAsk={onAsk} sources={panel.sources} onSources={onSources} error={askError} lookups={panel.lookups ?? null} busy={busy} refreshing={refreshing} onRefresh={onRefresh} /> : null}
      {ok ? <CodeLine panel={panel} /> : null}
      {ok ? <SnapshotLine panel={panel} /> : null}
      {/* a panel with the Ask row shows the age there; the others (no pages, an unreadable model) say it on a line */}
      {ok ? null : <RefreshLine lookups={panel?.lookups ?? null} busy={busy} refreshing={refreshing} onRefresh={onRefresh} />}
      {ok ? <HistoryBlock history={panel.history} /> : null}
      {list(panel?.unknownLabels).map((l, i) => (
        <SectionMessage key={i} appearance="warning"><Text>{`The CR label "${typeof l === 'string' ? l : (l.label ?? l.block ?? JSON.stringify(l))}" names a part that is not in the approved architecture. If it is a new part, the architecture needs an update and a review first.`}</Text></SectionMessage>
      ))}
      {ok && list(panel.impacted).length === 0 ? (
        <SectionMessage appearance="information"><Text>No block was matched. Add block:&lt;block id&gt; labels to the change request.</Text></SectionMessage>
      ) : null}
      {ok ? <NewPartCard card={panel.newPart ?? null} busy={busy} onDecide={panel?.history?.frozen ? null : onDecideNewPart} /> : null}
      {ok ? <LessonsBlock concerns={panel.concerns} lessonCount={panel.lessonCount ?? null} path={panel.path} openId={lessonOpenId} onOpen={onLessonOpen} onAddLesson={panel?.history?.frozen ? null : onAddLesson} talk={panel?.history?.frozen ? null : talk} onAsk={onAsk ? (c) => onAsk({ lesson: c }) : null} /> : null}
      <FilterLine filter={filter} selectedId={selectedId} selectedTitle={rows.find((r) => r.id === selectedId)?.title ?? null} blockName={blockName} openCount={openRows.length} inside={inside} onShowAll={onShowAll} onView={onView} />
      {markError && !open ? <SectionMessage appearance="error"><Text>{markError}</Text></SectionMessage> : null}
      {ok && rows.length > 0 ? (
        <PhaseTabs
          stage={stage} rows={shown} statusName={panel?.statusName ?? null} filter={filter} selectedId={selectedId} rowOpenId={rowOpenId} tab={tab}
          timeline={Array.isArray(panel?.timeline) ? panel.timeline : null} freshCount={panel?.freshCount ?? 0}
          checkedOf={checkedOf ?? ((id) => (id === openId ? checked : []))} onTab={onTab} onToggleRow={onToggleRow}
          onDetails={onOpen} onCheck={onCheck} onAsk={onAsk} showLow={showLow} onShowLow={onShowLow} onSkip={onSkip}
          stageMove={panel?.stageMove ?? null} busy={busy} onStage={panel?.history?.frozen ? null : onStage}
        />
      ) : null}
      {notRun.length ? (
        <Text size="small" color="color.text.subtlest">
          {`${notRun.length} check${notRun.length === 1 ? '' : 's'} not run: ${notRun.join(' ')}`}
        </Text>
      ) : null}
      {ok && expanded && view?.image ? (
        <FullScreen
          panel={panel} rows={openRows} filter={filter} selectedId={selectedId} blockName={blockName}
          openRow={open} note={note} checked={checked} busy={busy} error={markError} viewId={view?.id} inside={inside} onView={onView}
          onOpen={onOpen} onBack={onClose} onNote={onNote} onCheck={onCheck} onMark={onMark} onShowAll={onShowAll} onExit={() => onExpand(false)} onAsk={onAsk}
          talk={panel?.history?.frozen ? null : talk}
        />
      ) : null}
      {open && !(ok && expanded && view?.image) ? (
        <RowModal row={open} note={note} onNote={onNote} checked={checked} onCheck={onCheck} onMark={onMark} onClose={onClose} busy={busy} error={markError} onAsk={onAsk} startTab={detailTab} talk={panel?.history?.frozen ? null : talk} />
      ) : null}
      {ok && lessonWizard ? (
        <LessonModal
          wizard={lessonWizard} busy={busy}
          blocks={Object.entries(panel?.blockNames ?? {}).map(([id, name]) => ({ id, name })).sort((a, b) => String(a.name).localeCompare(String(b.name)))}
          {...lessonProps}
        />
      ) : null}
    </Stack>
  );
}

/** What the diagram frame needs: the image, the direct blocks, the rows (ids, blocks, links, state) and the focus. */
export function diagramPayload(panel, { selectedId = null, filter = null, expanded = false, viewId = null } = {}) {
  const view = currentView(panel, viewId);
  return {
    issueKey: panel?.issueKey ?? null,
    viewId: view?.id ?? null,
    image: view?.image ?? null,
    direct: list(panel?.directBlocks),
    rows: list(panel?.rows).map((r) => ({ id: r.id, state: r.state, severity: r.severity, blocks: r.blocks, edges: r.edges })),
    selected: selectedId,
    filter,
    expanded,
  };
}

// @doppel:req R43 -- load the panel through the resolver; Mark handled stores the note and reloads
export const IssuePanel = () => {
  const [state, setState] = useState({ loading: true, panel: null, error: null });
  const [openId, setOpenId] = useState(null);
  const [note, setNote] = useState('');
  // the ticked checks per row, kept while the panel is open, so a card closed and opened again keeps them
  const [ticks, setTicks] = useState({});
  const checkedOf = (id) => list(ticks[id]);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [markError, setMarkError] = useState(null);
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState(null);

  // refresh: ask Confluence again instead of using the lookups the project holds
  const load = useCallback(async (refresh = false) => {
    try {
      const r = await (refresh === true ? invoke('getPanel', { refresh: true }) : invoke('getPanel'));
      if (r?.ok && r.panel?.status === 'insufficient') {
        setForm((f) => f ?? { blocks: [], changeKinds: list(r.panel.changeKinds), description: r.panel.description ?? '' });
      }
      setState(r?.ok ? { loading: false, panel: r.panel, error: null } : { loading: false, panel: null, error: r?.error ?? 'The panel could not be loaded.' });
    } catch (e) {
      setState({ loading: false, panel: null, error: e?.message ?? 'The panel could not be loaded.' });
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  // @doppel:req R43 -- the diagram frame: clicks on a block filter the rows, a click outside the blocks shows all again
  const [selectedId, setSelectedId] = useState(null);
  const [filter, setFilter] = useState(null);
  const [expanded, setExpanded] = useState(false);
  // the phase tab shown (null: the current phase), the row whose card is open, the tab the details window opens on
  const [tab, setTab] = useState(null);
  const [rowOpenId, setRowOpenId] = useState(null);
  const [detailTab, setDetailTab] = useState(null);
  const [showLow, setShowLow] = useState(false);
  const [viewId, setViewId] = useState(null);
  // Another view: the filter was a block of the old view, so it goes.
  const showView = useCallback((id) => { setViewId(id); setFilter(null); }, []);
  // a row picked: the diagram shows it, on a view that draws its parts
  const focusRow = (id) => {
    const row = list(state.panel?.rows).find((r) => r.id === id);
    if (row) setViewId((v) => viewOfRow(row, list(state.panel?.views), v ?? list(state.panel?.views)[0]?.id ?? null));
    setSelectedId(id);
  };
  // Leaving full screen closes details opened there, so they do not pop up again as a modal.
  const expandTo = useCallback((v) => { setExpanded(v); if (!v) setOpenId(null); }, []);
  // @doppel:req R53 -- the part picker: one view at a time, its diagram read when it is first opened
  const insufficient = state.panel?.status === 'insufficient';
  const [pickViewId, setPickViewId] = useState(null);
  const [pickImages, setPickImages] = useState({});
  const [pickLoading, setPickLoading] = useState(false);
  const [pickError, setPickError] = useState(null);
  const pickId = pickViewId ?? state.panel?.pick?.start ?? null;
  useEffect(() => {
    if (!insufficient || !pickId || pickId in pickImages) return undefined;
    let gone = false;
    setPickLoading(true);
    setPickError(null);
    invoke('getPickView', { viewId: pickId })
      .then((r) => {
        if (gone) return;
        if (r?.ok) setPickImages((m) => ({ ...m, [pickId]: r.view?.image ?? null }));
        else setPickError(r?.error ?? 'the view was not found');
      })
      .catch((e) => { if (!gone) setPickError(e?.message ?? 'the read failed'); })
      .finally(() => { if (!gone) setPickLoading(false); });
    return () => { gone = true; };
  }, [insufficient, pickId, pickImages]);
  const togglePart = useCallback((id) => setForm((f) => {
    const cur = list(f?.blocks);
    return { ...f, blocks: cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id] };
  }), []);

  const latest = useRef(null);
  latest.current = insufficient
    ? pickPayload(state.panel, { viewId: pickId, images: pickImages, picked: form?.blocks })
    : diagramPayload(state.panel, { selectedId, filter, expanded, viewId });
  const sendDiagram = useCallback(() => {
    if (latest.current?.image) events.emit(EVENTS.diagram, latest.current).catch(() => {});
  }, []);
  useEffect(() => {
    const mine = (p) => !p?.issueKey || p.issueKey === latest.current?.issueKey;
    const subs = [
      events.on(EVENTS.ready, async () => sendDiagram()),
      events.on(EVENTS.block, async (p) => {
        if (!mine(p)) return;
        // pick mode: a click picks or removes the part; a click outside the parts does nothing
        if (latest.current?.mode === 'pick') { if (p?.block) togglePart(p.block); return; }
        setSelectedId(null);
        setFilter((f) => nextFilter(f, p?.block ?? null));
      }),
      events.on(EVENTS.expand, async (p) => { if (mine(p)) expandTo(p?.expanded === true); }),
    ];
    return () => subs.forEach((s) => s.then((x) => x.unsubscribe()).catch(() => {}));
  }, [sendDiagram, expandTo, togglePart]);
  useEffect(() => { sendDiagram(); }, [state.panel, selectedId, filter, expanded, viewId, pickId, pickImages, form, sendDiagram]);

  // @doppel:req R2 -- the ask button shows only where Rovo is on for the site
  const [canAsk, setCanAsk] = useState(false);
  useEffect(() => {
    let gone = false;
    Promise.resolve(rovo?.isEnabled?.()).then((v) => { if (!gone) setCanAsk(v === true); }).catch(() => {});
    return () => { gone = true; };
  }, []);
  // @doppel:req R2,R43 -- the risk's details are a modal over the page, and Rovo opens beside it, under the modal's
  // backdrop. Rovo opened while the modal was closing came up empty (the question was lost), so the details close
  // first and Rovo opens a moment after, with the question. The risk stays selected: the diagram still shows it.
  const [pendingAsk, setPendingAsk] = useState(null);
  const [askError, setAskError] = useState(null);
  const openRovo = useCallback((row) => {
    setAskError(null);
    askRovo((p) => rovo.open(p), askPrompt(state.panel?.issueKey, row))
      .catch((e) => setAskError(`Rovo could not be opened: ${e?.message ?? 'unknown error'}`));
  }, [state.panel]);
  const ask = useCallback((row) => {
    // the general question and a lesson open Rovo at once: no details window to close first
    if (!row || row.lesson) { openRovo(row ?? null); return; }
    setOpenId(null);
    setExpanded(false);
    setPendingAsk({ row });
  }, [openRovo]);
  useEffect(() => {
    if (!pendingAsk || openId !== null || expanded) return undefined;
    const t = setTimeout(() => { setPendingAsk(null); openRovo(pendingAsk.row); }, ROVO_AFTER_CLOSE_MS);
    return () => clearTimeout(t);
  }, [pendingAsk, openId, expanded, openRovo]);

  // @doppel:req R43 -- "Settings" opens the project settings page: refresh, the expert's sources, rule packs
  const openSources = useCallback(() => {
    const key = state.panel?.issueKey ?? '';
    const projectKey = key.includes('-') ? key.slice(0, key.lastIndexOf('-')) : undefined;
    Promise.resolve(router.open({ target: 'module', moduleKey: SETTINGS_MODULE, projectKey }))
      .catch(() => {}); // the line under the button names the menu path
  }, [state.panel]);

  const mark = async (row) => {
    setBusy(true);
    setMarkError(null);
    try {
      const r = await invoke('markHandled', { riskIds: list(row.openIds).length ? row.openIds : row.riskIds, note: noteWithChecks(note, checkedOf(row.id)), evidence: null, question: String(row.fullTitleMarks ?? row.fullTitle ?? '').slice(0, 1000) || null });
      if (!r?.ok) { setMarkError(r?.error ?? 'The mark could not be saved.'); return; }
      setOpenId(null);
      setNote('');
      setTicks((m) => { const { [row.id]: _, ...rest } = m; return rest; });
      await load();
    } catch (e) {
      setMarkError(e?.message ?? 'The mark could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  // @doppel:req R43,R44 -- Skip: the question is marked with no note, as skipped
  const skip = async (row) => {
    setBusy(true);
    setMarkError(null);
    try {
      const r = await invoke('markHandled', { riskIds: list(row.openIds).length ? row.openIds : row.riskIds, note: '', skipped: true, evidence: null, question: String(row.fullTitleMarks ?? row.fullTitle ?? '').slice(0, 1000) || null });
      if (!r?.ok) { setMarkError(r?.error ?? 'The question could not be skipped.'); return; }
      setRowOpenId(null);
      setTicks((m) => { const { [row.id]: _, ...rest } = m; return rest; });
      await load();
    } catch (e) {
      setMarkError(e?.message ?? 'The question could not be skipped.');
    } finally {
      setBusy(false);
    }
  };

  // @doppel:req R43 -- Start verifying / Back to design and code, then the panel is read again in the new stage
  const moveStage = async (to) => {
    setBusy(true);
    setMarkError(null);
    try {
      const r = await invoke('setStage', { stage: to });
      if (!r?.ok) { setMarkError(r?.error ?? 'The stage could not be changed.'); return; }
      setTab(null);
      setRowOpenId(null);
      await load();
    } catch (e) {
      setMarkError(e?.message ?? 'The stage could not be changed.');
    } finally {
      setBusy(false);
    }
  };

  // docs/ai-strategy.html section 5 -- the person's answer to the AI's new-part suggestion
  const decideNewPart = async (choice, name) => {
    setBusy(true);
    setMarkError(null);
    try {
      const r = await invoke('decideNewPart', { choice, name });
      if (!r?.ok) { setMarkError(r?.error ?? 'The answer could not be saved.'); return; }
      await load();
    } catch (e) {
      setMarkError(e?.message ?? 'The answer could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  // docs/ai-strategy.html section 8 -- the lesson rows (at most one card open, none at first) and the Add a lesson window
  const [lessonOpenId, setLessonOpenId] = useState(null);

  // comments and "relevant here?": the text being written is held per lesson or question until it is sent
  const [drafts, setDrafts] = useState({});
  const [talkError, setTalkError] = useState(null);
  const sendComment = async (key, target) => {
    const text = String(drafts[key] ?? '').trim();
    if (!text) return;
    setBusy(true);
    setTalkError(null);
    try {
      const r = await invoke('addComment', target.lessonId != null ? { lessonId: target.lessonId, text } : { riskIds: target.riskIds, question: target.question, text });
      if (!r?.ok) { setTalkError({ key, message: r?.error ?? 'The comment could not be saved.' }); return; }
      setDrafts((d) => { const { [key]: _, ...rest } = d; return rest; });
      await load();
    } catch (e) {
      setTalkError({ key, message: e?.message ?? 'The comment could not be saved.' });
    } finally {
      setBusy(false);
    }
  };
  const answerRelevance = async (lessonId, choice) => {
    setBusy(true);
    setTalkError(null);
    try {
      const r = await invoke('setRelevance', { lessonId, choice });
      if (!r?.ok) { setTalkError({ key: draftKey('lesson', lessonId), message: r?.error ?? 'The answer could not be saved.' }); return; }
      await load();
    } catch (e) {
      setTalkError({ key: draftKey('lesson', lessonId), message: e?.message ?? 'The answer could not be saved.' });
    } finally {
      setBusy(false);
    }
  };
  const reopenRow = async (row) => {
    setBusy(true);
    setMarkError(null);
    try {
      const r = await invoke('reopen', { riskIds: list(row.riskIds), question: String(row.fullTitleMarks ?? row.fullTitle ?? '').slice(0, 1000) || null });
      if (!r?.ok) { setMarkError(r?.error ?? 'The question could not be reopened.'); return; }
      setOpenId(null);
      await load();
    } catch (e) {
      setMarkError(e?.message ?? 'The question could not be reopened.');
    } finally {
      setBusy(false);
    }
  };
  const [lesson, setLesson] = useState(null);
  const openLesson = () => setLesson({ mode: 'paste', fiveWhy: '', fields: emptyLesson(state.panel?.issueKey ?? null, state.panel?.directBlocks), ai: [], question: null, error: null, page: null });
  // an edited field is the person's own: its AI tag goes
  const lessonField = (k, v) => setLesson((w) => (w ? { ...w, fields: { ...w.fields, [k]: v }, ai: list(w.ai).filter((x) => x !== k), error: null } : w));
  const draftFromFiveWhy = async () => {
    setBusy(true);
    try {
      const r = await invoke('draftLesson', { text: lesson?.fiveWhy ?? '' });
      if (!r?.ok) { setLesson((w) => ({ ...w, error: r?.error ?? 'The 5-why could not be read.' })); return; }
      const d = r.draft ?? {};
      const filled = ['title', 'happened', 'foundIn', 'blocks', 'whys', 'when', 'check', 'kinds'].filter((k) => (Array.isArray(d[k]) ? d[k].length : d[k]));
      setLesson((w) => {
        const fields = { ...w.fields };
        for (const k of filled) fields[k] = k === 'whys' ? [...d.whys, '', '', '', '', ''].slice(0, 5) : d[k];
        return { ...w, fields, ai: [...new Set([...list(w.ai), ...filled])], error: null };
      });
    } catch (e) {
      setLesson((w) => ({ ...w, error: e?.message ?? 'The 5-why could not be read.' }));
    } finally {
      setBusy(false);
    }
  };
  // "Ask me": the AI asks the next why; without an answer the plain question stands in
  const askNextWhy = async () => {
    setBusy(true);
    try {
      const r = await invoke('nextWhy', { happened: lesson?.fields?.happened ?? '', whys: list(lesson?.fields?.whys) });
      // nothing written yet: say so; any other failure: the plain question stands in
      if (r?.ok) setLesson((w) => ({ ...w, question: r.question, error: null }));
      else if (/what went wrong first/i.test(r?.error ?? '')) setLesson((w) => ({ ...w, error: r.error }));
      else setLesson((w) => ({ ...w, question: 'Why did that happen?', error: null }));
    } catch {
      setLesson((w) => ({ ...w, question: 'Why did that happen?' }));
    } finally {
      setBusy(false);
    }
  };
  const saveLesson = async () => {
    setBusy(true);
    try {
      const r = await invoke('saveLesson', { lesson: lessonPayload(lesson?.fields) });
      if (!r?.ok) { setLesson((w) => ({ ...w, error: r?.error ?? 'The lesson could not be saved.' })); return; }
      setLesson((w) => ({ ...w, page: r.page, error: null }));
    } catch (e) {
      setLesson((w) => ({ ...w, error: e?.message ?? 'The lesson could not be saved.' }));
    } finally {
      setBusy(false);
    }
  };
  // a saved lesson counts at once: the panel is read again when the window closes
  const closeLesson = () => { const saved = lesson?.page != null; setLesson(null); if (saved) load(true); };
  // "Refresh now": the architecture pages and lessons are read again, whatever the project holds
  const refreshNow = async () => { setRefreshing(true); try { await load(true); } finally { setRefreshing(false); } };

  const toggle = (key) => (v) => setForm((f) => {
    const cur = list(f?.[key]);
    return { ...f, [key]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] };
  });

  // @doppel:req R53 -- save the picked blocks and kinds, then re-run the analysis
  const save = async () => {
    setBusy(true);
    setFormError(null);
    try {
      const r = await invoke('saveConfirmed', { blocks: form?.blocks ?? [], changeKinds: form?.changeKinds ?? [], description: form?.description ?? '' });
      if (!r?.ok) { setFormError(r?.error ?? 'The choice could not be saved.'); return; }
      await load();
    } catch (e) {
      setFormError(e?.message ?? 'The choice could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  if (state.loading) return <Text>Loading the Phase Advisor panel...</Text>;
  if (state.error) return <SectionMessage appearance="error" title="Phase Advisor"><Text>{state.error}</Text></SectionMessage>;
  return (
    <PanelView
      panel={state.panel}
      openId={openId}
      selectedId={selectedId}
      filter={filter}
      expanded={expanded}
      tab={tab}
      onTab={setTab}
      rowOpenId={rowOpenId}
      detailTab={detailTab}
      note={note}
      busy={busy}
      markError={markError}
      viewId={viewId}
      onView={showView}
      onToggleRow={(id) => { focusRow(id); setRowOpenId((x) => (x === id ? null : id)); }}
      onOpen={(id, how = {}) => {
        // the details window: from a card's buttons (with the earlier answer in the note, or on the Code tab), or a row in full screen
        const row = list(state.panel?.rows).find((r) => r.id === id);
        focusRow(id);
        setOpenId(id); setDetailTab(how.tab ?? null); setMarkError(null);
        setNote(how.fill === 'earlier' && row?.earlier?.handled ? withEarlierAnswer('', row.earlier) : '');
      }}
      onClose={() => setOpenId(null)}
      onShowAll={() => { setFilter(null); setSelectedId(null); }}
      onExpand={expandTo}
      onNote={setNote}
      checked={checkedOf(openId)}
      checkedOf={checkedOf}
      onCheck={(c, id = openId) => setTicks((m) => {
        const xs = list(m[id]);
        return { ...m, [id]: xs.includes(c) ? xs.filter((x) => x !== c) : [...xs, c] };
      })}
      onMark={mark}
      onSkip={skip}
      onStage={moveStage}
      showLow={showLow}
      onShowLow={setShowLow}
      onAsk={canAsk ? ask : null}
      askError={askError}
      onSources={openSources}
      form={form}
      formError={formError}
      pick={{ viewId: pickId, image: pickImages[pickId] ?? null, loading: pickLoading, error: pickError }}
      onTogglePart={togglePart}
      onSetParts={(ids) => setForm((f) => ({ ...f, blocks: [...new Set(ids)] }))}
      onPickView={(id) => { setPickError(null); setPickViewId(id); }}
      onToggleKind={toggle('changeKinds')}
      onDescription={(d) => setForm((f) => ({ ...f, description: d }))}
      onSave={save}
      onDecideNewPart={decideNewPart}
      onAddLesson={openLesson}
      onRefresh={refreshNow}
      refreshing={refreshing}
      lessonWizard={lesson}
      lessonProps={{ onField: lessonField, onFiveWhy: (t) => setLesson((w) => ({ ...w, fiveWhy: t.slice(0, 8000) })), onMode: (m) => setLesson((w) => ({ ...w, mode: m })), onDraft: draftFromFiveWhy, onAsk: askNextWhy, onSave: saveLesson, onClose: closeLesson }}
      lessonOpenId={lessonOpenId}
      onLessonOpen={setLessonOpenId}
      talk={{
        issueKey: state.panel?.issueKey ?? null, drafts, error: talkError, busy,
        onDraft: (key, t) => setDrafts((d) => ({ ...d, [key]: t })), onComment: sendComment, onRelevance: answerRelevance, onReopen: reopenRow,
      }}
    />
  );
};

ForgeReconciler.render(<IssuePanel />);

// @doppel:end block=issue-panel
