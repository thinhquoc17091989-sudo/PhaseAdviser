# codegeist-phase-advisor

```mermaid
flowchart TD
  %% type: Jira user, Rovo chat user or MCP client such as Kiro
  User[/Jira user or MCP client/]
  %% type: rovo:agent with skill
  AdvisorAgent[Advisor agent]
  %% detail: codegeist-phase-advisor/auto-advice
  %% type: Forge trigger and issue-view background script
  AutoAdvice[Change trigger and flag]
  %% detail: codegeist-phase-advisor/evidence
  %% type: Forge functions, storage and issue panel
  Evidence[CR impact and risk analysis]
  JiraApi[[Jira Cloud]]
  ConfluenceApi[[Confluence REST]]
  TeamworkGraph[[Teamwork Graph]]
  ForgeLlm[[Forge LLMs]]
  User -->|asks for advice| AdvisorAgent
  User -->|panel views, risk details, mark handled, blocks and change kinds when impact is unclear, short description, MCP tool calls, rule-pack switches per project| Evidence
  User -->|opt-out settings, setup| AutoAdvice
  AdvisorAgent -->|action, profile, depth, gap requests| Evidence
  Evidence -->|context, evidence, depth, gap results| AdvisorAgent
  AdvisorAgent -->|latest report request| AutoAdvice
  AutoAdvice -->|latest consolidated report| AdvisorAgent
  JiraApi -->|issue updated events| AutoAdvice
  AutoAdvice -->|advisory comments, issue reads · REST| JiraApi
  AutoAdvice -->|topic evidence and check requests, detected style request, style and trigger requests, setup save| Evidence
  Evidence -->|evidence, depth, phase, gap and state findings, detected style and signals, style, strictness and trigger set| AutoAdvice
  AutoAdvice -->|specialist prompts (deferred)| ForgeLlm
  ForgeLlm -->|findings, replies (deferred)| AutoAdvice
  Evidence -->|issues, JQL, project and board data · REST| JiraApi
  Evidence -->|pages, CQL · REST| ConfluenceApi
  Evidence -->|related items · REST| TeamworkGraph
  User -->|asks about the risks of a change request| AdvisorAgent
  AdvisorAgent -->|risks with categories and citations| User
  Evidence -->|headline, recoloured diagram, freshness, risks with new or gone marks, update notice, not-enough-to-judge notice with block checklist, unread attachments, details, tool results| User
  AutoAdvice -->|open risk count flag| User
  AdvisorAgent -->|get-cr-risks issue key| Evidence
  Evidence -->|panel JSON: impacted blocks, risks, files, tests, history, insufficient-input status| AdvisorAgent
  AutoAdvice -->|transition into review, open risk count request, flagged marker| Evidence
  Evidence -->|open risk count, transition into review| AutoAdvice
  AutoAdvice -->|advisory comment · REST (deferred)| JiraApi
  Evidence -->|fallback mapping and risk prompts with CR text and model elements, model list (optional)| ForgeLlm
  ForgeLlm -->|fallback blocks with verbatim quotes, cited risks| Evidence
  Evidence -->|CR fields, status category, components, labels, links, text attachments · REST as the user| JiraApi
  Evidence -->|label search, architecture page, view page, page versions · REST| ConfluenceApi
  Evidence -->|related items (deferred)| TeamworkGraph
```

| Element | Responsibility | Requirements | Status |
|---|---|---|---|
| User | Opens the issue panel of a change request, sees which blocks it touches and the risks of each rule pack, sees when the architecture changed since the last analysis and which risks are new or no longer apply, picks the touched blocks and the kinds of change (behaviour, data, interface, UI) and adds a short description when the panel says there is not enough to judge impact, opens a risk's details, marks a risk handled with a note, sees the open-risk flag when the CR moves into review, asks the Advisor agent, calls analyze_change_request over MCP (for example from Kiro), and switches the optional rule packs on or off per project in the project settings page | R43 R45 R46 R47 R51 R53 | approved |
| AdvisorAgent | Rovo agent and skill: calls the read-only action get-cr-risks(issueKey) and explains in chat which blocks the change request touches and each risk with its pack, rule, tags, citations, checks, files and tests; when the result says there is not enough to judge impact it says so and asks for blocks and kind of change, never guesses; advice only, never claims enforcement or compliance | R2 R18 R47 R53 | approved |
| AutoAdvice | Subsystem "Change trigger and flag": records a status change into review and shows one flag per issue and transition with the number of open risks of any pack; never blocks a transition, never comments. Deferred and kept: queue, run ledger, specialist panel, coordinator, advisory comment | R12 R15 R46 | approved |
| Evidence | Subsystem "CR impact and risk analysis", a general change-request impact and risk advisor: reads the CR as the viewing user with its text attachments, reads the architecture in the documented exchange format (model.json and one SVG per view) from a Confluence page tree labelled phase-advisor-architecture, maps the CR to blocks (never without a quote or a user pick; says "not enough to judge impact" and asks the user when nothing can be mapped), runs the rule packs on for the project (core: impact, verification, interfaces; optional: security as an example, custom packs), adds the optional cited LLM layer, recolours the SVG, records for every analysis the model page version and the risks it found, compares them with the stored analysis when the architecture was updated, freezes the analysis of an issue in a done status, stores the review state and the user's block answers, shows the issue panel, holds the project settings page for the packs, and serves the agent action and MCP tool. Deferred and kept: fact extraction over prose, process advice, depth scoring | R2 R5 R35 R36 R38 R39 R40 R41 R42 R43 R44 R45 R47 R48 R49 R50 R51 R53 R54 | approved |
| JiraApi | Jira Cloud: issue updated events, and the CR's fields, status category, components, labels, links and attachment list with the content of text attachments, read as the viewing user; the app writes nothing to Jira (comment deferred, no write:jira-work) | R12 R36 R49 R54 | approved |
| ConfluenceApi | Confluence Cloud: holds the architecture in the documented exchange format as a page tree labelled phase-advisor-architecture (a parent page with the Jira project key and model.json as a code block, one child page per view with its SVG), written by any producer (Doppelgeist, a C4/Structurizr or draw.io adapter, or by hand); page versions are the history, and the architecture comparison view stays in the producer's own tool; content is untrusted | R38 R45 R50 | approved |
| TeamworkGraph | Not used in this design; the architecture now comes from the published model | R4 | approved |
| ForgeLlm | Optional: lets ImpactMapper propose blocks as a last fallback, each with a verbatim CR quote and an existing block id, and lets RiskReasoner add a risk only when it cites CR quotes or model elements that exist; a suggestion without a quote, or with low confidence, is never mapped; the app works without it | R39 R41 R53 | approved |

| Requirement | Statement |
|---|---|
| R1 | Advice matches the issue's phase, one of seven lifecycle phases, inferred from workflow status (the new status for automated runs) or stated by the user; older phase names are mapped. |
| R2 | The product answers which architecture blocks a change request touches and what the risks are in design, implementation and review. Every risk cites elements of the approved architecture model (edges, requirements, blocks, files, tests) or verbatim quotes from the change request; transition history and similar-issue patterns are not evidence. |
| R3 | Automotive and embedded checks (ISO 26262, ASPICE) are included where the issue refers to them. |
| R4 | Teamwork Graph relations are used as evidence, with graceful fallback. |
| R5 | The read-only analysis is available as a Rovo action and over MCP. |
| R6 | Interactive requests run as the invoking user, automated runs run as the app; the app changes nothing in Jira except its own advisory comment. |
| R9 | Every answer states a depth level (Deep, Partial, Generic) and what is missing. |
| R10 | The tool learns the organization's workflow, link types, gates and process pages, with an optional admin profile. |
| R11 | Generic phase checks are never presented as organization-specific facts. |
| R12 | When an issue changes status into review, the app reacts without a user request. |
| R13 | One specialist per topic (safety and compliance, requirements and traceability, quality and testing, delivery readiness, dependencies and integration) assesses the issue with its own evidence and depth. |
| R14 | A coordinator runs a bounded discussion between specialists and posts one consolidated set of warnings and actions. |
| R15 | The flag is shown at most once per issue and transition. |
| R16 | Automatic analysis runs as the app, so it limits evidence to what the project's settings allow. |
| R17 | A scheduled scan catches transitions whose events were missed. |
| R18 | Output is advice only: it never blocks a transition, enforces a process or claims compliance. |
| R19 | A fixed seven-phase lifecycle (requirements, design, implementation, test, review, deliver, done) defines per phase the entry and exit expectations and the actions with the evidence that proves them; advice names the missing actions. |
| R20 | The phase is decided per issue layer in a fixed order, and ticket state is checked for six inconsistencies, each reported with evidence. |
| R21 | A style scan classifies each project (Scrum, Kanban, V-model / regulated, hybrid, ad hoc) with confidence and selects phases, actions and specialists; unknown style lowers depth. |
| R22 | An administrator can map statuses and issue types to phases and edit phase actions; admin values win. |
| R23 | A guided setup on the project settings page, shown on first install and when style confidence is below 0.5, confirms the style, the phase mapping, the specialists and the strictness, and saves them as an admin override; until it is done, output shows a setup prompt and depth is capped at Partial. |
| R24 | Each management style selects its own phases, triggers, checks, strictness and specialists; the severity of every finding is limited to the strictness of the project. |
| R25 | Sprint start and close and aging in a board column start an analysis, with a configurable aging threshold per column, under the idempotency and rate limits of R15. |
| R35 | The panel, modal, action and tool read Jira and Confluence content as the viewing or invoking user. |
| R36 | The app is read-only toward Jira and Confluence, writes only app storage, needs no configuration and ships no demo data. |
| R38 | ModelReader finds the parent page by the label phase-advisor-architecture and the Jira project key, reads model.json and the SVG of the needed view in the documented exchange format, validates schema v1, removes scripts, foreignObject, on attributes and external references from the SVG, and caches by page id and version; it depends on the format only, never on the tool that produced it; page content is untrusted. |
| R39 | ImpactMapper maps a CR to blocks from Jira labels block:<block id> (exact id from model.json) and, when the project has components, from component names equal to a block name; a label whose id is not in the published model is reported as "block not in the published architecture"; without block labels it falls back to block names and R-ids found in the CR text, including the text of read attachments; when nothing matched, the Forge LLM may propose blocks, each kept only with a verbatim CR quote and an id that exists in the model; blocks one edge away are indirect. A block is never mapped without a quote, a label, a component, a name match or a user pick. |
| R40 | A rule engine runs rule packs over the model; each rule has an id, pack, tags, severity, the model fields it needs and the elements it cites. Core packs, always on: impact (changed block to neighbours, shared data, requirements it carries), verification (changed block or requirement without a test), interfaces (edge label changes, data read by more than one consumer, an external system that must change). Optional packs, switched on per project: security as an example (plain link across a boundary, second entry path to a privileged action, no audit record; STRIDE letters are tags of this pack only) and custom packs in the same rule format. A rule whose optional fields are missing is skipped, never reported as a risk. Each risk is { id, pack, rule, tags[], severity, blocks[], edges[], facts[{text, source}], focus, checks[] } and cites a block, edge, requirement or code fact of the model; its id is stable, built from the pack, the rule and the ids of the cited elements; transition history is never evidence. |
| R41 | The optional RiskReasoner adds a risk only when it cites fact ids or model elements, and abstains otherwise. |
| R42 | DiagramOverlay colours blocks by data-block with the severity of their open risks; an SVG without data-block ids is shown unchanged and the risks are still listed. There is no architecture comparison view in Jira; that stays in the tool that produces the architecture. |
| R43 | The issue panel shows one headline, the view SVG as a data URI (recoloured when it carries data-block ids), a freshness line from the optional approval fields of the view, and a Risks list with pack, tags, focus point and, after an architecture update, a new / no longer applies / unchanged mark; a button per risk opens a modal with facts and sources, checks, files, tests and Mark handled with a note. |
| R44 | Review state is kept in app storage per issue: analysis:<issueKey> = { modelPageId, modelPageVersion, approved { commit, at, by }, analysedAt, blocks, risks } with stable risk ids, the SVG frozen at that analysis, the user's confirmed blocks and change kinds, handled marks per risk id and flag markers per transition. |
| R45 | Every analysis records the architecture it was based on and the risks it found (R44). Opening an issue that is not in a done status analyses it against the latest published model; when the page version is newer than the stored one, the panel shows "Architecture updated since last analysis (v<old> -> v<new>)" and marks each risk new, no longer applies or unchanged by comparing risk ids; handled marks keep their risk id. An issue in a done status is not analysed again: the panel shows the stored analysis and the stored SVG, frozen, with "analysed against v<n>, commit <short>" linking to the Confluence page history of that version and, when the model gives a commit link, to the commit. |
| R46 | On a status change into review, a flag says how many risks are still open; it never blocks a transition and never comments. |
| R47 | One read-only action get-cr-risks(issueKey) returns the panel's JSON for the Rovo agent; rovo:mcp exposes analyze_change_request with the same result. |
| R48 | Where the Forge CLI is available, a Custom UI SVG renderer draws clickable blocks from the box positions in model.json; otherwise the UI Kit image is used. |
| R49 | Scopes are read:jira-work, storage:app, read:page:confluence and search:confluence. |
| R50 | The architecture source is a documented exchange format (docs/architecture-format.md): model.json schema v1 (views, blocks, edges, contexts, platform, constraints) plus one SVG per view whose block groups carry data-block="<block id>", delivered as a Confluence page tree labelled phase-advisor-architecture or written by hand; optional v2 fields (edge data, consumers, protocol, auth; block owner, external, privileged[], trustZone) are used only by the packs that need them. |
| R51 | The project settings page switches the optional packs (security and custom packs) on or off per project; custom packs use the same rule format; the core packs are always on. |
| R53 | When ImpactMapper finds no block, or only low-confidence LLM suggestions, the panel says "Not enough to judge impact", shows the depth level (Generic) with what is missing, and asks which blocks are touched (a checklist built from model.json) and what changes (behaviour, data, interface, UI), with a field for a short description. The answer is stored like confirmed blocks (R44), is read by ImpactMapper on every later analysis as a user pick, and the kinds of change reach the rule engine as facts with the user as their source. Risks are only computed for mapped or picked blocks; the Rovo agent and the MCP tool report the same status and never guess. |
| R54 | The text attachments of the issue (.txt, .eml, .md) are read as the viewing user and added to the CR text, with a size limit; every other attachment (images, PDF, .msg) is listed as "not read" and the panel asks for a short description. Attachment content is untrusted text and is quoted verbatim where it is cited. |
