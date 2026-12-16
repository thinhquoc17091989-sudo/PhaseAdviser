import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Label, Link, Lozenge, SectionMessage, Select, Stack, Text, TextArea, Textfield, Toggle, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { describeSources } from './knowledge-cards.js';
import { DEFAULT_REFRESH_MINUTES, REFRESH_CHOICES, REFRESH_LABEL } from './refresh-choices.js';

// @doppel:begin block=settings-page req=R51 design=codegeist-phase-advisor/evidence
// @doppel:req R51 -- core packs shown as always on; each pack the page switches comes from the stored PackSettings

const CORE_PACKS_FALLBACK = ['impact', 'verification', 'interfaces'];

// @doppel:req R51 -- parse an uploaded custom pack; the first problem is named, rule checks are done by RuleEngine on save
export function parseCustomPack(text) {
  let pack;
  try {
    pack = JSON.parse(String(text));
  } catch (e) {
    return { error: `pack is not valid JSON: ${e.message}` };
  }
  if (pack === null || typeof pack !== 'object' || Array.isArray(pack)) return { error: 'pack must be an object' };
  return { value: { on: true, ...pack } };
}

// @doppel:req R51 -- add or replace a custom pack by name, keeping the others
export function withCustomPack(packs, pack) {
  const custom = (packs.custom ?? []).filter((c) => c.pack !== pack.pack);
  return { ...packs, custom: [...custom, pack] };
}

// @doppel:req R51 -- switch one custom pack on or off
export function withPackOn(packs, name, on) {
  return { ...packs, custom: (packs.custom ?? []).map((c) => (c.pack === name ? { ...c, on } : c)) };
}

// @doppel:req R51 -- remove a custom pack
export function withoutCustomPack(packs, name) {
  return { ...packs, custom: (packs.custom ?? []).filter((c) => c.pack !== name) };
}

// @doppel:req R51 -- core packs always on, security switch (off by default), custom packs with a switch and an upload field
function PackForm({ initial, corePacks }) {
  const [packs, setPacks] = useState(initial);
  const [upload, setUpload] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const persist = async (next, okText) => {
    setBusy(true);
    try {
      const r = await invoke('savePackSettings', { packs: { security: next.security, custom: next.custom } });
      if (r.ok) {
        setPacks(r.packs);
        setMsg({ appearance: 'success', text: okText });
        return true;
      }
      setMsg({ appearance: 'error', text: r.error });
    } catch (e) {
      setMsg({ appearance: 'error', text: e?.message ?? 'Pack settings could not be saved.' });
    } finally {
      setBusy(false);
    }
    return false;
  };

  const addUpload = async () => {
    const parsed = parseCustomPack(upload);
    if (parsed.error) return setMsg({ appearance: 'error', text: parsed.error });
    if (await persist(withCustomPack(packs, parsed.value), 'Custom pack saved.')) setUpload('');
  };

  return (
    <Stack space="space.200">
      <Heading size="medium">Rule packs</Heading>
      <Stack space="space.100">
        <Heading size="small">Core packs</Heading>
        {corePacks.map((name) => (
          <Inline key={name} space="space.100" alignBlock="center">
            <Text>{name}</Text>
            <Lozenge appearance="success">Always on</Lozenge>
          </Inline>
        ))}
      </Stack>

      <Heading size="small">Optional packs</Heading>
      <Inline space="space.100" alignBlock="center">
        <Toggle
          id="security"
          isChecked={packs.security === true}
          isDisabled={busy}
          onChange={(on) => persist({ ...packs, security: on }, 'Security pack saved.')}
        />
        <Label labelFor="security">Security pack</Label>
      </Inline>
      {(packs.custom ?? []).map((c) => (
        <Inline key={c.pack} space="space.100" alignBlock="center">
          <Toggle
            id={`custom-${c.pack}`}
            isChecked={c.on}
            isDisabled={busy}
            onChange={(on) => persist(withPackOn(packs, c.pack, on), 'Custom pack saved.')}
          />
          <Label labelFor={`custom-${c.pack}`}>{`${c.pack} (${c.rules.length} rules)`}</Label>
          <Button isDisabled={busy} onClick={() => persist(withoutCustomPack(packs, c.pack), 'Custom pack removed.')}>Remove</Button>
        </Inline>
      ))}

      <Label labelFor="upload">Add a custom pack (JSON: pack, on, rules)</Label>
      <TextArea id="upload" value={upload} onChange={(e) => setUpload(e.target.value)} />
      {msg && <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage>}
      <Button appearance="primary" isDisabled={busy || upload.trim() === ''} onClick={addUpload}>Add custom pack</Button>
    </Stack>
  );
}

// @doppel:req R43 -- what the Phase Advisor expert knows: each source, its state now, and the fields to set it
const VIA_APPEARANCE = { Confluence: 'inprogress', Jira: 'new', Repository: 'success', 'Teamwork Graph': 'moved' };
const STATE_LOZENGE = { connected: ['success', 'Connected'], missing: ['moved', 'Not set up'], error: ['removed', 'Cannot read'] };
const cardStyle = xcss({ borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius', padding: 'space.150' });

/** Select options for the spaces, with any stored key the person cannot see kept as its key. */
export function spaceOptions(spaces = [], keys = []) {
  const opts = spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.key }));
  for (const k of keys) if (!opts.some((o) => o.value === k)) opts.push({ label: k, value: k });
  return opts;
}
const picked = (opts, keys) => opts.filter((o) => keys.includes(o.value));

export function SourceCard({ card, children = null }) {
  const [appearance, text] = STATE_LOZENGE[card.state] ?? STATE_LOZENGE.missing;
  return (
    <Box xcss={cardStyle}>
      <Stack space="space.100">
        <Inline space="space.100" alignBlock="center">
          <Heading size="small">{card.title}</Heading>
          <Lozenge appearance={appearance}>{text}</Lozenge>
        </Inline>
        {card.lines.map((line) => <Text key={line}>{line}</Text>)}
        {(card.via ?? []).length ? (
          // @doppel:req R43 -- where each piece comes from: Confluence, Jira, the repository or Teamwork Graph
          <Stack space="space.050">
            <Text size="small" weight="bold" color="color.text.subtle">From</Text>
            {card.via.map((v) => (
              <Inline key={v.from + v.what} space="space.100" alignBlock="center">
                <Lozenge appearance={v.on ? VIA_APPEARANCE[v.from] ?? 'inprogress' : 'default'}>{v.from}</Lozenge>
                <Text size="small" color={v.on ? 'color.text' : 'color.text.subtlest'}>{v.on ? v.what : `${v.what} (not connected)`}</Text>
              </Inline>
            ))}
          </Stack>
        ) : null}
        {card.links.length ? (
          <Inline space="space.150" shouldWrap>
            {card.links.map((l) => <Link key={l.href} href={l.href} openNewTab>{l.label}</Link>)}
          </Inline>
        ) : null}
        {children}
      </Stack>
    </Box>
  );
}

export function KnowledgeSection({ initial, spaces = [], spacesError = null, sources = null, checking = false, onCheck = () => {}, onSave = async () => ({ ok: true }) }) {
  const [form, setForm] = useState({
    lessonSpaces: initial.lessons.spaces,
    labels: initial.lessons.labels.join(', '),
    jira: initial.lessons.jira,
    knowledgeSpaces: initial.knowledge.spaces,
    repoUrl: initial.code.repoUrl,
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const options = spaceOptions(spaces, [...form.lessonSpaces, ...form.knowledgeSpaces]);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const keysOf = (v) => (Array.isArray(v) ? v.map((o) => o.value) : []);
  const cards = sources ? describeSources(sources) : null;
  const card = (id) => cards?.find((c) => c.id === id) ?? { id, title: { architecture: 'Architecture', lessons: 'Lessons learnt', code: 'Code', knowledge: 'Other knowledge' }[id], state: 'missing', lines: [checking ? 'Checking...' : 'Not checked yet.'], links: [] };

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await onSave({
        lessons: { spaces: form.lessonSpaces, labels: form.labels, jira: form.jira },
        knowledge: { spaces: form.knowledgeSpaces },
        code: { repoUrl: form.repoUrl },
      });
      setMsg(r?.ok ? { appearance: 'success', text: 'Saved. The expert uses these sources from now on.' } : { appearance: 'error', text: r?.error ?? 'Not saved.' });
      if (r?.ok) onCheck();
    } catch (e) {
      setMsg({ appearance: 'error', text: e?.message ?? 'Not saved.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Heading size="medium">What the Phase Advisor expert knows</Heading>
      <Text>The Rovo agent Phase Advisor explains risks from these sources. It reads them as the person asking, so each person only gets what they can see.</Text>
      {spacesError ? <SectionMessage appearance="warning"><Text>{`The space list could not be read: ${spacesError}`}</Text></SectionMessage> : null}
      <SourceCard card={card('architecture')}>
        <Text size="small" color="color.text.subtle">Published to Confluence from Doppelgeist after each approval. Code files open in the repository at the approved commit.</Text>
      </SourceCard>
      <SourceCard card={card('lessons')}>
        <Label labelFor="lesson-spaces">Spaces with lessons learnt (none: all spaces)</Label>
        <Select inputId="lesson-spaces" isMulti isSearchable options={options} value={picked(options, form.lessonSpaces)} onChange={(v) => set('lessonSpaces')(keysOf(v))} />
        <Label labelFor="lesson-labels">Labels that mark a lesson (comma-separated)</Label>
        <Textfield id="lesson-labels" value={form.labels} onChange={(e) => set('labels')(e.target.value)} />
        <Inline space="space.100" alignBlock="center">
          <Toggle id="lesson-jira" isChecked={form.jira} onChange={() => set('jira')(!form.jira)} />
          <Label labelFor="lesson-jira">Also resolved Jira issues with these labels</Label>
        </Inline>
      </SourceCard>
      <SourceCard card={card('code')}>
        <Label labelFor="repo-url">Repository (https link to GitHub, GitLab or Bitbucket)</Label>
        <Textfield id="repo-url" placeholder="https://github.com/team/repo" value={form.repoUrl} onChange={(e) => set('repoUrl')(e.target.value)} />
        <Text size="small" color="color.text.subtle">Commits and pull requests come from Jira's development information: commits whose message names the issue key.</Text>
      </SourceCard>
      <SourceCard card={card('knowledge')}>
        <Label labelFor="knowledge-spaces">Spaces for other pages: design notes, standards (none: all spaces)</Label>
        <Select inputId="knowledge-spaces" isMulti isSearchable options={options} value={picked(options, form.knowledgeSpaces)} onChange={(v) => set('knowledgeSpaces')(keysOf(v))} />
      </SourceCard>
      {msg ? <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage> : null}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={busy} onClick={save}>Save sources</Button>
        <Button isDisabled={checking} onClick={onCheck}>Check connections</Button>
      </Inline>
    </Stack>
  );
}

function Knowledge() {
  const [state, setState] = useState({ loading: true });
  const [sources, setSources] = useState(null);
  const [checking, setChecking] = useState(false);
  const check = async () => {
    setChecking(true);
    try {
      const r = await invoke('checkKnowledge');
      setSources(r?.ok ? r.sources : null);
    } catch {
      setSources(null);
    } finally {
      setChecking(false);
    }
  };
  useEffect(() => {
    (async () => {
      try {
        const r = await invoke('getKnowledge');
        setState(r?.ok ? { knowledge: r.knowledge, spaces: r.spaces ?? [], spacesError: r.spacesError ?? null } : { error: r?.error ?? 'The sources could not be loaded.' });
      } catch (e) {
        setState({ error: e?.message ?? 'The sources could not be loaded.' });
      }
    })();
    check();
  }, []);
  if (state.loading) return <Text>Loading the expert's sources...</Text>;
  if (state.error) return <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>;
  return (
    <KnowledgeSection
      initial={state.knowledge} spaces={state.spaces} spacesError={state.spacesError}
      sources={sources} checking={checking} onCheck={check}
      onSave={(knowledge) => invoke('saveKnowledge', { knowledge })}
    />
  );
}

/** The fixed list for the Select: { label, value } per choice. */
export const refreshOptions = () => REFRESH_CHOICES.map((m) => ({ label: REFRESH_LABEL[m], value: m }));

// how often the panel reads the architecture pages and the lessons again; the person picks from a fixed list and it is saved at once
export function RefreshForm({ initial = DEFAULT_REFRESH_MINUTES, onSave = async () => ({ ok: true }) }) {
  const [minutes, setMinutes] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const pick = async (opt) => {
    const next = opt?.value;
    if (!REFRESH_CHOICES.includes(next)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await onSave(next);
      if (r?.ok) { setMinutes(next); setMsg({ appearance: 'success', text: 'Saved.' }); } else setMsg({ appearance: 'error', text: r?.error ?? 'The choice could not be saved.' });
    } catch (e) {
      setMsg({ appearance: 'error', text: e?.message ?? 'The choice could not be saved.' });
    } finally {
      setBusy(false);
    }
  };
  const options = refreshOptions();
  return (
    <Stack space="space.100">
      <Heading size="medium">Refresh</Heading>
      <Text color="color.text.subtle">How often the panel reads the architecture pages and the lessons again. In between it uses what it read last. The Jira ticket is always read fresh, and a person can press Refresh now in the panel.</Text>
      <Label labelFor="refresh-minutes">Refresh architecture and lessons</Label>
      <Select inputId="refresh-minutes" options={options} value={options.find((o) => o.value === minutes) ?? null} isDisabled={busy} onChange={pick} />
      {msg && <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage>}
    </Stack>
  );
}

function Refresh() {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    (async () => {
      try {
        const r = await invoke('getSettings');
        setState(r?.ok ? { minutes: r.settings?.refreshMinutes ?? DEFAULT_REFRESH_MINUTES } : { error: r?.error ?? 'The refresh setting could not be loaded.' });
      } catch (e) {
        setState({ error: e?.message ?? 'The refresh setting could not be loaded.' });
      }
    })();
  }, []);
  if (state.loading) return <Text>Loading the refresh setting...</Text>;
  if (state.error) return <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>;
  return <RefreshForm initial={state.minutes} onSave={(refreshMinutes) => invoke('saveSettings', { settings: { refreshMinutes } })} />;
}

// @doppel:req R51 -- page: load the project's PackSettings, then show the pack form
export function SettingsPage() {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    (async () => {
      try {
        const r = await invoke('getPackSettings');
        setState(r.ok ? { packs: r.packs, corePacks: r.corePacks ?? CORE_PACKS_FALLBACK } : { error: r.error });
      } catch (e) {
        setState({ error: e?.message ?? 'The settings could not be loaded.' });
      }
    })();
  }, []);

  if (state.loading) return <Text>Loading...</Text>;
  if (state.error) return <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>;
  return (
    <Stack space="space.400">
      <Knowledge />
      <Refresh />
      <PackForm initial={state.packs} corePacks={state.corePacks} />
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><SettingsPage /></React.StrictMode>);

// @doppel:end block=settings-page
