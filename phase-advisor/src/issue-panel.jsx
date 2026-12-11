import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Image, Inline, Link, Lozenge, Modal, ModalBody, ModalFooter, ModalHeader, ModalTitle,
  ModalTransition, SectionMessage, Stack, Text, TextArea,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// @doppel:begin block=issue-panel req=R35,R43 design=codegeist-phase-advisor/evidence/analysis

const SEVERITY_APPEARANCE = { high: 'removed', medium: 'inprogress', low: 'default' };
// No public URL of the repository is known, so the document is named by its path in the repository, not linked.
const EXCHANGE_FORMAT_DOC = 'docs/architecture-format.md';

const list = (v) => (Array.isArray(v) ? v : []);

/** A link for a fact source: model facts open the architecture page, change request facts the issue. */
export function sourceLink(source) {
  if (source?.kind === 'model' && source.pageId) {
    return { href: `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(source.pageId)}`, label: `architecture${source.element ? `: ${source.element}` : ''}${source.version != null ? ` (v${source.version})` : ''}` };
  }
  if (source?.kind === 'cr' && source.issueKey) {
    return { href: `/browse/${encodeURIComponent(source.issueKey)}`, label: `${source.issueKey}${source.field ? `: ${source.field}` : ''}` };
  }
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

/** The whole panel as a tree; all state comes in through props so the tree can be rendered without hooks. */
export function PanelView({ panel, openId = null, note = '', busy = false, markError = null, onOpen = () => {}, onClose = () => {}, onNote = () => {}, onMark = () => {} }) {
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

  const load = useCallback(async () => {
    try {
      const r = await invoke('getPanel');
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
    />
  );
};

ForgeReconciler.render(<IssuePanel />);

// @doppel:end block=issue-panel
