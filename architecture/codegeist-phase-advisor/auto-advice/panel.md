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
  Coordinator -->|specialist runs, challenges| Safety
  Coordinator -->|specialist runs, challenges| Traceability
  Coordinator -->|specialist runs, challenges| Testing
  Coordinator -->|specialist runs, challenges| Delivery
  Coordinator -->|specialist runs, challenges| Dependencies
  Safety -->|finding sets, replies| Coordinator
  Traceability -->|finding sets, replies| Coordinator
  Testing -->|finding sets, replies| Coordinator
  Delivery -->|finding sets, replies| Coordinator
  Dependencies -->|finding sets, replies| Coordinator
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
  Safety -->|specialist prompts| ForgeLlm
  Traceability -->|specialist prompts| ForgeLlm
  Testing -->|specialist prompts| ForgeLlm
  Delivery -->|specialist prompts| ForgeLlm
  Dependencies -->|specialist prompts| ForgeLlm
  ForgeLlm -->|findings, replies| Safety
  ForgeLlm -->|findings, replies| Traceability
  ForgeLlm -->|findings, replies| Testing
  ForgeLlm -->|findings, replies| Delivery
  ForgeLlm -->|findings, replies| Dependencies
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| Coordinator |  |  | approved |
| Evidence |  |  | approved |
| ForgeLlm |  |  | approved |
| Safety | Checks ISO 26262 safety goals, ASPICE process evidence and the safety case; runs in every phase except done | R3 R9 R13 R19 | approved |
| Traceability | Checks requirement links, changed requirements and missing verification links; runs in requirements, design, implementation and test | R9 R13 | approved |
| Testing | Checks test coverage, regression history and test evidence; runs in implementation, test and review | R9 R13 | approved |
| Delivery | Checks review gates, open blockers and release criteria; runs in review, deliver and done | R9 R13 | approved |
| Dependencies | Checks blocking links, interface changes and other-team work; runs in requirements, design, implementation and test | R9 R13 | approved |
