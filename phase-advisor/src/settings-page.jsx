import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Button, Heading, Inline, Label, Lozenge, SectionMessage, Stack, Text, TextArea, Toggle,
} from '@forge/react';
import { invoke } from '@forge/bridge';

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
  return <PackForm initial={state.packs} corePacks={state.corePacks} />;
}

ForgeReconciler.render(<React.StrictMode><SettingsPage /></React.StrictMode>);

// @doppel:end block=settings-page
