# codegeist-phase-advisor/evidence/analysis

```mermaid
flowchart TD
  User[/Jira user or MCP client/]
  AutoAdvice[Change trigger and flag]
  ContextActions[Context actions]
  ForgeLlm[[Forge LLMs]]
  ConfluenceApi[[Confluence REST]]
  SettingsStore[(Project settings)]
  %% type: Forge function, page finder, schema check and SVG sanitizer
  ModelReader[Model reader]
  %% type: Forge function, deterministic matcher plus optional quoted LLM step
  ImpactMapper[Impact mapper]
  %% type: Forge function, pure code over rule packs held as data
  RuleEngine[Rule engine]
  %% type: Forge function, optional cited LLM layer
  RiskReasoner[Risk reasoner]
  %% type: Forge function, pure code over the sanitized SVG
  DiagramOverlay[Diagram overlay]
  %% type: Forge storage
  ReviewState[(Review state)]
  %% type: jira:issuePanel, UI Kit with resolver
  IssuePanel[/Issue panel/]
  %% type: Forge Custom UI, SVG, only with the Forge CLI
  SvgRenderer[SVG renderer]
  %% type: Forge function, pure code over stored and new risk ids
  AnalysisHistory[Analysis history]
  ModelReader -->|label search, architecture page, view page, page versions · REST| ConfluenceApi
  ModelReader -->|model cache by page id and version| ReviewState
  SettingsStore -->|enabled packs, custom pack rules| RuleEngine
  ContextActions -->|CR labels, components, text and attachment text| ImpactMapper
  ModelReader -->|block ids, names, requirements, edges| ImpactMapper
  ImpactMapper -->|CR text, block ids and names, when nothing matched (optional)| ForgeLlm
  ForgeLlm -->|proposed blocks with verbatim quotes| ImpactMapper
  ImpactMapper -->|direct and indirect blocks with match reason, change kinds, unknown block labels, CR requirements| RuleEngine
  ModelReader -->|blocks, edges with verbs, views, requirements, files, tests, optional v2 fields| RuleEngine
  RuleEngine -->|rule risks with stable id, pack, rule, tags, severity, citations| RiskReasoner
  RiskReasoner -->|risk prompts with fact ids and model elements (optional)| ForgeLlm
  ForgeLlm -->|cited risks| RiskReasoner
  RiskReasoner -->|analysis: model page, version, commit, impacted blocks, risks| ReviewState
  ModelReader -->|sanitized view SVG, freshness| DiagramOverlay
  ReviewState -->|risks per block| DiagramOverlay
  DiagramOverlay -->|recoloured SVG as data URI| IssuePanel
  ReviewState -->|analysis, confirmed blocks, handled marks, frozen SVG| IssuePanel
  IssuePanel -->|mark handled with note| ReviewState
  ReviewState -->|analysis, handled marks| ContextActions
  ContextActions -->|analysis and handled-mark reads| ReviewState
  IssuePanel -->|analysis requests as the viewing user| ContextActions
  User -->|panel views, risk details, mark handled, picked blocks, change kinds, short description| IssuePanel
  IssuePanel -->|headline, recoloured or frozen diagram, freshness, risks with marks, update notice, not-enough-to-judge notice with checklist, unread attachments, details| User
  AutoAdvice -->|transition into review, open risk count request, flagged marker| ReviewState
  ReviewState -->|open risk count, transition into review| AutoAdvice
  IssuePanel -->|blocks with boxes, severities (fallback)| SvgRenderer
  SvgRenderer -->|selected block| IssuePanel
  ReviewState -->|user-picked blocks and change kinds| ImpactMapper
  ImpactMapper -->|not enough to judge impact, depth Generic, what is missing, unmapped suggestions| IssuePanel
  ImpactMapper -->|insufficient-input status and depth for the panel JSON| ContextActions
  ModelReader -->|block ids and names for the checklist| IssuePanel
  IssuePanel -->|picked blocks, change kinds, short description| ReviewState
  ContextActions -->|issue key, status category| AnalysisHistory
  ReviewState -->|stored analysis: page id, version, approved, blocks, risks, frozen SVG| AnalysisHistory
  ModelReader -->|latest page version, approved commit, at and by, page history link| AnalysisHistory
  RiskReasoner -->|current risks with stable ids| AnalysisHistory
  AnalysisHistory -->|analysis to store: page id, version, approved, blocks, risks| ReviewState
  AnalysisHistory -->|risk marks new, no longer applies or unchanged, update notice, frozen flag, history links| IssuePanel
  AnalysisHistory -->|history marks and frozen flag for the panel JSON| ContextActions
  DiagramOverlay -->|recoloured SVG to freeze with the analysis| ReviewState
  ContextActions -->|attachment names not read, short description request| IssuePanel
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| User |  |  | approved | - |
| AutoAdvice |  |  | approved | - |
| ContextActions |  |  | approved | - |
| ForgeLlm |  |  | approved | - |
| ConfluenceApi |  |  | approved | - |
| SettingsStore |  |  | approved | - |
| ModelReader | Reads the architecture only through the documented exchange format: finds the parent page by the label phase-advisor-architecture and the CR's Jira project key (zero configuration), reads model.json from its code block and the SVG of the needed view from its child page, validates schema v1 and the optional v2 fields, sanitizes the SVG (removes script, foreignObject, on* attributes and external references, keeps data-block), returns the latest page version with the view's approval fields (commit, at, by), the link to that version's page history and the block ids and names for the panel's checklist, and caches by page id and version; makes no assumption about the producing tool; all page content is untrusted data | R38 R45 R50 R53 | approved | - |
| ImpactMapper | Maps the CR to blocks: (0) blocks the user picked, stored as confirmed blocks, always kept; (1) Jira labels of the form block:<block id>, matched exactly against the ids in model.json; (2) when the project has components, component names equal to a block name; (3) only when the CR has no block: labels, block names and R-ids found in the CR text including the text of read attachments; (4) only when steps 0 to 3 matched nothing and the Forge LLM is available, blocks proposed by the LLM, each kept only when its id exists in the model, its quote occurs verbatim in the CR text and its confidence is not low. A block is never mapped without a quote, a label, a component, a name match or a user pick. When no block remains it returns "not enough to judge impact" with depth Generic, what is missing and the unmapped suggestions, and no risk is computed. A block: label whose id is not in the published model is reported as "block not in the published architecture", never mapped and never a risk. Blocks one edge away from a direct block are indirect. Every match keeps its reason (user, label, component, name, requirement, llm-quote, edge); steps 1 to 3 are deterministic and LLM output is cached by CR content hash | R39 R53 | approved | - |
| RuleEngine | Runs the core packs (impact, verification, interfaces) always and the optional packs on for the project (security as an example, custom packs), all in one rule format held as data: id, pack, tags, severity, needed fields, cited elements. Impact: changed block to neighbours, shared data, requirements it carries. Verification: changed block or requirement without a test. Interfaces: edge label changes, data read by more than one consumer, an external system that must change. Security example: plain link across a boundary, second entry path to a privileged action, no audit record, with STRIDE letters as tags of this pack only. A rule whose optional fields are missing is skipped and listed as skipped, never reported as a risk. The kinds of change the user gave (behaviour, data, interface, UI) are facts with the user as their source. Every risk { id, pack, rule, tags[], severity, blocks[], edges[], facts[{text, source}], focus, checks[] } cites a block, edge, requirement or code fact; its id is stable and built from the pack, the rule and the ids of the cited elements, so the same finding keeps the same id across analyses; no transition history; at most two red blocks per view | R40 R45 R51 R53 | approved | - |
| RiskReasoner | Optional LLM layer: may add a risk in the same Risk shape, with its pack and rule and a stable id built the same way, only when it cites fact ids (CR quotes) or model elements that exist; abstains otherwise; passes the rule risks through unchanged when the LLM is off | R41 R45 | approved | - |
| DiagramOverlay | Recolours the sanitized view SVG by data-block with the highest open severity of each block (high red, medium amber, low and none unchanged) and returns it as a data URI, also for storing with the analysis; no outline of changed blocks; an SVG without data-block ids is returned unchanged and the risks are still listed | R42 | approved | - |
| ReviewState | Forge storage: analysis:<issueKey> = { modelPageId, modelPageVersion, approved { commit, at, by }, analysedAt, blocks, risks with stable ids } plus the recoloured SVG frozen at that analysis, confirmed:<issueKey> = { blocks, changeKinds, description, by, at } from the user's answer when impact was unclear, handled:<issue>:<risk id> (by, at, note, evidence), flagged:<issue>:<transition>, and the cached model by page id and version | R44 R53 | approved | - |
| IssuePanel | UI Kit jira:issuePanel: one headline line, the view SVG in an Image as a data URI (the frozen one for an issue in a done status), a freshness line from the view's optional approval fields, the notice "Architecture updated since last analysis (v<old> -> v<new>)" with a new / no longer applies / unchanged mark on each risk, for a done issue the line "analysed against v<n>, commit <short>" linking to the page history and the commit, the Risks list with pack, tags and focus point, and a Details button per risk that opens a modal with facts and sources, checks, files, tests and Mark handled with a note. When impact is unclear it shows "Not enough to judge impact", the depth level and what is missing, a checklist of blocks from model.json, the kind of change (behaviour, data, interface, UI) and a short description, and saves the answer; it lists attachments that were not read and asks for a short description; reads content as the viewing user | R35 R43 R45 R53 R54 | approved | - |
| SvgRenderer | Fallback only where the Forge CLI is available: a Custom UI resource that draws the view from the box positions in model.json with clickable, keyboard-focusable blocks | R48 | approved | - |
| AnalysisHistory | Decides and compares, as pure code: for an issue in a done status it returns the stored analysis and stored SVG unchanged and never starts a new analysis, with "analysed against v<n>, commit <short>" and the links to that page version's history and, when the model gives a commit link, to the commit; for any other issue it takes the new analysis against the latest published model and, when the page version is newer than the stored one, adds "Architecture updated since last analysis (v<old> -> v<new>)" and marks each risk new, no longer applies or unchanged by comparing stable risk ids (handled marks keep their risk id); builds the analysis record to store { modelPageId, modelPageVersion, approved { commit, at, by }, analysedAt, blocks, risks } | R44 R45 | approved | - |
