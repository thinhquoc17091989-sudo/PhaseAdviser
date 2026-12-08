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
  User -->|opt-out settings| SettingsPage
  SettingsPage -->|save settings| SettingsStore
  JiraApi -->|issue updated events| EventIntake
  EventIntake -->|issue reads, scan JQL · REST| JiraApi
  EventIntake -->|read opt-out, mode| SettingsStore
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
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| User |  |  | approved |
| AdvisorAgent |  |  | approved |
| JiraApi |  |  | approved |
| Evidence |  |  | approved |
| ForgeLlm |  |  | approved |
| EventIntake | Receives status-change events and the daily scan, drops events from the app itself, non-status changes and opted-out projects, claims the idempotency key and queues one job | R12 R15 R17 | approved |
| RunQueue | Buffers analysis jobs so the trigger returns fast and retries are bounded | R12 R15 | approved |
| Coordinator | Consumes jobs, runs round 0 and at most one challenge round, de-duplicates, resolves conflicts, weights by depth, keeps every Deep critical finding, drops findings that claim compliance or ask to change Jira data, builds the consolidated report | R13 R14 R18 | approved |
| SpecialistPanel | Subsystem: the five topic specialists, each with its own prompt, evidence and depth, run for the phase and answering challenges once | R9 R11 R13 | approved |
| Publisher | Applies cooldown, hourly cap, fingerprint de-duplication and generic-only suppression, then creates or updates one comment per issue and phase from a fixed template with an advice-only footer and mentions the assignee for critical findings | R14 R15 R18 | approved |
| RunLedger | Stores idempotency keys, run status, checkpoints, report fingerprints, comment ids and post counters | R15 | approved |
| SettingsStore | Stores per-project switch, mode (post or dry-run), caps and evidence scope | R15 R16 | approved |
| SettingsPage | Lets a project admin turn automatic advice off or to dry-run | R15 | approved |
