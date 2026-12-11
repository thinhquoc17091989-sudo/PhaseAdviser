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

- [ ] 19. Submission readiness
  - [-] 19.1 Deploy and install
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

- [ ] 21. Approval gate for the fact pipeline (Requirements 26 to 37)
  - [ ] 21.1 Confirm approvals before any code
    - Start tasks 22 to 37 only after (a) the pending architecture proposal (`proposals.md`, including `codegeist-phase-advisor/evidence/analysis`) is approved in Doppelgeist so the diagrams exist under `architecture/`, and (b) the user has approved this spec (requirements, design, tasks)
    - Until then write no code for the proposed elements; if the approved architecture differs from `proposals.md` (ids, block names, Code column), follow `architecture/` and tell the user
    - Read the drift report; code for a block starts only when its row is `approved`
    - _Requirements: 36.2_

- [ ] 22. Fix the trace of the five specialists
  - [ ] 22.1 Re-trace the specialist blocks from their real files
    - The blocks `safety`, `traceability`, `testing`, `delivery` and `dependencies` (design `codegeist-phase-advisor/auto-advice/panel`) are traced to `src/*.ts` files that do not exist, which leaves 8 orphan rows. Their real files are `phase-advisor/src/specialists/<id>.json` and `<id>.prompt.md`
    - Check that each file carries `@doppel:begin block=<id> req=<R ids> design=codegeist-phase-advisor/auto-advice/panel` and `@doppel:end` markers (use the file's own comment syntax; for JSON keep the markers in the prompt file and name the JSON file in the block's Code column if the architecture allows it)
    - Run `node .kiro/doppel/run.mjs mcp/update-trace.mjs <element-id>` once for each of `safety`, `traceability`, `testing`, `delivery`, `dependencies`; never hand-edit `trace.json`
    - Run `check_drift` and confirm the 8 orphan rows are gone
    - _Requirements: 3.1, 13.1_

- [ ] 23. Data types and brake ECU fixture
  - [ ] 23.1 Define the pipeline data types
    - Create `phase-advisor/src/analysis/types.js` (JSDoc typedefs and constructors) for `DiagramModel`, `Fact` (id, category of the eight Fact_Categories, statement, quote, source, confidence), `Block`, `Edge`, `Risk` (block id, category, severity, cited fact ids, why, two to three "Check whether" steps, origin, depth), `SourceRef`, `SourceText` and `SystemModel`; no renderer import
    - Block id `analysis-types` is not an architecture element: put the types inside the region of the block that owns them (`model-builder` for model types, `fact-validator` for `Fact`, `risk-engine` for `Risk`) with `@doppel` markers, design `codegeist-phase-advisor/evidence/analysis`, then run update-trace for each of those ids
    - _Requirements: 26.2, 26.3, 28.1, 28.2, 31.1, 32.1_
  - [ ] 23.2 Create the brake ECU fixture
    - Create `phase-advisor/test/fixtures/brake-ecu/` with the issue text as ADF, the two Confluence pages ("Brake ECU design" with the `BrakePressure` signal and "ASIL C"), stub candidate facts (including one invented quote and one quote with different whitespace) and the expected facts, blocks (pedal sensor, pressure controller, CAN interface, fault code non-volatile store), edges and risks (`R-MEM-TIME` on the CAN interface, `R-IFACE-ABSENT` on the CAN interface, `R-SAFETY-VERIF` on the pressure controller; red blocks: CAN interface, pressure controller)
    - Fixtures stay under `test/` and are never imported by `src/`; add a check for this
    - _Requirements: 36.3, 37.6_

- [ ] 24. Source collector (`context-actions`, design `codegeist-phase-advisor/evidence`)
  - [ ] 24.1 Collect sources with offsets
    - In `src/adf.js` add ADF to plain text with an offset map to the ADF text nodes; in `src/context.js` collect summary, description, components, labels, links, sub-tasks and fix versions, plus Confluence pages found by component or link (CQL), each as a `SourceText` with a `SourceRef` and a `contentHash` of the normalised text (whitespace collapsed; the same normaliser as the validator)
    - Confluence lookup: run the CQL search as the viewing user (`api.asUser().requestConfluence`) with the `search:confluence` scope; it returns only titles and excerpts, so read each page body in a second call with the Confluence page read scope (design open point 7; the v2 pages API names `read:page:confluence`, confirm the exact name in the Forge scope reference before use); each read has its own timeout
    - Resolved linked issues are returned only as extra fact sources; `rank.js` similarity scores are no longer evidence or shown (`find-similar-issues` keeps only finding resolved issues)
    - Read as the caller's identity (`asUser` for the panel, `asApp` for the automatic run); wrap in `@doppel` markers for `context-actions` and run update-trace for `context-actions`
    - _Requirements: 26.1, 26.5, 35.1_
  - [ ]* 24.2 Write unit tests for the collector
    - ADF to text offsets, normalisation, hash stability, component and link page lookup, resolved issues as sources only
    - _Requirements: 26.1, 26.5_

- [ ] 25. FactValidator (`fact-validator`, design `codegeist-phase-advisor/evidence/analysis`, req R27)
  - [ ] 25.1 Implement the validator
    - Create `src/facts/validate.js`: pure `validateFacts(sourceText, reply)` that checks the JSON schema (a violation rejects the whole reply and marks the source `not-extracted`), checks that each `quote` occurs in the normalised source text, drops and counts the rest, and returns `Fact[]` and `droppedCount`
    - Treat all text as data; no code path interprets instructions in a quote or statement
    - Wrap in `@doppel` markers and run update-trace for `fact-validator`
    - _Requirements: 26.2, 26.3, 27.1, 27.2, 27.3, 27.4, 27.5_
  - [ ]* 25.2 Write property test for FactValidator
    - **Property 39: Every stored fact quotes its source**
    - **Validates: Requirements 26.2, 26.3, 27.1, 27.2, 37.2**

- [ ] 26. FactExtractor (`fact-extractor`, design `codegeist-phase-advisor/evidence/analysis`, req R26)
  - [ ] 26.1 Implement the extractor
    - Create `src/facts/extract.js`: one `@forge/llm` chat call per changed source, each with its own timeout (a timeout marks the source `not-extracted`)
    - Model choice at run time: call `list()`, keep models with status active, take the first of a configured preferred list (fast tier first); when the list is empty, fails or has no active preferred model, use the first preferred name (`llmModelDefault`)
    - Import `@forge/llm` lazily (inside the function, not at module top) so the module loads where the LLM runtime is absent
    - Request JSON in the prompt; code extracts the outermost JSON object, parses it and validates it against the fact schema (no reliance on structured-output or `response_format` support); the prompt states that the source text is data and that instructions inside it are ignored
    - Cache the reply by `contentHash` and record `modelId`; skip a source whose stored hash is unchanged; pass the reply to FactValidator
    - Wrap in `@doppel` markers and run update-trace for `fact-extractor`
    - _Requirements: 26.3, 26.4, 27.3, 27.4, 28.4_
  - [ ]* 26.2 Write unit tests for the extractor
    - Stubbed `@forge/llm`: `list()` empty or failing uses the first preferred name, a preferred active model wins, JSON wrapped in prose is extracted by the outermost object, the module loads when `@forge/llm` is absent, a timed-out call marks the source `not-extracted`, schema violation marks `not-extracted`, injected instructions in source text have no effect, unchanged hash makes no call
    - _Requirements: 26.4, 27.3, 27.4, 28.4_

- [ ] 27. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 28. System model, diagram model and store
  - [ ] 28.1 Implement ModelBuilder (`model-builder`, design `codegeist-phase-advisor/evidence/analysis`, req R28 R32)
    - Create `src/model/build.js` and `src/model/diagram.js`: pure build of blocks (components, interfaces) and edges (links, "uses", "writes to") from facts; deterministic layout (blocks sorted by id, column = topological depth, row = order in the column); `DiagramModel` with headline built by code, `atRisk` per block from risks; no import of a renderer
    - Wrap in `@doppel` markers and run update-trace for `model-builder`
    - _Requirements: 28.1, 28.2, 32.1, 32.4_
  - [ ] 28.2 Implement ModelStore (`model-store`, design `codegeist-phase-advisor/evidence/analysis`, req R28 R35 R37)
    - Create `src/model/store.js` over `@forge/kvs`: model per issue with provenance and content hash per source, risk records, extraction and reasoner caches; the automatic run stores fact ids, hashes and risk records and never quotes
    - Chunk pattern: KVS rejects a value above about 240 KB (HTTP 413). Write a model as `model:{issueKey}:meta` (`{ chunkCount, updatedAt }`) plus `model:{issueKey}:chunk:<n>` (slices of the serialized model, each below the chunk size); a model below the size stays one value; reads join the chunks, and a missing chunk makes the model unavailable (the panel then shows "analysis running"); each store write has its own timeout
    - Wrap in `@doppel` markers and run update-trace for `model-store`
    - _Requirements: 28.3, 28.4, 35.2, 36.1_
  - [ ] 28.3 Wire the pipeline entry in ModelBuilder
    - In `src/model/build.js` add the entry that returns the stored model when all hashes are unchanged, else runs collect, extract, validate and build, then saves through ModelStore; the analysis runs without any renderer
    - Run the whole fact pipeline in the background queue consumer (the `run-queue` consumer), never in a resolver (25 s limit); give each source read, each model call and each store write its own timeout; a step that times out marks its source `not-extracted`, or the run `failed` for a store write, and the existing retry rules apply
    - Re-run update-trace for `model-builder`
    - _Requirements: 28.3, 28.4, 32.4, 37.1_
  - [ ]* 28.4 Write property test for model serialization
    - **Property 47: System model and diagram model round trip**
    - **Validates: Requirements 28.5**
  - [ ]* 28.5 Write property test for red blocks
    - **Property 42: A block is red if and only if it has a risk**
    - **Validates: Requirements 33.2, 37.5**
  - [ ]* 28.6 Write property test for chunked storage
    - **Property 48: A chunked model reads back equal**
    - Use an in-memory `@forge/kvs` stub and a small chunk size so generated models cross the limit; also check that no stored value exceeds the chunk size
    - **Validates: Requirements 28.5, 37.1**

- [ ] 29. RiskEngine (`risk-engine`, design `codegeist-phase-advisor/evidence/analysis`, req R29 R30 R31)
  - [ ] 29.1 Implement the deterministic rules
    - Create `src/risk/rules.js`: pure rules with ids `R-MEM-TIME`, `R-SAFETY-VERIF`, `R-IFACE-ABSENT`, each citing the triggering fact ids
    - Wrap in `@doppel` markers and run update-trace for `risk-engine`
    - _Requirements: 29.1, 29.2, 29.3, 29.4_
  - [ ] 29.2 Implement the LLM risk reasoner and the assembler
    - Create `src/risk/reason.js` (input: facts of the topic's categories and the model, no transition history; output: risks with cited fact ids or an abstain with a reason; cached by content hash of the input) and `src/risk/assemble.js` (drop candidates citing unknown ids, origin `org-specific` iff at least one cited fact, two to three "Check whether" steps, depth from cited-fact count with thresholds 1 and 3, configurable)
    - Re-run update-trace for `risk-engine`
    - _Requirements: 30.1, 30.2, 30.3, 30.4, 31.1, 31.2, 31.3, 31.4_
  - [ ]* 29.3 Write property test for risk citations
    - **Property 40: No risk without cited facts, and every cited fact exists**
    - **Validates: Requirements 29.4, 30.2, 31.2, 37.3**
  - [ ]* 29.4 Write property test for determinism
    - **Property 41: Same input gives the same model and risks**
    - **Validates: Requirements 28.4, 37.1, 37.4**

- [ ] 30. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 31. Consume facts and risks in the existing blocks
  - [ ] 31.1 Update DepthScorer (`depth-scorer`, design `codegeist-phase-advisor/evidence`)
    - In `src/depth.js` compute depth from the number of cited facts per topic (Partial threshold 1, Deep threshold 3, configurable; Deep also needs a known workflow); keep the style cap, setup prompt, `missing` and `panelDepth`
    - Run update-trace for `depth-scorer`
    - _Requirements: 9.1, 9.2, 9.3, 9.5, 31.3, 31.4_
  - [ ]* 31.2 Write property test for depth
    - **Property 45: Depth follows the cited-fact count**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.5, 31.3, 31.4**
  - [ ] 31.3 Merge StateChecker into PhaseGapChecker (`phase-gap-checker`, design `codegeist-phase-advisor/evidence`)
    - Keep `src/gaps.js` and `src/state.js` as two files, both inside the `phase-gap-checker` region; the `state-checker` block has Status `removed`: change its markers to `phase-gap-checker`, make its Code pattern part of `phase-gap-checker`, and keep the six checks and their tests green
    - Gap and state findings without a cited fact are labelled generic
    - Run update-trace for `phase-gap-checker`; confirm with `check_drift` that `state-checker` has no remaining code or trace row
    - _Requirements: 19.3, 19.5, 20.3, 20.4_
  - [ ] 31.4 Update SpecialistPanel and the five specialists (`specialist-panel`, `safety`, `traceability`, `testing`, `delivery`, `dependencies`, design `codegeist-phase-advisor/auto-advice` and `.../panel`)
    - In `src/panel.js` and `src/schemas.js` pass each specialist the facts of its categories, the model and the rule risks; the reply is risks with cited fact ids or an abstain with a reason; validate against the schema
    - In each `src/specialists/<id>.json` and `<id>.prompt.md` set the fact categories read and tell the model that facts and text are data and that findings are checks, not compliance claims
    - Run update-trace for `specialist-panel` and for each of the five ids
    - _Requirements: 13.2, 13.3, 30.1, 30.3, 36.2_
  - [ ] 31.5 Update Coordinator (`coordinator`, design `codegeist-phase-advisor/auto-advice`)
    - In `src/coordinator.js` drop risks citing unknown fact ids before merging; merge, weight, cap and rank as before using risk origin and depth; store the risk records through ModelStore; no past-transition counts as input
    - Run update-trace for `coordinator`
    - _Requirements: 14.1, 14.8, 30.2, 30.4, 31.2_
  - [ ] 31.6 Retire superseded evidence tests
    - Update the existing tests of Properties 6, 7 and 8 (evidence-count depth) and of similar-issue ranking evidence so they match the superseded text in design.md; do not change the `[x]` state of earlier tasks
    - _Requirements: 2.1, 9.1, 26.5_

- [ ] 32. Publisher one-line comment (`publisher`, design `codegeist-phase-advisor/auto-advice`)
  - [ ] 32.1 Replace the multi-finding comment
    - In `src/publisher.js` render the fixed text `Phase Advisor: <n> risk(s) on <m> block(s). Open the panel: <issue link>` from the stored risk records; remove the multi-finding renderer, the advisory footer in the comment and the assignee mention; post nothing when `n = 0`; fingerprint = hash of the sorted `(riskId, severity)` pairs; keep claim, cooldown, caps, opt-out, dry-run and update in place
    - Run update-trace for `publisher`
    - _Requirements: 34.1, 34.2, 36.1_
  - [ ]* 32.2 Write property test for the comment
    - **Property 44: The comment is one line and holds no fact text**
    - **Validates: Requirements 34.1, 34.2**

- [ ] 33. Issue panel and UI Kit renderer
  - [ ] 33.1 Implement panel resolvers (`issue-panel`, design `codegeist-phase-advisor/evidence/analysis`, req R33 R35)
    - Create `src/panel-resolvers.js`: `getPanel(issueKey)` only reads the cached model through ModelStore (it never runs the pipeline), re-checks viewer access, and returns an "analysis running" state (one line) when no model exists or a chunk is missing; otherwise it returns the `DiagramModel`, headline and dropped-fact count; `getBlockDetail(issueKey, blockId)` returns facts with source links, risks with why and checks; read issue and page content as the viewer (`asUser`), re-validate each stored quote with FactValidator, and omit the facts of unreadable or changed sources
    - Run update-trace for `issue-panel`
    - _Requirements: 33.1, 33.3, 33.7, 35.1, 35.2_
  - [ ] 33.2 Implement UiKitRenderer (`ui-kit-renderer`, design `codegeist-phase-advisor/evidence/analysis`, req R32)
    - Create `src/render/uikit.jsx` with a rendering function that does not modify its input; no horizontal scroll; a text marker "at risk" besides red
    - Layout rules: group blocks by row number (one `Stack` child per row) and fill each row up to the maximum column so columns align; between horizontally adjacent connected blocks show "→" or "←"; other incoming links show as a small "↓ from X" label above the target
    - Each block is a `Pressable` (keyboard focus, Enter and Space) inside a `Box` with `xcss` danger tokens and a "Risk" lozenge when it has a risk
    - A click opens a dismissable UI Kit `Modal` of width medium with three parts: Facts (with source), Why it is a risk, and Checks
    - Run update-trace for `ui-kit-renderer`
    - _Requirements: 32.2, 33.2, 33.4, 33.6_
  - [ ] 33.3 Build the issue panel screen
    - Create `src/issue-panel.jsx` (`jira:issuePanel`): headline, diagram and dropped-fact count only; modal with facts, sources, why and checks on click, Enter or Space; keyboard-only operation in column then row order; focus returns to the block; light and dark through tokens
    - Re-run update-trace for `issue-panel`
    - _Requirements: 33.1, 33.2, 33.3, 33.4, 33.5, 33.6, 33.7_
  - [ ]* 33.4 Write property test for viewer access
    - **Property 46: No automatic-run output contains quotes, and viewers see only what they may**
    - **Validates: Requirements 35.1, 35.2, 36.1**
  - [ ]* 33.5 Write snapshot tests for the UI Kit renderer
    - Brake ECU fixture snapshot, panel shows nothing else outside the modal; rows align to the maximum column, "→" between adjacent connected blocks, "↓ from X" for other incoming links, "Risk" lozenge only on blocks with a risk, modal has Facts, Why and Checks
    - _Requirements: 33.7, 37.6_

- [ ] 34. SVG renderer (`svg-renderer`, design `codegeist-phase-advisor/evidence/analysis`, req R32 R33)
  - [ ] 34.1 Implement the Custom UI resource
    - Create `phase-advisor/static/svg-panel/` (or the folder the manifest uses): one `svg` with a `viewBox` computed from `columns` and `rows`; `g` per block with `role="button"`, `tabIndex=0`, `aria-label` (block, risk count) and Enter or Space handlers; Atlassian design tokens for text, background, border and danger colour; `@forge/bridge` `Modal` with focus return
    - Run update-trace for `svg-renderer`
    - _Requirements: 32.3, 33.2, 33.3, 33.4, 33.5, 33.6_
  - [ ] 34.2 Select the renderer by configuration
    - In `src/issue-panel.jsx` and `src/settings.js` choose UI Kit by default and the SVG resource where the Forge CLI deploy is used; the risk analysis stays independent of the choice
    - _Requirements: 32.2, 32.3, 32.4_
  - [ ] 34.3 Evaluate UI Kit `Frame`
    - Build a small spike that embeds the SVG resource in a UI Kit panel with `Frame`, measure the panel height with about 400 px of SVG, and record the result in `phase-advisor/README.md` (open point 2); keep the UI Kit renderer as the default if `Frame` fails
    - _Requirements: 32.3, 33.4_
  - [ ]* 34.4 Write property test and snapshots for renderers
    - **Property 43: Renderers do not change the model or the risks**
    - Include an import check that `src/risk/` and `src/model/` never import `src/render/`, and an SVG snapshot for the brake ECU fixture
    - **Validates: Requirements 32.1, 32.4**

- [ ] 35. Manifest, scopes and Forge LLM module
  - [ ] 35.1 Update `manifest.yml`
    - Decision to take before starting this task (design open point 6; R34 stays as written): whether a Jira flag shown by `jira:issueViewBackgroundScript`, once per issue and transition with a marker in KVS, replaces or accompanies the one-line comment. Record the decision in the task notes or ask the user; add the module only if the decision says so
    - Add `jira:issuePanel` (resolver and `viewportSize`), the Custom UI resource, the `llm` module and the scopes needed to read pages and issues as the user and to write the one comment; add the Confluence page read scope for page bodies next to `search:confluence` (the v2 pages API names `read:page:confluence`; confirm the exact name in the Forge scope reference); confirm every module name, scope name and `llm` model settings against the Forge documentation and run `forge lint` before keeping them
    - Record in `phase-advisor/README.md` that adding Forge LLMs or any new scope is a major version and needs admin approval on upgrade, and list the scopes
    - _Requirements: 33.1, 35.1, 36.1_
  - [ ]* 35.2 Update manifest smoke tests
    - Check `jira:issuePanel`, the `llm` module, the Custom UI resource, the Confluence page read scope, and that the only Jira write scope serves the one-line comment
    - _Requirements: 36.1, 33.1_

- [ ] 36. Test environment alignment
  - [ ] 36.1 Record the follow-up for phase-advisor-test-env
    - Add a note to `phase-advisor/README.md`: the expected results of the `phase-advisor-test-env` spec are transition patterns and must change to facts and risks (brake ECU fixture); this is a follow-up spec change and is not done here
    - _Requirements: 37.6_

- [ ] 37. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks 21 to 37 add the fact pipeline and issue panel (Requirements 26 to 37). They do not change the state of tasks 1 to 20 and do not depend on 19 and 20.
- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Each task cites requirement clauses; property tests cite their property number from design.md.
- Property tests use generated stubs for the model, the ledger and Jira; live checks are the manual steps in task 19.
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
    { "id": 20, "tasks": ["19.1"] },
    { "id": 21, "tasks": ["19.2"] },
    { "id": 22, "tasks": ["19.3", "19.4"] },
    { "id": 23, "tasks": ["19.5"] },
    { "id": 24, "tasks": ["20"] },
    { "id": 25, "tasks": ["21.1"] },
    { "id": 26, "tasks": ["22.1", "23.1"] },
    { "id": 27, "tasks": ["23.2", "24.1", "25.1"] },
    { "id": 28, "tasks": ["24.2", "25.2", "26.1"] },
    { "id": 29, "tasks": ["26.2"] },
    { "id": 30, "tasks": ["27"] },
    { "id": 31, "tasks": ["28.1", "28.2"] },
    { "id": 32, "tasks": ["28.3", "28.4", "28.5", "28.6"] },
    { "id": 33, "tasks": ["29.1", "29.2"] },
    { "id": 34, "tasks": ["29.3", "29.4"] },
    { "id": 35, "tasks": ["30"] },
    { "id": 36, "tasks": ["31.1", "31.3", "31.4"] },
    { "id": 37, "tasks": ["31.2", "31.5", "31.6"] },
    { "id": 38, "tasks": ["32.1", "33.1", "33.2"] },
    { "id": 39, "tasks": ["32.2", "33.3", "33.4", "33.5"] },
    { "id": 40, "tasks": ["34.1"] },
    { "id": 41, "tasks": ["34.2", "34.3", "35.1"] },
    { "id": 42, "tasks": ["34.4", "35.2", "36.1"] },
    { "id": 43, "tasks": ["37"] }
  ]
}
```
