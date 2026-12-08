# codegeist-phase-advisor

```mermaid
flowchart TD
  %% type: Jira user or MCP client
  User[/Jira user or MCP client/]
  %% type: rovo:agent with skill
  AdvisorAgent[Advisor agent]
  %% detail: codegeist-phase-advisor/auto-advice
  %% type: Forge triggers, queue and functions
  AutoAdvice[Automated advice]
  %% detail: codegeist-phase-advisor/evidence
  %% type: Forge functions
  Evidence[Evidence and depth]
  JiraApi[[Jira Cloud]]
  ConfluenceApi[[Confluence REST]]
  TeamworkGraph[[Teamwork Graph]]
  ForgeLlm[[Forge LLMs]]
  User -->|asks for advice| AdvisorAgent
  User -->|tool calls| Evidence
  User -->|opt-out settings| AutoAdvice
  AdvisorAgent -->|action, profile, depth, gap requests| Evidence
  Evidence -->|context, evidence, depth, gap results| AdvisorAgent
  AdvisorAgent -->|latest report request| AutoAdvice
  AutoAdvice -->|latest consolidated report| AdvisorAgent
  JiraApi -->|issue updated events| AutoAdvice
  AutoAdvice -->|advisory comments, issue reads · REST| JiraApi
  AutoAdvice -->|topic evidence and check requests| Evidence
  Evidence -->|evidence, depth, phase, gap and state findings| AutoAdvice
  AutoAdvice -->|specialist prompts| ForgeLlm
  ForgeLlm -->|findings, replies| AutoAdvice
  Evidence -->|issues, JQL, project and board data · REST| JiraApi
  Evidence -->|pages, CQL · REST| ConfluenceApi
  Evidence -->|related items · REST| TeamworkGraph
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| User | Asks for advice, calls tools over MCP, switches automatic advice off per project | R1 R15 | approved |
| AdvisorAgent | Interactive Rovo agent; calls the evidence actions, reads the latest consolidated report, prints depth and origin labels, never states generic checks as organization facts, never claims enforcement or compliance | R1 R2 R3 R9 R11 R18 | approved |
| AutoAdvice | Subsystem: reacts to status changes and a scheduled scan, runs the specialist panel and discussion, posts one consolidated advisory comment | R12 R13 R14 R15 R16 R17 R18 | approved |
| Evidence | Subsystem: infers the lifecycle phase, finds similar issues, pages and graph relations, builds the process profile and project style, checks phase-action gaps and ticket state, scores depth | R1 R2 R4 R9 R10 R11 R19 R20 R21 R22 | approved |
| JiraApi | Jira Cloud: source of issue events, target of advisory comments, evidence for issues | R6 R12 R16 | approved |
| ConfluenceApi | Confluence Cloud, called as the invoking user for interactive requests | R6 | approved |
| TeamworkGraph | Atlassian Teamwork Graph, called as the invoking user for interactive requests | R4 | approved |
| ForgeLlm | Atlassian-hosted model used by the specialists in the unattended run | R13 R14 | approved |

| Requirement | Statement |
|---|---|
| R1 | Advice matches the issue's phase, one of seven lifecycle phases, inferred from workflow status (the new status for automated runs) or stated by the user; older phase names are mapped. |
| R2 | Advice is grounded in similar resolved issues and Confluence pages, each risk cited or labelled generic. |
| R3 | Automotive and embedded checks (ISO 26262, ASPICE) are included where the issue refers to them. |
| R4 | Teamwork Graph relations are used as evidence, with graceful fallback. |
| R5 | The read-only actions are available over MCP. |
| R6 | Interactive requests run as the invoking user, automated runs run as the app; the app changes nothing in Jira except its own advisory comment. |
| R9 | Every answer states a depth level (Deep, Partial, Generic) and what is missing. |
| R10 | The tool learns the organization's workflow, link types, gates and process pages, with an optional admin profile. |
| R11 | Generic phase checks are never presented as organization-specific facts. |
| R12 | When an issue changes status, the app starts an analysis without a user request. |
| R13 | One specialist per topic (safety and compliance, requirements and traceability, quality and testing, delivery readiness, dependencies and integration) assesses the issue with its own evidence and depth. |
| R14 | A coordinator runs a bounded discussion between specialists and posts one consolidated set of warnings and actions. |
| R15 | Automatic posts are idempotent per issue and phase transition, de-duplicated, rate limited and can be switched off per project. |
| R16 | Automatic analysis runs as the app, so it limits evidence to what the project's settings allow. |
| R17 | A scheduled scan catches transitions whose events were missed. |
| R18 | Output is advice only: it never claims to enforce a process or certify compliance, and the submission states how it differs from existing tools. |
| R19 | A fixed seven-phase lifecycle (requirements, design, implementation, test, review, deliver, done) defines per phase the entry and exit expectations and the actions with the evidence that proves them; advice names the missing actions. |
| R20 | The phase is decided per issue layer in a fixed order, and ticket state is checked for six inconsistencies, each reported with evidence. |
| R21 | A style scan classifies each project (Scrum, Kanban, V-model / regulated, hybrid, ad hoc) with confidence and selects phases, actions and specialists; unknown style lowers depth. |
| R22 | An administrator can map statuses and issue types to phases and edit phase actions; admin values win. |
