# codegeist-phase-advisor/auto-advice/panel

```mermaid
flowchart TD
  Coordinator[Coordinator]
  Evidence[Evidence and depth]
  ForgeLlm[[Forge LLMs]]
  %% type: specialist definition and prompt
  Safety[Safety and compliance]
  %% type: specialist definition and prompt
  Traceability[Requirements and traceability]
  %% type: specialist definition and prompt
  Testing[Quality and testing]
  %% type: specialist definition and prompt
  Delivery[Delivery readiness]
  %% type: specialist definition and prompt
  Dependencies[Dependencies and integration]
  Coordinator -->|specialist runs, challenges (deferred)| Safety
  Coordinator -->|specialist runs, challenges (deferred)| Traceability
  Coordinator -->|specialist runs, challenges (deferred)| Testing
  Coordinator -->|specialist runs, challenges (deferred)| Delivery
  Coordinator -->|specialist runs, challenges (deferred)| Dependencies
  Safety -->|finding sets, replies (deferred)| Coordinator
  Traceability -->|finding sets, replies (deferred)| Coordinator
  Testing -->|finding sets, replies (deferred)| Coordinator
  Delivery -->|finding sets, replies (deferred)| Coordinator
  Dependencies -->|finding sets, replies (deferred)| Coordinator
  Safety -->|topic evidence and check requests| Evidence
  Traceability -->|topic evidence and check requests| Evidence
  Testing -->|topic evidence and check requests| Evidence
  Delivery -->|topic evidence and check requests| Evidence
  Dependencies -->|topic evidence and check requests| Evidence
  Evidence -->|evidence, depth, phase, gap and state findings| Safety
  Evidence -->|evidence, depth, phase, gap and state findings| Traceability
  Evidence -->|evidence, depth, phase, gap and state findings| Testing
  Evidence -->|evidence, depth, phase, gap and state findings| Delivery
  Evidence -->|evidence, depth, phase, gap and state findings| Dependencies
  Safety -->|specialist prompts (deferred)| ForgeLlm
  Traceability -->|specialist prompts (deferred)| ForgeLlm
  Testing -->|specialist prompts (deferred)| ForgeLlm
  Delivery -->|specialist prompts (deferred)| ForgeLlm
  Dependencies -->|specialist prompts (deferred)| ForgeLlm
  ForgeLlm -->|findings, replies (deferred)| Safety
  ForgeLlm -->|findings, replies (deferred)| Traceability
  ForgeLlm -->|findings, replies (deferred)| Testing
  ForgeLlm -->|findings, replies (deferred)| Delivery
  ForgeLlm -->|findings, replies (deferred)| Dependencies
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| Coordinator |  |  | approved |
| Evidence |  |  | approved |
| ForgeLlm |  |  | approved |
| Safety | Safety and compliance specialist; deferred | R3 R13 | approved |
| Traceability | Requirements and traceability specialist; deferred | R13 | approved |
| Testing | Quality and testing specialist; deferred, its test-gap idea lives on in rule S4 | R13 | approved |
| Delivery | Delivery readiness specialist; deferred | R13 | approved |
| Dependencies | Dependencies and integration specialist; deferred | R13 | approved |
