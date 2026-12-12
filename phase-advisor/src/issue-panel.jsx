import React, { useCallback, useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Checkbox, DynamicTable, Frame, Heading, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, Pressable, SectionMessage, Stack, Text, TextArea, xcss,
} from '@forge/react';
import { events, invoke } from '@forge/bridge';
import { EVENTS, nextFilter, rowsOfBlock } from './diagram-focus.js';
import { viewOfRow } from './views.js';

// @doppel:begin block=issue-panel req=R35,R43,R44,R45,R53 design=codegeist-phase-advisor/evidence/analysis

const SEVERITY_APPEARANCE = { high: 'removed', medium: 'moved', low: 'default' };
const SEVERITY_BAR = { high: 'color.background.danger.bold', medium: 'color.background.warning.bold', low: 'color.background.accent.gray.subtler' };
const SEVERITIES = ['high', 'medium', 'low'];
export const DIAGRAM_FRAME = 'diagram-frame';

const rowStyle = xcss({ borderRadius: 'border.radius', width: '100%' });
const barStyle = xcss({ width: '4px', minHeight: '36px', borderRadius: 'border.radius' });
// No public URL of the repository is known, so the document is named by its path in the repository, not linked.
const EXCHANGE_FORMAT_DOC = 'docs/architecture-format.md';

// The resolver accepts notes of up to 2000 characters.
const MAX_NOTE = 2000;
// @doppel:req R43 -- the stage of the work, in words: what the rows ask for now, and what waits for later
export const STAGE_LABEL = { build: 'while building', verify: 'when testing and reviewing', release: 'before release' };
const MARK_APPEARANCE = { new: 'new', 'no longer applies': 'removed', unchanged: 'default' };

const list = (v) => (Array.isArray(v) ? v : []);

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

// @doppel:req R43 -- the details of one row: why it matters, what to check (ticked into the note), the evidence, code and tests
// Shared by the details modal and the full screen view (which shows them under the diagram instead of a second modal).
export function RowDetails({ row, note, onNote, checked = [], onCheck = () => {}, error = null }) {
  const files = list(row.files);
  const tests = list(row.tests);
  const open = row.state === 'open';
  const arch = row.architecture?.pageId ? sourceLink({ kind: 'model', pageId: row.architecture.pageId, version: row.architecture.version }) : null;
  return (
    <Stack space="space.150">
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Lozenge appearance={SEVERITY_APPEARANCE[row.severity] ?? 'default'}>{row.severity ?? 'risk'}</Lozenge>
              {row.chip ? <Lozenge>{row.chip}</Lozenge> : null}
            </Inline>
            {row.why ? (
              <Stack space="space.050">
                <Heading size="xsmall">Why it matters</Heading>
                <Text>{row.why}</Text>
              </Stack>
            ) : null}
            <Stack space="space.050">
              <Heading size="xsmall">What to check</Heading>
              {list(row.checks).length === 0 ? <Text>No checks listed.</Text>
                : open ? list(row.checks).map((c) => (
                  <Checkbox key={c} label={c} isChecked={list(checked).includes(c)} onChange={() => onCheck(c)} />
                ))
                  : list(row.checks).map((c) => <Text key={c}>{`- ${c}`}</Text>)}
            </Stack>
            <Stack space="space.050">
              <Heading size="xsmall">Evidence</Heading>
              <Evidence row={row} />
              {arch ? <Inline><Link href={arch.href} openNewTab>{`Open the architecture${row.architecture.version != null ? ` (v${row.architecture.version})` : ''}`}</Link></Inline> : null}
            </Stack>
            <Text size="small">{`Code: ${files.length ? files.join(', ') : 'not mapped'} · Tests: ${tests.length ? tests.join(', ') : 'not mapped'}`}</Text>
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
            {open ? <TextArea label="Note" placeholder="Anything else that was checked or decided" value={note} onChange={(e) => onNote(e.target?.value ?? String(e ?? ''))} /> : null}
            {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
            <Text size="small" color="color.text.subtlest">{[row.rule && `Rule ${row.rule}`, row.pack].filter(Boolean).join(' · ')}</Text>
    </Stack>
  );
}

export function RowModal({ row, note, onNote, checked = [], onCheck, onMark, onClose, busy = false, error = null }) {
  return (
    <ModalTransition>
      <Modal onClose={onClose} width="large">
        <ModalHeader><ModalTitle>{row.title}</ModalTitle></ModalHeader>
        <ModalBody><RowDetails row={row} note={note} onNote={onNote} checked={checked} onCheck={onCheck} error={error} /></ModalBody>
        <ModalFooter>
          <Button appearance="subtle" onClick={onClose}>Close</Button>
          {row.state === 'open' ? <Button appearance="primary" isDisabled={busy} onClick={() => onMark(row)}>Mark handled</Button> : null}
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// @doppel:req R43 -- one row: a severity bar, the concrete sentence, what it is about, and the block; the whole row opens the details
export function RiskRow({ row, selected = false, onOpen }) {
  return (
    <Pressable
      onClick={() => onOpen(row.id)}
      padding="space.075"
      backgroundColor={selected ? 'color.background.selected' : 'color.background.neutral.subtle'}
      xcss={rowStyle}
    >
      <Inline space="space.100" alignBlock="start" spread="space-between">
        <Inline space="space.100" alignBlock="stretch">
          <Box backgroundColor={SEVERITY_BAR[row.severity] ?? SEVERITY_BAR.low} xcss={barStyle} />
          <Stack space="space.025">
            {/* The row is a button, whose text is centred by default: align to the start. */}
            <Text align="start" weight="medium" as={row.state === 'open' ? undefined : 'strike'}>{row.title}</Text>
            {row.detail ? <Text align="start" size="small" color="color.text.subtle">{row.detail}</Text> : null}
          </Stack>
        </Inline>
        <Inline space="space.050" alignBlock="center">
          {row.mark ? <Lozenge appearance={MARK_APPEARANCE[row.mark] ?? 'default'}>{row.mark}</Lozenge> : null}
          {row.state === 'handled' ? <Lozenge appearance="success">handled</Lozenge> : null}
          {row.chip ? <Lozenge>{row.chip}</Lozenge> : null}
        </Inline>
      </Inline>
    </Pressable>
  );
}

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

// @doppel:req R43,R38 -- messages for no pages, an unreadable model, unknown labels, no match and skipped rules
export function statusMessage(panel) {
  if (panel?.status === 'no-pages') {
    return (
      <SectionMessage appearance="information" title="No architecture published">
        <Text>{panel.message ?? 'No architecture pages were found for this project.'}</Text>
        <Text>{`How to publish the architecture (Exchange Format): see ${EXCHANGE_FORMAT_DOC} in the repository.`}</Text>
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
// The page history and commit links sit on the approval line (ApprovalLine).
export function HistoryBlock({ history }) {
  if (!history || (!history.notice && !history.line)) return null;
  return (
    <Stack space="space.050">
      {history.notice ? <SectionMessage appearance="information"><Text>{history.notice}</Text></SectionMessage> : null}
      {history.line ? <Text size="small" color="color.text.subtle">{history.line}</Text> : null}
    </Stack>
  );
}

// @doppel:req R43,R45 -- "Architecture approved 3 Dec 2026 by … · commit 022b69b", with the page history and commit links
export function ApprovalLine({ panel }) {
  const h = panel?.history ?? {};
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text size="small" color="color.text.subtle">{panel?.freshness ?? ''}</Text>
      {h.historyUrl ? <Link href={h.historyUrl} openNewTab>Page history</Link> : null}
      {h.commitUrl ? <Link href={h.commitUrl} openNewTab>Commit</Link> : null}
    </Inline>
  );
}
export const CHANGE_KINDS = ['behaviour', 'data', 'interface', 'UI'];
const MAX_DESCRIPTION = 2000;

// @doppel:req R44,R53 -- attachments that were not read, with the reason, so the user can paste what matters into the description
export function NotReadList({ notRead }) {
  const items = list(notRead);
  if (items.length === 0) return null;
  return (
    <SectionMessage appearance="information" title="Attachments not read">
      {items.map((a, i) => <Text key={a.id ?? i}>{`${a.filename ?? 'attachment'}: ${a.reason ?? 'not read'}`}</Text>)}
    </SectionMessage>
  );
}

// @doppel:req R43,R44,R53 -- "Not enough to judge impact": depth, what is missing, the block checklist, the kinds of change and a short description
export function InsufficientForm({ panel, form, busy = false, error = null, onToggleBlock = () => {}, onToggleKind = () => {}, onDescription = () => {}, onSave = () => {} }) {
  const selectedBlocks = list(form?.blocks);
  const selectedKinds = list(form?.changeKinds);
  return (
    <Stack space="space.150">
      <SectionMessage appearance="warning" title={panel?.message ?? 'Not enough to judge impact'}>
        <Text>{`Depth: ${panel?.depth ?? 'Generic'}`}</Text>
        {list(panel?.missing).map((m, i) => <Text key={i}>{`Missing: ${m}`}</Text>)}
        {list(panel?.suggestions).map((s, i) => <Text key={`s${i}`}>{`Possible block (low confidence): ${s.name ?? s.id}${s.quote ? ` - "${s.quote}"` : ''}`}</Text>)}
      </SectionMessage>
      <NotReadList notRead={panel?.notRead} />
      <Heading size="small">Blocks the change touches</Heading>
      {list(panel?.checklist).length === 0
        ? <Text>The published architecture has no blocks.</Text>
        : list(panel.checklist).map((b) => (
          <Checkbox key={b.id} label={`${b.name} (${b.id})`} isChecked={selectedBlocks.includes(b.id)} onChange={() => onToggleBlock(b.id)} />
        ))}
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

function FilterLine({ filter, selectedId, blockName, openCount, inside = null, onShowAll, onView = () => {} }) {
  if (!filter && !selectedId) return null;
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Text size="small" color="color.text.subtle">
        {filter ? `Risks on ${blockName} (${openCount} open)` : 'The diagram shows one risk.'}
      </Text>
      <Button appearance="subtle" spacing="compact" onClick={onShowAll}>Show all</Button>
      {filter && inside ? <Button appearance="subtle" spacing="compact" onClick={() => onView(inside.id)}>{`Open ${inside.title} ›`}</Button> : null}
    </Inline>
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
export function SnapshotLine({ panel }) {
  const s = panel?.snapshot;
  if (!s) return null;
  return (
    <Stack space="space.050">
      {s.line ? <Text size="small" color="color.text.subtle">{s.line}</Text> : null}
      {list(s.warnings).length ? (
        <SectionMessage appearance="warning" title="The diagrams may not match the approved architecture">
          {s.warnings.map((w, i) => <Text key={i}>{w}</Text>)}
          <Text>The risks come from the architecture itself; the diagrams are only the picture.</Text>
        </SectionMessage>
      ) : null}
    </Stack>
  );
}

// @doppel:req R43 -- full screen: the same Frame in a wide modal, with the open rows of the clicked block below it
// A risk clicked in full screen shows its details under the diagram (no second modal), with Back to the list.
export function FullScreen({
  panel, rows, filter, selectedId, blockName, openRow = null, note = '', checked = [], busy = false, error = null, viewId = null, inside = null,
  onOpen, onBack, onNote, onCheck, onMark, onShowAll, onExit, onView = () => {},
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
                <Heading size="small">{openRow.title}</Heading>
                <RowDetails row={openRow} note={note} onNote={onNote} checked={checked} onCheck={onCheck} error={error} />
              </Stack>
            ) : (
              <Stack space="space.150">
                <FilterLine filter={filter} selectedId={selectedId} blockName={blockName} openCount={rows.length} inside={inside} onShowAll={onShowAll} onView={onView} />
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

export function PanelView({
  panel, openId = null, selectedId = null, filter = null, showDone = false, showLater = false, expanded = false, viewId = null,
  note = '', checked = [], busy = false, markError = null, form = null, formError = null,
  onOpen = () => {}, onClose = () => {}, onNote = () => {}, onCheck = () => {}, onMark = () => {}, onShowAll = () => {}, onToggleDone = () => {}, onToggleLater = () => {},
  onExpand = () => {}, onView = () => {},
  onToggleBlock, onToggleKind, onDescription, onSave,
}) {
  if (panel?.status === 'insufficient') {
    return (
      <InsufficientForm
        panel={panel} form={form ?? { blocks: [], changeKinds: panel.changeKinds, description: panel.description }}
        busy={busy} error={formError}
        onToggleBlock={onToggleBlock} onToggleKind={onToggleKind} onDescription={onDescription} onSave={onSave}
      />
    );
  }
  const message = statusMessage(panel);
  const ok = panel?.status === 'ok';
  const rows = list(panel?.rows);
  const open = rows.find((r) => r.id === openId) ?? null;
  const shown = filter ? rowsOfBlock(rows, filter, { all: true }) : rows;
  // now: the rule rows for the current stage; AI suggestions apart, below them; later stages collapsed
  const openRows = shown.filter((r) => r.state === 'open' && !r.later && !r.suggestion);
  const suggestionRows = shown.filter((r) => r.state === 'open' && !r.later && r.suggestion);
  const laterRows = shown.filter((r) => r.state === 'open' && r.later);
  const doneRows = shown.filter((r) => r.state !== 'open');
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
      {ok ? <ApprovalLine panel={panel} /> : null}
      {ok ? <SnapshotLine panel={panel} /> : null}
      {ok ? <HistoryBlock history={panel.history} /> : null}
      {list(panel?.unknownLabels).map((l, i) => (
        <SectionMessage key={i} appearance="warning"><Text>{`The CR label "${typeof l === 'string' ? l : (l.label ?? l.block ?? JSON.stringify(l))}" names a part that is not in the approved architecture. If it is a new part, the architecture needs an update and a review first.`}</Text></SectionMessage>
      ))}
      {ok && list(panel.impacted).length === 0 ? (
        <SectionMessage appearance="information"><Text>No block was matched. Add block:&lt;block id&gt; labels to the change request.</Text></SectionMessage>
      ) : null}
      <FilterLine filter={filter} selectedId={selectedId} blockName={blockName} openCount={openRows.length} inside={inside} onShowAll={onShowAll} onView={onView} />
      {ok && rows.length > 0 ? <Text size="small" color="color.text.subtle">{`What to look at ${STAGE_LABEL[stage] ?? STAGE_LABEL.build}${panel?.statusName ? ` (${panel.statusName})` : ''}:`}</Text> : null}
      <RowGroups rows={openRows} selectedId={selectedId} onOpen={onOpen} />
      {ok && rows.length > 0 && openRows.length === 0 ? <Text>{filter ? 'Nothing open on this part for now.' : 'Nothing open for now.'}</Text> : null}
      {suggestionRows.length ? (
        <Stack space="space.050">
          <Text size="small" weight="bold" color="color.text.subtlest">AI SUGGESTIONS</Text>
          {suggestionRows.map((r) => <RiskRow key={r.id} row={r} selected={r.id === selectedId} onOpen={onOpen} />)}
        </Stack>
      ) : null}
      {laterRows.length ? (
        <Stack space="space.050">
          <Inline>
            <Button appearance="subtle" spacing="compact" onClick={onToggleLater}>
              {`${showLater ? 'Hide' : 'Show'} ${laterRows.length} for later`}
            </Button>
          </Inline>
          {showLater ? ['verify', 'release'].map((st) => {
            const rs = laterRows.filter((r) => r.stage === st);
            if (rs.length === 0) return null;
            return (
              <Stack key={st} space="space.050">
                <Text size="small" weight="bold" color="color.text.subtlest">{(STAGE_LABEL[st] ?? st).toUpperCase()}</Text>
                {rs.map((r) => <RiskRow key={r.id} row={r} selected={r.id === selectedId} onOpen={onOpen} />)}
              </Stack>
            );
          }) : null}
        </Stack>
      ) : null}
      {doneRows.length ? (
        <Stack space="space.050">
          <Inline>
            <Button appearance="subtle" spacing="compact" onClick={onToggleDone}>
              {`${showDone ? 'Hide' : 'Show'} ${doneRows.length} handled or closed`}
            </Button>
          </Inline>
          {showDone ? doneRows.map((r) => <RiskRow key={r.id} row={r} selected={r.id === selectedId} onOpen={onOpen} />) : null}
        </Stack>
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
          onOpen={onOpen} onBack={onClose} onNote={onNote} onCheck={onCheck} onMark={onMark} onShowAll={onShowAll} onExit={() => onExpand(false)}
        />
      ) : null}
      {open && !(ok && expanded && view?.image) ? (
        <RowModal row={open} note={note} onNote={onNote} checked={checked} onCheck={onCheck} onMark={onMark} onClose={onClose} busy={busy} error={markError} />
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
  const [checked, setChecked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [markError, setMarkError] = useState(null);
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState(null);

  const load = useCallback(async () => {
    try {
      const r = await invoke('getPanel');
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
  const [showDone, setShowDone] = useState(false);
  const [showLater, setShowLater] = useState(false);
  const [viewId, setViewId] = useState(null);
  // Another view: the filter was a block of the old view, so it goes.
  const showView = useCallback((id) => { setViewId(id); setFilter(null); }, []);
  // Leaving full screen closes details opened there, so they do not pop up again as a modal.
  const expandTo = useCallback((v) => { setExpanded(v); if (!v) setOpenId(null); }, []);
  const latest = useRef(null);
  latest.current = diagramPayload(state.panel, { selectedId, filter, expanded, viewId });
  const sendDiagram = useCallback(() => {
    if (latest.current?.image) events.emit(EVENTS.diagram, latest.current).catch(() => {});
  }, []);
  useEffect(() => {
    const mine = (p) => !p?.issueKey || p.issueKey === latest.current?.issueKey;
    const subs = [
      events.on(EVENTS.ready, async () => sendDiagram()),
      events.on(EVENTS.block, async (p) => {
        if (!mine(p)) return;
        setSelectedId(null);
        setFilter((f) => nextFilter(f, p?.block ?? null));
      }),
      events.on(EVENTS.expand, async (p) => { if (mine(p)) expandTo(p?.expanded === true); }),
    ];
    return () => subs.forEach((s) => s.then((x) => x.unsubscribe()).catch(() => {}));
  }, [sendDiagram, expandTo]);
  useEffect(() => { sendDiagram(); }, [state.panel, selectedId, filter, expanded, viewId, sendDiagram]);

  const mark = async (row) => {
    setBusy(true);
    setMarkError(null);
    try {
      const r = await invoke('markHandled', { riskIds: list(row.openIds).length ? row.openIds : row.riskIds, note: noteWithChecks(note, checked), evidence: null });
      if (!r?.ok) { setMarkError(r?.error ?? 'The mark could not be saved.'); return; }
      setOpenId(null);
      setNote('');
      setChecked([]);
      await load();
    } catch (e) {
      setMarkError(e?.message ?? 'The mark could not be saved.');
    } finally {
      setBusy(false);
    }
  };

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
      showDone={showDone}
      showLater={showLater}
      onToggleLater={() => setShowLater((v) => !v)}
      note={note}
      busy={busy}
      markError={markError}
      viewId={viewId}
      onView={showView}
      onOpen={(id) => {
        // the diagram moves to a view that draws the row's parts
        const row = list(state.panel?.rows).find((r) => r.id === id);
        if (row) setViewId((v) => viewOfRow(row, list(state.panel?.views), v ?? list(state.panel?.views)[0]?.id ?? null));
        setSelectedId(id); setOpenId(id); setNote(''); setChecked([]); setMarkError(null);
      }}
      onClose={() => setOpenId(null)}
      onShowAll={() => { setFilter(null); setSelectedId(null); }}
      onToggleDone={() => setShowDone((v) => !v)}
      onExpand={expandTo}
      onNote={setNote}
      checked={checked}
      onCheck={(c) => setChecked((xs) => (xs.includes(c) ? xs.filter((x) => x !== c) : [...xs, c]))}
      onMark={mark}
      form={form}
      formError={formError}
      onToggleBlock={toggle('blocks')}
      onToggleKind={toggle('changeKinds')}
      onDescription={(d) => setForm((f) => ({ ...f, description: d }))}
      onSave={save}
    />
  );
};

ForgeReconciler.render(<IssuePanel />);

// @doppel:end block=issue-panel
