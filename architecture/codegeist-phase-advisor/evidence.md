# codegeist-phase-advisor/evidence

```mermaid
flowchart TD
  User[/Jira user or MCP client/]
  AdvisorAgent[Advisor agent]
  AutoAdvice[Change trigger and flag]
  JiraApi[[Jira Cloud]]
  ConfluenceApi[[Confluence REST]]
  TeamworkGraph[[Teamwork Graph]]
  %% type: rovo:mcp module
  McpModule[MCP module]
  %% type: Forge functions, CR reader and action entry
  ContextActions[Context actions]
  %% type: Forge function, pure code
  DepthScorer[Depth scorer]
  ForgeLlm[[Forge LLMs]]
  %% detail: codegeist-phase-advisor/evidence/analysis
  %% type: Forge functions, Forge storage and issue panel
  Analysis[Impact and risk analysis]
  %% detail: codegeist-phase-advisor/evidence/fact-extraction
  %% type: deferred Forge functions with model calls
  FactExtraction[Fact extraction, deferred]
  %% detail: codegeist-phase-advisor/evidence/process-advice
  %% type: deferred Forge functions, storage and settings page
  ProcessAdvice[Process advice, deferred]
  %% type: Forge storage
  SettingsStore[(Project settings)]
  %% type: jira:projectSettingsPage, UI Kit
  SettingsPage[/Project settings page/]
  User -->|tool calls| McpModule
  McpModule -->|read-only action calls| ContextActions
  AdvisorAgent -->|issue, similar issues, knowledge requests| ContextActions
  ContextActions -->|issue context, similar issues, pages| AdvisorAgent
  AdvisorAgent -->|evidence, risks| DepthScorer
  DepthScorer -->|depth level, missing, labelled risks| AdvisorAgent
  AutoAdvice -->|topic evidence requests| ContextActions
  ContextActions -->|evidence, phase| AutoAdvice
  AutoAdvice -->|topic evidence counts| DepthScorer
  DepthScorer -->|depth per topic| AutoAdvice
  ContextActions -->|issues, JQL · REST| JiraApi
  ContextActions -->|pages, CQL · REST| ConfluenceApi
  ContextActions -->|related items · REST| TeamworkGraph
  User -->|analyze_change_request (MCP, for example Kiro)| McpModule
  McpModule -->|panel JSON| User
  McpModule -->|analyze_change_request issue key| ContextActions
  ContextActions -->|panel JSON| McpModule
  AdvisorAgent -->|get-cr-risks issue key| ContextActions
  ContextActions -->|panel JSON: impacted blocks, risks, files, tests, history, insufficient-input status| AdvisorAgent
  User -->|panel views, risk details, mark handled, blocks and change kinds, short description| Analysis
  Analysis -->|headline, recoloured or frozen diagram, freshness, risks with new or gone marks, update notice, not-enough-to-judge notice with block checklist, unread attachments, details| User
  AutoAdvice -->|transition into review, open risk count request, flagged marker| Analysis
  Analysis -->|open risk count, transition into review| AutoAdvice
  ContextActions -->|CR fields, status category and text, attachment text and not-read list, analysis and handled-mark reads| Analysis
  Analysis -->|analysis requests as the viewing user, analysis, history, insufficient-input status and handled marks| ContextActions
  Analysis -->|fallback mapping and risk prompts with CR text and model elements, model list (optional)| ForgeLlm
  ForgeLlm -->|fallback blocks with verbatim quotes, cited risks| Analysis
  Analysis -->|label search, architecture page, view page, page versions · REST| ConfluenceApi
  ContextActions -->|CR fields, status category, components, labels, links, text attachments · REST as the user| JiraApi
  ContextActions -->|related items (deferred)| TeamworkGraph
  Analysis -->|cited fact counts (deferred)| DepthScorer
  ContextActions -->|page prose (deferred)| FactExtraction
  FactExtraction -->|extraction prompts (deferred)| ForgeLlm
  User -->|rule-pack switches per project| SettingsPage
  SettingsPage -->|save enabled packs and custom packs| SettingsStore
  SettingsStore -->|enabled packs, custom pack rules| Analysis
  SettingsPage -->|style setup (deferred)| ProcessAdvice
  ProcessAdvice -->|detected style (deferred)| SettingsPage
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| User |  |  | approved | - |
| AdvisorAgent |  |  | approved | - |
| AutoAdvice |  |  | approved | - |
| JiraApi |  |  | approved | - |
| ConfluenceApi |  |  | approved | - |
| TeamworkGraph |  |  | approved | - |
| McpModule | rovo:mcp module (Preview) exposing one read-only tool analyze_change_request(issueKey) that returns the same panel JSON as get-cr-risks, including the insufficient-input status, so Kiro can use it next to doppel-drift | R5 R47 R53 | approved | - |
| ContextActions | CR reader and action entry: serves get-cr-risks(issueKey), the MCP tool and the panel's analysis requests; reads the CR as the viewing or invoking user (summary, description from ADF as plain text, status category, components, labels, linked issues, fix versions); lists the attachments, reads the text of .txt, .eml and .md attachments (size-limited, untrusted) as extra CR text and reports every other attachment (images, PDF, .msg) as "not read"; starts the analysis, or asks for the stored one when the issue is in a done status, and returns the analysis with handled marks, the history marks and the insufficient-input status as the panel JSON; no transition history and no similar-issue ranking; errors without response bodies | R2 R5 R35 R45 R47 R53 R54 | approved | phase-advisor/src/, phase-advisor/test/logic.test.js, phase-advisor/test/context.property.test.js, phase-advisor/test/context.test.js, phase-advisor/test/handlers.test.js, phase-advisor/test/manifest.test.js, phase-advisor/test/phase.property.test.js |
| DepthScorer | Depth labels from cited-fact counts; deferred, risks now cite model elements directly | R9 R11 | approved | - |
| ForgeLlm |  |  | approved | - |
| Analysis | Subsystem: reads the architecture exchange format from Confluence, maps the CR to blocks (never without a quote or a user pick), asks the user for blocks and kinds of change when nothing can be mapped, runs the rule packs on for the project and an optional cited LLM layer, recolours the SVG when it carries data-block ids, records the model page version and the risks of every analysis, compares them with the stored analysis after an architecture update, freezes the analysis of an issue in a done status, keeps the review state and shows the issue panel | R38 R39 R40 R41 R42 R43 R44 R45 R48 R50 R53 | approved | - |
| FactExtraction | Subsystem holding the deferred fact extraction over Confluence prose: fact extractor, entity classifier, edge builder; model.json now provides blocks, edges and types | R26 R27 R38 | approved | - |
| ProcessAdvice | Subsystem holding the deferred process advice: profile and style scan, lifecycle model, phase gap and ticket-state checks and the admin settings store | R10 R19 R20 R21 R22 R23 | approved | - |
| SettingsStore | Forge storage per project: which optional rule packs are on (security off by default) and the custom packs in the rule format; the earlier switch, mode, caps and aging thresholds are deferred | R51 | approved | - |
| SettingsPage | UI Kit project settings page: lists the core packs (always on), switches the security example pack and custom packs on or off, and checks a custom pack against the rule format before saving; the style setup stays deferred | R51 | approved | - |
