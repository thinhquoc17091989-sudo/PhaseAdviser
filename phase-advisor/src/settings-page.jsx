import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Label, Link, List, ListItem, Lozenge, RadioGroup, SectionMessage, Select, Spinner, Stack, Strong, Tab, TabList, TabPanel, Tabs, Tag, TagGroup, Text, TextArea, Textfield, Toggle, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { describeSources } from './knowledge-cards.js';
import { DEFAULT_REFRESH_MINUTES, REFRESH_CHOICES, REFRESH_LABEL } from './refresh-choices.js';

// @doppel:begin block=settings-page req=R51 design=mockups/settings-page.html
// @doppel:req R51 -- core packs shown as always on; each pack the page switches comes from the stored PackSettings
// Layout (mockups/settings-page.html, option A): a summary line, then four tabs: Refresh, Knowledge, Rule packs, Example.
// A project with no architecture gets a card above the tabs that leads to the Example tab (mockups/demo-data.html, A plus B).

const CORE_PACKS_FALLBACK = ['impact', 'verification', 'interfaces'];
const PACK_WHAT = {
  impact: 'Parts and paths the change touches',
  verification: 'What to retest, and the questions for Verify',
  interfaces: 'Messages and data between parts',
  security: 'Auth, secrets and exposed data',
};

const cardStyle = xcss({ borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius.200', padding: 'space.200', width: '100%' });
// a source card fills the height of its row, so two cards side by side end at the same line
const sourceCardStyle = xcss({ borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius.200', padding: 'space.200', width: '100%', height: '100%' });
const factLabel = xcss({ width: '96px', minWidth: '96px' });
const dotOn = xcss({ width: '8px', height: '8px', borderRadius: 'border.radius.circle' });
const dotOff = xcss({ width: '8px', height: '8px', borderRadius: 'border.radius.circle', borderColor: 'color.border.bold', borderWidth: 'border.width', borderStyle: 'solid' });
const halfStyle = xcss({ width: '50%' });
const fullWidth = xcss({ width: '100%' });
const summaryStyle = xcss({ borderColor: 'color.border', borderWidth: 'border.width', borderStyle: 'solid', borderRadius: 'border.radius.200', paddingInline: 'space.200', paddingBlock: 'space.100' });
const hairline = xcss({ height: '1px', width: '100%' });
const Hairline = () => <Box xcss={hairline} backgroundColor="color.background.neutral.hovered" />;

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

/** The packs switched on: the core packs, security when on, the custom packs that are on. */
export function packsOn(packs, corePacks = CORE_PACKS_FALLBACK) {
  return corePacks.length + (packs?.security === true ? 1 : 0) + (packs?.custom ?? []).filter((c) => c.on).length;
}

const packRow = (name, what, right) => (
  <Stack key={name} space="space.100">
    <Inline space="space.200" alignBlock="center" spread="space-between">
      <Stack space="space.0">
        <Text weight="semibold">{name}</Text>
        {what ? <Text size="small" color="color.text.subtlest">{what}</Text> : null}
      </Stack>
      {right}
    </Inline>
    <Hairline />
  </Stack>
);

// @doppel:req R51 -- core packs always on, security switch (off by default), custom packs with a switch and an upload field
export function PackForm({ initial, corePacks, onChange = () => {} }) {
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
        onChange(r.packs);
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

  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  return (
    <Stack space="space.200">
      <Text color="color.text.subtle">The rules that make the questions in the panel. The core packs are always on.</Text>
      <Box xcss={cardStyle}>
        <Stack space="space.100">
          {corePacks.map((name) => packRow(cap(name), PACK_WHAT[name], <Lozenge appearance="success">Always on</Lozenge>))}
          {packRow('Security', PACK_WHAT.security, (
            <Inline space="space.050" alignBlock="center">
              <Toggle id="security" isChecked={packs.security === true} isDisabled={busy} onChange={(e) => persist({ ...packs, security: typeof e === 'boolean' ? e : !(packs.security === true) }, 'Security pack saved.')} />
              <Label labelFor="security">{packs.security === true ? 'On' : 'Off'}</Label>
            </Inline>
          ))}
          {(packs.custom ?? []).map((c) => packRow(c.pack, `${c.rules.length} rules · custom`, (
            <Inline space="space.100" alignBlock="center">
              <Toggle id={`custom-${c.pack}`} isChecked={c.on} isDisabled={busy} onChange={() => persist(withPackOn(packs, c.pack, !c.on), 'Custom pack saved.')} />
              <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => persist(withoutCustomPack(packs, c.pack), 'Custom pack removed.')}>Remove</Button>
            </Inline>
          )))}
        </Stack>
      </Box>
      <Stack space="space.100">
        <Label labelFor="upload">Add a custom pack (JSON: pack, on, rules)</Label>
        <TextArea id="upload" value={upload} onChange={(e) => setUpload(e.target.value)} />
        <Inline><Button isDisabled={busy || upload.trim() === ''} onClick={addUpload}>Add custom pack</Button></Inline>
      </Stack>
      {msg && <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage>}
    </Stack>
  );
}

// @doppel:req R43 -- what the Phase Advisor expert knows: each source, its state now, and the fields to set it
const STATE_LOZENGE = { connected: ['success', 'Connected'], missing: ['moved', 'Not set up'], error: ['removed', 'Cannot read'] };
const CARD_TITLES = { architecture: 'Architecture', lessons: 'Lessons learnt', code: 'Code', knowledge: 'Other knowledge' };

/** Select options for the spaces, with any stored key the person cannot see kept as its key. */
export function spaceOptions(spaces = [], keys = []) {
  const opts = spaces.map((s) => ({ label: `${s.name} (${s.key})`, value: s.key }));
  for (const k of keys) if (!opts.some((o) => o.value === k)) opts.push({ label: k, value: k });
  return opts;
}
const picked = (opts, keys) => opts.filter((o) => keys.includes(o.value));

/** One fact: a fixed label column, then the value in pieces (a piece with href is a link). */
function Fact({ fact }) {
  return (
    <Inline space="space.150" alignBlock="start">
      <Box xcss={factLabel}><Text size="small" color="color.text.subtlest">{fact.label}</Text></Box>
      <Inline space="space.050" alignBlock="baseline" shouldWrap>
        {fact.parts.map((p, i) => (p.href
          ? <Link key={i} href={p.href} openNewTab>{p.text.trim()}</Link>
          : <Text key={i} size="small" color={fact.dim || p.dim ? 'color.text.subtlest' : 'color.text'}>{p.text.trim()}</Text>))}
      </Inline>
    </Inline>
  );
}

/** Where each piece comes from: a green dot when connected, a hollow one when not; the source name is never cut. */
function FromList({ via = [] }) {
  if (!via.length) return null;
  return (
    <Stack space="space.075">
      {via.map((v) => (
        <Inline key={v.from + v.what} space="space.100" alignBlock="center">
          {v.on ? <Box xcss={dotOn} backgroundColor="color.background.success.bold" /> : <Box xcss={dotOff} />}
          <Box xcss={factLabel}><Text size="small" weight="semibold" color={v.on ? 'color.text' : 'color.text.subtlest'}>{v.from}</Text></Box>
          <Text size="small" color={v.on ? 'color.text.subtle' : 'color.text.subtlest'}>{v.short ?? v.what}</Text>
        </Inline>
      ))}
    </Stack>
  );
}

// @doppel:req R43 -- one card per source: the state, the facts as a label list, where each piece comes from, then its fields
export function SourceCard({ card, children = null }) {
  const [appearance, text] = STATE_LOZENGE[card.state] ?? STATE_LOZENGE.missing;
  const facts = Array.isArray(card.facts) ? card.facts : (card.lines ?? []).map((l) => ({ label: '', parts: [{ text: l }], dim: true }));
  const examples = Array.isArray(card.examples) ? card.examples : [];
  return (
    <Box xcss={sourceCardStyle}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center">
          <Heading size="xsmall">{card.title}</Heading>
          <Lozenge appearance={appearance}>{text}</Lozenge>
        </Inline>
        <Stack space="space.050">
          {facts.map((f, i) => <Fact key={i} fact={f} />)}
          {examples.length ? (
            <Inline space="space.150" alignBlock="start">
              <Box xcss={factLabel}><Text size="small" color="color.text.subtlest">Latest</Text></Box>
              <Stack space="space.025">
                <List type="unordered">{examples.map((t) => <ListItem key={t}><Text size="small">{t}</Text></ListItem>)}</List>
                {card.more ? <Text size="small" color="color.text.subtlest">{`and ${card.more} more`}</Text> : null}
              </Stack>
            </Inline>
          ) : null}
        </Stack>
        {(card.via ?? []).length ? <Stack space="space.100"><Hairline /><FromList via={card.via} /></Stack> : null}
        {children ? <Stack space="space.100"><Hairline />{children}</Stack> : null}
      </Stack>
    </Box>
  );
}

/** "just now", "2 minutes ago", "1 hour ago": when the sources were last checked. */
export function checkedAgo(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'} ago`;
  const h = Math.floor(m / 60);
  return `${h} hour${h === 1 ? '' : 's'} ago`;
}

/** The line next to the buttons: "Checked 2 minutes ago · all 4 connected". */
export function checkLine({ checkedAt = null, cards = [], now = Date.now() } = {}) {
  if (checkedAt == null || !cards.length || cards.some((c) => c.pending)) return null;
  const n = cards.filter((c) => c.state === 'connected').length;
  return `Checked ${checkedAgo(now - checkedAt)} · ${n === cards.length ? `all ${n} connected` : `${n} of ${cards.length} connected`}`;
}

/** The lesson labels as a list, from the comma-separated text. */
export const labelList = (text) => String(text ?? '').split(',').map((x) => x.trim()).filter(Boolean);

/** The four source cards, or placeholders while the check runs. */
export function sourceCards(sources, checking = false) {
  const cards = sources ? describeSources(sources) : null;
  return Object.keys(CARD_TITLES).map((id) => cards?.find((c) => c.id === id)
    ?? {
      id, title: CARD_TITLES[id], state: 'missing', lines: [checking ? 'Checking...' : 'Not checked yet.'], links: [], pending: true,
      facts: [{ label: 'Status', parts: [{ text: checking ? 'Checking...' : 'Not checked yet.' }], dim: true }],
    });
}

export function KnowledgeSection({ initial, spaces = [], spacesError = null, sources = null, checking = false, checkedAt = null, onCheck = () => {}, onSave = async () => ({ ok: true }) }) {
  const [form, setForm] = useState({
    lessonSpaces: initial.lessons.spaces,
    labels: initial.lessons.labels.join(', '),
    jira: initial.lessons.jira,
    knowledgeSpaces: initial.knowledge.spaces,
    repoUrl: initial.code.repoUrl,
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  // the labels show as tags; Edit turns them into a text field
  const [editLabels, setEditLabels] = useState(false);
  const options = spaceOptions(spaces, [...form.lessonSpaces, ...form.knowledgeSpaces]);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const keysOf = (v) => (Array.isArray(v) ? v.map((o) => o.value) : []);
  const cards = sourceCards(sources, checking);
  const card = (id) => cards.find((c) => c.id === id);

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

  // two cards per row, as in the mockup
  const pair = (a, b) => (
    <Inline space="space.200" alignBlock="stretch">
      <Box xcss={halfStyle}>{a}</Box>
      <Box xcss={halfStyle}>{b}</Box>
    </Inline>
  );
  return (
    <Stack space="space.200">
      <Text color="color.text.subtle">The panel and the Rovo agent Phase Advisor read these as the person asking, so each person only gets what they can see.</Text>
      {spacesError ? <SectionMessage appearance="warning"><Text>{`The space list could not be read: ${spacesError}`}</Text></SectionMessage> : null}
      {pair(
        <SourceCard card={card('architecture')}>
          <Text size="small" color="color.text.subtlest">Nothing to set here.</Text>
        </SourceCard>,
        <SourceCard card={card('lessons')}>
          <Label labelFor="lesson-spaces">Spaces</Label>
          <Select inputId="lesson-spaces" isMulti isSearchable placeholder="All spaces" options={options} value={picked(options, form.lessonSpaces)} onChange={(v) => set('lessonSpaces')(keysOf(v))} />
          <Inline space="space.100" alignBlock="center" spread="space-between">
            <Label labelFor="lesson-labels">Labels that mark a lesson</Label>
            <Button appearance="subtle" spacing="compact" onClick={() => setEditLabels((x) => !x)}>{editLabels ? 'Done' : 'Edit'}</Button>
          </Inline>
          {editLabels ? (
            <Stack space="space.050">
              <Textfield id="lesson-labels" value={form.labels} onChange={(e) => set('labels')(e.target.value)} />
              <Text size="small" color="color.text.subtlest">Separate with commas.</Text>
            </Stack>
          ) : (
            <TagGroup>{labelList(form.labels).map((l) => <Tag key={l} text={l} />)}</TagGroup>
          )}
          <Inline space="space.100" alignBlock="center">
            <Toggle id="lesson-jira" isChecked={form.jira} onChange={() => set('jira')(!form.jira)} />
            <Label labelFor="lesson-jira">Also resolved Jira issues with these labels</Label>
          </Inline>
        </SourceCard>,
      )}
      {pair(
        <SourceCard card={card('code')}>
          <Label labelFor="repo-url">Repository link</Label>
          <Textfield id="repo-url" placeholder="https://github.com/team/repo" value={form.repoUrl} onChange={(e) => set('repoUrl')(e.target.value)} />
          <Text size="small" color="color.text.subtlest">GitHub, GitLab or Bitbucket. Commits and pull requests come from Jira: commits whose message names the issue key.</Text>
        </SourceCard>,
        <SourceCard card={card('knowledge')}>
          <Label labelFor="knowledge-spaces">Spaces</Label>
          <Select inputId="knowledge-spaces" isMulti isSearchable placeholder="All spaces" options={options} value={picked(options, form.knowledgeSpaces)} onChange={(v) => set('knowledgeSpaces')(keysOf(v))} />
        </SourceCard>,
      )}
      {msg ? <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage> : null}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={busy} onClick={save}>Save sources</Button>
        <Button isDisabled={checking} onClick={onCheck}>{checking ? 'Checking...' : 'Check connections'}</Button>
        {checkLine({ checkedAt, cards }) ? <Text size="small" color="color.text.subtlest">{checkLine({ checkedAt, cards })}</Text> : null}
      </Inline>
    </Stack>
  );
}

/** The fixed list as RadioGroup options: { name, label, value } with the value as text. */
export const refreshOptions = () => REFRESH_CHOICES.map((m) => ({
  name: 'refresh-minutes',
  label: m === DEFAULT_REFRESH_MINUTES ? `${REFRESH_LABEL[m]} (default)` : REFRESH_LABEL[m],
  value: String(m),
}));

// how often the panel reads the architecture pages and the lessons again; picked from a fixed list and saved at once
export function RefreshForm({ initial = DEFAULT_REFRESH_MINUTES, onSave = async () => ({ ok: true }), onSaved = () => {} }) {
  const [minutes, setMinutes] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const pick = async (e) => {
    const next = Number(e?.target?.value);
    if (!REFRESH_CHOICES.includes(next) || next === minutes) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await onSave(next);
      if (r?.ok) { setMinutes(next); onSaved(next); setMsg({ appearance: 'success', text: `Saved: ${REFRESH_LABEL[next].toLowerCase()}.` }); } else setMsg({ appearance: 'error', text: r?.error ?? 'The choice could not be saved.' });
    } catch (err) {
      setMsg({ appearance: 'error', text: err?.message ?? 'The choice could not be saved.' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Stack space="space.200">
      <Inline space="space.200" alignBlock="stretch">
        <Box xcss={halfStyle}>
          <Box xcss={cardStyle}>
            <Stack space="space.100">
              <Heading size="small">How often the panel reads again</Heading>
              <RadioGroup name="refresh-minutes" options={refreshOptions()} value={String(minutes)} isDisabled={busy} onChange={pick} />
              <Text size="small" color="color.text.subtlest">Saved when you pick. Applies to everyone in this project.</Text>
            </Stack>
          </Box>
        </Box>
        <Box xcss={halfStyle}>
          <Box xcss={cardStyle}>
            <Stack space="space.100">
              <Heading size="small">What this covers</Heading>
              <Inline space="space.100" alignBlock="center"><Lozenge appearance="inprogress">Held</Lozenge><Text size="small">The architecture page and its view pages</Text></Inline>
              <Inline space="space.100" alignBlock="center"><Lozenge appearance="inprogress">Held</Lozenge><Text size="small">The list of lesson pages</Text></Inline>
              <Inline space="space.100" alignBlock="center"><Lozenge appearance="success">Always fresh</Lozenge><Text size="small">The Jira ticket, its comments and history</Text></Inline>
              <Text size="small" color="color.text.subtlest">Anyone can press Refresh now in the panel to read again at once. Saving a lesson also reads again.</Text>
            </Stack>
          </Box>
        </Box>
      </Inline>
      {msg && <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage>}
    </Stack>
  );
}

/** The summary facts: refresh text, sources connected of all, packs on, and a warning per source not connected. */
export function summaryOf({ minutes = DEFAULT_REFRESH_MINUTES, sources = null, packs = null, corePacks = CORE_PACKS_FALLBACK } = {}) {
  const cards = sources ? describeSources(sources) : null;
  return {
    refresh: (REFRESH_LABEL[minutes] ?? REFRESH_LABEL[DEFAULT_REFRESH_MINUTES]).toLowerCase(),
    connected: cards ? cards.filter((c) => c.state === 'connected').length : null,
    total: cards ? cards.length : null,
    packsOn: packs ? packsOn(packs, corePacks) : null,
    warnings: cards ? cards.filter((c) => c.state !== 'connected').map((c) => `${c.title}: ${c.state === 'error' ? 'cannot read' : 'not set up'}`) : [],
  };
}

export function SettingsSummary({ summary }) {
  const s = summary;
  return (
    <Box xcss={summaryStyle} backgroundColor="color.background.neutral.subtle">
      <Inline space="space.300" alignBlock="center" shouldWrap>
        <Text color="color.text.subtle">{'Reads architecture and lessons '}<Strong>{s.refresh}</Strong></Text>
        <Text color="color.text.subtle">{s.connected === null ? 'Checking the sources...' : `${s.connected} of ${s.total} sources connected`}</Text>
        {s.packsOn !== null ? <Text color="color.text.subtle">{`${s.packsOn} rule pack${s.packsOn === 1 ? '' : 's'} on`}</Text> : null}
        {s.warnings.map((w) => <Lozenge key={w} appearance="moved">{w}</Lozenge>)}
      </Inline>
    </Box>
  );
}

/** The tab labels: text only, the knowledge tab with its count once checked. */
export function tabLabels(summary) {
  return ['Refresh', summary.connected === null ? 'Knowledge' : `Knowledge (${summary.connected}/${summary.total})`, 'Rule packs', 'Example'];
}

export const EXAMPLE_TAB = 3;
export const FORMAT_DOC = 'https://github.com/thinhquoc17091989-sudo/PhaseAdviser/blob/main/docs/architecture-format.md';
const crStyle = xcss({ backgroundColor: 'color.background.neutral.subtle', borderRadius: 'border.radius.100', padding: 'space.150' });

// @doppel:req R43,R51 -- above the tabs, only while the project has no architecture: the way to the example
export function NoArchitectureCard({ projectKey, onExample }) {
  return (
    <SectionMessage appearance="discovery" title={`No architecture for ${projectKey} yet`}>
      <Stack space="space.100">
        <Text>Publish your own architecture (with Doppelgeist or in the exchange format), or load the bike-share example to try Phase Advisor first.</Text>
        <Inline space="space.150" alignBlock="center">
          <Button appearance="primary" onClick={onExample}>Load the example…</Button>
          <Link href={FORMAT_DOC} openNewTab>How to publish your own</Link>
        </Inline>
      </Stack>
    </SectionMessage>
  );
}

/** One example change request, as text to select and copy. */
export function CrText({ cr }) {
  return (
    <Box xcss={crStyle}>
      <Stack space="space.100">
        <Text><Strong>Summary: </Strong>{cr.summary}</Text>
        <Text><Strong>Description:</Strong></Text>
        {String(cr.description).split('\n').filter((l) => l.trim()).map((l, i) => <Text key={i}>{l}</Text>)}
      </Stack>
    </Box>
  );
}

/** After loading: the steps to try it, with one change request at a time. */
export function TryIt({ projectKey, crs = [], crIndex = 0, onNextCr }) {
  const cr = crs.length ? crs[crIndex % crs.length] : null;
  return (
    <Stack space="space.150">
      <Heading size="small">Now try it</Heading>
      <Text><Strong>{`1. Create an issue in ${projectKey} with this text`}</Strong>{' (select it and copy)'}</Text>
      {cr ? <CrText cr={cr} /> : null}
      {crs.length > 1 ? (
        <Inline space="space.100" alignBlock="center">
          <Button appearance="subtle" onClick={onNextCr}>Show another change request</Button>
          <Text size="small" color="color.text.subtlest">{`${(crIndex % crs.length) + 1} of ${crs.length}`}</Text>
        </Inline>
      ) : null}
      <Text><Strong>2. Open the issue and press Phase Advisor</Strong></Text>
      <Text>You see the parts the change touches, the questions to answer and the lessons that match. Answer "Relevant here?" on a lesson, add a comment, or press Ask Phase Advisor on it. If the panel was already open, press Refresh in it.</Text>
      <Text><Strong>3. Your own project</Strong></Text>
      <Text>Publish its architecture with Doppelgeist or in the exchange format. Delete the example pages in Confluence when you are done.</Text>
    </Stack>
  );
}

// @doppel:req R43,R51 -- the Example tab: what it creates, the space, Load; after loading the way to try it
export function ExampleSection({ projectKey, info, spaces = [], spacesError = null, onLoad }) {
  const [spaceKey, setSpaceKey] = useState(() => (spaces.some((s) => s?.key === projectKey) ? projectKey : null));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [crIndex, setCrIndex] = useState(0);
  const own = info?.architecture && !info.architecture.example;
  const loaded = result ?? (info?.architecture?.example ? { title: info.architecture.title, link: info.architecture.link, created: null } : null);
  const crs = result?.crs ?? info?.crs ?? [];
  const options = spaceOptions(spaces);
  const load = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await onLoad(spaceKey);
      if (r?.ok) setResult(r); else setError(r?.error ?? 'The example could not be loaded.');
    } catch (e) {
      setError(e?.message ?? 'The example could not be loaded.');
    } finally {
      setBusy(false);
    }
  };
  if (own) {
    return (
      <Stack space="space.100">
        <Heading size="small">Try Phase Advisor with an example</Heading>
        <Text>{`${projectKey} has its own architecture, so the example is not loaded here: `}<Link href={info.architecture.link ?? FORMAT_DOC} openNewTab>{info.architecture.title}</Link></Text>
        <Text size="small" color="color.text.subtlest">To try the example, open the settings of a project with no architecture.</Text>
      </Stack>
    );
  }
  return (
    <Stack space="space.200">
      {loaded ? (
        <SectionMessage appearance="success" title={result ? `Example loaded into ${result.spaceKey}` : 'The example is loaded'}>
          <Stack space="space.050">
            {result ? <Text>{`${result.created.length} page${result.created.length === 1 ? '' : 's'} created${result.kept.length ? `, ${result.kept.length} already there` : ''}${result.addedToKnowledge ? `. ${result.spaceKey} was added to the lesson spaces in Knowledge.` : '.'}`}</Text> : null}
            {loaded.link ? <Link href={loaded.link} openNewTab>{`Open ${loaded.title}`}</Link> : null}
          </Stack>
        </SectionMessage>
      ) : (
        <Stack space="space.100">
          <Heading size="small">Try Phase Advisor with an example</Heading>
          <Text>Loads a small bike-share system into a Confluence space you pick, so you can see Phase Advisor work before you publish your own architecture.</Text>
          <List type="unordered">
            <ListItem><Text><Strong>Architecture page</Strong>{` "Bike share architecture (${projectKey})": 13 parts in 2 diagrams, labelled for this project`}</Text></ListItem>
            <ListItem><Text><Strong>5 lessons learnt</Strong>, marked as examples, for example "Ride charged twice after a payment timeout"</Text></ListItem>
            <ListItem><Text>If the project reads lessons from chosen spaces only, the space is added to <Strong>Knowledge</Strong></Text></ListItem>
          </List>
        </Stack>
      )}
      {loaded ? <TryIt projectKey={projectKey} crs={crs} crIndex={crIndex} onNextCr={() => setCrIndex((i) => i + 1)} /> : null}
      {spacesError ? <SectionMessage appearance="warning"><Text>{`The space list could not be read: ${spacesError}`}</Text></SectionMessage> : null}
      <Stack space="space.050">
        <Label labelFor="example-space">Confluence space</Label>
        <Select inputId="example-space" isSearchable placeholder="Pick a space" options={options} value={options.find((o) => o.value === spaceKey) ?? null} onChange={(v) => setSpaceKey(v?.value ?? null)} />
      </Stack>
      {error ? <SectionMessage appearance="error" title="The example was not loaded"><Text>{error}</Text></SectionMessage> : null}
      {busy ? (
        <SectionMessage appearance="information" title={`Loading the example into ${spaceKey}...`}>
          <Inline space="space.100" alignBlock="center">
            <Spinner size="small" label="Loading" />
            <Text>Writing 8 pages to Confluence. This takes up to half a minute; keep this page open.</Text>
          </Inline>
        </SectionMessage>
      ) : null}
      <Inline space="space.100" alignBlock="center">
        <Button appearance={loaded ? 'default' : 'primary'} isDisabled={busy || !spaceKey} onClick={load}>{busy ? 'Loading...' : loaded ? 'Load again' : 'Load the example'}</Button>
        <Text size="small" color="color.text.subtlest">{spaceKey ? 'Nothing is written to Jira. Loading again adds what is missing and never makes copies.' : 'Pick a Confluence space first.'}</Text>
      </Inline>
    </Stack>
  );
}

// @doppel:req R43,R51 -- page: the summary line, then Refresh, Knowledge and Rule packs as tabs
export function SettingsPage() {
  const [state, setState] = useState({ loading: true });
  const [minutes, setMinutes] = useState(DEFAULT_REFRESH_MINUTES);
  const [packs, setPacks] = useState(null);
  const [sources, setSources] = useState(null);
  const [checking, setChecking] = useState(false);
  const [checkedAt, setCheckedAt] = useState(null);
  const [tab, setTab] = useState(0);
  const [example, setExample] = useState(null);

  const check = async () => {
    setChecking(true);
    try {
      const r = await invoke('checkKnowledge');
      setSources(r?.ok ? r.sources : null);
      setCheckedAt(r?.ok ? Date.now() : null);
    } catch {
      setSources(null);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    (async () => {
      try {
        const [p, k, s, x] = await Promise.all([invoke('getPackSettings'), invoke('getKnowledge'), invoke('getSettings'), invoke('getExample').catch(() => null)]);
        setExample(x?.ok ? x : null);
        if (!p?.ok) { setState({ error: p?.error ?? 'The settings could not be loaded.' }); return; }
        setPacks(p.packs);
        if (s?.ok) setMinutes(s.settings?.refreshMinutes ?? DEFAULT_REFRESH_MINUTES);
        setState({
          corePacks: p.corePacks ?? CORE_PACKS_FALLBACK,
          knowledge: k?.ok ? { knowledge: k.knowledge, spaces: k.spaces ?? [], spacesError: k.spacesError ?? null } : null,
          knowledgeError: k?.ok ? null : (k?.error ?? 'The sources could not be loaded.'),
          refreshError: s?.ok ? null : (s?.error ?? 'The refresh setting could not be loaded.'),
        });
      } catch (e) {
        setState({ error: e?.message ?? 'The settings could not be loaded.' });
      }
    })();
    check();
  }, []);

  if (state.loading) return <Text>Loading the Phase Advisor settings...</Text>;
  if (state.error) return <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>;
  const summary = summaryOf({ minutes, sources, packs, corePacks: state.corePacks });
  const labels = tabLabels(summary);
  return (
    <Stack space="space.300">
      <SettingsSummary summary={summary} />
      {example && !example.architecture && !example.readError ? <NoArchitectureCard projectKey={example.projectKey} onExample={() => setTab(EXAMPLE_TAB)} /> : null}
      <Tabs id="settings-tabs" selected={tab} onChange={setTab}>
        <TabList>{labels.map((l) => <Tab key={l}>{l}</Tab>)}</TabList>
        <TabPanel>
          <Box paddingBlock="space.200" xcss={fullWidth}>
            {state.refreshError ? <SectionMessage appearance="error"><Text>{state.refreshError}</Text></SectionMessage>
              : <RefreshForm initial={minutes} onSaved={setMinutes} onSave={(refreshMinutes) => invoke('saveSettings', { settings: { refreshMinutes } })} />}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200" xcss={fullWidth}>
            {state.knowledgeError ? <SectionMessage appearance="error"><Text>{state.knowledgeError}</Text></SectionMessage> : (
              <KnowledgeSection
                initial={state.knowledge.knowledge} spaces={state.knowledge.spaces} spacesError={state.knowledge.spacesError}
                sources={sources} checking={checking} checkedAt={checkedAt} onCheck={check}
                onSave={(knowledge) => invoke('saveKnowledge', { knowledge })}
              />
            )}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200" xcss={fullWidth}>
            <PackForm initial={packs} corePacks={state.corePacks} onChange={setPacks} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box paddingBlock="space.200" xcss={fullWidth}>
            {example ? (
              <ExampleSection
                projectKey={example.projectKey} info={example}
                spaces={state.knowledge?.spaces ?? []} spacesError={state.knowledge?.spacesError ?? null}
                onLoad={async (spaceKey) => {
                  const r = await invoke('loadExample', { spaceKey });
                  if (r?.ok) { setExample((x) => ({ ...x, architecture: { title: r.title, link: r.link, example: true } })); check(); }
                  return r;
                }}
              />
            ) : <Text>The example could not be prepared. Reload the page.</Text>}
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><SettingsPage /></React.StrictMode>);

// @doppel:end block=settings-page
