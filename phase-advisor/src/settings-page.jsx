import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, Heading, Inline, Label, Lozenge, SectionMessage, Select, Stack, Text, Textfield, Toggle,
} from '@forge/react';
import { invoke } from '@forge/bridge';

// @doppel:begin block=settings-page req=R15,R23,R25 design=codegeist-phase-advisor/auto-advice

const STYLES = ['scrum', 'kanban', 'v-model-regulated', 'hybrid', 'ad-hoc'];
const PHASES = ['requirements', 'design', 'implementation', 'test', 'review', 'deliver', 'done'];
const STRICTNESS = ['soft', 'moderate', 'strict'];
const SPECIALISTS = [
  ['safety-compliance', 'Safety and compliance'],
  ['requirements-traceability', 'Requirements traceability'],
  ['quality-testing', 'Quality and testing'],
  ['delivery-readiness', 'Delivery readiness'],
  ['dependencies-integration', 'Dependencies and integration'],
];
const opt = (v) => ({ label: v, value: v });
const asNumber = (s) => (String(s).trim() === '' ? NaN : Number(s));

// @doppel:req R23 -- warn when safety is turned off in a V-model project (R23.4)
export const safetyOffInVModel = (style, specialists) =>
  style === 'v-model-regulated' && specialists?.['safety-compliance'] === false;

// @doppel:req R23 -- setup is shown on first install and while confidence is below 0.5 and setup is incomplete (R23.1, R23.2)
export const showSetup = (view) => view?.setupRequired === true;

// @doppel:req R23 -- start the form from the saved setup, else from the scan's suggestions (R23.3)
function initialSetup(view) {
  const eff = view.effective ?? {};
  const style = eff.style?.value ?? view.detected?.style ?? 'ad-hoc';
  const on = new Set(eff.specialists?.value ?? view.suggestedSpecialists ?? []);
  return {
    style: STYLES.includes(style) ? style : 'ad-hoc',
    phaseMap: {
      statuses: { ...(eff.phaseMap?.statuses ?? view.suggestedPhaseMap?.statuses ?? {}) },
      issueTypes: { ...(eff.phaseMap?.issueTypes ?? view.suggestedPhaseMap?.issueTypes ?? {}) },
    },
    specialists: Object.fromEntries(SPECIALISTS.map(([id]) => [id, on.has(id)])),
    strictness: eff.strictness?.value ?? view.suggestedStrictness ?? 'moderate',
  };
}

function PhaseRows({ title, group, setup, setSetup }) {
  const entries = Object.entries(setup.phaseMap[group]);
  if (entries.length === 0) return null;
  return (
    <Stack space="space.050">
      <Label labelFor={group}>{title}</Label>
      {entries.map(([name, phase]) => (
        <Inline key={name} space="space.100" alignBlock="center">
          <Box xcss={{ minWidth: '180px' }}><Text>{name}</Text></Box>
          <Select
            appearance="default"
            options={PHASES.map(opt)}
            value={opt(phase)}
            onChange={(o) => setSetup({
              ...setup,
              phaseMap: { ...setup.phaseMap, [group]: { ...setup.phaseMap[group], [name]: o.value } },
            })}
          />
        </Inline>
      ))}
    </Stack>
  );
}

// @doppel:req R23 -- setup flow: detected style, confidence, signals, style pick, phase map, specialists, strictness, save (R23.1-R23.6)
function SetupFlow({ view, onSaved }) {
  const [setup, setSetup] = useState(() => initialSetup(view));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const detected = view.detected ?? {};
  const pct = Math.round((detected.confidence ?? 0) * 100);
  const warn = safetyOffInVModel(setup.style, setup.specialists);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await invoke('saveSetup', { setup });
      if (!r.ok) setMsg({ appearance: 'error', text: r.error });
      else {
        setMsg({ appearance: 'success', text: 'Setup saved.' });
        onSaved?.(r);
      }
    } catch (e) {
      setMsg({ appearance: 'error', text: e?.message ?? 'The setup could not be saved.' });
    }
    setBusy(false);
  };

  return (
    <Stack space="space.200">
      <Heading size="medium">Project setup</Heading>
      {view.setupPrompt && <SectionMessage appearance="information"><Text>{view.setupPrompt}</Text></SectionMessage>}
      <Inline space="space.100" alignBlock="center">
        <Text>Detected style:</Text>
        <Lozenge appearance="inprogress">{detected.style ?? 'unknown'}</Lozenge>
        <Text>Confidence {pct}%</Text>
      </Inline>
      {(view.signals ?? []).length > 0 && (
        <Stack space="space.050">
          <Label labelFor="signals">Signals found</Label>
          {view.signals.slice(0, 12).map((s) => (
            <Text key={`${s.name}=${String(s.value)}`}>{`${s.name}: ${String(s.value)}`}</Text>
          ))}
        </Stack>
      )}
      {(view.missing ?? []).length > 0 && <Text>{`Could not read: ${view.missing.join(', ')}`}</Text>}

      <Label labelFor="style">Management style</Label>
      <Select
        inputId="style"
        options={STYLES.map(opt)}
        value={opt(setup.style)}
        onChange={(o) => setSetup({ ...setup, style: o.value })}
      />

      <Heading size="small">Phase mapping</Heading>
      <PhaseRows title="Statuses" group="statuses" setup={setup} setSetup={setSetup} />
      <PhaseRows title="Issue types" group="issueTypes" setup={setup} setSetup={setSetup} />

      <Heading size="small">Specialists</Heading>
      {SPECIALISTS.map(([id, label]) => (
        <Inline key={id} space="space.100" alignBlock="center">
          <Toggle
            id={id}
            isChecked={setup.specialists[id]}
            onChange={(on) => setSetup({ ...setup, specialists: { ...setup.specialists, [id]: on } })}
          />
          <Label labelFor={id}>{label}</Label>
        </Inline>
      ))}
      {warn && (
        <SectionMessage appearance="warning" title="Safety is turned off">
          <Text>This is a V-model project. Safety and compliance advice is normally needed here.</Text>
        </SectionMessage>
      )}

      <Label labelFor="strictness">Strictness</Label>
      <Select
        inputId="strictness"
        options={STRICTNESS.map(opt)}
        value={opt(setup.strictness)}
        onChange={(o) => setSetup({ ...setup, strictness: o.value })}
      />

      {msg && <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage>}
      <Inline space="space.100">
        <Button appearance="primary" isDisabled={busy} onClick={save}>Save setup</Button>
      </Inline>
    </Stack>
  );
}

const toRows = (t) => Object.entries(t ?? {}).map(([col, h]) => `${col}=${h}`).join(', ');

// @doppel:req R15,R25 -- parse "column=hours" pairs; returns null when a pair is malformed
export function parseAging(text) {
  const out = {};
  for (const part of String(text).split(',').map((p) => p.trim()).filter(Boolean)) {
    const [col, h] = part.split('=').map((x) => x.trim());
    const n = asNumber(h);
    if (!col || !Number.isFinite(n) || n <= 0) return null;
    out[col] = n;
  }
  return out;
}

// @doppel:req R15,R25 -- switch, dry-run, postGeneric, evidence scope, caps and aging thresholds
function SettingsForm({ initial }) {
  const [s, setS] = useState(initial);
  const [cooldown, setCooldown] = useState(String(initial.cooldownMinutes));
  const [cap, setCap] = useState(String(initial.maxPostsPerHour));
  const [aging, setAging] = useState(toRows(initial.agingThresholds));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  const save = async () => {
    const cooldownMinutes = asNumber(cooldown);
    const maxPostsPerHour = asNumber(cap);
    const agingThresholds = parseAging(aging);
    if (!Number.isFinite(cooldownMinutes) || cooldownMinutes < 0) return setMsg({ appearance: 'error', text: 'Cooldown must be 0 or more minutes.' });
    if (!Number.isInteger(maxPostsPerHour) || maxPostsPerHour < 0) return setMsg({ appearance: 'error', text: 'The hourly cap must be a whole number of 0 or more.' });
    if (!agingThresholds) return setMsg({ appearance: 'error', text: 'Aging thresholds look like "in-progress=48, review=24" (hours above 0).' });
    setBusy(true);
    try {
      const r = await invoke('saveSettings', {
        settings: { ...s, cooldownMinutes, maxPostsPerHour, agingThresholds },
      });
      setMsg(r.ok ? { appearance: 'success', text: 'Settings saved.' } : { appearance: 'error', text: r.error });
      if (r.ok) setS(r.settings);
    } catch (e) {
      setMsg({ appearance: 'error', text: e?.message ?? 'Settings could not be saved.' });
    }
    setBusy(false);
  };

  return (
    <Stack space="space.200">
      <Heading size="medium">Advice settings</Heading>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="enabled" isChecked={s.enabled} onChange={(v) => setS({ ...s, enabled: v })} />
        <Label labelFor="enabled">Automatic advice on this project</Label>
      </Inline>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="dry" isChecked={s.mode === 'dry-run'} onChange={(v) => setS({ ...s, mode: v ? 'dry-run' : 'post' })} />
        <Label labelFor="dry">Dry run (record advice, do not post comments)</Label>
      </Inline>
      <Inline space="space.100" alignBlock="center">
        <Toggle id="generic" isChecked={s.postGeneric} onChange={(v) => setS({ ...s, postGeneric: v })} />
        <Label labelFor="generic">Post advice even when it is only generic</Label>
      </Inline>
      <Label labelFor="scope">Evidence scope</Label>
      <Select
        inputId="scope"
        options={[opt('project'), opt('site')]}
        value={opt(s.evidenceScope)}
        onChange={(o) => setS({ ...s, evidenceScope: o.value })}
      />
      <Label labelFor="cooldown">Cooldown per issue (minutes)</Label>
      <Textfield id="cooldown" value={cooldown} onChange={(e) => setCooldown(e.target.value)} />
      <Label labelFor="cap">Maximum comments per hour</Label>
      <Textfield id="cap" value={cap} onChange={(e) => setCap(e.target.value)} />
      <Label labelFor="aging">Aging thresholds (column=hours, comma separated)</Label>
      <Textfield id="aging" value={aging} onChange={(e) => setAging(e.target.value)} />
      {msg && <SectionMessage appearance={msg.appearance}><Text>{msg.text}</Text></SectionMessage>}
      <Button appearance="primary" isDisabled={busy} onClick={save}>Save settings</Button>
    </Stack>
  );
}

// @doppel:req R15,R23 -- page: setup flow while setup is required, then the settings form (R23.1, R23.2)
export function SettingsPage() {
  const [state, setState] = useState({ loading: true });
  const [showForm, setShowForm] = useState(false);

  const load = async (refresh = false) => {
    try {
      const [st, vw] = await Promise.all([invoke('getSettings'), invoke('getSetupView', { refresh })]);
      if (!st.ok) return setState({ error: st.error });
      setState({ settings: st.settings, view: vw.ok ? vw.view : null, viewError: vw.ok ? null : vw.error });
    } catch (e) {
      setState({ error: e?.message ?? 'The settings could not be loaded.' });
    }
  };
  useEffect(() => { load(); }, []);

  if (state.loading) return <Text>Loading...</Text>;
  if (state.error) return <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>;
  const { view, settings, viewError } = state;
  return (
    <Stack space="space.400">
      {viewError && <SectionMessage appearance="warning"><Text>{viewError}</Text></SectionMessage>}
      {view && (showSetup(view) || showForm) && (
        <SetupFlow view={view} onSaved={() => { setShowForm(false); load(); }} />
      )}
      {view && !showSetup(view) && !showForm && (
        <Inline space="space.100">
          <Button onClick={() => setShowForm(true)}>Change setup</Button>
          <Button onClick={() => load(true)}>Re-detect style</Button>
        </Inline>
      )}
      <SettingsForm initial={settings} />
    </Stack>
  );
}

ForgeReconciler.render(<React.StrictMode><SettingsPage /></React.StrictMode>);

// @doppel:end block=settings-page
