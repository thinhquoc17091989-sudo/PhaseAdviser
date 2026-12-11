# codegeist-phase-advisor/evidence/process-advice

```mermaid
flowchart TD
  SettingsPage[/Project settings page/]
  %% type: Forge functions, includes the style scanner
  ProfileBuilder[Process profile builder]
  %% type: default JSON model plus admin overrides
  LifecycleModel[Lifecycle model]
  %% type: Forge function
  PhaseGapChecker[Phase gap checker]
  %% type: Forge function
  StateChecker[State checker]
  %% type: Forge storage
  ProfileStore[(Admin settings store)]
  SettingsPage -->|style setup (deferred)| ProfileBuilder
  ProfileBuilder -->|detected style (deferred)| SettingsPage
  SettingsPage -->|save setup (deferred)| ProfileStore
  ProfileBuilder -->|style, confidence (deferred)| LifecycleModel
  ProfileBuilder -->|read profile, style override, setup state (deferred)| ProfileStore
  LifecycleModel -->|read overrides, per-style table (deferred)| ProfileStore
  LifecycleModel -->|required actions, evidence (deferred)| PhaseGapChecker
  LifecycleModel -->|usual path (deferred)| StateChecker
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| SettingsPage |  |  | approved | - |
| ProfileBuilder | Process profile and management-style scan; deferred | R10 R21 | approved | - |
| LifecycleModel | Seven-phase lifecycle and per-style table; deferred | R19 R22 R24 | approved | - |
| PhaseGapChecker | Missing phase actions; deferred | R19 | approved | - |
| StateChecker | Ticket-state checks from the changelog; deferred, transition history is not evidence | R20 | approved | - |
| ProfileStore | Admin profile, lifecycle and style overrides and the saved setup; deferred | R10 R22 R23 | approved | - |
