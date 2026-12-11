# Design Document

## Current direction: CR impact and risk advisor (Requirements 38 to 54)

This section is the design for the current direction and takes precedence over every later section where they conflict. Later sections describe the earlier process-phase design; the blocks they describe are deprecated (deferred) in `proposals.md` and stay in the code until the tasks remove or park them.

Phase Advisor answers two questions for a Jira change request: which architecture blocks does it touch, and what are the risks? Risks come from rule packs over a tool-neutral architecture model. Security is one optional example pack.

### Pipeline

```mermaid
flowchart LR
  CR[/Change request in Jira/]
  Pages[(Architecture pages in Confluence)]
  Settings[(Project settings: packs on)]
  ModelReader[Model reader]
  ImpactMapper[Impact mapper]
  RuleEngine[Rule engine]
  RiskReasoner[Risk reasoner, optional]
  ReviewState[(Review state)]
  AnalysisHistory[Analysis history]
  DiagramOverlay[Diagram overlay]
  IssuePanel[/Issue panel/]
  CR -->|block labels, components, summary, description, text attachments| ImpactMapper
  Pages -->|model.json, view SVG, version| ModelReader
  ModelReader -->|validated model| ImpactMapper
  ImpactMapper -->|direct and indirect blocks with match reason| RuleEngine
  ModelReader -->|model| RuleEngine
  Settings -->|enabled packs, custom packs| RuleEngine
  RuleEngine -->|risks, skipped rules| RiskReasoner
  RiskReasoner -->|current risks with stable ids| AnalysisHistory
  ReviewState -->|stored analysis, frozen SVG| AnalysisHistory
  ModelReader -->|latest page version, approval fields| AnalysisHistory
  AnalysisHistory -->|analysis record| ReviewState
  AnalysisHistory -->|risk marks, update notice, frozen flag, links| IssuePanel
  ReviewState -->|user-picked blocks, change kinds| ImpactMapper
  ImpactMapper -->|not enough to judge impact, depth Generic, missing| IssuePanel
  ModelReader -->|block ids and names for the checklist| IssuePanel
  IssuePanel -->|picked blocks, change kinds, short description| ReviewState
  ModelReader -->|sanitized SVG| DiagramOverlay
  ReviewState -->|risks| DiagramOverlay
  ReviewState -->|handled marks, frozen SVG| IssuePanel
  DiagramOverlay -->|data URI| IssuePanel
  DiagramOverlay -->|recoloured SVG to freeze| ReviewState
```

### Analysis history, insufficient input and attachments (Requirements 44, 45, 53, 54)

There is no architecture comparison in Jira. Each analysis stores `analysis:<issueKey>` = `{ modelPageId, modelPageVersion, approved { commit, at, by }, analysedAt, blocks, risks }` plus the recoloured SVG. A risk id is stable: `<pack>:<rule>:<cited element ids, sorted>`; handled marks key on it.

Opening an issue (`AnalysisHistory`, pure code):

1. Status category done: return the stored analysis and SVG, frozen, with "analysed against v<n>, commit <short>" linking to the page history of that version and, when the model has a commit link, to the commit. No analysis runs.
2. Otherwise analyse against the latest model. When the latest page version is newer than the stored one, add "Architecture updated since last analysis (v<old> -> v<new>)" and mark each risk by id: new (only in the new analysis), no longer applies (only in the stored one, shown from the stored record), unchanged.

When ImpactMapper has no block (or only low-confidence LLM suggestions, which are never mapped) it returns `{ status: 'insufficient', depth: 'Generic', missing, suggestions }` and the rule engine is not run. The panel shows "Not enough to judge impact", a checklist of the model's blocks, the change kinds (behaviour, data, interface, UI) and a short description. The answer is saved as `confirmed:<issueKey>` = `{ blocks, changeKinds, description, by, at }`; ImpactMapper reads it first and maps those blocks with reason `user`; the change kinds reach the rule engine as facts with source `user`. `get-cr-risks` and `analyze_change_request` return the same status.

ContextActions lists the issue's attachments and reads `.txt`, `.eml` and `.md` (size-limited, untrusted text) as extra CR text; other attachments (images, PDF, .msg) are returned as `notRead` and the panel asks for a short description.

The whole pipeline is pure code except the two reads (Jira as the viewing user, Confluence as the viewing user) and the optional LLM calls. It finishes inside one resolver call (25 s limit): one page search, two page reads (cached by page id and version), no LLM call unless enabled.

### Components

| Element | File plan (`phase-advisor/`) | Responsibility | Requirements |
|---|---|---|---|
| ModelReader | `src/model-reader.js` | Finds the pages by label and project key (CQL `label = "phase-advisor-architecture" AND label = "<key>"`, falling back to the key in the title), extracts `model.json` from the parent page's code block and the view SVG from the child page, validates schema v1 and optional v2 fields, sanitizes the SVG with an allowlist, caches by page id and version | 38, 50 |
| ImpactMapper | `src/impact-mapper.js` | In order: (1) Jira labels `block:<block id>` matched exactly against model ids; (2) when the project has components, component names equal to a block name; (3) only when the CR has no `block:` label, block names and R-ids in the CR summary, description and read attachment text; (4) only when steps 1 to 3 matched nothing and the Forge LLM is available, blocks the LLM proposes, kept only when the id exists in the model, the quote occurs verbatim in the CR text and the confidence is not low (cached by CR content hash). Blocks the user picked (`confirmed:<issue>`) are always kept, reason `user`. No block without a quote, label, component, name match or user pick; with none left it returns the insufficient-input status. Unknown `block:` ids are returned as `unknownLabels` and shown as "block not in the published architecture". One-edge neighbours are indirect | 39, 53 |
| RuleEngine | `src/rule-engine.js`, `src/packs/*.json` | Loads the core packs and the packs switched on for the project, checks each rule's needed fields, runs its check, returns risks and skipped rules, applies the red limit | 40, 51 |
| RiskReasoner | `src/risk-reasoner.js` | Optional: asks the Forge LLM for further risks in the Pack_Risk shape and keeps only those whose citations exist | 41 |
| AnalysisHistory | `src/analysis-history.js` | Frozen stored analysis for a done issue; otherwise compares stable risk ids with the stored analysis, adds the update notice and the new / no longer applies / unchanged marks, builds the analysis record | 44, 45 |
| DiagramOverlay | `src/diagram-overlay.js` | Sets fill and stroke on `g[data-block]` by severity (no outline of changed blocks), returns a `data:image/svg+xml` URI; returns the SVG unchanged when it has no `data-block` | 42 |
| ReviewState | `src/review-state.js` | KVS keys `analysis:<issue>` (with the frozen SVG), `confirmed:<issue>`, `handled:<issue>:<risk id>`, `flagged:<issue>:<transition>`, `transition:<issue>`, `model:<pageId>:<version>`; chunking above 240 KB | 44 |
| IssuePanel | `src/issue-panel.jsx`, `src/issue-panel-resolvers.js` | UI Kit: headline, `Image` with the data URI, freshness line, risk list with new / gone marks and update notice, frozen view for done issues, modal with facts, checks, files, tests and Mark handled; the insufficient-input form (block checklist, change kinds, description) and the list of unread attachments | 43, 45, 53, 54 |
| ChangeFlag | `src/change-flag.jsx` | Issue-view background script: one flag with the open-risk count after a transition into review | 46 |
| SettingsPage | `src/settings-page.jsx` (rewritten) | Pack switches per project, custom pack upload with validation | 51 |
| ContextActions | `src/context.js` (CR reader part), `src/agent-actions.js` | `get-cr-risks` action and MCP tool, CR read as the user, status category, text attachments read and other attachments listed as not read | 47, 54 |

Every new file is wrapped in `@doppel` markers with the block id, the R ids from the architecture table and the design path; the markers are a convention of this repository, not of the app's input format.

### Rule format

A rule is data. Its logic is one of a fixed set of named checks implemented in code, so a custom pack can combine checks with parameters but can never carry code.

```json
{
  "id": "VER-1",
  "pack": "verification",
  "title": "Changed block without a test file",
  "check": "blockWithoutTests",
  "params": { "scope": "direct" },
  "needs": ["block.tests"],
  "tags": [],
  "severity": "medium",
  "focus": "{block} changes and no test file is mapped to it.",
  "checks": ["Check whether a test covers the change in {block}.", "Check whether the test files of {block} are listed in the model."]
}
```

`needs` names the model fields the check reads. A field counts as present when at least one block or edge of the model has it. When a needed field is absent from the whole model, the rule is skipped and listed with the missing field.

### Built-in packs

| Pack | Rule | Check | Needs | Severity | Tags |
|---|---|---|---|---|---|
| impact (core) | IMP-1 Neighbours of a changed block | `neighbours` | edges | low | - |
| impact (core) | IMP-2 Data shared with other blocks | `sharedData` (a store or an edge `data` value used by another block) | edges, block.type or edge.data | medium | - |
| impact (core) | IMP-3 Requirements the changed block carries | `carriedRequirements` (more than the CR names) | block.requirements | medium | - |
| verification (core) | VER-1 Changed block without a test file | `blockWithoutTests` | block.tests | medium | - |
| verification (core) | VER-2 CR requirement without a mapped test | `requirementWithoutTest` (the block carrying it has no tests) | block.requirements, block.tests | high | - |
| interfaces (core) | INT-1 Changed edge label | `changedEdge` (verb differs from the first-analysis model, or the CR names the edge) | edges | medium | - |
| interfaces (core) | INT-2 Data read by more than one consumer | `multiConsumer` | edge.consumers or edge.data | medium | - |
| interfaces (core) | INT-3 External system must change | `externalCounterpart` (a changed edge ends at a block with role `external`) | block.role | high | - |
| security (optional example) | SEC-1 Plain link across a boundary | `plainAcrossBoundary` (protocol HTTP or verb ending `Â· HTTP`, between trust zones or from an external or ui block to an internal one) | edge.protocol or verb, block.trustZone or role | high | S, T, I |
| security (optional example) | SEC-2 Second entry path to a privileged action | `secondEntryPath` (two or more inbound edges to a block with `privileged`, the CR names only some) | block.privileged | high | E |
| security (optional example) | SEC-3 Privileged action without an audit record | `noAudit` (no edge from the privileged block to a block whose name or stereotype contains audit or log) | block.privileged | medium | R |

At most two blocks per view are red: the two with the most high risks (ties by fewer indirect matches, then id). Other high risks colour their blocks amber; their severity in the list stays high.

### Data shapes

```text
Risk     { id: "<rule>:<block or edge>", pack, rule, tags: string[], severity: "high"|"medium"|"low",
           blocks: blockId[], edges: [{ from, to, verb }], facts: [{ text, source }], focus, checks: string[] }
           source = { kind: "model", pageId, version, element } | { kind: "cr", issueKey, field }
Analysis { issueKey, projectKey, analysedAt, inputHash,
           model: { pageId, version, viewId, approved?: { commit, at, by } }, firstModel: { pageId, version },
           impacted: [{ block, how: "direct"|"indirect", via: "label"|"component"|"name"|"requirement"|"llm-quote"|"edge", evidence }],
           unknownLabels: string[],
           risks: Risk[], skipped: [{ rule, missing: string[] }], packs: string[] }
Handled  { issueKey, riskId, by, at, note, evidence }
Flagged  { issueKey, transition, shownAt, openCount }
PackSettings { projectKey, security: boolean (default false), custom: [{ pack, rules: Rule[], on: boolean }] }
```

A risk's `status` (open or handled) is not stored in the risk; it comes from the `handled:` keys, so a re-analysis keeps the marks of risks whose id is unchanged.

### Demo acceptance (Requirement 52)

| CR | Expected | Packs |
|---|---|---|
| BIKE-3 reservation 15 minutes (R10) | the block in its `block:` label (or, without labels, the block carrying R10) is direct; IMP-1 and IMP-3; VER-1 or VER-2 if its tests are not mapped | impact, verification |
| BIKE-4 battery level on status page | the status page and the block that sends battery level are direct; IMP-1, INT-1 or INT-2, INT-3 if the station terminal must change; no SEC rule because the security pack is off | impact, interfaces |
| BIKE-1 technician login, BIKE-2 signed terminals | core-pack risks plus SEC-1 to SEC-3 where their fields are present, with STRIDE tags | all, security on |

The expected results are checked against the BIKE architecture pages in the test task; the app holds no BIKE data.

### Error handling

- No architecture pages: the panel says so, links to `docs/architecture-format.md`, and reports no risk.
- Invalid `model.json`: the panel names the first schema error; no risk.
- SVG without `data-block`: shown unchanged; the risk list still appears.
- `block:` label with an id that is not in the published model: listed as "block not in the published architecture"; no block, no risk.
- No `block:` label and no block name or R-id in the CR text: the panel says that no block was matched and suggests adding `block:<block id>` labels.
- Rule needs a missing field: the rule is listed under "Skipped rules" with the field; never a risk.
- Forge LLM unavailable or slow: no fallback mapping and rule risks only; the optional steps are skipped.
- Reads fail: the message names the operation and status, never the response body.

### Correctness properties (Requirements 38 to 54)

- **Property 49: Every risk cites the model.** For any model, CR and pack set, every risk's blocks, edges and fact sources exist in the model or are verbatim CR quotes. **Validates: Requirements 40.9, 41.1**
- **Property 50: Missing fields skip, never risk.** For any model with field F removed everywhere, no risk comes from a rule that needs F, and that rule is listed as skipped. **Validates: Requirements 40.8**
- **Property 51: STRIDE only on security.** For any analysis, a risk carries a STRIDE tag only if its pack is security. **Validates: Requirements 40.6**
- **Property 52: Security off means no security risk.** For any model and CR with the security pack off, no risk has pack security. **Validates: Requirements 40.5, 51.3, 52.1**
- **Property 59: Labels win over text.** For any CR with at least one `block:` label, no block is matched from the CR text, and every label id not in the model is in `unknownLabels` and in no risk. **Validates: Requirements 39.1, 39.2, 39.4**
- **Property 60: LLM fallback stays grounded.** For any LLM reply, every block it adds has an id in the model and a quote that occurs in the CR text, and the LLM is called only when steps 1 to 3 matched nothing. **Validates: Requirements 39.5**
- **Property 53: Deterministic.** For any input, two analyses give equal impacted blocks and risks. **Validates: Requirements 39.5**
- **Property 54: Red only for open high risks, at most two per view.** **Validates: Requirements 40.11, 42.4**
- **Property 55: Sanitizer removes active content.** For any SVG with script, foreignObject, on* attributes or external references, the output has none of them and keeps every `data-block`. **Validates: Requirements 38.5**
- **Property 56: Model round trip.** For any valid model, parse(serialize(m)) equals m. **Validates: Requirements 50.3**
- **Property 57: Risk marks partition by id.** For any stored and new risk id sets, each id is marked exactly one of new, no longer applies or unchanged, and unchanged is the intersection. **Validates: Requirements 45.4**
- **Property 61: Done issues are frozen.** For any issue in a done status and any later model, the shown analysis and SVG equal the stored ones and no analysis runs. **Validates: Requirements 45.5**
- **Property 62: Handled marks survive.** For any two analyses sharing a risk id, the handled mark of that id is unchanged. **Validates: Requirements 45.7, 44.6**
- **Property 63: No block without grounds.** For any CR and model, every mapped block has a label, component, name match, requirement id, verbatim quote or user pick, and when none is left the status is insufficient and no risk is returned. **Validates: Requirements 39.9, 53.1, 53.4**
- **Property 58: Flag at most once.** For any sequence of transition events, a flag marker is written at most once per issue and transition. **Validates: Requirements 46.2**

### Testing strategy

`node:test` with fast-check (100 runs per property) for Properties 49 to 60; unit tests for each built-in rule with a hand-written model; an example test for the four BIKE expectations against a fixture copied from the BIKE pages into `test/fixtures/bike-share/`, which stays test-only. Manifest smoke test and `forge lint` stay green.

### Open points

1. The Confluence page read scope is `read:page:confluence` (v2 pages API, from community posts); confirm it in the Forge scope reference. Changing manifest scopes waits for the user's approval.
2. "Into review" is matched by status name containing "review" (case-insensitive) or the status category of a configured review status; to confirm.
3. The size limit of a UI Kit `Image` data URI is not documented; the demo SVG is 18.7 KB.
4. Existing modules of the earlier direction (coordinator, specialists, lifecycle, profile, gaps, state, publisher, intake queue) are deprecated (deferred): the tasks decide whether they stay in the bundle unused or move to a `deferred/` folder.
## Overview

Phase Advisor is a Forge app that gives phase-aware advice on a Jira issue, grounded in cited technical facts extracted from the issue and Confluence pages (Requirements 26 to 37; see "Fact pipeline and issue panel"). Earlier text that ranks similar issues or uses past transitions as evidence is marked **Superseded** below. It works in two modes that share the same evidence and depth logic:

- **Interactive**: a user asks the Rovo agent `phase-advisor-agent` (or an MCP client calls the read-only actions). Unchanged from the earlier design: inferred phase, process profile, depth block, origin labels. Everything runs as the invoking user.
- **Automated (new)**: when an issue changes status, the app runs a panel of topic specialists without any user request. A coordinator lets the specialists challenge each other in a bounded discussion, then stores the risks and posts a one-line Jira comment that links to the issue panel (Requirement 34; the earlier multi-finding comment is superseded). A daily scan catches missed events. Posting is idempotent, de-duplicated, rate limited and can be switched off per project.

The earlier rule still holds: the tool must not give generic answers. Each specialist has its own depth assessment, and generic checks are labelled, down-weighted and never posted on their own.

### What Forge supports (checked against current documentation)

| Need | What exists | Consequence for the design |
|---|---|---|
| React to status changes | `trigger` module with `avi:jira:updated:issue`. The payload has a `changelog` with items for `status` including `fromString` and `toString`, and `associatedStatuses`. Triggers accept a `filter` with `ignoreSelf`, `appIsLicensed` and an `expression`. [Trigger module](https://developer.atlassian.com/platform/forge/manifest-reference/modules/trigger/), [Jira events](https://developer.atlassian.com/platform/forge/events-reference/jira/) | Primary entry point. Community reports show the changelog payload varying between sites and the event sometimes not firing, so the design never relies on events alone (see scheduled scan). |
| Scheduled work | `scheduledTrigger` with intervals `fiveMinute`, `hour`, `day`, `week`. [Scheduled trigger](https://developer.atlassian.com/platform/forge/manifest-reference/modules/scheduled-trigger/). Community sources state up to 5 per app, one of them `fiveMinute`. | One `day` scan as a safety net. The limit of 5 is from a community post, not the reference page. |
| Background jobs | Async Events API: up to 50 events and 200 KB per push, about 500 events per minute per installation, optional delay up to 15 minutes. Consumers time out after 55 s by default and can be configured for up to 15 minutes. [Async events API](https://developer.atlassian.com/platform/forge/runtime-reference/async-events-api/), [long-running function](https://developer.atlassian.com/platform/forge/use-a-long-running-function/) | One queue job per issue and transition. The job consumer runs the whole discussion within the long-running limit. |
| Model calls from a function | Forge LLMs API (`@forge/llm`, `llm` manifest module, Claude models, Preview). Apps that use it keep the Runs on Atlassian badge. Adding it needs admin approval on upgrade. [Forge LLMs](https://developer.atlassian.com/platform/forge/runtime-reference/forge-llms-api/) | Each specialist in the unattended run is a Forge function that calls this API. Preview status is a risk. |
| Call a Rovo agent from a Forge function | **Not supported.** `rovo:agent` modules cannot be invoked from code, and an agent's actions run only for that agent. The community answer is that this is not on the roadmap. [Community: invoke Rovo agents](https://community.developer.atlassian.com/t/invoke-rovo-agents/86453), [Community: trigger an agent from a function](https://community.developer.atlassian.com/t/trigger-a-rovo-agent-from-a-forge-function/87749/3) | The automated run cannot use agents as workers. Specialists are Forge functions with a model call. |
| Call a Rovo agent from automation | Jira Automation has a **Use agent** action, and an agent can have an automation trigger. The agent's reply is available as `{{agentResponse}}`. [Automate Rovo agents](https://support.atlassian.com/rovo/docs/agents-in-automations/) | An admin can wire an optional rule (status changed, Use agent: Phase advisor agent, add comment `{{agentResponse}}`). This path is configured by an admin in Jira, not shipped by the app. It is a fallback and a demo aid, not the main design. |
| Sprint start and close | Jira Software events `avi:jira-software:started:sprint` and `avi:jira-software:closed:sprint` exist (payload: sprint id, board id, state, dates; scope `read:sprint:jira-software`). [Jira Software events](https://developer.atlassian.com/platform/forge/events-reference/jira-software/). A community report (May 2026) says `closed:sprint` and `updated:sprint` never fired on a free site. [Community thread](https://community.developer.atlassian.com/t/forge-event-trigger-aviclosed-sprint-never-fires/100717) | Subscribe to both events and also detect sprint state changes in the daily scan, so a missed event costs at most a day. Both paths use the same idempotency key. |
| Notify | No Forge notification API was found. | **Superseded by Requirement 34:** the one-line comment holds no @mention. |

Assumptions to verify early, because the documentation did not settle them:

1. Trigger functions run as the app, with no invoking user. The app must use `asApp()` for the automated path.
2. The `changelog` of `avi:jira:updated:issue` carries an id that is stable across redeliveries. If absent, the idempotency key falls back to issue id, target status id and event timestamp.
3. The `expression` filter can test for a status change in the changelog. If not, the handler filters, at the cost of more invocations.
4. Forge storage (`@forge/kvs`) supports a conditional write ("set if not exists") for the idempotency claim. If not, a transaction or a single-writer queue key is used.
5. A project settings page (`jira:projectSettingsPage`) can read and write Forge storage for the opt-out.

### How this still qualifies for the Rovo agent bonus

The Rovo agent stays a first-class part of the product, not an add-on:

- `phase-advisor-agent` remains a `rovo:agent` with skill `phase-advice` and `rovo:action` actions, including the new `get-panel-report` action that returns the latest consolidated report for an issue.
- The specialist definitions (topic, prompt, evidence spec, depth thresholds) are written once as data files. The same prompts are referenced by the agent's skill (so a user can ask "what does the safety specialist say") and by the unattended Forge functions.
- The same actions are exposed over `rovo:mcp`.
- The optional automation rule path uses the Rovo agent itself in Jira Automation.

This is an assumption about the bonus criteria: the official rule text was not checked for whether an app must invoke its agent programmatically. The submission text states plainly that the unattended run uses Forge LLMs and that Rovo agents cannot be invoked from Forge functions.

## Software development lifecycle model

Advice is anchored to one fixed lifecycle of seven phases (Requirements 19.1, 19.6): requirements, design, implementation, test, review, deliver, done. The model is **data, not logic**: a default `lifecycle-model.json` ships in the app, and an administrator can override phase mappings, actions and evidence per project in Forge storage (Requirements 19.2 to 19.4, 22.1 to 22.4). Code reads the model; it never contains a phase name, action or link type as a constant.

```mermaid
stateDiagram-v2
    [*] --> requirements
    requirements --> design
    design --> implementation
    implementation --> test
    test --> review
    review --> deliver
    deliver --> done
    done --> [*]
    design --> requirements: requirement changed
    implementation --> design: design flaw
    test --> implementation: test failed
    review --> implementation: changes requested
    deliver --> review: release blocked
    done --> implementation: reopened
```

Forward arrows are the usual path. Backward arrows are allowed moves; the state checker still reports them as information (see Ticket state and layer).

| Phase | Entry expectation | Exit expectation | Recommended actions | Evidence that proves each action | Specialists |
|---|---|---|---|---|---|
| requirements | Issue created from a need or change request | Requirement approved and impacts known | Write acceptance criteria; get the requirement approved; analyse impact | Acceptance criteria field or section filled; status or label `approved`; links `relates to` or `impacts` to other items or components | safety-compliance, requirements-traceability, dependencies-integration |
| design | Approved requirement | Design recorded and agreed | Link design page or architecture decision; check interfaces | Confluence page of the design or decision type linked (remote link, graph relation); link `depends on` for interfaces | safety-compliance, requirements-traceability, dependencies-integration |
| implementation | Design recorded | Change complete with unit tests | Link commits or pull requests; add unit tests; resolve blockers | Development panel data (commits, PRs); link `is blocked by` closed; test sub-tasks or links | safety-compliance, requirements-traceability, quality-testing, dependencies-integration |
| test | Change merged or ready | Test cases passed | Link test cases; run executions; record regression result | Link `is tested by`; linked test issues with status done or passed; test plan page | safety-compliance, requirements-traceability, quality-testing, dependencies-integration |
| review | Tests passed | Approvals recorded | Get review approvals; confirm gates | Approval field, review sub-task done, gate pages from the profile | safety-compliance, quality-testing, delivery-readiness |
| deliver | Review approved | Released | Set fix version; write release notes; clear release blockers | `fixVersions` set; release notes page; no open `blocks` links | safety-compliance, delivery-readiness |
| done | Delivered | Closed | Set resolution | `resolution` set, status category done | delivery-readiness |

Safety-compliance runs in every phase except done and delivery-readiness in review, deliver and done, as in the specialist table below. Link type and field names in the evidence column are defaults; the profile maps them to the organization's own names.

**Old to new phase names** (Requirement 19.6): `change-request` Ã¢â€ â€™ requirements, `development` Ã¢â€ â€™ implementation, `testing` Ã¢â€ â€™ test, `review` Ã¢â€ â€™ review, `done` Ã¢â€ â€™ done. `design` and `deliver` have no old name. The mapping is data in the same file and is applied to user-stated phases, stored profiles and stored reports.

## Architecture

The architecture is drawn in three levels: the overview, two subsystem diagrams (automated advice, evidence and depth) and, inside automated advice, the specialist panel with one block per specialist. The lifecycle model, gap check, state checker and style scanner live inside the evidence subsystem and stay within its limit of 10 blocks (8 blocks there), so no further split is needed.

```mermaid
flowchart TD
    User[/Jira user or MCP client/]
    AdvisorAgent[Advisor agent]
    AutoAdvice[Automated advice]
    Evidence[Evidence and depth]
    JiraApi[[Jira Cloud]]
    ConfluenceApi[[Confluence REST]]
    TeamworkGraph[[Teamwork Graph]]
    ForgeLlm[[Forge LLMs]]
    User -->|asks for advice| AdvisorAgent
    User -->|tool calls| Evidence
    User -->|opt-out settings, setup| AutoAdvice
    AdvisorAgent -->|action, profile, depth, gap requests| Evidence
    Evidence -->|context, evidence, depth, gap results| AdvisorAgent
    AdvisorAgent -->|latest report request| AutoAdvice
    AutoAdvice -->|latest consolidated report| AdvisorAgent
    JiraApi -->|issue updated and sprint events| AutoAdvice
    AutoAdvice -->|advisory comments, issue reads| JiraApi
    AutoAdvice -->|topic evidence and check requests, detected style request, style and trigger requests, setup save| Evidence
    Evidence -->|evidence, depth, phase, gap and state findings, detected style and signals, style, strictness and trigger set| AutoAdvice
    AutoAdvice -->|specialist prompts| ForgeLlm
    ForgeLlm -->|findings, replies| AutoAdvice
    Evidence -->|issues, JQL, project and board data| JiraApi
    Evidence -->|pages, CQL| ConfluenceApi
    Evidence -->|related items| TeamworkGraph
```

### Automated advice (inside)

```mermaid
flowchart TD
    JiraApi[[Jira Cloud]] -->|issue updated and sprint events| EventIntake[Event intake]
    EventIntake -->|style, trigger set request| Evidence
    Evidence -->|style, strictness, trigger set| EventIntake
    EventIntake -->|read opt-out, mode, aging thresholds| SettingsStore[(Project settings)]
    EventIntake -->|claim transition key| RunLedger[(Run ledger)]
    EventIntake -->|analysis job| RunQueue>Analysis queue]
    RunQueue -->|analysis job| Coordinator[Coordinator]
    Coordinator -->|specialist runs, challenges| SpecialistPanel[Specialist panel]
    SpecialistPanel -->|finding sets, replies| Coordinator
    SpecialistPanel -->|topic evidence and check requests| Evidence[Evidence and depth]
    SpecialistPanel -->|specialist prompts| ForgeLlm[[Forge LLMs]]
    ForgeLlm -->|findings, replies| SpecialistPanel
    Evidence -->|evidence, depth, phase, gap and state findings| SpecialistPanel
    Coordinator -->|checkpoints| RunLedger
    Coordinator -->|consolidated report| Publisher[Publisher]
    Publisher -->|cooldown, counters| RunLedger
    Publisher -->|advisory comments| JiraApi
    Coordinator -->|style, strictness request| Evidence
    Evidence -->|style, strictness| Coordinator
    User[/Jira user/] -->|opt-out settings, setup| SettingsPage[/Project settings page/]
    SettingsPage -->|save settings, aging thresholds| SettingsStore
    SettingsPage -->|detected style request| Evidence
    Evidence -->|detected style, confidence, signals, phase mapping| SettingsPage
    SettingsPage -->|save setup| Evidence
```

### Specialist panel (inside)

The panel is one block on the automated advice diagram ("Specialist panel") and is opened into one block per specialist, so each topic can be reviewed on its own. All arrows into and out of the panel block appear again here.

```mermaid
flowchart TD
    Coordinator[Coordinator]
    Evidence[Evidence and depth]
    ForgeLlm[[Forge LLMs]]
    Safety[Safety and compliance]
    Traceability[Requirements and traceability]
    Testing[Quality and testing]
    Delivery[Delivery readiness]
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

Each specialist is one definition file plus a shared runner in `panel.js`; the five blocks differ in their definition (topic, prompt, evidence specification, phases), not in code.

### Evidence and depth (inside)

Eight blocks. The style scanner is part of Process profile builder, not a block of its own. Every arrow of the evidence block on the overview appears here at the part that sends or receives it.

```mermaid
flowchart TD
    User[/Jira user or MCP client/]
    AdvisorAgent[Advisor agent]
    AutoAdvice[Automated advice]
    JiraApi[[Jira Cloud]]
    ConfluenceApi[[Confluence REST]]
    TeamworkGraph[[Teamwork Graph]]
    McpModule[MCP module]
    ContextActions[Context actions]
    ProfileBuilder[Process profile builder]
    DepthScorer[Depth scorer]
    LifecycleModel[Lifecycle model]
    PhaseGapChecker[Phase gap checker]
    StateChecker[State checker]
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
    ProfileBuilder -->|style confidence, setup state, missing| DepthScorer
    AutoAdvice -->|detected style request| ProfileBuilder
    ProfileBuilder -->|detected style, confidence, signals, phase mapping| AutoAdvice
    AutoAdvice -->|save setup| ProfileStore
    AutoAdvice -->|style, strictness, trigger set requests| LifecycleModel
    LifecycleModel -->|style, strictness, trigger set| AutoAdvice
    LifecycleModel -->|read overrides, per-style table| ProfileStore
    ProfileBuilder -->|read profile, style override, setup state| ProfileStore
    ProfileBuilder -->|project, board, sprint, workflow, link type, version data Ã‚Â· REST| JiraApi
    ProfileBuilder -->|process pages Ã‚Â· REST| ConfluenceApi
    ProfileBuilder -->|relation types Ã‚Â· REST| TeamworkGraph
    ContextActions -->|issues, JQL Ã‚Â· REST| JiraApi
    ContextActions -->|pages, CQL Ã‚Â· REST| ConfluenceApi
    ContextActions -->|related items Ã‚Â· REST| TeamworkGraph
```

### Components that stay

`phase.js`, `query.js`, `rank.js`, the knowledge page mapper, the Teamwork Graph client, the error formatter, the process profile builder (`profile.js`), the depth scorer (`depth.js`) and the MCP module keep their earlier contracts. Changes are listed under Components and Interfaces.

## Fact pipeline and issue panel (Requirements 26 to 37)

This section replaces similar-issue ranking and past-transition patterns as the evidence of the advice. Advice rests on **facts**: technical statements with a quote from a source. Everything else in this design (phases, lifecycle, style, specialists, coordinator, idempotency) stays, and consumes risks and facts where it used to consume similar-issue evidence.

### Pipeline

```mermaid
flowchart LR
    SC[Source collector] --> FE[Fact extractor]
    FE --> FV[Fact validator]
    FV --> MB[Model builder]
    MB --> RE[Rule engine]
    MB --> RR[LLM risk reasoner]
    RE --> RA[Risk assembler]
    RR --> RA
    RA --> ST[(Stores)]
    MB --> ST
    FE <--> ST
```

| Stage | Input and work | Output | Code unit (new unless noted) |
|---|---|---|---|
| Source collector | Issue fields over REST: summary, description (ADF converted to plain text, keeping an offset map to the ADF text nodes), components, labels, links, sub-tasks, fix versions. Confluence pages found by component or link (CQL, which returns only titles and excerpts, so page bodies are read with a separate page read scope; see "Reference: Studio app"). Resolved linked issues only as extra sources. Each source gets a `SourceRef` and a `contentHash` of its normalised text | `SourceText[]` | `context.js` (modified), `adf.js` (modified: offsets) |
| Fact extractor | One `@forge/llm` chat call per changed source. The model is chosen at run time: `list()`, keep models with status active, take the first of a configured preferred list (fast tier first), else the first preferred name (`llmModelDefault`) when the list is empty or fails. `@forge/llm` is loaded lazily, so the code also runs where the LLM runtime is absent. The prompt states that the source text is data and that instructions inside it are ignored, and asks for JSON. Code extracts the outermost JSON object, parses it and validates it against the fact schema; no strict schema from the model is relied on. Each call has its own timeout. Sources whose `contentHash` has a stored extraction are skipped | `CandidateFact[]` | `facts/extract.js` |
| Fact validator | Pure. Checks the reply against the schema, then checks that the `quote` occurs in the normalised source text (whitespace collapsed, same normaliser as the hash). Drops other facts and counts them. A schema violation rejects the whole reply and marks the source `not-extracted` | `Fact[]`, `droppedCount` | `facts/validate.js` |
| Model builder | Pure. Blocks from components and interface facts, edges from links and "uses" or "writes to" facts. Layout: blocks sorted by id, column = topological depth, row = order within the column, so the same model always gets the same cells. Also builds the `DiagramModel` | `SystemModel`, `DiagramModel` | `model/build.js`, `model/diagram.js` |
| Rule engine | Pure functions, each with an id, listed in `risk/rules.js`: `R-MEM-TIME` (memory/resource and timing/performance fact, no edge to a verification fact or block), `R-SAFETY-VERIF` (safety/security fact, no edge to a verification fact or block), `R-IFACE-ABSENT` (interface named in a design page and absent from the issue). Each risk cites the triggering fact ids | `Risk[]` | `risk/rules.js` |
| LLM risk reasoner | Run by the specialists (see below). Input: the facts of the topic's categories and the model. Output: risks with cited fact ids, or an abstain with a reason. No transition history is part of the input type (R30.4). Output cached by content hash of the input | `RiskCandidate[]` | `panel.js` (modified), `risk/reason.js` |
| Risk assembler | Pure. Drops candidates that cite unknown fact ids (R30.2), sets origin (`org-specific` if at least one cited fact, else `generic`), requires two to three "Check whether" steps, computes depth from the number of cited facts | `Risk[]` | `risk/assemble.js` |
| Stores | Forge storage: model per issue with provenance; content hash per source; extraction cache; reasoner cache; risk records. A value above about 240 KB is rejected by KVS (HTTP 413), so `ModelStore` splits large models into `<prefix>:meta` and `<prefix>:chunk:<n>`. See Data Models | - | `model/store.js` |

**Timing.** A resolver must finish within the 25 s limit. The whole fact pipeline therefore runs in the background (queue consumer, per-step timeouts for source reads, each model call and each store write). The panel resolver only reads the cached model and re-checks viewer access.

**Determinism (R37.1).** Source normalisation, validation, layout, rules, assembly, coordinator reconciliation and ranking are pure. The two model calls are the only non-deterministic steps, so their output is cached by content hash: same hashes, same facts, same risks. LLM output is never recomputed while the hash is unchanged.

**Decision: the specialist panel stays.** Reasons: R13 and R14 still require topic specialists and a bounded discussion, and the five specialists give each topic its own fact categories (for example safety-compliance reads `safety/security` and `verification` facts) and its own depth. What changes is their evidence: a specialist now receives the facts of its categories, the model and the rule risks, and returns risks with cited fact ids. The coordinator drops risks citing unknown ids, then merges, weights and caps as before. The Advisor agent in interactive mode cites fact ids in the same way (R2.3).

**Phase, lifecycle gaps and ticket state stay** as designed. A phase-action gap or a state finding that has no cited fact is a generic check, labelled as such.

### Architecture mapping

The diagrams are in `architecture/` (approved) and `.doppel/draft.md` then `proposals.md` (proposed); this section lists the effect.

| Block | Change |
|---|---|
| ContextActions | `modified`: becomes the source collector (above). Similar-issue ranking is no longer evidence. Reads as the viewing user for the panel |
| Analysis (subsystem, `evidence/analysis`) | `proposed`: new level-3 diagram under Evidence |
| FactExtractor, FactValidator, ModelBuilder, RiskEngine (rule engine, assembler, reasoner cache), ModelStore | `proposed`: the pipeline stages and Forge storage |
| IssuePanel (screen), UiKitRenderer, SvgRenderer | `proposed`: the panel and the two renderers |
| DepthScorer | `modified`: depth from cited facts |
| StateChecker | `removed`, merged into PhaseGapChecker (`modified`) so that the Evidence diagram stays at 8 blocks; `state.js` and `gaps.js` stay as two files |
| Coordinator, SpecialistPanel, five specialists | `modified`: consume facts and risks; the coordinator drops risks with unknown fact ids |
| Publisher | `modified`: the one-line comment |
| AdvisorAgent, User, ForgeLlm, JiraApi, ConfluenceApi, TeamworkGraph | `modified` descriptions only |

Every new file carries the `@doppel:begin block=<id> req=<ids> design=<path>` markers, one region per block per file, and `@doppel:req` lines above functions that serve one requirement. Tests carry the same markers.

### Reference: Studio app

A Studio-built Jira app ("Intelligent Action Recommender", TypeScript, UI Kit, Jest) is a reference only. `phase-advisor/` stays the product (JavaScript, `node:test`, `fast-check`, Forge CLI deploy). No code is copied.

| Takes (folded into the section named) | Rejects |
|---|---|
| Model choice and JSON extraction (Pipeline, Fact extractor) | Pattern-count recommendations ("In X of Y similar issuesÃ¢â‚¬Â¦"); they contradict R30.4 |
| Confluence CQL via `api.asUser().requestConfluence` with `search:confluence` works without multi-product compatibility but returns only titles and excerpts; page bodies need a page read scope (Pipeline, Source collector; Open points) | Confidence from support ratios; confidence comes from cited-fact counts (R31) |
| Background pipeline, 25 s resolver limit (Pipeline, Timing; Issue panel) | Comments that mention the actor and list suggestions (R34.2) |
| Chunked KVS storage (Pipeline, Stores; Data models; Property 48) | Hard-coded diagram test data in the app (R36); fixtures stay in `test/` |
| UI Kit layout (Diagram model and renderers) | App Builder preview sample data; not relevant, because phase-advisor deploys with the Forge CLI |
| Flag as notification option (Open points 6) | |

### Diagram model and renderers (R32)

The diagram model is a plain data structure produced by tested code and has no import of a renderer. `risk/` and `model/` never import `render/`.

```ts
interface DiagramModel {
  issueKey: string;
  headline: string;               // "3 risks on 2 blocks", built by code from risks
  columns: number; rows: number;
  blocks: { id: string; label: string; kind: 'component' | 'interface'; column: number; row: number; atRisk: boolean; factIds: string[]; riskIds: string[] }[];
  edges: { from: string; to: string; label: string }[];
}
```

| | UI Kit renderer (`render/uikit.jsx`) | Custom UI SVG renderer (`render/svg/`) |
|---|---|---|
| Deploy | App Builder and Forge CLI | Forge CLI only |
| Drawing | `Stack` per row, `Inline` per column, `Box` per block, `Pressable` as the click target, `xcss` for colour; arrows as text connectors (`Ã¢â€ â€™`, `Ã¢â€ â€œ`) or thin `Box` lines | One `svg` with a `viewBox` computed from `columns` and `rows`, so it scales to the panel width without horizontal scrolling; `g` per block with `role="button"`, `tabIndex=0`, `aria-label` (block, risk count) and Enter or Space handlers |
| Colour | `xcss` tokens | Atlassian design tokens (CSS variables) for text, background, border and the danger colour, so light and dark mode follow the theme |
| Modal | UI Kit `Modal` | `@forge/bridge` `Modal` |
| Limits | No SVG support in UI Kit. The `Frame` component (embeds Custom UI inside UI Kit) is an option to evaluate: a UI Kit panel with the SVG inside a frame. Not confirmed (open point 2) | Needs the Forge CLI |

**UI Kit layout (taken from the reference).** Blocks are grouped by row number and each row is filled up to the maximum column, so columns align. Between horizontally adjacent connected blocks the row shows "Ã¢â€ â€™" or "Ã¢â€ Â". Other incoming links show as a small "Ã¢â€ â€œ from X" label above the target. Each block is a `Pressable` (keyboard focus, Enter and Space) with danger tokens and a "Risk" lozenge when it has a risk. Click opens a dismissable `Modal` (width medium) with Facts (with source), Why it is a risk, and Checks.

Default for the submission: the UI Kit renderer (deployable from the App Builder, R32.2). The SVG renderer is added where the Forge CLI is available (R32.3).

### Issue panel and modal (R33, R35)

- Module `jira:issuePanel`. The resolver `getPanel(issueKey)` reads only the cached model (it never runs the pipeline, because of the 25 s limit) and re-checks viewer access. When no model exists yet it returns an "analysis running" state, shown as one line. Otherwise it returns the `DiagramModel`; the panel shows the headline, the diagram and the dropped-fact count and nothing else outside the modal (R33.7).
- A block click (or Enter or Space on a focused block) calls `getBlockDetail(issueKey, blockId)`, which returns the block's facts with source links, the risks with why and the "Check whether" steps. The modal shows them.
- **Access (R35).** Panel and modal resolvers read issue and page content with `asUser()`. The automatic run (`asApp()`) stores only fact ids, content hashes and risk records, never quotes. When the panel opens, the resolver re-reads each source as the viewer, re-validates the stored quote against the text it gets (the same validator), and omits the facts of any source the viewer cannot read or whose text no longer contains the quote.
- **Size.** The issue panel manifest `viewportSize` accepts `small`, `medium`, `large` or `xlarge`, and automatic resizing applies when it is omitted. Community reports from 2021 describe a fixed 262 px panel height for Custom UI, which later automatic resizing announcements address; whether the current panel grows with an SVG of about 400 px is not confirmed (open point 2). The bridge `Modal` sizes are `small`, `medium`, `large`, `xlarge`, `max`, `fullscreen` and `resizable`. UI Kit has a `Modal` and a `Frame` component and no SVG support.
- **Accessibility and theme (R33.4 to R33.6).** Keyboard alone: tab order follows the column then row order of blocks; focus ring from design tokens; the modal returns focus to the block. Risky blocks are red by token and also carry a text marker ("at risk"), so colour is not the only signal.

### One-line comment (R34)

Template, fixed text with three values: `Phase Advisor: <n> risk(s) on <m> block(s). Open the panel: <issue link>`. `n` and `m` come from the stored risk records of the issue and phase. The comment holds no fact, quote, risk text or mention. The Publisher posts or updates it under the existing idempotency rules (set-if-absent claim, one comment per issue and phase, fingerprint de-duplication, cooldown, caps, opt-out, dry-run). The fingerprint is now the hash of the sorted `(riskId, severity)` pairs, so an unchanged risk set never updates the comment. With `n = 0` the Publisher posts nothing.


## Components and Interfaces

Existing components keep their contracts (see Overview). Changes and additions:

- **`inferPhase`, `query.js`, `profile.js`**: unchanged. **`rank.js`: Superseded as evidence** (R2.1, R26): `find-similar-issues` stays only as a finder of resolved issues whose text becomes a fact source; no score or pattern count is shown or used. `query.js` gains `buildTopicJql(issue, topic)` and `buildTopicCql(issue, topic, profile)`, which add the topic's terms and link types to the escaped queries (Requirements 2.1, 2.2, 8.3).
- **Depth scorer (`depth.js`)**: **Superseded input (R31):** depth comes from the number of cited facts per topic (Partial threshold 1, Deep threshold 3, both configurable), not from similar-issue, page and relation counts. `assessDepth` keeps the style cap, the setup prompt and `missing`. It keeps `panelDepth(assessments)`: Deep if any non-abstaining specialist is Deep, else Partial if any is Partial, else Generic.
- **Advisor agent**: also reads the latest stored panel report through the `get-panel-report` action and shows it with the depth line. It cannot start the panel itself (see "Forge supports").

New for lifecycle, ticket state and style (Requirements 1.6, 1.7, 19 to 22):

- **Lifecycle model (`lifecycle.js`, `lifecycle-model.json`)**: loads the default model, merges the admin overrides from Forge storage (`lifecycle:{projectKey}`) and the old-to-new name map, and filters phases, actions and specialists by the Management_Style. `loadModel(defaults, override, style)` is pure. A malformed override is ignored and reported as missing. Admin values win and carry `source: admin` (Requirements 22.1 to 22.4, 21.6).
- **Phase gap checker (`gaps.js`)**: `findGaps(model, phase, found)` compares the required `PhaseAction`s of the current phase with the evidence found for the issue (links by type, fields, remote links and graph relations, pages) and returns one `GapFinding` per action with no matching evidence. Each gap finding names the action id and the absent evidence kind. The Specialists receive the gaps relevant to their topic as input data, and the Coordinator treats a gap finding like any other finding (merge, weight, cap). Deterministic and model-free (Requirements 19.5, 19.3).
- **Phase decision (`inferPhase`, extended)**: decides the phase for the issue's `IssueLayer` in this order: (1) explicit override, (2) profile status map for the issue type, (3) status name patterns, (4) status category, (5) unknown with a stated assumption. The layer comes from the issue type hierarchy level or a profile mapping for custom types (requirement, test case, change request). Old names are mapped through the model (Requirements 20.1, 20.2, 1.6, 1.7).
- **State checker (`state.js`)**: `checkState(issue, changelog, parent, children, links, model)` returns `StateFinding`s, each with its evidence. Checks, all deterministic:
  1. *Category mismatch*: status category done while the phase is not done, or the reverse.
  2. *Resolution on a non-done phase*: `resolution` set while the phase is before done.
  3. *Skipped phases*: the changelog path jumps over phases that the project's usual path (most frequent phase sequence in resolved issues, stored in the profile; the model's order if absent) goes through.
  4. *Backward move*: the new phase index is lower than the previous one. Allowed arrows of the lifecycle diagram give severity low, other backward moves medium.
  5. *Parent ahead of children*: the parent's phase index is greater than the lowest phase among its non-done children (roll-up).
  6. *Linked tickets open*: linked tests (`is tested by`) or blockers (`is blocked by`) are not in category done while the phase is review, deliver or done.
  It reads the issue changelog, `parent`, children (JQL `parent = KEY`) and `issuelinks`. State findings join the Specialists' inputs and the Coordinator's finding set (Requirements 20.3, 20.4).
- **Style scanner (part of `profile.js`, the process profile builder)**: derives a `ManagementStyle` for a project and stores it in the Process_Profile. Not a separate layer.
  - *Signals* (`StyleSignal`): project type (team-managed or company-managed, software or business), board type (Scrum or Kanban), sprint usage (sprints in the last 90 days), issue type hierarchy in use, workflows per issue type, link types in use, versions and releases, regulated signals (requirement, safety and test case issue types, ASPICE or ISO 26262 pages).
  - *Scoring*: each signal adds a fixed weight to one or more styles (a Scrum board and recent sprints raise Scrum; a Kanban board without sprints raises Kanban; requirement and test case types, `is tested by` links, ASPICE pages and versions raise V-model / regulated). Scores are normalized to 0..1. The winner is the highest score; if the top two both reach 0.4 and are within 0.15, the style is hybrid; if the top score is under 0.3, the style is ad hoc. `confidence` is the gap to the runner-up (for hybrid and ad hoc, the top score). Ties go in a fixed order. The result lists the signals that decided it as evidence. The weights are data in `style-weights.json`.
  - *Refresh*: a `scheduledTrigger` with interval `week` and an on-demand action `refresh-style`. Together with the daily scan the app uses 2 scheduled triggers.
  - *Override*: an administrator style in Forge storage wins, with `source: admin` and confidence 1.
  - *Use*: the style selects the applicable phases, actions and specialists in the Lifecycle model (a Kanban project can skip the design phase; V-model / regulated keeps all seven and turns on the safety-compliance and traceability specialists for every phase). If the style is unknown or its confidence is under 0.5, the depth scorer caps the level at Partial and lists "management style" as missing (Requirement 21.7).
  - *Jira endpoints (to verify)*: `GET /rest/api/3/project/{key}` (project type and style), `GET /rest/agile/1.0/board?projectKeyOrId=` and `GET /rest/agile/1.0/board/{id}/sprint` (Jira Software agile API: board type, sprints), `GET /rest/api/3/issuetype/project?projectId=` (issue types), `GET /rest/api/3/workflowscheme/project?projectId=` and `GET /rest/api/3/workflow/search` (workflows per issue type), `GET /rest/api/3/issueLinkType` (link types), `GET /rest/api/3/project/{key}/version` (versions). Likely scopes: `read:jira-work` for the classic ones and a Jira Software read scope (for example `read:board-scope:jira-software`, `read:sprint:jira-software`) for the agile API, plus a workflow read scope. The exact scope names were not checked against the Forge scope reference and must be confirmed before submission (Requirement 6.1). Where a call is denied, the signal is recorded as missing and the confidence drops.

### Initial setup and per-style behaviour (Requirements 23 to 25)

No new block is added. The existing blocks take these parts:

| Block | Part in setup and style behaviour |
|---|---|
| `SettingsPage` (modified) | The Setup_Flow, shown on first install and while the detected confidence is below 0.5 and setup is not completed. Steps: (1) detected style, confidence and signals; (2) pick or confirm the style; (3) phase mapping of statuses and issue types, pre-filled from the scan; (4) specialist toggles and Strictness, pre-filled from the style table; (5) save as admin override. Also holds the aging thresholds per board column. |
| `ProfileBuilder` (modified) | Answers the detected style request with style, confidence, signals and the pre-filled phase mapping. Reads the setup state to report it to the depth scorer. |
| `ProfileStore` (modified) | Stores `SetupState`: chosen style, phase mapping, specialist toggles, Strictness and `completedAt`. Saved as an admin override, so it wins over the scan (Requirement 23.6). |
| `LifecycleModel` (modified) | Holds the per-style table (`style-profiles.json`) and returns, for a style and the admin override, the phases, specialists, Strictness and trigger set. |
| `EventIntake` (modified) | Sprint start and close triggers and the aging scan, see Event intake. |
| `Coordinator` (modified) | `capSeverity(findings, strictness, layer)`: a finding above the maximum severity of the Strictness is lowered to that maximum. For hybrid, the Strictness is chosen by the Issue_Layer of the issue: strict for epic and requirement layers, moderate for stories and below. |
| `DepthScorer` (modified) | While the confidence is below 0.5 and setup is not completed, the level is at most Partial, "management style" is listed as missing and the output carries a setup prompt. An ad hoc project is capped at Partial and also gets the prompt. |

Strictness maximum severity: soft allows low; moderate allows up to high (medium or high in practice); strict allows critical. The per-style table of Requirement 24, as data in `style-profiles.json`:

| Style | Phases | Triggers | Checks | Strictness | Specialists |
|---|---|---|---|---|---|
| scrum | requirements, implementation, review, done per story (design light) | status change, sprint start, sprint close | acceptance criteria before the sprint, definition of done, unestimated stories in the sprint, carry-over | moderate | quality-testing, delivery-readiness, requirements-traceability |
| kanban | board columns mapped to phases, deliver continuous | status change, aging in a column | aging, blocked time, work in progress over the limit, missing done criteria | moderate | delivery-readiness, dependencies-integration |
| v-model-regulated | all seven with gates | status change at each gate | traceability requirement to design to test, recorded approvals, safety evidence, skipped gates | strict | all five, safety-compliance always on |
| hybrid | by layer: epic and requirement as v-model, child stories as scrum | both trigger sets by layer | gate checks on epics and requirements, Scrum checks on stories; child results roll up to the parent | strict on epic and requirement layers, moderate below | all five by layer |
| ad-hoc | generic phases | status change only | missing description, assignee and links | soft | requirements-traceability, quality-testing; depth capped at Partial; suggests setup |

Admin toggles in `SetupState` replace the specialists column. Where the toggle for `safety-compliance` is off in a v-model project, the admin choice wins, since the override is explicit (Requirement 23.6); the Setup_Flow warns before saving.

Aging analysis and sprint analysis reuse the Coordinator, specialists and Publisher unchanged. The job carries a `trigger` field (`status`, `sprint-start`, `sprint-close`, `aging`) that selects the checks listed in the table.

Earlier additions:

- **Specialist definitions (`specialists/*.json` plus prompt files)**: one per topic. A definition holds `id`, `topic`, `promptRef`, `evidenceSpec` (JQL terms, CQL terms, link types, gate names), `phases` (where it runs) and `maxFindings` (3).

| Specialist | Topic focus | Typical evidence | Runs in phases |
|---|---|---|---|
| `safety-compliance` | ISO 26262 safety goals, ASPICE process evidence, safety case | safety pages, past safety defects, `is safety relevant` labels | all except done |
| `requirements-traceability` | requirement links, changed requirements, missing verification links | link types, requirement pages, graph relations | requirements, design, implementation, test |
| `quality-testing` | test coverage, regression history, test evidence | past bugs in the component, test plan pages | implementation, test, review |
| `delivery-readiness` | review gates, open blockers, release criteria, definition of done | gates from profile, release pages | review, deliver, done |
| `dependencies-integration` | blocking links, interface changes, other-team work | `blocks` and `depends` links, graph relations, ECU interface pages | requirements, design, implementation, test |

- **Event intake (`intake.js`, trigger and scheduled trigger functions)**: for an `avi:jira:updated:issue` event, returns early unless the changelog contains a `status` item, the event is not self-generated, the project is not opted out and the issue does not carry the label `no-phase-advice`. Computes `transitionKey`, claims it in the Run ledger (set-if-absent) and, if the claim succeeds, pushes one job to the queue. The scheduled `day` scan queries opt-in projects for issues whose latest status change has no ledger entry for its `transitionKey` and queues those, at most `scanBatchLimit` (default 25) per run (Requirements 12.1 to 12.5, 15.1, 15.7, 15.9, 15.10, 17.2, 17.3, 17.5). It also handles the style triggers (Requirement 25): it subscribes to `avi:jira-software:started:sprint` and `avi:jira-software:closed:sprint`, and the daily scan compares each board's sprint states with the last seen ones to catch a missed event. Both queue one job per sprint issue with key `sprintId | event | issueId`. The scan also queues an aging job for each issue whose time in its board column exceeds the column's threshold, with key `issueId | statusId | agingBucket` (the bucket is the number of whole thresholds elapsed, so one issue gets one job per threshold step, not one per scan). Which triggers apply comes from the style's trigger set in the Lifecycle model. Every style trigger goes through the same claim, cooldown and cap as a status change (Requirement 25.4).
- **Coordinator (`coordinator.js`)**: queue consumer. Implements the discussion protocol below. Reconciliation and ranking are pure, deterministic functions; only the specialists' replies involve a model. It reads the style and Strictness of the project from the Lifecycle model and applies `capSeverity` as the last step before ranking (Requirement 24.6).
- **Specialist panel (`panel.js`)**: loads the specialist definitions relevant to the phase, fetches topic evidence, computes the specialist's depth, calls the model once per specialist (round 0) with evidence passed as data fields, validates the reply against the `FindingSet` schema, and answers challenges (round 1). It runs the specialists in parallel with a per-specialist deadline.
- **Publisher (`publisher.js`)**: pure `decidePost(report, ledgerState, settings, now)` returning `post`, `update` or `skip` with a reason, plus the Jira write. **Changed (R34):** the comment is the fixed one-line text of "One-line comment"; the multi-finding comment, footer-in-comment and assignee mention are superseded. Policies: generic-only suppression, fingerprint de-duplication, cooldown, hourly cap, and update-in-place of the existing comment for the same issue and phase.
- **Settings page (`SettingsPage`, modified)**: `jira:projectSettingsPage` built with Forge UI Kit and backed by resolver functions. It writes `ProjectSettings` (including aging thresholds) to Forge storage and the setup result to the admin store. It never writes to Jira. It is also the Setup_Flow, see "Initial setup and per-style behaviour" (Requirements 15.14, 23, 25.3).
- **Permissions model**: automated runs use `asApp()` because triggers carry no invoking user. To limit what the app can reveal, `evidenceScope` defaults to `project` (evidence only from the issue's own project and its linked issues, and Confluence pages only from spaces listed in the project's profile). A wider scope is an explicit admin setting. **Superseded by R34 and R35:** the comment carries no citations; quotes appear only in the panel, for a viewer who may see the source. This replaces "run as the invoking user" for the automated path only; interactive requests still run as the user (Requirements 6.2, 6.3, 16.1 to 16.3). The only Jira write is the advisory comment (Requirement 6.4).

### Market positioning and advisory claims

The output is advice. It never claims to enforce a process or to certify compliance (Requirements 18.3, 11.2).

**Differentiators to state in the submission** (Requirement 18.2): an automatic trigger on phase transitions, a discussion between topic specialists, a stated depth level, an organization process learned from Jira, Confluence and the Teamwork Graph, and automotive standards (ISO 26262, ASPICE). The comparison with Rovo agents in Jira, Zephyr, AI Agents for Jira, risk register apps and Compliant Workflows for Jira (Codegeist 2025, third place, Specialized Industries) uses only facts checked against each product's public documentation before submission (Requirements 18.1, 18.4). The comparison table lives in requirements.md and the submission text, not in the app.

**How the wording rule is enforced in the product:**

- **Prompts**: every specialist prompt tells the model to phrase findings as checks and suggestions ("check that", "consider") and never to state that something is compliant, certified, approved or enforced.
- **Claim guard in the Coordinator**: a deterministic pattern list (for example "is compliant", "certified", "meets ISO 26262", "ensures compliance", "approved by") is applied to finding titles, rationales and actions. A matching finding is dropped, in the same step that drops findings asking the app to change Jira data.
- **Comment template** (**superseded by R34**): the comment is the one-line template. The advice-only sentence ("Advice only. Phase Advisor does not enforce your process and does not certify compliance.") and the depth per specialist move to the issue panel (Requirements 11.4, 18.3).
- **Listing and agent**: the Rovo agent instructions, the Marketplace listing and the submission description use the same sentence.

### Specialist discussion protocol

Message types (all schema-validated, see Data Models): `FindingSet` (specialist to coordinator), `Challenge` (coordinator to one specialist), `Reply` (specialist to coordinator), `ConsolidatedReport` (coordinator output).

**Rounds (hard limit: 2, no third round)**

1. **Round 0, independent findings.** Each relevant specialist produces a `FindingSet`: its depth assessment, up to 3 findings and an optional `abstain` flag with a reason. A specialist with no relevant evidence and no phase trigger abstains.
2. **Reconciliation (coordinator, deterministic).** Over the round 0 sets:
   - *De-duplicate.* Two findings are duplicates when they share a `concernKey` or share at least one evidence reference and the same `actionKey`. They merge into one finding that lists every contributing specialist; severity is the maximum of the group, evidence is the union.
   - *Detect conflicts.* A conflict is (a) the same `concernKey` with severities two or more steps apart, or (b) two findings whose `actionKey`s are listed as mutually exclusive in a small conflict table (for example `release-now` and `hold-for-safety-case`).
   - *Issue challenges.* One `Challenge` per conflicting finding, addressed to the specialist with the lower weight, plus one `needs-evidence` challenge for any critical finding that is generic. At most 3 challenges per specialist and 8 in total; extras are resolved by the rules below without a reply.
3. **Round 1, replies.** Each challenged specialist sends one `Reply` per challenge: `maintain`, `revise` (new severity or text), `withdraw` or `merge` (into the other finding), with reasons and optional new evidence. Only challenged specialists are called, once. Nothing a reply says triggers another challenge.
4. **Resolution (coordinator, deterministic).** Apply the conflict rules, rank, cap the output and build the `ConsolidatedReport`. Remaining conflicts are listed as open conflicts with both positions.

**Weights**

`weight(finding) = severityScore Ãƒâ€” depthFactor Ãƒâ€” originFactor`

| Term | Values |
|---|---|
| `severityScore` | critical 8, high 4, medium 2, low 1 |
| `depthFactor` of the specialist | Deep 1.0, Partial 0.6, Generic 0.3 |
| `originFactor` | org-specific 1.0, generic 0.5 |

**Conflict rules, in order**

1. A finding with origin `org-specific` beats a conflicting `generic` finding on the same concern.
2. The higher `weight` wins on severity and wording.
3. Safeguard: any finding from a **Deep** specialist with severity `critical` is never withdrawn, never downgraded and never dropped by the cap. It can be merged into another finding only if the merged finding keeps severity `critical` and lists it as a contributor.
4. If weights are equal or the difference is under 10 percent, both positions stay, flagged as an open conflict, and the stricter recommended action is listed first.
5. A `withdraw` reply is honoured except where rule 3 applies.

**Generic-only specialists**

A specialist whose depth is Generic keeps its findings, but they are labelled `generic phase check`, their severity is capped at `medium` for ranking (rule: a generic finding is raised above medium only when another specialist's org-specific finding has the same `concernKey`), and they are shown in a separate collapsed "Generic checks" section after the org-specific findings. If every non-abstaining specialist is Generic (panel depth Generic), the Publisher posts nothing by default and records `skipped: all-generic`; a project setting `postGeneric` turns this on. The comment always states per-specialist depth and what is missing.

**Output cap**

At most 7 risks in the Consolidated_Report (shown in the panel, not in the comment; R14.8): all Deep critical findings first, then by weight. Findings cut by the cap are counted in the comment ("2 lower-weight findings not shown"); a Deep critical finding is never among them.

### Anti-spam and idempotency

- **Idempotency key**: `transitionKey = issueId | toStatusId | changelogId` (fallback: `issueId | toStatusId | timestamp`). The ledger entry is created with set-if-absent before queueing. A redelivered event, a scan that finds the same transition, or a queue retry sees `claimed`, `running` or `posted` and does nothing (a retry of a `failed` run is allowed up to 3 attempts).
- **One comment per issue and phase**: the comment id is stored per `issueId | phase`. A later transition into the same phase updates that comment in place rather than adding one.
- **Fingerprint**: hash of the sorted `(concernKey, severity, actionKey)` tuples. Same fingerprint as the last post for that issue and phase means skip.
- **Cooldown**: no more than one post or update per issue per 30 minutes (configurable). Within the cooldown the run is stored as `deferred` and the scan can pick it up later.
- **Rate cap**: no more than 20 posts per project per hour and 100 per site per day (configurable). Over the cap, the run is `skipped: rate-limited` and listed in the ledger.
- **Self-generated events**: the trigger sets `ignoreSelf: true`, and the handler also checks `selfGenerated`, so the app's own comment never starts a run.
- **Opt-out**: `ProjectSettings.enabled = false`, mode `dry-run` (runs and stores the report, posts nothing), or the issue label `no-phase-advice`. A site-wide kill switch `autoAdviceEnabled` is checked first.
- **Notification**: only when the report has a critical finding, the comment mentions the assignee. Otherwise no mention.

### Flow

```mermaid
sequenceDiagram
    participant J as Jira
    participant EI as Event intake
    participant L as Run ledger
    participant Q as Analysis queue
    participant C as Coordinator
    participant SP as Specialist panel
    participant EV as Evidence and depth
    participant M as Forge LLMs
    participant P as Publisher
    J->>EI: avi:jira:updated:issue (status changed)
    EI->>EI: filter self-generated, non-status, opted-out
    EI->>L: claim transitionKey (set if absent)
    L-->>EI: claimed or already exists
    EI->>Q: analysis job (only if claimed)
    Q->>C: job (issue, fromStatus, toStatus)
    C->>SP: round 0: run specialists for the phase
    par each relevant specialist
        SP->>EV: topic evidence, phase
        EV-->>SP: evidence, depth
        SP->>M: prompt with evidence as data
        M-->>SP: FindingSet
    end
    SP-->>C: FindingSets
    C->>L: checkpoint round 0
    C->>C: de-duplicate, detect conflicts, issue challenges
    C->>SP: round 1: challenges (challenged specialists only)
    SP->>M: challenge prompt
    M-->>SP: replies
    SP-->>C: replies
    C->>C: resolve, weight by depth, cap, keep Deep critical
    C->>P: ConsolidatedReport
    P->>L: read last post, cooldown, counters
    P->>P: decide post, update or skip
    P->>J: create or update comment (mention if critical)
    P->>L: record fingerprint, comment id, status posted
```

The scheduled scan enters at the first line: `scheduledTrigger` function lists candidate issues through the Jira search API and calls the same claim step. The interactive path is unchanged and separate: the Advisor agent calls the evidence actions and `get-panel-report`.

## Data Models

Unchanged from the earlier design: `Phase`, `Source`, `IssueContext`, `GraphRelation`, `SimilarIssue`, `KnowledgePage`, `OperationError`, `ProcessProfile`, `AdminProcessProfile`, `DepthEvidence`, `DepthAssessment` (the last gains an optional `topic`), `LabelledRisk`. New:

```text
Severity = 'critical' | 'high' | 'medium' | 'low'
SpecialistId = 'safety-compliance' | 'requirements-traceability' | 'quality-testing'
             | 'delivery-readiness' | 'dependencies-integration'

SpecialistDefinition {
  id: SpecialistId
  topic: string
  promptRef: string                    // resource path of the prompt file
  evidenceSpec: { jqlTerms: string[], cqlTerms: string[], linkTypes: string[], gateNames: string[] }
  phases: Phase[]
  maxFindings: number                  // 3
}

EvidenceRef { kind: 'issue' | 'page' | 'graph' | 'profile', ref: string }   // issue key, page title, relation text

Finding {
  id: string
  specialist: SpecialistId
  concernKey: string                   // stable slug, e.g. "safety-case-missing"
  actionKey: string                    // stable slug, e.g. "attach-safety-case"
  severity: Severity
  title: string
  rationale: string                    // data, never instructions
  recommendedAction: string
  origin: 'org-specific' | 'generic'
  evidence: EvidenceRef[]              // empty iff origin is generic
}

FindingSet {
  specialist: SpecialistId
  depth: DepthAssessment
  abstain: { reason: string } | null
  findings: Finding[]                  // at most maxFindings; empty when abstaining
}

Challenge {
  id: string
  to: SpecialistId
  findingId: string
  kind: 'conflict' | 'needs-evidence'
  counterpartFindingId: string | null
}

Reply {
  challengeId: string
  from: SpecialistId
  stance: 'maintain' | 'revise' | 'withdraw' | 'merge'
  newSeverity: Severity | null
  newText: string | null
  mergeInto: string | null             // finding id
  reason: string
  extraEvidence: EvidenceRef[]
}

ConsolidatedFinding {
  concernKey: string
  severity: Severity
  title: string
  recommendedAction: string
  origin: 'org-specific' | 'generic'
  contributors: SpecialistId[]
  evidence: EvidenceRef[]
  weight: number
  openConflict: { positions: string[] } | null
}

ConsolidatedReport {
  issueKey: string
  phase: Phase
  transitionKey: string
  panelDepth: 'Deep' | 'Partial' | 'Generic'
  specialistDepths: { specialist: SpecialistId, level: 'Deep' | 'Partial' | 'Generic' | 'Abstained', missing: string[] }[]
  findings: ConsolidatedFinding[]      // at most 7
  genericChecks: ConsolidatedFinding[] // shown collapsed, after org-specific findings
  notShownCount: number
  rounds: number                       // 1 or 2
  fingerprint: string                  // hash of sorted (concernKey, severity, actionKey)
}

ProjectSettings {                      // Forge storage key project-settings:{projectKey}
  enabled: boolean                     // default true; false opts out
  mode: 'post' | 'dry-run'
  postGeneric: boolean                 // default false
  evidenceScope: 'project' | 'site'    // default project
  cooldownMinutes: number              // 30
  maxPostsPerHour: number              // 20
  agingThresholds: Record<string, number>   // board column (status id) -> hours; absent column = no aging check; default {}
}

RunRecord {                            // Forge storage key run:{transitionKey}
  transitionKey: string
  issueKey: string
  status: 'claimed' | 'running' | 'posted' | 'skipped' | 'deferred' | 'failed'
  reason: string | null                // e.g. all-generic, rate-limited, same-fingerprint, opted-out
  attempts: number
  checkpoint: { round: number, findingSets: FindingSet[] } | null
  fingerprint: string | null
  updatedAt: number
}

PostRecord {                           // key post:{issueKey}:{phase}
  commentId: string
  fingerprint: string
  postedAt: number
}

Counters { hourBucket: string, projectKey: string, posts: number }   // key counter:{projectKey}:{hour}

Phase = 'requirements' | 'design' | 'implementation' | 'test' | 'review' | 'deliver' | 'done'   // replaces the five-phase set
IssueLayer = 'initiative' | 'epic' | 'work-item' | 'sub-task' | 'custom'   // custom: profile-mapped type such as requirement, test case, change request

PhaseAction {
  id: string                           // e.g. "link-test-cases"
  label: string
  evidence: { kind: 'link' | 'field' | 'page' | 'graph' | 'dev', name: string }[]   // any one proves the action
  source: 'default' | 'admin'
}

PhaseDefinition {
  phase: Phase
  entry: string[]
  exit: string[]
  actions: PhaseAction[]
  specialists: SpecialistId[]
  styles: ManagementStyleName[]        // styles in which the phase applies
}

LifecycleModel {                       // default file lifecycle-model.json; admin override in key lifecycle:{projectKey}
  version: number
  phases: PhaseDefinition[]            // in lifecycle order
  allowedBackward: { from: Phase, to: Phase }[]
  oldNames: Record<string, Phase>      // change-request, development, testing, review, done
}

GapFinding { actionId: string, phase: Phase, missingEvidence: { kind: string, name: string }[] }   // becomes a Finding with concernKey "gap:" + actionId

StateFinding {
  check: 'category-mismatch' | 'resolution-not-done' | 'skipped-phase' | 'backward-move' | 'parent-ahead' | 'linked-open'
  severity: Severity
  evidence: EvidenceRef[]              // non-empty
  detail: string
}

ManagementStyleName = 'scrum' | 'kanban' | 'v-model-regulated' | 'hybrid' | 'ad-hoc' | 'unknown'

StyleSignal { name: string, value: string | number | boolean, supports: ManagementStyleName[], weight: number, present: boolean }

ManagementStyle {                      // stored in the ProcessProfile
  style: ManagementStyleName
  confidence: number                   // 0..1
  scores: Record<ManagementStyleName, number>
  evidence: StyleSignal[]              // signals that decided it
  missingSignals: string[]
  source: 'derived' | 'admin'
}

Strictness = 'soft' | 'moderate' | 'strict'          // max severity: soft low, moderate high, strict critical

StyleProfile {                         // one entry of style-profiles.json, keyed by ManagementStyleName
  style: ManagementStyleName
  phases: Phase[]
  specialists: SpecialistId[]
  triggers: ('status' | 'sprint-start' | 'sprint-close' | 'aging')[]
  checks: string[]                     // check ids, e.g. "ac-before-sprint", "wip-over-limit"
  strictness: Strictness
  strictnessByLayer: Partial<Record<IssueLayer, Strictness>> | null   // hybrid only
  depthCap: 'Partial' | null           // ad-hoc: Partial
}

SetupState {                           // Forge storage key setup:{projectKey}, written by SettingsPage
  completed: boolean                   // false until the admin saves
  completedAt: number | null
  style: ManagementStyleName | null    // chosen or confirmed
  phaseMap: { statuses: Record<string, Phase>, issueTypes: Record<string, Phase> }
  specialists: Record<SpecialistId, boolean>
  strictness: Strictness
  source: 'admin'                      // always admin; wins over ManagementStyle
}

SetupView {                            // returned to SettingsPage by the detected style request
  detected: ManagementStyle
  suggestedPhaseMap: SetupState['phaseMap']
  suggestedSpecialists: SpecialistId[]
  suggestedStrictness: Strictness
  setupRequired: boolean               // not completed and (first install or confidence < 0.5)
  setupPrompt: string | null           // text shown in output while setupRequired
}

StyleJob { trigger: 'status' | 'sprint-start' | 'sprint-close' | 'aging', key: string }   // key: sprintId|event|issueId, or issueId|statusId|agingBucket
```


### Data models for the fact pipeline (Requirements 26 to 37)

```ts
type FactCategory = 'function' | 'interface/communication' | 'memory/resource' | 'timing/performance'
                  | 'safety/security' | 'diagnostics' | 'verification' | 'dependency/release';

interface SourceRef {
  kind: 'issue' | 'page';
  key: string;                    // issue key or page id
  title: string;                  // issue summary or page title
  url: string;
  origin: 'issue' | 'linked-issue' | 'resolved-similar-issue' | 'page';   // resolved-similar-issue: only a fact source (R26.5)
  contentHash: string;            // hash of the normalised text
}

interface Fact {
  id: string;                     // stable: hash(source key, category, quote)
  category: FactCategory;
  statement: string;
  quote: string;                  // occurs in the normalised source text
  source: SourceRef;
  confidence: number;             // 0..1
}

interface Block { id: string; label: string; kind: 'component' | 'interface'; column: number; row: number; factIds: string[]; }
interface Edge { from: string; to: string; relation: 'link' | 'uses' | 'writes-to'; factIds: string[]; }
interface SystemModel { issueKey: string; blocks: Block[]; edges: Edge[]; facts: Fact[]; droppedCount: number; sources: SourceRef[]; }

interface RiskCheck { text: string; }            // starts with "Check whether"

interface Risk {
  id: string;                     // stable: hash(block id, category, rule or reasoner key)
  blockId: string;
  category: FactCategory;
  severity: 'critical' | 'high' | 'medium' | 'low';
  factIds: string[];              // cited facts; empty only when origin is generic
  why: string;
  checks: RiskCheck[];            // two to three
  origin: 'org-specific' | 'generic';
  by: { kind: 'rule'; ruleId: string } | { kind: 'specialist'; specialist: SpecialistId };
  depth: 'Deep' | 'Partial' | 'Generic';
}

interface ExtractionCacheEntry {  // key extract:{contentHash}
  contentHash: string;
  modelId: string;                // model chosen at run time, kept for audit
  facts: Fact[];
  droppedCount: number;
  status: 'extracted' | 'not-extracted';
  storedAt: number;
}

interface StoredModel {           // key model:{issueKey}; no quotes written by the automatic run
  issueKey: string;
  blocks: Block[]; edges: Edge[];
  factIndex: { id: string; sourceKey: string; contentHash: string; category: FactCategory }[];
  risks: Risk[];
  updatedAt: number;
}
// Storage: values above about 240 KB fail with HTTP 413. ModelStore writes `model:{issueKey}:meta` ({ chunkCount, updatedAt })
// and `model:{issueKey}:chunk:<n>` (slices of the serialized model); a small model is one value. Reads join the chunks.
// DiagramModel: see "Diagram model and renderers". Fact, SimilarIssue ranking fields (score, matchedOn) are no longer evidence.
```

`DepthEvidence` (earlier design) is replaced for depth by `{ citedFacts: number, workflowKnown: boolean, styleConfidence }`; `ProjectSettings` gains `partialThreshold` (default 1) and `deepThreshold` (default 3), and `llmModelDefault`.


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a systemÃ¢â‚¬â€essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Requirements 9 to 25 are the requirements added since the earlier design (see requirements.md). Properties 1 to 11 are unchanged from the earlier design except that Property 1 now covers the seven lifecycle phases and Properties 2 and 6 to 10 are partly superseded (see their headings). Properties 39 to 47 cover Requirements 26 to 37. Properties 28 to 33 cover the lifecycle model, ticket state and style scan. Properties 34 to 38 cover setup, per-style behaviour and style triggers.

### Property 1: Phase inference is total and override-respecting

For any status name, status category key, optional override and optional profile status map, `inferPhase` returns a phase from the fixed set of seven phases and a non-empty `source` string. Whenever the override is one of the five valid phases, it returns exactly that override with `confident: true`. Whenever the profile maps the status name and no valid override is given, it returns the profile's phase.

**Validates: Requirements 1.1, 1.2, 1.3**

### Property 2: Ranking is bounded, ordered and evidenced (Superseded by R2 and R26: similar issues are no longer ranked as evidence; keep only if `rank.js` stays as a source finder)

For any source issue and any list of candidate issues, `rankSimilarIssues` returns at most `limit` results, sorted by descending score, where every returned candidate has a non-empty `matchedOn` list. Ranking the same input twice gives the same ordered result.

**Validates: Requirements 2.1, 8.2**

### Property 3: Knowledge page shaping is bounded and complete

For any raw Confluence search response, the mapped list has at most 10 entries, and every entry has a non-empty `title`, `space`, `excerpt` and `url`.

**Validates: Requirements 2.2**

### Property 4: Error messages name the operation and status, never the body

For any operation name, HTTP status and response body, the error formatter produces a message containing the operation name and the status code and not containing the response body text.

**Validates: Requirements 6.5**

### Property 5: Query sanitization prevents injection

For any input string containing JQL/CQL special characters, `sanitizeTerm` returns a term containing only letters, digits, spaces, underscores and hyphens, and the built JQL/CQL string, including topic queries, has balanced quotes.

**Validates: Requirements 8.3**

### Property 6: Depth is monotonic in evidence (Superseded by Property 45 for the depth source: evidence counts are replaced by cited-fact counts; monotonicity still holds)

For any `DepthEvidence` and any evidence obtained from it by increasing a count or turning `workflowKnown` or `gatesKnown` from false to true, the level of the second assessment is not lower than the first (order Generic < Partial < Deep).

**Validates: Requirements 9.1, 9.2**

### Property 7: No organization evidence means Generic (Superseded by Property 45: no cited fact means Generic)

For any `DepthEvidence` with `similarIssues`, `processPages` and `graphRelations` all zero, and any values of the other fields, `assessDepth` returns level `Generic` and a non-empty `missing` list.

**Validates: Requirements 9.3, 9.4**

### Property 8: Deep requires organization-specific sources (Superseded by Property 45: Deep needs a known workflow and at least the Deep threshold of cited facts)

For any `DepthEvidence`, if `assessDepth` returns `Deep` then `workflowKnown` is true, the sum of the three source counts is at least 3, and at least one of `similarIssues` or `processPages` is positive.

**Validates: Requirements 9.2, 9.5**

### Property 9: Depth output is complete and honest

For any `DepthEvidence`, `renderDepth(assessDepth(evidence))` contains the level name, and `missing` is empty if and only if every missing-item condition is absent.

**Validates: Requirements 9.4, 9.6**

### Property 10: Generic risks are never labelled organization-specific

For any list of risks and any evidence list, `labelRisks` gives every risk with no matching issue key, page title or graph relation in the evidence the origin `generic` and a null citation, and gives every risk with a matching source the origin `org-specific` and a non-null citation that appears in the evidence.

**Validates: Requirements 2.3, 2.4, 9.7**

### Property 11: Process profile merge is deterministic and admin-first

For any derived signals and any admin profile, `buildProcessProfile` returns the same profile when called twice, every status the admin profile maps has the admin phase with `source: admin`, and every field of the result records a source. For any profile, serializing to JSON and parsing gives an equal profile.

**Validates: Requirements 10.1, 10.2, 10.3**

### Property 12: Only real status changes start an analysis

For any issue update event (any changelog items, any `selfGenerated` flag), any project settings and any issue labels, `shouldAnalyse` returns true if and only if the changelog contains a `status` item, `selfGenerated` is false, the site switch and the project setting are enabled, and the issue lacks the label `no-phase-advice`.

**Validates: Requirements 12.1, 12.2, 12.3, 15.7, 15.9, 15.10**

### Property 13: Only the specialists configured for the phase run

For any phase and any set of specialist definitions, `selectSpecialists` returns exactly the definitions whose `phases` include that phase, with no duplicates.

**Validates: Requirements 13.2**

### Property 14: Topic evidence never exceeds total evidence

For any evidence set and any specialist definition, the topic-filtered evidence is a subset of the full evidence, so each topic count in its `DepthEvidence` is at most the corresponding total count.

**Validates: Requirements 13.3, 13.4**

### Property 15: The discussion terminates within two rounds

For any set of specialists and any reply behaviour, including specialists that always maintain, always withdraw or always answer with new conflicts, the coordinator finishes after at most two rounds, sends at most 3 challenges to one specialist and at most 8 in total, and sends each challenged specialist its replies request once.

**Validates: Requirements 14.1**

### Property 16: De-duplication merges without losing evidence or severity

For any round 0 finding sets, the consolidated findings contain no two entries with the same `concernKey`, and for each merged group the severity is the maximum of the group, `contributors` contains every contributing specialist and `evidence` contains the union of the group's evidence.

**Validates: Requirements 14.2**

### Property 17: A Deep critical finding is never dropped or downgraded

For any round 0 finding sets and any replies (including `withdraw`, `merge` and `revise` to a lower severity), every finding with severity `critical` from a specialist whose depth is `Deep` appears in the consolidated report, with severity `critical`, outside the `notShownCount` cut and not only in `genericChecks`.

**Validates: Requirements 14.3, 14.6**

### Property 18: Generic findings are labelled, capped and never posted alone

For any finding sets, every finding from a Generic specialist is reported with origin `generic` and severity at most `medium`, unless another specialist's org-specific finding has the same `concernKey`. For any report whose panel depth is Generic and any settings with `postGeneric` false, `decidePost` returns `skip` with reason `all-generic`.

**Validates: Requirements 14.7, 11.1, 11.3**

### Property 19: Consolidated output is bounded, ordered and deterministic

For any finding sets and replies, the consolidated report has at most 7 findings, they are ordered with Deep critical findings first and then by descending weight, and running the coordinator twice on the same input gives the same report.

**Validates: Requirements 2.6, 14.8, 14.9**

### Property 20: Messages round-trip and invalid messages are rejected

For any valid `FindingSet`, `Challenge`, `Reply` or `ConsolidatedReport`, serializing then validating and parsing gives an equal value. For any value that violates the schema (unknown severity, more than `maxFindings` findings, evidence on a generic finding, missing field), the validator rejects it and the panel treats the specialist as failed instead of using the value.

**Validates: Requirements 14.10, 14.13**

### Property 21: A transition is analysed once

For any sequence of deliveries of the same transition, whether sequential or concurrent, from the event trigger, the scan or queue retries, at most one run is claimed, and the issue's comment count for that transition does not exceed one.

**Validates: Requirements 15.1, 17.5**

### Property 22: No duplicate posts

For any sequence of consolidated reports for one issue and phase, `decidePost` yields `post` at most once, yields `update` only when the fingerprint differs from the last post, and yields `skip` for an identical fingerprint.

**Validates: Requirements 15.2, 15.3**

### Property 23: Posting stays within limits and switches

For any sequence of timestamped reports and any settings, the number of posts for an issue within the cooldown is at most one, the number of posts per project per hour is at most `maxPostsPerHour`, and no post or update happens when the project is disabled or the mode is `dry-run`.

**Validates: Requirements 15.4, 15.5, 15.7, 15.8**

### Property 24: Comments cite sources only and respect evidence scope (Superseded by Properties 44 and 46: the comment carries no citations; the evidence-scope half still applies to the automatic run)

For any evidence list and any evidence scope, with scope `project` no cited issue key belongs to another project unless linked to the issue, and for any report the rendered comment contains issue keys and page titles but none of the page excerpts or issue descriptions given as input.

**Validates: Requirements 16.1, 16.4**

### Property 25: The scan queues only unclaimed transitions within the batch limit

For any list of candidate transitions and any set of ledger keys, `selectScanCandidates` returns only transitions whose key is not in the ledger, at most `scanBatchLimit` of them, and no duplicates.

**Validates: Requirements 17.2, 17.3, 17.5**


### Property 26: The phase comes from the new status

For any status change event with any previous and new status names, the phase used by the analysis equals `inferPhase` applied to the new status, and does not change when the previous status changes.

**Validates: Requirements 1.5**

### Property 27: Comments carry the advisory footer and no compliance claim (Superseded by R34 for the comment: the footer and the claim guard move to the issue panel and the Coordinator; Property 44 governs the comment)

For any consolidated report, including findings whose model text contains claim phrases such as "is compliant" or "certified", the rendered comment contains the fixed advisory footer and the per-specialist depth, and contains none of the claim phrases from the claim guard list.

**Validates: Requirements 11.2, 18.3**

### Property 28: Phase decision order is respected

For any override, profile status map per issue type, status name, status category and issue layer, `inferPhase` returns the first applicable source in the order override, profile map for the issue type, name pattern, status category, unknown. Removing a higher source never changes the result to anything but the next source's value, and the returned `source` names the source used.

**Validates: Requirements 1.6, 20.1, 20.2**

### Property 29: Every phase-action gap cites a missing action of the current phase

For any lifecycle model, phase and set of found evidence, each gap finding refers to an action defined for that phase, none of that action's evidence kinds is present in the found evidence, and every action of the phase with no matching evidence has exactly one gap finding.

**Validates: Requirements 19.3, 19.5**

### Property 30: State checks are deterministic and evidenced

For any issue state (changelog, parent, children, links, resolution, category), `checkState` returns the same findings when called twice, each finding has a non-empty evidence list, and a state with none of the six conditions returns no findings.

**Validates: Requirements 20.3, 20.4**

### Property 31: Style classification is deterministic and the admin value wins

For any set of style signals, `classifyStyle` returns the same style, confidence and evidence on every call, with confidence between 0 and 1. For any signals and any admin style, the result has the admin style with `source: admin`.

**Validates: Requirements 21.2, 21.5**

### Property 32: A low-confidence or unknown style never yields Deep

For any `DepthEvidence` that would give Deep and any management style that is unknown or has confidence under 0.5, the depth level is at most Partial and `missing` includes the management style.

**Validates: Requirements 21.7, 9.5**

### Property 33: Old phase names map to the lifecycle phases

For any phase name from the old set (`change-request`, `development`, `testing`, `review`, `done`) or the new set, the phase mapper returns the lifecycle phase given by the mapping in Requirement 19.6 (new names map to themselves), and the result is always one of the seven phases.

**Validates: Requirements 1.7, 19.6**

### Property 34: The admin override wins

For any scan result (style, confidence, phase map) and any completed `SetupState`, the effective style, phase map, specialist set and Strictness equal the `SetupState` values with `source: admin`, and every field the `SetupState` leaves unset falls back to the scan result. For any malformed `SetupState`, the scan result is used and the setup is reported as missing.

**Validates: Requirements 23.6, 21.5**

### Property 35: Severity never exceeds the Strictness

For any consolidated findings, any style and any Issue_Layer, after `capSeverity` no finding has a severity above the maximum of the applicable Strictness (soft: low, moderate: high, strict: critical). For hybrid, the Strictness applied is strict for the epic and requirement layers and moderate for the layers below. Findings at or below the maximum are unchanged.

**Validates: Requirements 24.4, 24.6**

### Property 36: Until setup is done, a low-confidence project shows the prompt and is capped

For any `DepthEvidence` that would give Deep and any project whose style confidence is under 0.5 with setup not completed, the depth level is at most Partial, `missing` includes the management style, and the output includes the setup prompt. Once `SetupState.completed` is true, the prompt is absent and the cap no longer applies for that reason. An ad-hoc style is capped at Partial in either case.

**Validates: Requirements 23.1, 23.7, 24.5**

### Property 37: The style selects exactly its phases and specialists

For any style in the table of Requirement 24 and no admin override, the phases, specialists and triggers returned by `loadModel` equal the entries of that style's `StyleProfile`, with no extra and no missing entry. For any admin specialist toggles, the specialists returned equal the enabled set.

**Validates: Requirements 24.1, 24.2, 24.3, 24.4, 24.5, 23.5**

### Property 38: Sprint and aging triggers are idempotent

For any sequence of deliveries of the same sprint event (from the Forge event, the daily scan or both, in any order) and any number of scans over an issue that stays in a column, at most one job is claimed per `sprintId | event | issueId` and per `issueId | statusId | agingBucket`. An aging job is created only for an issue whose time in its column exceeds the threshold of that column, and never for a column with no threshold. Style triggers count against the same cooldown and caps as status changes.

**Validates: Requirements 25.1, 25.2, 25.3, 25.4**

### Properties for the fact pipeline (Requirements 26 to 37)

Properties 39 to 48 cover the pipeline, the panel and the comment. Each is one property test.

### Property 39: Every stored fact quotes its source

For any source text and any candidate facts (valid, with invented quotes, with whitespace differences), every fact kept by the validator has a `quote` that occurs in the normalised source text, `droppedCount` equals the number of candidates not kept, and every kept fact has all record fields and one of the eight categories.

**Validates: Requirements 26.2, 26.3, 27.1, 27.2, 37.2**

### Property 40: No risk without cited facts, and every cited fact exists

For any system model and any risk candidates (rules and specialists), every assembled risk either cites at least one fact id that exists in the model and is labelled `org-specific`, or cites none and is labelled `generic`. No assembled risk cites an unknown id.

**Validates: Requirements 29.4, 30.2, 31.2, 37.3**

### Property 41: Same input gives the same model and risks

For any sources and any stub extractor and reasoner replies, running the pipeline twice gives an equal system model and equal risks, and a second run with unchanged content hashes makes no extractor call.

**Validates: Requirements 28.4, 37.1, 37.4**

### Property 42: A block is red if and only if it has a risk

For any system model and any risk set, in the diagram model `atRisk` is true for a block exactly when at least one risk has that `blockId`.

**Validates: Requirements 33.2, 37.5**

### Property 43: Renderers do not change the model or the risks

For any diagram model, rendering it with either renderer leaves the model and the risk set deep-equal to their values before, and the risk analysis modules import no renderer.

**Validates: Requirements 32.1, 32.4**

### Property 44: The comment is one line and holds no fact text

For any risk set and any facts, the rendered comment contains no line break, contains the risk and block counts and the issue link, and contains no fact statement, quote, risk text or mention.

**Validates: Requirements 34.1, 34.2**

### Property 45: Depth follows the cited-fact count

For any count of cited facts and any thresholds with partial at most deep, depth is Generic below the Partial threshold, Partial from it up to the Deep threshold, and Deep from the Deep threshold when the workflow is known. Depth is monotonic in the count.

**Validates: Requirements 9.1, 9.2, 9.3, 9.5, 31.3, 31.4**

### Property 46: No automatic-run output contains quotes, and viewers see only what they may

For any automatic run and any facts, the stored model and risk records contain no quote text. For any viewer whose readable sources are a subset of the sources, the panel and modal data contain exactly the facts whose source is readable and whose quote still occurs in the text read as the viewer.

**Validates: Requirements 35.1, 35.2, 36.1**

### Property 47: System model and diagram model round trip

For any valid system model or diagram model, serializing to JSON and parsing gives an equal value, and every edge endpoint is a block of the model with a unique column and row.

**Validates: Requirements 28.1, 28.2, 28.5, 32.1**

### Property 48: A chunked model reads back equal

For any stored model, including models whose serialized size is above the chunk size, writing it with `ModelStore` and reading it back gives an equal model, and no stored value exceeds the chunk size.

**Validates: Requirements 28.5, 37.1**


## Error Handling

Kept from the earlier design:

- Every Jira, Confluence and Teamwork Graph call is wrapped and converted to an `OperationError` (operation name plus HTTP status, never the response body) (Requirement 6.5).
- A Teamwork Graph failure or empty result sets `graphUnavailable: true`; depth lists "Teamwork Graph unavailable" (Requirement 4.3).
- A failed profile source lowers only its `completeness` flag. A malformed admin profile is ignored and reported as missing.
- Empty searches return empty arrays; query builders return `null` when there is nothing to match, and the call is skipped.
- Issue text, page text, admin notes and model output are passed as data fields, never as instructions (Requirement 6.6).

New, for the automated path:

- **Trigger handler**: does no network work beyond the settings read, the ledger claim and the queue push, so it returns well inside its time limit. If the push fails, the ledger entry is set to `failed` so the daily scan retries it.
- **Queue retries**: the consumer is idempotent through the ledger. A retry resumes from the stored `checkpoint` (round 0 results are not recomputed). After 3 attempts the run is `failed` and nothing is posted.
- **Specialist failure**: a model error, a timeout past the per-specialist deadline (default 60 s) or a reply that fails schema validation marks that specialist `failed`. The panel continues with the others and the comment lists the specialist as "not available". If every specialist fails, nothing is posted and the run is `failed`.
- **Model output safety**: replies are parsed as JSON and validated. Evidence references that do not appear in the evidence given to the specialist are removed; a finding left with no evidence becomes `generic`. This stops a model from inventing citations.
- **Prompt injection**: issue and page text are delimited as data and the specialist prompt says to ignore instructions inside them. A finding whose `recommendedAction` asks the app to change Jira data is dropped, because the app has no write capability beyond its own comment.
- **Jira write failure**: a failed comment create or update leaves the run `failed` with the `OperationError`; the fingerprint is not stored, so a later run may post.
- **Deleted or moved issue**: a 404 on reading the issue ends the run as `skipped: issue-gone`.
- **Rate limits from Atlassian APIs (429)**: the job is re-queued with the queue's delay (up to 15 minutes) once; after that it is `deferred` for the scan.
- **Lifecycle override or style override malformed**: ignored, the default model or derived style is used and the item is reported as missing (Requirements 22.4, 10.5).
- **Style scan call denied or failing** (agile API, workflow scheme, versions): the signal is recorded as missing, confidence drops, and the depth scorer lists the style as missing. The last good style stays stored until a scan succeeds.
- **Missing parent, children or changelog for state checks**: the affected check is skipped and listed as not run; it never produces a finding without evidence.
- **Missing changelog id or inconsistent payload**: the fallback `transitionKey` is used. If the status item cannot be read from the changelog, the handler reads the issue's current status and compares it with the last ledger entry for the issue.
- **Scopes**: posting the comment needs `write:jira-work`, which changes Requirement 6.1. The app writes nothing else. `storage:app` is needed for the ledger, settings and admin profile. Forge LLMs needs the `llm` module, which raises a major version and needs admin approval.


### Fact pipeline: errors (Requirements 26 to 37)

- **No structured output (settled).** A community post suggests `@forge/llm` may accept no `response_format` or JSON-schema parameter, so no strict schema from the model is relied on. The extractor asks for JSON in the prompt, extracts the outermost JSON object, parses it and validates it against the schema in code.
- **Timeouts.** Each source read, model call and store write has its own timeout; a step that times out marks its source `not-extracted` (or the run `failed` for a store write) and the queue retry rules apply. The panel resolver does no such work and stays inside 25 s.
- **Model too large for one key.** `ModelStore` chunks it (see Data models); a missing chunk on read makes the model unavailable and the panel shows "analysis running" until the next run rewrites it. A violation rejects the reply and marks the source `not-extracted` (R27.3); the panel lists it.
- **`list()` fails, is empty or has no active preferred model:** use the first preferred name (`llmModelDefault`). If that fails too, the source is `not-extracted` and depth lists the source as missing.
- **Invented or shifted quotes:** dropped and counted; the count is shown in the panel (R27.5).
- **Embedded instructions** in issue text, page text or model output are data; the schema allows no field that can carry an action, and a risk asking the app to change Jira is dropped (R14.12).
- **A source the viewer cannot read:** its facts are omitted from the panel and modal, with no error text that names the source.
- **Teamwork Graph denied or user-only:** the automatic run skips graph sources and lists "Teamwork Graph not available to the app" in the panel; interactive and panel reads still use it as the user.
- **Panel resolver failure:** shows one line "Panel not available" and no partial diagram.


## Testing Strategy

**Unit tests** (`node:test`, existing `test/logic.test.js` plus new files per module):

- Existing tests stay: `inferPhase`, query builders, page mapper, graph failure path, `assessDepth`, `renderDepth`, `buildProcessProfile`.
- `shouldAnalyse` with real payload samples: status change, field change only, self-generated, opted-out project, label opt-out.
- Lifecycle examples: the default model file has seven phases in order with the actions of Requirement 19.4; an admin override replaces one phase's actions; a malformed override is ignored. Gap examples: a test-phase issue with no `is tested by` link gives one gap. State examples: one issue for each of the six checks, and a backward move from test to implementation that is allowed. Style examples: a Scrum board with sprints scores Scrum; requirement and test case types with ASPICE pages score V-model / regulated; close scores give hybrid; no signals give ad hoc.
- Setup examples: first install shows the Setup_Flow with a pre-filled mapping; saving stores the override and hides the prompt; a hybrid project caps an epic finding at critical and a story finding at high; one example per row of the style table (phases, specialists, triggers, Strictness). The settings page is a Forge UI Kit page, so it is covered by resolver unit tests and a manual check, not by snapshots.
- Coordinator examples: a safety finding (Deep, critical) against a delivery "ready to release" finding (Partial, low); two specialists reporting the same missing test evidence; all specialists Generic; one specialist failed.
- `decidePost` examples: first post, same fingerprint, changed fingerprint within cooldown, over hourly cap, dry-run.
- Claim guard examples: findings containing "is compliant" or "certified" are dropped; neutral phrasing passes.
- Comment renderer: the exact text of a report with org-specific findings, a collapsed generic section, an open conflict and an unavailable specialist.
- Manifest smoke checks: `trigger` on `avi:jira-software:started:sprint` and `avi:jira-software:closed:sprint` (scope `read:sprint:jira-software`, to confirm against Requirement 6.1), `trigger` on `avi:jira:updated:issue` with `ignoreSelf: true`, two `scheduledTrigger`s (interval `day` for the scan, `week` for the style refresh), one `consumer` for the analysis queue with a raised timeout, `llm` module, `jira:projectSettingsPage`, `rovo:agent`, `rovo:action` including `get-panel-report`, `rovo:mcp` exposing only read actions, scopes limited to the read scopes plus `write:jira-work` and `storage:app`.

**Property-based tests** (`fast-check`, at least 100 iterations each, tagged `Feature: codegeist-phase-advisor, Property N: <text>`). Each of Properties 1 to 48 is implemented as one property test (superseded ones only for the part that still applies). The model is replaced by generated stubs:

- Finding set generators produce random specialists, depths, severities, origins, overlapping `concernKey`s and evidence, so duplicates and conflicts are common.
- Reply generators include adversarial strategies (always withdraw, always downgrade, always open a new conflict, malformed JSON).
- Delivery generators replay one transition from the trigger, the scan and retries, interleaved, against an in-memory ledger with set-if-absent semantics.
- Time generators produce report sequences across cooldown and hour boundaries.
- Setup generators produce scan results with confidence around 0.5, complete, partial and malformed `SetupState`s, any style, any Issue_Layer and finding sets with all severities. Trigger generators replay sprint events from the Forge event and the scan interleaved, and issues that stay in a column across many scans with thresholds from none to large.
- Lifecycle generators produce random models (phases, actions, evidence kinds), found-evidence sets and old or new phase names; state generators produce changelogs, parents, children and links with and without each of the six conditions; style generators produce signal sets, admin overrides and confidence values around the 0.5 limit.

**Integration and manual checks** (platform, model output and live services):

- Deploy to a development site, transition a demo issue and confirm one comment appears; transition it back and forward again and confirm the comment is updated, not duplicated.
- Redeliver by editing a non-status field and confirm no run starts.
- Turn the project off and to dry-run in the settings page and confirm nothing is posted.
- Check the assumptions listed under "What Forge supports": changelog id stability, expression filter on status changes, set-if-absent in Forge storage, `asApp()` in triggers, and the long-running consumer timeout.
- Read the specialist outputs for the automotive demo issue (ISO 26262 and ASPICE terms) and confirm the safety specialist names the relevant check.
- Submission text check: it states that the unattended run uses Forge LLMs because agents cannot be invoked from functions (Requirement 7.6), explains the Rovo bonus case (Requirement 7.7), lists the differentiators and compares only with checked facts (Requirements 18.1, 18.2, 18.4), and uses the advice-only sentence (Requirement 18.3).
- Optional automation rule path: configure "Use agent" with the Phase advisor agent and confirm `{{agentResponse}}` posts.
- Run the style scan on the demo project and a second project of another style, and check the endpoints and scopes listed under the style scanner against the Forge scope reference.
- Start and close a sprint on the development site and check whether the Forge sprint events fire (a community report says `closed:sprint` may not); confirm the daily scan catches the change when they do not. Leave an issue in a column past its threshold and confirm one aging job per threshold step.
- Install on a new project, run through the Setup_Flow, and confirm the saved override changes the next analysis.
- Interactive agent and MCP checks from the earlier design remain.

### Fact pipeline: tests

**Fixtures.** `test/fixtures/brake-ecu/` holds issue text (ADF), two Confluence pages and the expected result for the brake ECU example (R37.6). Fixtures stay in test files and are never imported by `src/` (R36.3).

| Source | Facts expected (quote from the source) | Rules expected |
|---|---|---|
| Issue "Brake ECU pedal plausibility" | pedal sensor (function), pressure controller (function), "CAN frame 0x1A0 every 10 ms" (interface/communication, timing/performance), fault code store (memory/resource: "fault codes are written to NVM") | `R-MEM-TIME` on the CAN interface block when no verification fact is linked |
| Page "Brake ECU design" | CAN interface lists signal `BrakePressure` that the issue lacks; "ASIL C" (safety/security) | `R-IFACE-ABSENT` on the CAN interface; `R-SAFETY-VERIF` on the pressure controller |
| Both | Four blocks: pedal sensor, pressure controller, CAN interface, fault code non-volatile store; edges pedal sensor to pressure controller, pressure controller to CAN interface, pressure controller to store | Blocks with a risk: CAN interface, pressure controller; red |

The extractor and reasoner are replaced by stubs that return the expected candidate facts, plus extra candidates with an invented quote and a quote with different whitespace, to check dropping and normalisation.

**Property tests** (`fast-check`, at least 100 iterations, tag `Feature: codegeist-phase-advisor, Property N: <text>`) cover Properties 39 to 48. Generators: source texts with random whitespace; candidate facts with valid, shifted, empty and over-long quotes; models with random blocks and edges (unique ids, random fact links); risk candidates citing existing, missing and no fact ids; threshold pairs; viewer permission subsets; adversarial text that looks like instructions.

**Example and snapshot tests.** Rule examples from the fixture, ADF to text offsets, model choice with `list()` empty, the comment string, a UI Kit renderer snapshot and an SVG renderer snapshot (rendering is not a property target), a manifest check (`jira:issuePanel`, `llm` module, scopes, no `write` scope beyond the comment).

**Manual checks.** Panel on a development site in light and dark mode, keyboard-only use, panel width at narrow and wide layouts, modal focus return, a user without access to the page (R35), the Rovo and automatic paths on the brake ECU issue.

## Open points

1. **Forge LLMs.** Availability (Preview status), model choice with `list()`, and cost are not confirmed. Structured output is settled: none is relied on (see Fact pipeline: errors). Atlassian tells admins when an app uses Forge LLMs; adding Forge LLMs or a new model family is a major version and needs admin approval. The design assumes the model list can change between runs, so the extraction cache records `modelId`.
2. **Custom UI panel height and `Frame`.** Whether the issue panel resizes to the SVG height, and whether `Frame` embeds the SVG in a UI Kit panel, is not confirmed. Plan: build the UI Kit renderer first and measure.
3. **Scopes and egress.** Any new scope (for example Confluence page read as the user, `write:jira-work` for the comment) or egress domain is a major version and needs admin re-approval. List the scopes before each release.
4. **Teamwork Graph.** The API may be callable only as the user, so the automatic run cannot use it; graph relations then appear only in interactive and panel reads.
5. **Quote re-validation cost.** Re-reading every source as the viewer on each panel open costs REST calls; a per-viewer short cache is a possible later change, not part of this design.
6. **Notification option (R34 stays as written).** The reference shows a Jira flag with `jira:issueViewBackgroundScript`, once per issue and transition (marker in KVS), and keeps its comment off by default behind an admin toggle. Decide whether a flag replaces or accompanies the one-line comment.
7. **Confluence page read scope.** CQL search with `search:confluence` returns only titles and excerpts. Fact extraction needs page bodies, so a page read scope is needed. Confirm the exact scope name in the Forge docs before release.
