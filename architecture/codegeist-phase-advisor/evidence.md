# codegeist-phase-advisor/evidence

```mermaid
flowchart TD
  User[/Jira user or MCP client/]
  AdvisorAgent[Advisor agent]
  AutoAdvice[Automated advice]
  JiraApi[[Jira Cloud]]
  ConfluenceApi[[Confluence REST]]
  TeamworkGraph[[Teamwork Graph]]
  %% type: rovo:mcp module
  McpModule[MCP module]
  %% type: Forge functions
  ContextActions[Context actions]
  %% type: Forge functions, includes the style scanner
  ProfileBuilder[Process profile builder]
  %% type: Forge functions
  DepthScorer[Depth scorer]
  %% type: default JSON model plus admin overrides
  LifecycleModel[Lifecycle model]
  %% type: Forge function
  PhaseGapChecker[Phase gap checker]
  %% type: Forge function
  StateChecker[State checker]
  %% type: Forge storage
  ProfileStore[(Admin settings store)]
  User -->|tool calls| McpModule
  McpModule -->|read-only action calls| ContextActions
  McpModule -->|profile request| ProfileBuilder
  AdvisorAgent -->|issue, similar issues, knowledge requests| ContextActions
  ContextActions -->|issue context, similar issues, pages| AdvisorAgent
  AdvisorAgent -->|profile request| ProfileBuilder
  ProfileBuilder -->|process profile| AdvisorAgent
  AdvisorAgent -->|evidence, risks| DepthScorer
  DepthScorer -->|depth level, missing, labelled risks| AdvisorAgent
  AdvisorAgent -->|gap requests| PhaseGapChecker
  PhaseGapChecker -->|gap results| AdvisorAgent
  AutoAdvice -->|topic evidence requests| ContextActions
  ContextActions -->|evidence, phase| AutoAdvice
  AutoAdvice -->|topic evidence counts| DepthScorer
  DepthScorer -->|depth per topic| AutoAdvice
  AutoAdvice -->|check requests| PhaseGapChecker
  AutoAdvice -->|check requests| StateChecker
  PhaseGapChecker -->|gap findings| AutoAdvice
  StateChecker -->|state findings| AutoAdvice
  ContextActions -->|issue facts, found evidence| PhaseGapChecker
  ContextActions -->|changelog, parent, children, links| StateChecker
  LifecycleModel -->|phase map, applicable phases| ContextActions
  LifecycleModel -->|required actions, evidence| PhaseGapChecker
  LifecycleModel -->|usual path| StateChecker
  ProfileBuilder -->|profile terms, status map| ContextActions
  ProfileBuilder -->|style, confidence| LifecycleModel
  ProfileBuilder -->|style confidence, missing| DepthScorer
  LifecycleModel -->|read overrides| ProfileStore
  ProfileBuilder -->|read profile, style override| ProfileStore
  ProfileBuilder -->|project, board, sprint, workflow, link type, version data · REST| JiraApi
  ProfileBuilder -->|process pages · REST| ConfluenceApi
  ProfileBuilder -->|relation types · REST| TeamworkGraph
  ContextActions -->|issues, JQL · REST| JiraApi
  ContextActions -->|pages, CQL · REST| ConfluenceApi
  ContextActions -->|related items · REST| TeamworkGraph
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| User |  |  | approved |
| AdvisorAgent |  |  | approved |
| AutoAdvice |  |  | approved |
| JiraApi |  |  | approved |
| ConfluenceApi |  |  | approved |
| TeamworkGraph |  |  | approved |
| McpModule | Exposes the read-only actions and the profile to external clients | R5 R6 | approved |
| ContextActions | Decides the phase per issue layer (override, profile map per issue type, name patterns, status category, unknown), finds similar issues, searches pages and reads graph relations filtered by a topic's terms and link types; formats errors without response bodies | R1 R2 R3 R4 R13 R20 | approved |
| ProfileBuilder | Derives the organization profile from Jira, Confluence and Teamwork Graph, merges the admin profile (admin wins), and runs the style scanner: reads project, board, sprint, workflow, issue type, link type and version signals, scores Scrum, Kanban, V-model / regulated, hybrid or ad hoc with confidence and evidence, refreshes weekly and on demand | R10 R21 | approved |
| DepthScorer | Scores depth per topic from evidence counts, caps depth at Partial and lists the style as missing when style is unknown or low-confidence, labels each risk org-specific or generic, renders the depth block | R9 R11 R13 R21 | approved |
| LifecycleModel | Holds the seven-phase lifecycle as data (default JSON plus admin overrides), maps old phase names, selects applicable phases, actions and specialists from the management style | R1 R19 R21 R22 | approved |
| PhaseGapChecker | Compares the required actions of the current phase with the evidence found and returns one finding per missing action, citing the absent evidence | R19 | approved |
| StateChecker | Checks category mismatch, resolution on a non-done phase, skipped phases, backward moves, a parent ahead of its children and open linked tickets, from the changelog, parent, children and links; each finding carries evidence | R20 | approved |
| ProfileStore | Holds the admin process profile, lifecycle overrides and management style override per project | R10 R22 | approved |
