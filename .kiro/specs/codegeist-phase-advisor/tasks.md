# Implementation Plan: codegeist-phase-advisor

## Overview

Extend the existing Forge app in `phase-advisor/` (JavaScript, Node, `node:test`, `fast-check`); do not restart it. Existing files move into architecture blocks: `phase.js` becomes the phase decision of ContextActions, `query.js` and `rank.js` become part of ContextActions, `profile.js` and `depth.js` keep their contracts. Order: pure logic, Evidence actions, automated advice, settings page, agent and manifest, submission.

Rules for every code task (from the approved architecture):

- Read `architecture/codegeist-phase-advisor.md`, its subsystem files and `architecture/platform.md` first. Element ids are the lower-cased, hyphenated mermaid keys (for example `lifecycle-model`, `context-actions`, `event-intake`).
- Wrap each element's code and tests in `@doppel:begin block=<id> req=<R ids> design=<path>` and `@doppel:end block=<id>`, with `@doppel:req <ids> -- <what>` above each function that serves one requirement. Req ids come from the element's row in the architecture attributes table. The design path is `codegeist-phase-advisor`, `codegeist-phase-advisor/evidence`, `codegeist-phase-advisor/auto-advice` or `codegeist-phase-advisor/auto-advice/panel`. One region per block per file.
- After writing an element's files, run `node .kiro/doppel/run.mjs mcp/update-trace.mjs <element-id>` (never hand-write a trace row).
- Property tests use `fast-check`, at least 100 runs, tagged `Feature: codegeist-phase-advisor, Property N: <text>`. Put them in `phase-advisor/test/` next to the unit tests of the same block.
- Property test sub-tasks and unit test sub-tasks marked `*` are optional.
- The Studio-built app named in the design section "Reference: Studio app" is a reference only; no code is copied from it. Tasks 24 to 35 take its patterns (model choice and JSON extraction, CQL as the viewer, background pipeline, chunked storage, UI Kit layout) and reject the items in the design's "Rejects" column.

- Tasks 21 to 42 build the current direction (Requirements 38 to 52, design section "Current direction"): a general CR impact and risk advisor over the tool-neutral exchange format in `docs/architecture-format.md`. The earlier tasks 21 to 37 for the fact pipeline are withdrawn; their blocks are deprecated (deferred) in the approved architecture. New blocks use the design path `codegeist-phase-advisor/evidence/analysis`, except `context-actions`, `mcp-module`, `settings-page` and `settings-store` (`codegeist-phase-advisor/evidence`), `event-intake` and `change-flag` (`codegeist-phase-advisor/auto-advice`) and `advisor-agent` (`codegeist-phase-advisor`).

## Tasks

- [x] 1. Project setup
  - [x] 1.1 Prepare test tooling and data folder
    - Add `fast-check` as a dev dependency in `phase-advisor/package.json` and a `test` script running `node --test test/`
    - Create `phase-advisor/src/data/` for the JSON data files (lifecycle, style profiles, style weights, specialist definitions)
    - Keep `test/logic.test.js` passing
    - _Requirements: 8.1_

- [x] 2. Lifecycle model and phase decision
  - [x] 2.1 Implement LifecycleModel (`lifecycle-model`, design `codegeist-phase-advisor/evidence`)
    - Create `src/data/lifecycle-model.json` (seven phases, entry and exit, actions with evidence, specialists, allowed backward moves, old-name map) and `src/data/style-profiles.json` (the five styles of Requirement 24)
    - Create `src/lifecycle.js` with pure `loadModel(defaults, override, style)`, `mapPhaseName(name)`, and style, strictness and trigger-set lookup; admin values win with `source: admin`; a malformed override is ignored and reported as missing
    - Tag with R1 R19 R21 R22 R24, then run update-trace for `lifecycle-model`
    - _Requirements: 1.7, 19.1, 19.2, 19.4, 19.6, 21.6, 22.1, 22.2, 22.3, 22.4, 24.1, 24.2, 24.3, 24.4, 24.5_
  - [x] 2.2 Write property tests for LifecycleModel
    - **Property 33: Old phase names map to the lifecycle phases**
    - **Property 37: The style selects exactly its phases and specialists**
    - **Validates: Requirements 1.7, 19.6, 23.5, 24.1, 24.2, 24.3, 24.4, 24.5**
  - [x] 2.3 Extend the phase decision (`context-actions`, design `codegeist-phase-advisor/evidence`)
    - Refactor `src/phase.js` `inferPhase` to the seven phases and the fixed order: override, profile map per issue type, name pattern, status category, unknown; add the issue layer and the `source` field
    - Map old names through LifecycleModel; keep existing tests green, update the ones that name old phases
    - Run update-trace for `context-actions`
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6, 1.7, 20.1, 20.2_
  - [x] 2.4 Write property tests for the phase decision
    - **Property 1: Phase inference is total and override-respecting**
    - **Property 26: The phase comes from the new status**
    - **Property 28: Phase decision order is respected**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6, 20.1, 20.2**

- [x] 3. Depth scorer
  - [x] 3.1 Extend DepthScorer (`depth-scorer`, design `codegeist-phase-advisor/evidence`)
    - In `src/depth.js` add the optional `topic`, `panelDepth(assessments)`, the cap at Partial with "management style" missing for unknown or low-confidence style (under 0.5) and for ad hoc, the setup prompt while setup is not completed, and `labelRisks` for org-specific or generic origin
    - Run update-trace for `depth-scorer`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 11.1, 21.7, 23.1, 23.7, 24.5_
  - [x] 3.2 Write property tests for DepthScorer
    - **Property 6: Depth is monotonic in evidence**
    - **Property 7: No organization evidence means Generic**
    - **Property 8: Deep requires organization-specific sources**
    - **Property 9: Depth output is complete and honest**
    - **Property 10: Generic risks are never labelled organization-specific**
    - **Property 32: A low-confidence or unknown style never yields Deep**
    - **Property 36: Until setup is done, a low-confidence project shows the prompt and is capped**
    - **Validates: Requirements 2.3, 2.4, 9.1 to 9.7, 21.7, 23.1, 23.7, 24.5**

- [x] 4. Phase gap checker
  - [x] 4.1 Implement PhaseGapChecker (`phase-gap-checker`, design `codegeist-phase-advisor/evidence`)
    - Create `src/gaps.js` with deterministic `findGaps(model, phase, found)`: one `GapFinding` per phase action with no matching evidence, naming the action id and absent evidence kinds
    - Run update-trace for `phase-gap-checker`
    - _Requirements: 19.3, 19.5_
  - [x] 4.2 Write property test for PhaseGapChecker
    - **Property 29: Every phase-action gap cites a missing action of the current phase**
    - **Validates: Requirements 19.3, 19.5**

- [x] 5. State checker
  - [x] 5.1 Implement StateChecker (`state-checker`, design `codegeist-phase-advisor/evidence`)
    - Create `src/state.js` with `checkState(issue, changelog, parent, children, links, model)` for the six checks (category mismatch, resolution on non-done phase, skipped phase, backward move with allowed-arrow severity, parent ahead of children, linked tickets open); every finding has evidence; a check with missing input is skipped and listed as not run
    - Run update-trace for `state-checker`
    - _Requirements: 20.3, 20.4_
  - [x] 5.2 Write property test for StateChecker
    - **Property 30: State checks are deterministic and evidenced**
    - **Validates: Requirements 20.3, 20.4**

- [x] 6. Style scoring
  - [x] 6.1 Implement style classification (`profile-builder`, design `codegeist-phase-advisor/evidence`)
    - Create `src/data/style-weights.json` and pure `classifyStyle(signals, adminStyle)` in `src/profile.js`: weights, normalise to 0..1, winner, hybrid when top two reach 0.4 within 0.15, ad hoc under 0.3, confidence as gap to runner-up, fixed tie order, deciding signals as evidence, admin style wins with confidence 1
    - Run update-trace for `profile-builder`
    - _Requirements: 21.2, 21.3, 21.5, 21.6_
  - [x] 6.2 Write property test for style classification
    - **Property 31: Style classification is deterministic and the admin value wins**
    - **Validates: Requirements 21.2, 21.5**

- [x] 7. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Context actions
  - [x] 8.1 Complete ContextActions (`context-actions`, design `codegeist-phase-advisor/evidence`)
    - Fold `query.js` and `rank.js` into the block (keep their contracts): add `buildTopicJql` and `buildTopicCql` with escaped terms, topic-filtered evidence (a subset of total evidence), changelog, parent, children and link reads for StateChecker, issue facts for PhaseGapChecker, Teamwork Graph fallback with `graphUnavailable`, error formatter without response bodies
    - Keep the existing tests in `test/logic.test.js` passing; run update-trace for `context-actions`
    - _Requirements: 1.1, 2.1, 2.2, 3.1, 3.2, 4.1, 4.2, 4.3, 6.5, 8.3, 13.3, 13.4, 20.3_
  - [x] 8.2 Write property tests for ContextActions
    - **Property 2: Ranking is bounded, ordered and evidenced**
    - **Property 3: Knowledge page shaping is bounded and complete**
    - **Property 4: Error messages name the operation and status, never the body**
    - **Property 5: Query sanitization prevents injection**
    - **Property 14: Topic evidence never exceeds total evidence**
    - **Validates: Requirements 2.1, 2.2, 6.5, 8.2, 8.3, 13.3, 13.4**
  - [x] 8.3 Implement ProfileStore (`profile-store`, design `codegeist-phase-advisor/evidence`)
    - Create `src/profile-store.js` over `@forge/kvs`: admin process profile, `lifecycle:{projectKey}` override, style override, `setup:{projectKey}` `SetupState`; malformed values are ignored and reported as missing
    - Run update-trace for `profile-store`
    - _Requirements: 10.5, 22.1, 22.4, 23.6_

- [x] 9. Profile builder
  - [x] 9.1 Complete ProfileBuilder (`profile-builder`, design `codegeist-phase-advisor/evidence`)
    - In `src/profile.js` keep `buildProcessProfile` (deterministic, admin first) and add the style scanner: collect signals from Jira project, board, sprint, workflow, issue type, link type and version endpoints, Confluence process pages and graph relation types; a denied call records the signal as missing and lowers confidence; weekly refresh and `refresh-style` action
    - Add the detected-style answer (`SetupView`: style, confidence, signals, pre-filled phase map, suggested specialists and strictness, `setupRequired`) and report setup state to DepthScorer; the effective style, phase map, specialists and strictness come from a completed `SetupState` first, then the scan
    - Run update-trace for `profile-builder`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.8, 21.1, 21.2, 21.4, 21.5, 23.1, 23.3, 23.6_
  - [x] 9.2 Write property tests for ProfileBuilder
    - **Property 11: Process profile merge is deterministic and admin-first**
    - **Property 34: The admin override wins**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.8, 21.5, 23.6**

- [x] 10. MCP module
  - [x] 10.1 Wire McpModule (`mcp-module`, design `codegeist-phase-advisor/evidence`)
    - In `src/index.js` export read-only handlers for `get-issue-context`, `find-similar-issues`, `search-knowledge`, `get-process-profile` that call ContextActions and ProfileBuilder as the invoking user; no write handler
    - Run update-trace for `mcp-module`
    - _Requirements: 5.1, 5.3, 6.2_

- [x] 11. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.


- [x] 12. Automated advice: intake, storage and queue
  - [x] 12.1 Implement RunLedger and SettingsStore (`run-ledger`, `settings-store`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/ledger.js` (set-if-absent claim of the transition key, run status, checkpoints, fingerprint, comment id per `issueKey | phase`, hourly counters, attempts up to 3) and `src/settings.js` (`ProjectSettings` with defaults, site kill switch, aging thresholds per column)
    - If Forge storage has no conditional write, use a single-writer queue key and note it in the code comment
    - Run update-trace for `run-ledger` and for `settings-store`
    - _Requirements: 15.1, 15.2, 15.4, 15.5, 15.7, 15.8, 15.12, 16.1, 25.3_
  - [x] 12.2 Implement EventIntake and RunQueue (`event-intake`, `run-queue`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/intake.js`: `shouldAnalyse`, `transitionKey` (with the timestamp fallback), the status-change trigger handler (claim then push one job; on push failure mark `failed`), sprint start and close handlers, the daily scan (`selectScanCandidates` up to `scanBatchLimit`, missed sprint changes, aging jobs keyed `issueId | statusId | agingBucket`), the weekly style refresh handler, and the style trigger set from LifecycleModel
    - The handler makes no model call; the queue job carries the `trigger` field
    - Run update-trace for `event-intake` and for `run-queue`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 15.1, 15.7, 15.9, 15.10, 17.1, 17.2, 17.3, 17.5, 25.1, 25.2, 25.3, 25.4_
  - [x] 12.3 Write property tests for intake
    - **Property 12: Only real status changes start an analysis**
    - **Property 21: A transition is analysed once**
    - **Property 25: The scan queues only unclaimed transitions within the batch limit**
    - **Property 38: Sprint and aging triggers are idempotent**
    - **Validates: Requirements 12.1, 12.2, 12.3, 15.1, 15.7, 15.9, 15.10, 17.2, 17.3, 17.5, 25.1, 25.2, 25.3, 25.4**

- [x] 13. Automated advice: specialist panel
  - [x] 13.1 Define the five specialists (`safety`, `traceability`, `testing`, `delivery`, `dependencies`, design `codegeist-phase-advisor/auto-advice/panel`)
    - Create one definition JSON and one prompt file each under `src/specialists/` (topic, `promptRef`, `evidenceSpec`, `phases`, `maxFindings` 3); prompts phrase findings as checks, treat issue and page text as data, and never claim compliance
    - Safety runs in every phase except done; traceability and dependencies in requirements to test; testing in implementation to review; delivery in review to done
    - Run update-trace for each of the five ids
    - _Requirements: 3.1, 3.2, 6.6, 9.8, 13.1, 13.2, 18.3, 19.4_
  - [x] 13.2 Implement SpecialistPanel (`specialist-panel`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/panel.js` and `src/schemas.js`: `selectSpecialists(phase, defs)`, the shared runner (topic evidence and depth, gap and state findings as input data, one Forge LLMs call per specialist, parallel with a 60 s deadline), challenge replies, schema validation of `FindingSet`, `Challenge`, `Reply` and `ConsolidatedReport`, removal of evidence references not in the input (finding becomes generic), failed specialist handling
    - Run update-trace for `specialist-panel`
    - _Requirements: 9.8, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 14.10, 14.13_
  - [x] 13.3 Write property tests for the panel
    - **Property 13: Only the specialists configured for the phase run**
    - **Property 20: Messages round-trip and invalid messages are rejected**
    - **Validates: Requirements 13.2, 14.10, 14.13**

- [x] 14. Automated advice: coordinator and publisher
  - [x] 14.1 Implement Coordinator (`coordinator`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/coordinator.js`: queue consumer resuming from the stored checkpoint; round 0, deterministic de-duplication and conflict detection, challenges (at most 3 per specialist and 8 in total), one reply round, weights (severity x depth x origin), the five conflict rules, Deep critical safeguard, generic labelling and cap at medium, output cap of 7 with `notShownCount`
    - Run update-trace for `coordinator`
    - _Requirements: 2.6, 13.8, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9_
  - [x] 14.2 Add severity cap and claim guard to Coordinator
    - Add `capSeverity(findings, strictness, layer)` as the last step before ranking (hybrid: strict for epic and requirement layers, moderate below), the deterministic claim-phrase guard, and dropping findings that ask the app to change Jira data; read style and strictness from LifecycleModel; retries up to 3 then `failed`
    - Re-run update-trace for `coordinator`
    - _Requirements: 14.11, 18.3, 24.4, 24.6, 6.4_
  - [x] 14.3 Write property tests for Coordinator
    - **Property 15: The discussion terminates within two rounds**
    - **Property 16: De-duplication merges without losing evidence or severity**
    - **Property 17: A Deep critical finding is never dropped or downgraded**
    - **Property 19: Consolidated output is bounded, ordered and deterministic**
    - **Property 35: Severity never exceeds the Strictness**
    - **Validates: Requirements 2.6, 14.1, 14.2, 14.3, 14.6, 14.8, 14.9, 24.4, 24.6**
  - [x] 14.4 Implement Publisher (`publisher`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/publisher.js` with pure `decidePost(report, ledgerState, settings, now)` (post, update or skip with reason: all-generic, same fingerprint, cooldown, hourly cap, disabled, dry-run), the fixed-template renderer (header, per-specialist depth, collapsed generic section, open conflicts, unavailable specialists, advice-only footer, issue keys and page titles only), and the Jira create or update of one comment per issue and phase as the app, with an assignee mention only for critical findings
    - Expose the latest stored report for an issue (used by `get-panel-report`)
    - Run update-trace for `publisher`
    - _Requirements: 11.2, 14.7, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 16.4, 18.3, 6.3, 6.4_
  - [x] 14.5 Write property tests for Publisher
    - **Property 18: Generic findings are labelled, capped and never posted alone**
    - **Property 22: No duplicate posts**
    - **Property 23: Posting stays within limits and switches**
    - **Property 24: Comments cite sources only and respect evidence scope**
    - **Property 27: Comments carry the advisory footer and no compliance claim**
    - **Validates: Requirements 11.1, 11.2, 11.3, 14.7, 15.2, 15.3, 15.4, 15.5, 15.7, 15.8, 16.1, 16.4, 18.3**

- [x] 15. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 16. Settings page and advisor agent
  - [x] 16.1 Implement SettingsPage resolvers (`settings-page`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/settings-resolvers.js`: read and save `ProjectSettings` (switch, mode, `postGeneric`, evidence scope, caps, aging thresholds) to SettingsStore, request the detected style `SetupView` from ProfileBuilder, save `SetupState` as an admin override through ProfileStore; never write to Jira
    - _Requirements: 15.6, 15.14, 23.3, 23.4, 23.6, 25.3_
  - [x] 16.2 Build the UI Kit settings page
    - Create `src/settings-page.jsx` with the setup flow (detected style, confidence and signals; pick the style; pre-filled phase mapping; specialist toggles with a warning when safety is turned off in a V-model project; strictness; save), shown on first install and while confidence is below 0.5 and setup is incomplete, plus switch, dry-run and aging thresholds
    - Run update-trace for `settings-page`
    - _Requirements: 15.6, 15.14, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 25.3_
  - [x] 16.3 Write unit tests for the resolvers
    - First install returns a pre-filled `SetupView`; saving stores the override and hides the prompt; a malformed save is rejected; no Jira call is made
    - _Requirements: 23.1, 23.3, 23.6, 15.14_
  - [x] 16.4 Refactor AdvisorAgent (`advisor-agent`, design `codegeist-phase-advisor`)
    - Update `skills/phase-advice/` and the agent prompts: seven phases, depth and origin labels, gap and state findings, no generic check stated as an organization fact, no enforcement or compliance claim, setup prompt shown when present, specialist prompts shared with the unattended run
    - Create `src/agent-actions.js` with the `get-panel-report` action returning the latest consolidated report from Publisher (read-only, as the invoking user)
    - Run update-trace for `advisor-agent`
    - _Requirements: 1.1, 1.4, 3.1, 3.2, 5.1, 9.6, 11.1, 11.2, 18.3, 23.7_

- [x] 17. Manifest, scopes and wiring
  - [x] 17.1 Update `manifest.yml` and scopes
    - Declare: `trigger` on `avi:jira:updated:issue` (`ignoreSelf: true`), `trigger` on `avi:jira-software:started:sprint` and `closed:sprint`, `scheduledTrigger` `day` (scan) and `week` (style refresh), queue `consumer` with a raised timeout, `llm` module, `jira:projectSettingsPage`, `rovo:agent` with skill `phase-advice`, `rovo:action`s including `get-panel-report`, and `rovo:mcp` exposing read-only actions only
    - Scopes: `read:jira-work`, `read:confluence-content.summary`, `search:confluence`, `write:jira-work`, `storage:app`, the sprint, board and workflow read scopes, and the Teamwork Graph and LLM scopes; confirm every exact scope name against the Forge scope reference and run `forge lint` before keeping it
    - _Requirements: 5.1, 5.2, 6.1, 7.1, 12.1, 17.1, 21.4, 25.1_
  - [x] 17.2 Write manifest smoke tests
    - Check the modules, the `ignoreSelf` filter, two scheduled triggers, the consumer, `rovo:mcp` actions are read-only, and that scopes are limited to the listed set
    - _Requirements: 6.1, 7.1, 5.3_

- [x] 18. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 21. Clean-up before the new pipeline
  - [x] 21.1 Fix the trace of the five specialists
    - Run `node .kiro/doppel/run.mjs mcp/update-trace.mjs <id>` for `safety`, `traceability`, `testing`, `delivery` and `dependencies` from their files in `phase-advisor/src/specialists/`; call `check_drift` and confirm the orphan rows for `src/*.ts` are gone
    - _Requirements: 8.1_
  - [x] 21.2 Park the deferred modules
    - Decided: the modules of deferred blocks (coordinator, specialists, lifecycle, profile, gaps, state, publisher, queue consumer) stay where they are, unused; their markers and tests stay; nothing new imports them; their manifest entries are removed in task 39 so they no longer run
    - _Requirements: 8.1_

- [x] 22. Exchange-format fixtures (test only)
  - [x] 22.1 Add the bike-share fixtures
    - Create `phase-advisor/test/fixtures/bike-share/`: `model.json` and one view SVG copied from the BIKE architecture pages, a copy of the model without any v2 field, an SVG without `data-block`, and the BIKE-1 to BIKE-4 issue bodies with their labels and components; nothing of it is imported by `src/`
    - _Requirements: 36.3, 50.1, 52.1_

- [x] 23. ModelReader (`model-reader`, req R38 R45 R50)
  - [x] 23.1 Implement page discovery and parsing
    - Create `src/model-reader.js`: find the parent page with CQL `label = "phase-advisor-architecture"` and the project key (label, else title) as the viewing user; read the parent body and extract `model.json` from its code block; read the child page of the needed view and extract the SVG; read a former page version on request; cache by page id and version through ReviewState
    - Errors name the operation and status, never the response body
    - _Requirements: 38.1, 38.2, 38.4, 38.6, 45.1_
  - [x] 23.2 Validate the model
    - Validate schema v1 and the optional v2 fields; return the first error as text; ignore unknown and producer-specific fields
    - _Requirements: 38.3, 38.8, 50.2_
  - [x] 23.3 Sanitize the SVG
    - Allowlist parser over the SVG text: drop `script`, `foreignObject`, `on*` attributes and any `href`/`xlink:href` or `url(...)` that is not a local `#id`; keep `data-block`
    - _Requirements: 38.5, 38.7_
  - [ ]* 23.4 Write property tests for ModelReader
    - **Property 55: Sanitizer removes active content**
    - **Property 56: Model round trip**
    - **Validates: Requirements 38.5, 50.3**
  - [x] 23.5 Write unit tests for ModelReader
    - No pages, invalid model, version read, cache hit, producer-specific attributes ignored, fixture model accepted; wrap in `@doppel` markers and run update-trace for `model-reader`
    - _Requirements: 38.1, 38.3, 38.4, 38.6, 38.8_

- [x] 24. ReviewState (`review-state`, req R44)
  - [x] 24.1 Implement the storage keys
    - Create `src/review-state.js` over `@forge/kvs`: `analysis:<issue>`, `handled:<issue>:<risk>`, `flagged:<issue>:<transition>`, `transition:<issue>`, `model:<pageId>:<version>`; split values above 240 KB into `<key>:meta` and `<key>:chunk:<n>`; open-risk count = risks without a handled mark
    - _Requirements: 44.1, 44.2, 44.3, 44.4_
  - [x] 24.2 Write unit tests for ReviewState
    - Chunked value reads back equal, handled marks survive a re-analysis with the same risk id, open count; markers and update-trace for `review-state`
    - _Requirements: 44.1, 44.2, 44.4_

- [x] 25. ImpactMapper (`impact-mapper`, req R39)
  - [x] 25.1 Implement the deterministic steps
    - Create `src/impact-mapper.js`: (1) labels `block:<id>` matched exactly, unknown ids into `unknownLabels`; (2) component names equal to a block name; (3) only without `block:` labels, block names and R-ids in the summary and plain-text description; one-edge neighbours as indirect; record `via` for every match
    - _Requirements: 39.1, 39.2, 39.3, 39.4, 39.6, 39.7_
  - [x] 25.2 Implement the LLM fallback
    - Only when steps 1 to 3 matched nothing: load `@forge/llm` lazily, pick the model with `list()` from a preferred list, ask for JSON `{ blocks: [{ id, quote }] }`, keep a block only if its id is in the model and the quote occurs in the CR text after whitespace normalisation; cache by CR content hash in ReviewState; per-call timeout; without the LLM, return no blocks
    - _Requirements: 39.5, 39.8_
  - [ ]* 25.3 Write property tests for ImpactMapper
    - **Property 53: Deterministic**
    - **Property 59: Labels win over text**
    - **Property 60: LLM fallback stays grounded**
    - **Validates: Requirements 39.2, 39.4, 39.5, 39.8**
  - [x] 25.4 Write unit tests for ImpactMapper
    - Label, component, name and R-id matches, unknown label, no match, LLM reply with a made-up quote dropped; markers and update-trace for `impact-mapper`
    - _Requirements: 39.1, 39.2, 39.3, 39.4, 39.5_

- [x] 26. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 27. RuleEngine (`rule-engine`, req R40 R51)
  - [x] 27.1 Implement the rule format and engine
    - Create `src/rule-engine.js`: validate a rule (id, pack, title, check, params, needs, tags, severity, focus, checks); field presence over the whole model; skip a rule with a missing needed field and list it with the field; run the named check; build each risk `{ id, pack, rule, tags, severity, blocks, edges, facts, focus, checks }` with `{block}` placeholders filled; at most two red blocks per view
    - _Requirements: 40.8, 40.9, 40.10, 40.11_
  - [x] 27.2 Implement the core packs
    - Create `src/packs/impact.json`, `verification.json`, `interfaces.json` and the named checks `neighbours`, `sharedData`, `carriedRequirements`, `blockWithoutTests`, `requirementWithoutTest`, `changedEdge`, `multiConsumer`, `externalCounterpart` (design table "Built-in packs")
    - _Requirements: 40.1, 40.2, 40.3, 40.4_
  - [x] 27.3 Implement the security example pack
    - Create `src/packs/security.json` and the checks `plainAcrossBoundary`, `secondEntryPath`, `noAudit`; STRIDE letters as tags only here; the pack runs only when switched on
    - _Requirements: 40.5, 40.6_
  - [x] 27.4 Implement custom packs
    - Accept custom packs from SettingsStore; reject a rule whose `check` is not a named check or whose fields are invalid, naming the first invalid field
    - _Requirements: 40.7, 51.4_
  - [ ]* 27.5 Write property tests for RuleEngine
    - **Property 49: Every risk cites the model**
    - **Property 50: Missing fields skip, never risk**
    - **Property 51: STRIDE only on security**
    - **Property 52: Security off means no security risk**
    - **Property 54: Red only for open high risks, at most two per view**
    - **Validates: Requirements 40.5, 40.6, 40.8, 40.9, 40.11, 42.4, 51.3**
  - [x] 27.6 Write unit tests for each rule
    - One hand-written model per rule (fires, does not fire, skipped); markers and update-trace for `rule-engine`
    - _Requirements: 40.2, 40.3, 40.4, 40.5, 40.8_

- [x] 28. RiskReasoner (`risk-reasoner`, req R41)
  - [x] 28.1 Implement the optional layer
    - Create `src/risk-reasoner.js`: off by default; when on, ask the LLM for risks in the risk shape, keep only those whose blocks, edges and facts exist; return the rule risks unchanged when the LLM is absent or slow
    - _Requirements: 41.1, 41.2, 41.3_
  - [x] 28.2 Write unit tests for RiskReasoner
    - Unknown citation dropped, passthrough without LLM; markers and update-trace for `risk-reasoner`
    - _Requirements: 41.2, 41.3_

- [x] 29. ArchitectureDiff (`architecture-diff`, req R45)
  - [x] 29.1 Implement the diff
    - Create `src/architecture-diff.js`: blocks and edges added, changed (verb with old and new text, name, requirements, code, tests) and removed, keyed by block id and by `from`, `to`
    - _Requirements: 45.1, 45.2_
  - [ ]* 29.2 Write property test for ArchitectureDiff
    - **Property 57: Diff is symmetric**
    - **Validates: Requirements 45.1**
  - [x] 29.3 Write unit tests for ArchitectureDiff
    - Edge verb `· HTTP` to `· HTTPS, signed`; markers and update-trace for `architecture-diff`
    - _Requirements: 45.2_

- [x] 30. DiagramOverlay (`diagram-overlay`, req R42)
  - [x] 30.1 Implement the overlay
    - Create `src/diagram-overlay.js`: set fill and stroke on each `g[data-block]` by the highest open severity (design tokens' hex values for light mode), outline changed blocks, return `data:image/svg+xml;base64,…`; an SVG without `data-block` is returned unchanged
    - _Requirements: 42.1, 42.2, 42.3_
  - [x] 30.2 Write unit tests for DiagramOverlay
    - Red, amber, unchanged, outline, no `data-block`; markers and update-trace for `diagram-overlay`
    - _Requirements: 42.1, 42.2, 42.3, 42.4_

- [x] 31. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 32. ContextActions (`context-actions`, req R2 R5 R35 R47)
  - [x] 32.1 Implement the CR reader and the analysis entry
    - In `src/context.js`, add `readChangeRequest(issueKey)` as the viewing or invoking user (summary, description as plain text via `src/adf.js`, labels, components, project key) and `analyzeChangeRequest(issueKey)`: ModelReader, ImpactMapper, RuleEngine with the project's packs, RiskReasoner, ReviewState; first analysis records the page version
    - Remove similar-issue ranking and transition reads from the analysis path; leave the old functions in place until task 21.2 is applied
    - _Requirements: 2.1, 35.1, 39.1, 40.10, 44.1_
  - [x] 32.2 Implement the panel JSON and the `get-cr-risks` action
    - Panel JSON: headline, view, freshness, impacted blocks with `via`, unknown labels, risks with handled status, skipped rules, diff; `get-cr-risks(issueKey)` returns it read-only
    - _Requirements: 47.1_
  - [x] 32.3 Write unit tests for ContextActions
    - Fixture CRs through the whole pipeline with stub clients; markers and update-trace for `context-actions`
    - _Requirements: 47.1, 35.1_

- [x] 33. McpModule (`mcp-module`, req R5 R47)
  - [x] 33.1 Expose `analyze_change_request`
    - Handler returning the same JSON as `get-cr-risks`; manifest entry is added in task 39; markers and update-trace for `mcp-module`
    - _Requirements: 47.2_

- [x] 34. IssuePanel (`issue-panel`, req R35 R43)
  - [x] 34.1 Implement the resolvers
    - Create `src/issue-panel-resolvers.js`: `getPanel` runs or reads the analysis as the viewing user and adds the overlay data URI; `markHandled(riskId, note, evidence)` writes the handled mark with the account id and time
    - _Requirements: 43.4, 43.5, 44.2_
  - [x] 34.2 Implement the UI Kit panel
    - Create `src/issue-panel.jsx`: headline line, `Image` with the data URI, freshness line when the view has approval fields, risk list (pack, tags, focus, status), a Details button per risk opening a dismissable `Modal` with facts and sources as links, checks, files, tests and Mark handled with a note; messages for no pages, invalid model, unknown labels, no match and skipped rules
    - _Requirements: 43.1, 43.2, 43.3, 38.3, 38.4, 39.2_
  - [x] 34.3 Write tests for the panel
    - Resolver tests with stub clients; a render test of the JSX tree for the BIKE-4 fixture; markers and update-trace for `issue-panel`
    - _Requirements: 43.1, 43.2, 43.3_

- [x] 35. Pack settings (`settings-page`, `settings-store`, req R51)
  - [x] 35.1 Rewrite SettingsStore for packs
    - In `src/settings.js`: `PackSettings { projectKey, security (default false), custom: [{ pack, rules, on }] }`; earlier fields stay readable but unused
    - _Requirements: 51.2, 51.3_
  - [x] 35.2 Rewrite the project settings page
    - In `src/settings-page.jsx` and `src/settings-resolvers.js`: core packs shown as always on, a switch for security and each custom pack, custom pack upload validated by RuleEngine with the first invalid field named
    - _Requirements: 51.1, 51.2, 51.4_
  - [x] 35.3 Write tests for pack settings
    - Default off, toggle, invalid custom pack rejected; markers and update-trace for `settings-store` and `settings-page`
    - _Requirements: 51.2, 51.3, 51.4_

- [x] 36. Change flag (`event-intake`, `change-flag`, req R12 R15 R46)
  - [x] 36.1 Record transitions into review
    - In `src/intake.js`: keep only status changes into a status whose name contains "review" (case-insensitive; confirmed by the user) that the app did not cause; write `transition:<issue>`; no queue job
    - _Requirements: 46.1, 12.1_
  - [x] 36.2 Implement the flag
    - Create `src/change-flag.jsx` (issue-view background script) and its resolver: when a recorded transition has no flagged marker and the open-risk count is above zero, show one flag and set the marker; no comment, no blocking
    - _Requirements: 46.1, 46.2, 46.3, 46.4_
  - [ ]* 36.3 Write property test for the flag
    - **Property 58: Flag at most once**
    - **Validates: Requirements 46.2**
  - [x] 36.4 Write unit tests for the flag
    - Zero open risks, already flagged, non-review status; markers and update-trace for `event-intake` and `change-flag`
    - _Requirements: 46.1, 46.3_

- [x] 37. AdvisorAgent (`advisor-agent`, req R2 R18 R47)
  - [x] 37.1 Rewrite the skill and prompt
    - `skills/phase-advice/SKILL.md` and `src/agent-prompt.md`: call `get-cr-risks`, explain touched blocks and each risk with pack, rule, tags, citations and checks; STRIDE only for security risks; advice only; update `test/agent-actions.test.js`; markers and update-trace for `advisor-agent`
    - _Requirements: 47.3, 18.1_

- [ ]* 38. SvgRenderer (`svg-renderer`, req R48)
  - [ ]* 38.1 Implement the clickable Custom UI renderer
    - Custom UI resource drawing blocks from `box` with focusable, clickable groups that open the panel's modal; used only when deployed with the Forge CLI and the model has boxes; markers and update-trace for `svg-renderer`
    - _Requirements: 48.1, 48.2_

- [x] 39. Manifest (after the user approves the scope change)
  - [x] 39.1 Update the manifest
    - Ask the user first. Then add the issue panel, the issue-view background script, the `get-cr-risks` action, the `rovo:mcp` tool `analyze_change_request`, the project settings page, the `app.rovo` field (tag `phaseadv`, description and keywords of at most 50 characters), and the scope `read:page:confluence` (confirm the name in the Forge scope reference); remove `write:jira-work`, the sprint, board, workflow, status and Teamwork Graph scopes, and the manifest entries of deferred blocks (sprint triggers, scheduled triggers, queue consumer), keeping their code as decided in task 21.2; `app.rovo` needs Forge CLI 16 or later, so run `forge lint` and `forge deploy` on the user's computer with the upgraded CLI, where it must report no errors; on this computer run `npm test` and the manifest smoke test only
    - _Requirements: 49.1, 49.2, 47.1, 47.2_
  - [x] 39.2 Update the manifest smoke test
    - `test/manifest.test.js`: the listed scopes only, no write scope, every handler exists
    - _Requirements: 49.1, 49.2_

- [x] 40. Demo acceptance
  - [x] 40.1 Write the BIKE acceptance tests
    - With the bike-share fixtures: BIKE-4 with security off has impact or interfaces risks and no security risk; BIKE-3 has impact and verification risks; BIKE-1 and BIKE-2 with security on add security risks next to core risks
    - _Requirements: 52.1, 52.2, 52.3_
  - [x] 40.2 Update the submission texts
    - Rewrite `submission/demo-script.md` and `submission/devpost.md` for the general CR impact and risk advisor, with security as one example pack and the exchange format as the tool-neutral input
    - _Requirements: 7.3, 18.1_

- [x] 41. Test environment alignment
  - [x] 41.1 Record the follow-up
    - Note in the test environment README that its expected results must move to the BIKE project, the `block:` labels and the pack risks (a change to spec phase-advisor-test-env)
    - _Requirements: 8.1_

- [x] 42. Final checkpoint - Ensure all tests pass
  - Run `npm test` and `forge lint`, call `check_drift`, ask the user if questions arise.

- [x] 43. Replace ArchitectureDiff by AnalysisHistory (`analysis-history`, req R44 R45, design `codegeist-phase-advisor/evidence/analysis`)
  - [x] 43.1 Stable risk ids and the stored analysis
    - In `src/rule-engine.js` and `src/risk-reasoner.js`, build each risk id as `<pack>:<rule>:<cited element ids, sorted>`; in `src/review-state.js`, store `analysis:<issueKey>` = `{ modelPageId, modelPageVersion, approved { commit, at, by }, analysedAt, blocks, risks }` with the recoloured SVG, and key handled marks on the risk id; `ModelReader` returns the latest page version, the approval fields and the page history link; markers and update-trace for `rule-engine`, `risk-reasoner`, `review-state`, `model-reader`
    - _Requirements: 40.9, 44.1, 44.6, 45.1_
  - [x] 43.2 Implement AnalysisHistory
    - Create `src/analysis-history.js`: for a done status category return the stored analysis and SVG unchanged and run no analysis, with "analysed against v<n>, commit <short>" and the links to the page history and, when the model has a commit link, to the commit; otherwise mark each risk new, no longer applies (shown from the stored record) or unchanged by id and add "Architecture updated since last analysis (v<old> -> v<new>)" when the version is newer; build the record to store; wire it into `analyzeChangeRequest` and the panel JSON; markers and update-trace for `analysis-history`
    - _Requirements: 45.2, 45.3, 45.4, 45.5_
  - [x] 43.3 Remove ArchitectureDiff and the outline
    - Delete `src/architecture-diff.js` and `test/architecture-diff.test.js`, remove the `architecture-diff` trace row, remove the outline of changed blocks from `src/diagram-overlay.js` and its test, and show the update notice, the marks and the frozen line in `src/issue-panel.jsx`
    - _Requirements: 42.2, 43.6, 45.6_
  - [x] 43.4 Write tests for AnalysisHistory
    - Unit tests: done issue frozen with later model, newer version marks, same version no notice, handled mark kept; markers and update-trace
    - _Requirements: 45.3, 45.4, 45.5, 45.7_
  - [ ]* 43.5 Write property tests for AnalysisHistory
    - **Property 57: Risk marks partition by id**
    - **Property 61: Done issues are frozen**
    - **Property 62: Handled marks survive**
    - **Validates: Requirements 45.4, 45.5, 45.7, 44.6**

- [x] 44. Insufficient input (`impact-mapper`, `issue-panel`, `review-state`, req R39 R44 R53)
  - [x] 44.1 Return the insufficient-input status
    - In `src/impact-mapper.js`: drop LLM blocks of low confidence, keep blocks the user picked (`confirmed:<issue>`, reason `user`), and return `{ status: 'insufficient', depth: 'Generic', missing, suggestions }` when no block remains; `analyzeChangeRequest` runs no rule then and returns the same status to the panel, `get-cr-risks` and `analyze_change_request`; the change kinds reach `src/rule-engine.js` as facts with source `user`
    - _Requirements: 39.9, 39.10, 53.1, 53.4, 53.5_
  - [x] 44.2 Store and ask
    - In `src/review-state.js` add `confirmed:<issueKey>` = `{ blocks, changeKinds, description, by, at }`; in `src/issue-panel-resolvers.js` add `saveConfirmed`; in `src/issue-panel.jsx` show "Not enough to judge impact", the depth level and what is missing, the checklist of block ids and names from the model, the kinds (behaviour, data, interface, UI) and a short description, and re-run the analysis after saving; update the skill and prompt so the agent says it needs blocks and the kind of change and never guesses
    - _Requirements: 43.7, 44.5, 53.2, 53.3_
  - [x] 44.3 Write tests for insufficient input
    - Unit tests: no block, low-confidence LLM block not mapped, user pick kept on re-analysis, no risk computed without a block, panel form render, MCP result; markers and update-trace
    - _Requirements: 39.9, 53.1, 53.3, 53.4_
  - [ ]* 44.4 Write property test for grounded blocks
    - **Property 63: No block without grounds**
    - **Validates: Requirements 39.9, 53.1, 53.4**

- [x] 45. Attachments (`context-actions`, req R54)
  - [x] 45.1 Read text attachments
    - In `src/context.js`: list the issue's attachments, read `.txt`, `.eml` and `.md` as the viewing user (size limit, untrusted text, read-only) and add their text to the CR text for ImpactMapper; return every other attachment as `notRead`; show the unread attachments in the panel with a request for a short description; check that `read:jira-work` covers the attachment content request and record the result
    - _Requirements: 54.1, 54.2, 54.3, 54.4_
  - [x] 45.2 Write tests for attachments
    - Stub client: text attachment added and quoted, image and PDF listed as not read, oversize text cut, no write call; markers and update-trace for `context-actions`
    - _Requirements: 54.1, 54.2, 54.4_

- [x] 46. Update the manifest tests and the acceptance test
  - [x] 46.1 Adjust the manifest smoke test and BIKE tests
    - Update `test/manifest.test.js` if the attachment read needs a scope change (ask the user before any scope change) and extend `test/bike-acceptance.test.js` with a CR that has no block (insufficient status) and a done issue (frozen)
    - _Requirements: 49.1, 53.1, 45.5_

- [x] 47. Checkpoint - Ensure all tests pass
  - Run `npm test`, call `check_drift`, ask the user if questions arise.

- [ ] 19. Submission readiness
  - [~] 19.1 Deploy and install
    - Run `forge lint`, `forge deploy` and `forge install` for Jira and Confluence on `one-atlas-ibep.atlassian.net`; approve the new scopes and the LLM module; verify the open assumptions (trigger runs as the app, changelog id, set-if-absent, sprint events, consumer timeout) and record the result in `phase-advisor/README.md`
    - _Requirements: 7.1, 7.2, 12.1, 15.1_
  - [~] 19.2 Run the test environment against the deployed app
    - Run the `run-all` command of the phase-advisor test environment (spec phase-advisor-test-env) against the installed site, and save the report next to the submission notes
    - _Requirements: 8.1, 12.1, 14.1, 15.2_
  - [~] 19.3 Write the demo script
    - Create `submission/demo-script.md`: a script of at most 5 minutes covering status change, specialist discussion, depth line, setup flow, the settings opt-out and the Rovo agent
    - _Requirements: 7.3_
  - [~] 19.4 Write the Devpost text
    - Create `submission/devpost.md`: category Specialized Industries, the five judging criteria, the bonus prizes (Rovo, `rovo:mcp`, Teamwork Graph, Marketplace), Forge LLMs used because agents cannot be invoked from functions, the Rovo bonus case, differentiators, comparison using only checked facts, the advice-only sentence, and the Sharing_Link
    - _Requirements: 3.3, 7.2, 7.4, 7.5, 7.6, 7.7, 18.1, 18.2, 18.3, 18.4_
  - [~] 19.5 Prepare the Marketplace submission
    - Create `submission/marketplace.md` with the listing fields, and submit the listing where it is complete
    - _Requirements: 7.4_

- [~] 20. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks 21 to 47 implement Requirements 38 to 54. Task 29 (ArchitectureDiff) is superseded by task 43, which removes its code. They do not change the state of tasks 1 to 20. Task 19 (deploy and submission) and task 20 run after task 47: deployment needs the upgraded Forge CLI on the user's other computer, and the submission texts describe the new direction.
- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Manifest changes (task 39) wait for the user's approval; Jira writes such as adding `block:` labels to BIKE issues are not part of these tasks.
- Test fixtures stay under `phase-advisor/test/fixtures/`; the app ships no demo data.
- Do not edit `requirements.md` or `design.md`; return to them if a change is needed.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "3.1", "6.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.2", "4.1", "5.1", "6.2"] },
    { "id": 3, "tasks": ["2.4", "4.2", "5.2"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["8.1", "8.3"] },
    { "id": 6, "tasks": ["8.2", "9.1"] },
    { "id": 7, "tasks": ["9.2", "10.1"] },
    { "id": 8, "tasks": ["11"] },
    { "id": 9, "tasks": ["12.1", "13.1"] },
    { "id": 10, "tasks": ["12.2", "13.2"] },
    { "id": 11, "tasks": ["12.3", "13.3", "14.1"] },
    { "id": 12, "tasks": ["14.2", "14.4"] },
    { "id": 13, "tasks": ["14.3", "14.5"] },
    { "id": 14, "tasks": ["15"] },
    { "id": 15, "tasks": ["16.1", "16.4"] },
    { "id": 16, "tasks": ["16.2", "16.3"] },
    { "id": 17, "tasks": ["17.1"] },
    { "id": 18, "tasks": ["17.2"] },
    { "id": 19, "tasks": ["18"] },
    { "id": 20, "tasks": ["21.1", "21.2", "22.1"] },
    { "id": 21, "tasks": ["23.1", "24.1"] },
    { "id": 22, "tasks": ["23.2", "23.3", "24.2"] },
    { "id": 23, "tasks": ["23.4", "23.5", "25.1"] },
    { "id": 24, "tasks": ["25.2"] },
    { "id": 25, "tasks": ["25.3", "25.4"] },
    { "id": 26, "tasks": ["26"] },
    { "id": 27, "tasks": ["27.1", "29.1"] },
    { "id": 28, "tasks": ["27.2", "27.3", "29.2", "29.3"] },
    { "id": 29, "tasks": ["27.4", "28.1", "30.1"] },
    { "id": 30, "tasks": ["27.5", "27.6", "28.2", "30.2"] },
    { "id": 31, "tasks": ["31"] },
    { "id": 32, "tasks": ["32.1", "35.1"] },
    { "id": 33, "tasks": ["32.2", "35.2", "36.1"] },
    { "id": 34, "tasks": ["32.3", "33.1", "34.1", "35.3", "36.2"] },
    { "id": 35, "tasks": ["34.2", "36.3", "36.4", "37.1"] },
    { "id": 36, "tasks": ["34.3", "38.1"] },
    { "id": 37, "tasks": ["39.1"] },
    { "id": 38, "tasks": ["39.2", "40.1", "41.1"] },
    { "id": 39, "tasks": ["40.2"] },
    { "id": 40, "tasks": ["42"] },
    { "id": 41, "tasks": ["43.1", "45.1"] },
    { "id": 42, "tasks": ["43.2", "44.1", "45.2"] },
    { "id": 43, "tasks": ["43.3", "43.4", "43.5", "44.2"] },
    { "id": 44, "tasks": ["44.3", "44.4"] },
    { "id": 45, "tasks": ["46.1"] },
    { "id": 46, "tasks": ["47"] },
    { "id": 47, "tasks": ["19.1"] },
    { "id": 48, "tasks": ["19.2"] },
    { "id": 49, "tasks": ["19.3", "19.4"] },
    { "id": 50, "tasks": ["19.5"] },
    { "id": 51, "tasks": ["20"] }
  ]
}
```
