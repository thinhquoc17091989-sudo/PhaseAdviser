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
  %% type: Forge function, pure code
  ArchitectureDiff[Architecture diff]
  %% type: Forge function, pure code over the sanitized SVG
  DiagramOverlay[Diagram overlay]
  %% type: Forge storage
  ReviewState[(Review state)]
  %% type: jira:issuePanel, UI Kit with resolver
  IssuePanel[/Issue panel/]
  %% type: Forge Custom UI, SVG, only with the Forge CLI
  SvgRenderer[SVG renderer]
  ModelReader -->|label search, architecture page, view page, page versions ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· REST| ConfluenceApi
  ModelReader -->|model cache by page id and version| ReviewState
  SettingsStore -->|enabled packs, custom pack rules| RuleEngine
  ContextActions -->|CR labels, components and text| ImpactMapper
  ModelReader -->|block ids, names, requirements, edges| ImpactMapper
  ImpactMapper -->|CR text, block ids and names, when nothing matched (optional)| ForgeLlm
  ForgeLlm -->|proposed blocks with verbatim quotes| ImpactMapper
  ImpactMapper -->|direct and indirect blocks with match reason, unknown block labels, CR requirements| RuleEngine
  ModelReader -->|blocks, edges with verbs, views, requirements, files, tests, optional v2 fields| RuleEngine
  RuleEngine -->|rule risks with pack, rule, tags, severity, citations| RiskReasoner
  RiskReasoner -->|risk prompts with fact ids and model elements (optional)| ForgeLlm
  ForgeLlm -->|cited risks| RiskReasoner
  RiskReasoner -->|analysis: model page, version, commit, impacted blocks, risks| ReviewState
  ReviewState -->|model version at first analysis| ArchitectureDiff
  ModelReader -->|first-analysis and latest model| ArchitectureDiff
  ArchitectureDiff -->|changed blocks and edges| DiagramOverlay
  ModelReader -->|sanitized view SVG, freshness| DiagramOverlay
  ReviewState -->|risks per block| DiagramOverlay
  DiagramOverlay -->|recoloured SVG as data URI| IssuePanel
  ArchitectureDiff -->|added, changed and removed blocks and edges| IssuePanel
  ReviewState -->|analysis, handled marks| IssuePanel
  IssuePanel -->|mark handled with note| ReviewState
  ReviewState -->|analysis, handled marks| ContextActions
  ContextActions -->|analysis and handled-mark reads| ReviewState
  IssuePanel -->|analysis requests as the viewing user| ContextActions
  User -->|panel views, risk details, mark handled| IssuePanel
  IssuePanel -->|headline, recoloured diagram, freshness, risks, details| User
  AutoAdvice -->|transition into review, open risk count request, flagged marker| ReviewState
  ReviewState -->|open risk count, transition into review| AutoAdvice
  IssuePanel -->|blocks with boxes, severities (fallback)| SvgRenderer
  SvgRenderer -->|selected block| IssuePanel
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| User |  |  | approved | - |
| AutoAdvice |  |  | approved | - |
| ContextActions |  |  | approved | - |
| ForgeLlm |  |  | approved | - |
| ConfluenceApi |  |  | approved | - |
| SettingsStore |  |  | approved | - |
| ModelReader | Reads the architecture only through the documented exchange format: finds the parent page by the label phase-advisor-architecture and the CR's Jira project key (zero configuration), reads model.json from its code block and the SVG of the needed view from its child page, validates schema v1 and the optional v2 fields, sanitizes the SVG (removes script, foreignObject, on* attributes and external references, keeps data-block), reads a former page version on request, and caches by page id and version; makes no assumption about the producing tool; all page content is untrusted data | R38 R45 R50 | approved | - |
| ImpactMapper | Maps the CR to blocks: (1) Jira labels of the form block:<block id>, matched exactly against the ids in model.json; (2) when the project has components, component names equal to a block name; (3) only when the CR has no block: labels, block names and R-ids found in the CR text; (4) only when steps 1 to 3 matched nothing and the Forge LLM is available, blocks proposed by the LLM, each kept only when its id exists in the model and its quote occurs verbatim in the CR text. A block: label whose id is not in the published model is reported as "block not in the published architecture", never mapped and never a risk. Blocks one edge away from a direct block are indirect. Every match keeps its reason (label, component, name, requirement, llm-quote, edge); steps 1 to 3 are deterministic and LLM output is cached by CR content hash | R39 | approved | - |
| RuleEngine | Runs the core packs (impact, verification, interfaces) always and the optional packs on for the project (security as an example, custom packs), all in one rule format held as data: id, pack, tags, severity, needed fields, cited elements. Impact: changed block to neighbours, shared data, requirements it carries. Verification: changed block or requirement without a test. Interfaces: edge label changes, data read by more than one consumer, an external system that must change. Security example: plain link across a boundary, second entry path to a privileged action, no audit record, with STRIDE letters as tags of this pack only. A rule whose optional fields are missing is skipped and listed as skipped, never reported as a risk. Every risk { id, pack, rule, tags[], severity, blocks[], edges[], facts[{text, source}], focus, checks[] } cites a block, edge, requirement or code fact; no transition history; at most two red blocks per view | R40 R51 | approved | - |
| RiskReasoner | Optional LLM layer: may add a risk in the same Risk shape, with its pack and rule, only when it cites fact ids (CR quotes) or model elements that exist; abstains otherwise; passes the rule risks through unchanged when the LLM is off | R41 | approved | - |
| ArchitectureDiff | Compares the model at first analysis (page version recorded in the analysis) with the latest published model and reports added, changed and removed blocks and edges, for example an edge label "ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· HTTP" changed to "ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· HTTPS, signed | R45 | approved | - |
| DiagramOverlay | Recolours the sanitized view SVG by data-block with the highest open severity of each block (high red, medium amber, low and none unchanged), outlines blocks changed since first analysis, and returns it as a data URI; an SVG without data-block ids is returned unchanged and the risks are still listed | R42 | approved | - |
| ReviewState | Forge storage: analysis:<issue> (model page id, version, commit, impacted blocks, risks), handled:<issue>:<risk> (by, at, note, evidence), flagged:<issue>:<transition>, plus the cached model by page id and version | R44 | approved | - |
| IssuePanel | UI Kit jira:issuePanel: one headline line, the view SVG in an Image as a data URI, a freshness line from the view's optional approval fields, the Risks list with pack, tags and focus point, and a Details button per risk that opens a modal with facts and sources, checks, files, tests and Mark handled with a note; reads content as the viewing user | R35 R43 | approved | - |
| SvgRenderer | Fallback only where the Forge CLI is available: a Custom UI resource that draws the view from the box positions in model.json with clickable, keyboard-focusable blocks | R48 | approved | - |
