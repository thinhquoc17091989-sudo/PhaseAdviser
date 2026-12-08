# codegeist-phase-advisor/auto-advice

```mermaid
flowchart TD
  User[/Jira user or MCP client/]
  AdvisorAgent[Advisor agent]
  JiraApi[[Jira Cloud]]
  Evidence[Evidence and depth]
  ForgeLlm[[Forge LLMs]]
  %% type: Forge trigger and scheduledTrigger functions
  EventIntake[Event intake]
  %% type: Forge async events queue
  RunQueue>Analysis queue]
  %% type: Forge queue consumer
  Coordinator[Coordinator]
  %% detail: codegeist-phase-advisor/auto-advice/panel
  %% type: Forge functions with model calls
  SpecialistPanel[Specialist panel]
  %% type: Forge function
  Publisher[Publisher]
  %% type: Forge storage
  RunLedger[(Run ledger)]
  %% type: Forge storage
  SettingsStore[(Project settings)]
  %% type: jira:projectSettingsPage
  SettingsPage[/Project settings page/]
  User -->|opt-out settings, setup| SettingsPage
  SettingsPage -->|save settings, aging thresholds| SettingsStore
  JiraApi -->|issue updated and sprint events| EventIntake
  EventIntake -->|issue reads, scan JQL, sprint and column data · REST| JiraApi
  EventIntake -->|read opt-out, mode, aging thresholds| SettingsStore
  EventIntake -->|claim transition key| RunLedger
  EventIntake -->|analysis job| RunQueue
  RunQueue -->|analysis job| Coordinator
  Coordinator -->|specialist runs, challenges| SpecialistPanel
  SpecialistPanel -->|finding sets, replies| Coordinator
  SpecialistPanel -->|topic evidence and check requests| Evidence
  Evidence -->|evidence, depth, phase, gap and state findings| SpecialistPanel
  SpecialistPanel -->|specialist prompts| ForgeLlm
  ForgeLlm -->|findings, replies| SpecialistPanel
  Coordinator -->|checkpoints, run status| RunLedger
  Coordinator -->|consolidated report| Publisher
  Publisher -->|last post, cooldown, counters| RunLedger
  Publisher -->|read opt-out, caps| SettingsStore
  Publisher -->|advisory comments · REST| JiraApi
  AdvisorAgent -->|latest report request| Publisher
  Publisher -->|latest consolidated report| AdvisorAgent
  SettingsPage -->|detected style request| Evidence
  Evidence -->|detected style, confidence, signals, phase mapping| SettingsPage
  SettingsPage -->|save setup| Evidence
  EventIntake -->|style, trigger set request| Evidence
  Evidence -->|style, strictness, trigger set| EventIntake
  Coordinator -->|style, strictness request| Evidence
  Evidence -->|style, strictness| Coordinator
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| User |  |  | approved |
| AdvisorAgent |  |  | approved |
| JiraApi |  |  | approved |
| Evidence |  |  | approved |
| ForgeLlm |  |  | approved |
| EventIntake | Receives status-change events, sprint start and close events and the daily scan (which also detects missed sprint changes and issues aging past a column threshold), drops events from the app itself, non-status changes and opted-out projects, claims the idempotency key and queues one job with its trigger type | R12 R15 R17 R25 | approved |
| RunQueue | Buffers analysis jobs so the trigger returns fast and retries are bounded | R12 R15 | approved |
| Coordinator | Consumes jobs, runs round 0 and at most one challenge round, de-duplicates, resolves conflicts, weights by depth, keeps every Deep critical finding, caps each finding's severity to the strictness of the style (for hybrid, by issue layer), drops findings that claim compliance or ask to change Jira data, builds the consolidated report | R13 R14 R18 R24 | approved |
| SpecialistPanel | Subsystem: the five topic specialists, each with its own prompt, evidence and depth, run for the phase and answering challenges once | R9 R11 R13 | approved |
| Publisher | Applies cooldown, hourly cap, fingerprint de-duplication and generic-only suppression, then creates or updates one comment per issue and phase from a fixed template with an advice-only footer and mentions the assignee for critical findings | R14 R15 R18 | approved |
| RunLedger | Stores idempotency keys, run status, checkpoints, report fingerprints, comment ids and post counters | R15 | approved |
| SettingsStore | Stores per-project switch, mode (post or dry-run), caps, evidence scope and aging threshold per board column | R15 R16 R25 | approved |
| SettingsPage | Forge UI Kit project settings page with resolver functions: the setup flow (detected style and signals, pick the style, phase mapping pre-filled, specialist toggles and strictness, save as admin override), shown on first install and when style confidence is below 0.5; also turns automatic advice off or to dry-run and sets aging thresholds | R15 R23 R25 | approved |
