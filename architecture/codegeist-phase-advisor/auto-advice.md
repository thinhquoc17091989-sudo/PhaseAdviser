# codegeist-phase-advisor/auto-advice

```mermaid
flowchart TD
  User[/Jira user or MCP client/]
  AdvisorAgent[Advisor agent]
  JiraApi[[Jira Cloud]]
  Evidence[CR impact and risk analysis]
  ForgeLlm[[Forge LLMs]]
  %% type: Forge trigger function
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
  %% type: jira:issueViewBackgroundScript with resolver
  ChangeFlag[/Change flag/]
  JiraApi -->|issue updated events| EventIntake
  EventIntake -->|issue reads, scan JQL, sprint and column data · REST| JiraApi
  EventIntake -->|claim transition key| RunLedger
  EventIntake -->|analysis job (deferred)| RunQueue
  RunQueue -->|analysis job (deferred)| Coordinator
  Coordinator -->|specialist runs, challenges (deferred)| SpecialistPanel
  SpecialistPanel -->|finding sets, replies (deferred)| Coordinator
  SpecialistPanel -->|topic evidence and check requests| Evidence
  Evidence -->|evidence, depth, phase, gap and state findings| SpecialistPanel
  SpecialistPanel -->|specialist prompts (deferred)| ForgeLlm
  ForgeLlm -->|findings, replies (deferred)| SpecialistPanel
  Coordinator -->|checkpoints, run status| RunLedger
  Coordinator -->|consolidated report (deferred)| Publisher
  Publisher -->|last post, counters (deferred)| RunLedger
  Publisher -->|advisory comment ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· REST (deferred)| JiraApi
  AdvisorAgent -->|latest report request| Publisher
  Publisher -->|latest consolidated report| AdvisorAgent
  EventIntake -->|style, trigger set request| Evidence
  Evidence -->|style, strictness, trigger set| EventIntake
  Coordinator -->|style, strictness request| Evidence
  Evidence -->|style, strictness| Coordinator
  EventIntake -->|transition into review| Evidence
  ChangeFlag -->|open risk count request, flagged marker| Evidence
  Evidence -->|open risk count, transition into review| ChangeFlag
  ChangeFlag -->|open risk count flag| User
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| User |  |  | approved |
| AdvisorAgent |  |  | approved |
| JiraApi |  |  | approved |
| Evidence |  |  | approved |
| ForgeLlm |  |  | approved |
| EventIntake | Receives avi:jira:updated:issue, keeps only status changes into a review status (status category or name, see open questions) that the app did not cause, and records the transition in the review state for the flag; sprint, aging and scheduled-scan triggers are deferred | R12 R15 R46 | approved |
| RunQueue | Analysis queue; not needed, the rule-based analysis fits a resolver call | R12 | approved |
| Coordinator | Specialist discussion and consolidated report; replaced by the rule engine and its packs | R13 R14 | approved |
| SpecialistPanel | Five topic specialists with the Forge LLM; replaced by the rule engine and its packs | R13 R30 | approved |
| Publisher | Advisory comment; not built, the app has no write:jira-work scope | R34 | approved |
| RunLedger | Idempotency keys and post counters; replaced by the review state | R15 | approved |
| ChangeFlag | Issue-view background script: when a recorded transition into review has no flagged marker, asks for the number of open (not handled) risks, shows one flag "n security risks still open, see the Phase Advisor panel" and sets the flagged marker; shows nothing when the count is zero; never blocks a transition, never comments | R15 R46 | approved |
