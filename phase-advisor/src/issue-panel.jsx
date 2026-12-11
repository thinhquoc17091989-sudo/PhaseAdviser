import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Checkbox, Heading, Image, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, SectionMessage, Stack, Text, TextArea,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// @doppel:begin block=issue-panel req=R35,R43,R44,R45,R53 design=codegeist-phase-advisor/evidence/analysis

const SEVERITY_APPEARANCE = { high: 'removed', medium: 'inprogress', low: 'default' };
// No public URL of the repository is known, so the document is named by its path in the repository, not linked.
const EXCHANGE_FORMAT_DOC = 'docs/architecture-format.md';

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

// @doppel:req R43 -- the modal of one risk: facts with source links, checks, files and tests, and Mark handled with a note
export function RiskModal({ risk, note, onNote, onMark, onClose, busy = false, error = null }) {
  const files = list(risk.files);
  const tests = list(risk.tests);
  return (
    <ModalTransition>
      <Modal onClose={onClose}>
        <ModalHeader><ModalTitle>{risk.title ?? risk.rule ?? risk.id}</ModalTitle></ModalHeader>
        <ModalBody>
          <Stack space="space.150">
            <Text>{risk.focus}</Text>
            <Heading size="small">Facts</Heading>
            {list(risk.facts).map((f, i) => {
              const s = sourceLink(f.source);
              return (
                <Inline key={i} space="space.100" alignBlock="center">
                  <Text>{f.text}</Text>
                  {s.href ? <Link href={s.href} openNewTab>{s.label}</Link> : <Text>({s.label})</Text>}
                </Inline>
              );
            })}
            <Heading size="small">Checks</Heading>
            {list(risk.checks).length ? list(risk.checks).map((c, i) => <Text key={i}>{`- ${c}`}</Text>) : <Text>No checks listed.</Text>}
            <Heading size="small">Files</Heading>
            {files.length ? files.map((f) => <Text key={f}>{f}</Text>) : <Text>No files mapped.</Text>}
            <Heading size="small">Tests</Heading>
            {tests.length ? tests.map((t) => <Text key={t}>{t}</Text>) : <Text>No tests mapped.</Text>}
            {risk.status === 'handled' ? (
              <SectionMessage appearance="confirmation" title="Handled">
                <Text>{`Marked handled${risk.handled?.by ? ` by ${risk.handled.by}` : ''}${risk.handled?.at ? ` on ${new Date(risk.handled.at).toISOString()}` : ''}.${risk.handled?.note ? ` Note: ${risk.handled.note}` : ''}`}</Text>
              </SectionMessage>
            ) : (
              <TextArea label="Note" placeholder="What was checked?" value={note} onChange={(e) => onNote(e.target?.value ?? String(e ?? ''))} />
            )}
            {error ? <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage> : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button appearance="subtle" onClick={onClose}>Close</Button>
          {risk.status === 'handled' ? null : (
            <Button appearance="primary" isDisabled={busy} onClick={() => onMark(risk)}>Mark handled</Button>
          )}
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// @doppel:req R43 -- one risk row: pack, tags, severity, status and focus, with a Details button
export function RiskRow({ risk, onOpen }) {
  return (
    <Stack space="space.050">
      <Inline space="space.100" alignBlock="center">
        <Lozenge appearance={SEVERITY_APPEARANCE[risk.severity] ?? 'default'}>{risk.severity ?? 'risk'}</Lozenge>
        <Lozenge>{risk.pack}</Lozenge>
        {list(risk.tags).map((t) => <Lozenge key={t} appearance="new">{t}</Lozenge>)}
        <Lozenge appearance={risk.status === 'handled' ? 'success' : 'default'}>{risk.status ?? 'open'}</Lozenge>
        {risk.mark ? <Lozenge appearance={MARK_APPEARANCE[risk.mark] ?? 'default'}>{risk.mark}</Lozenge> : null}
      </Inline>
      <Text>{risk.focus}</Text>
      <Inline><Button onClick={() => onOpen(risk.id)}>Details</Button></Inline>
    </Stack>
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
export function HistoryBlock({ history }) {
  if (!history) return null;
  const links = (
    <Inline space="space.100">
      {history.historyUrl ? <Link href={history.historyUrl} openNewTab>Page history</Link> : null}
      {history.commitUrl ? <Link href={history.commitUrl} openNewTab>Commit</Link> : null}
    </Inline>
  );
  return (
    <Stack space="space.050">
      {history.notice ? <SectionMessage appearance="information"><Text>{history.notice}</Text></SectionMessage> : null}
      {history.line ? <Text>{history.line}</Text> : null}
      {history.line || history.notice ? links : null}
    </Stack>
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

/** The whole panel as a tree; all state comes in through props so the tree can be rendered without hooks. */
export function PanelView({
  panel, openId = null, note = '', busy = false, markError = null, form = null, formError = null,
  onOpen = () => {}, onClose = () => {}, onNote = () => {}, onMark = () => {},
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
  const risks = list(panel?.risks);
  const open = risks.find((r) => r.id === openId) ?? null;
  return (
    <Stack space="space.150">
      <Text>{panel?.headline ?? ''}</Text>
      {message}
      {panel?.status === 'ok' && panel.view ? (
        panel.view.image
          ? <Image src={panel.view.image} alt={`Architecture view ${panel.view.title ?? ''}`} />
          : <Text>{`The view "${panel.view.title ?? panel.view.id}" has no diagram image.`}</Text>
      ) : null}
      {panel?.status === 'ok' ? <HistoryBlock history={panel.history} /> : null}
      {panel?.status === 'ok' && panel.freshness ? <Text>{panel.freshness}</Text> : null}
      {list(panel?.unknownLabels).map((l, i) => (
        <SectionMessage key={i} appearance="warning"><Text>{`Label ${typeof l === 'string' ? l : (l.label ?? l.block ?? JSON.stringify(l))}: block not in the published architecture.`}</Text></SectionMessage>
      ))}
      {panel?.status === 'ok' && list(panel.impacted).length === 0 ? (
        <SectionMessage appearance="information"><Text>No block was matched. Add block:&lt;block id&gt; labels to the change request.</Text></SectionMessage>
      ) : null}
      {list(panel?.skipped).length ? (
        <SectionMessage appearance="information" title="Rules not run">
          {list(panel.skipped).map((s, i) => (
            <Text key={i}>{typeof s === 'string' ? s : `${s.rule ?? s.id ?? 'rule'}: ${s.reason ?? 'skipped'}`}</Text>
          ))}
        </SectionMessage>
      ) : null}
      {risks.map((r) => <RiskRow key={r.id} risk={r} onOpen={onOpen} />)}
      {open ? <RiskModal risk={open} note={note} onNote={onNote} onMark={onMark} onClose={onClose} busy={busy} error={markError} /> : null}
    </Stack>
  );
}

// @doppel:req R43 -- load the panel through the resolver; Mark handled stores the note and reloads
export const IssuePanel = () => {
  const [state, setState] = useState({ loading: true, panel: null, error: null });
  const [openId, setOpenId] = useState(null);
  const [note, setNote] = useState('');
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

  const mark = async (risk) => {
    setBusy(true);
    setMarkError(null);
    try {
      const r = await invoke('markHandled', { riskId: risk.id, note, evidence: null });
      if (!r?.ok) { setMarkError(r?.error ?? 'The mark could not be saved.'); return; }
      setOpenId(null);
      setNote('');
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
      note={note}
      busy={busy}
      markError={markError}
      onOpen={(id) => { setOpenId(id); setNote(''); setMarkError(null); }}
      onClose={() => setOpenId(null)}
      onNote={setNote}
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
