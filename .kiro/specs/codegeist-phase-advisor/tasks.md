# Implementation Plan: codegeist-phase-advisor

## Overview

Extend the existing Forge app in `phase-advisor/` (JavaScript, Node, `node:test`, `fast-check`); do not restart it. Existing files move into architecture blocks: `phase.js` becomes the phase decision of ContextActions, `query.js` and `rank.js` become part of ContextActions, `profile.js` and `depth.js` keep their contracts. Order: pure logic, Evidence actions, automated advice, settings page, agent and manifest, submission.

Rules for every code task (from the approved architecture):

- Read `architecture/codegeist-phase-advisor.md`, its subsystem files and `architecture/platform.md` first. Element ids are the lower-cased, hyphenated mermaid keys (for example `lifecycle-model`, `context-actions`, `event-intake`).
- Wrap each element's code and tests in `@doppel:begin block=<id> req=<R ids> design=<path>` and `@doppel:end block=<id>`, with `@doppel:req <ids> -- <what>` above each function that serves one requirement. Req ids come from the element's row in the architecture attributes table. The design path is `codegeist-phase-advisor`, `codegeist-phase-advisor/evidence`, `codegeist-phase-advisor/auto-advice` or `codegeist-phase-advisor/auto-advice/panel`. One region per block per file.
- After writing an element's files, run `node .kiro/doppel/run.mjs mcp/update-trace.mjs <element-id>` (never hand-write a trace row).
- Property tests use `fast-check`, at least 100 runs, tagged `Feature: codegeist-phase-advisor, Property N: <text>`. Put them in `phase-advisor/test/` next to the unit tests of the same block.
- Property test sub-tasks and unit test sub-tasks marked `*` are optional.

## Tasks

- [ ] 1. Project setup
  - [ ] 1.1 Prepare test tooling and data folder
    - Add `fast-check` as a dev dependency in `phase-advisor/package.json` and a `test` script running `node --test test/`
    - Create `phase-advisor/src/data/` for the JSON data files (lifecycle, style profiles, style weights, specialist definitions)
    - Keep `test/logic.test.js` passing
    - _Requirements: 8.1_

- [ ] 2. Lifecycle model and phase decision
  - [ ] 2.1 Implement LifecycleModel (`lifecycle-model`, design `codegeist-phase-advisor/evidence`)
    - Create `src/data/lifecycle-model.json` (seven phases, entry and exit, actions with evidence, specialists, allowed backward moves, old-name map) and `src/data/style-profiles.json` (the five styles of Requirement 24)
    - Create `src/lifecycle.js` with pure `loadModel(defaults, override, style)`, `mapPhaseName(name)`, and style, strictness and trigger-set lookup; admin values win with `source: admin`; a malformed override is ignored and reported as missing
    - Tag with R1 R19 R21 R22 R24, then run update-trace for `lifecycle-model`
    - _Requirements: 1.7, 19.1, 19.2, 19.4, 19.6, 21.6, 22.1, 22.2, 22.3, 22.4, 24.1, 24.2, 24.3, 24.4, 24.5_
  - [ ]* 2.2 Write property tests for LifecycleModel
    - **Property 33: Old phase names map to the lifecycle phases**
    - **Property 37: The style selects exactly its phases and specialists**
    - **Validates: Requirements 1.7, 19.6, 23.5, 24.1, 24.2, 24.3, 24.4, 24.5**
  - [ ] 2.3 Extend the phase decision (`context-actions`, design `codegeist-phase-advisor/evidence`)
    - Refactor `src/phase.js` `inferPhase` to the seven phases and the fixed order: override, profile map per issue type, name pattern, status category, unknown; add the issue layer and the `source` field
    - Map old names through LifecycleModel; keep existing tests green, update the ones that name old phases
    - Run update-trace for `context-actions`
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6, 1.7, 20.1, 20.2_
  - [ ]* 2.4 Write property tests for the phase decision
    - **Property 1: Phase inference is total and override-respecting**
    - **Property 26: The phase comes from the new status**
    - **Property 28: Phase decision order is respected**
    - **Validates: Requirements 1.1, 1.2, 1.3, 1.5, 1.6, 20.1, 20.2**

- [ ] 3. Depth scorer
  - [ ] 3.1 Extend DepthScorer (`depth-scorer`, design `codegeist-phase-advisor/evidence`)
    - In `src/depth.js` add the optional `topic`, `panelDepth(assessments)`, the cap at Partial with "management style" missing for unknown or low-confidence style (under 0.5) and for ad hoc, the setup prompt while setup is not completed, and `labelRisks` for org-specific or generic origin
    - Run update-trace for `depth-scorer`
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 11.1, 21.7, 23.1, 23.7, 24.5_
  - [ ]* 3.2 Write property tests for DepthScorer
    - **Property 6: Depth is monotonic in evidence**
    - **Property 7: No organization evidence means Generic**
    - **Property 8: Deep requires organization-specific sources**
    - **Property 9: Depth output is complete and honest**
    - **Property 10: Generic risks are never labelled organization-specific**
    - **Property 32: A low-confidence or unknown style never yields Deep**
    - **Property 36: Until setup is done, a low-confidence project shows the prompt and is capped**
    - **Validates: Requirements 2.3, 2.4, 9.1 to 9.7, 21.7, 23.1, 23.7, 24.5**

- [ ] 4. Phase gap checker
  - [ ] 4.1 Implement PhaseGapChecker (`phase-gap-checker`, design `codegeist-phase-advisor/evidence`)
    - Create `src/gaps.js` with deterministic `findGaps(model, phase, found)`: one `GapFinding` per phase action with no matching evidence, naming the action id and absent evidence kinds
    - Run update-trace for `phase-gap-checker`
    - _Requirements: 19.3, 19.5_
  - [ ]* 4.2 Write property test for PhaseGapChecker
    - **Property 29: Every phase-action gap cites a missing action of the current phase**
    - **Validates: Requirements 19.3, 19.5**

- [ ] 5. State checker
  - [ ] 5.1 Implement StateChecker (`state-checker`, design `codegeist-phase-advisor/evidence`)
    - Create `src/state.js` with `checkState(issue, changelog, parent, children, links, model)` for the six checks (category mismatch, resolution on non-done phase, skipped phase, backward move with allowed-arrow severity, parent ahead of children, linked tickets open); every finding has evidence; a check with missing input is skipped and listed as not run
    - Run update-trace for `state-checker`
    - _Requirements: 20.3, 20.4_
  - [ ]* 5.2 Write property test for StateChecker
    - **Property 30: State checks are deterministic and evidenced**
    - **Validates: Requirements 20.3, 20.4**

- [ ] 6. Style scoring
  - [ ] 6.1 Implement style classification (`profile-builder`, design `codegeist-phase-advisor/evidence`)
    - Create `src/data/style-weights.json` and pure `classifyStyle(signals, adminStyle)` in `src/profile.js`: weights, normalise to 0..1, winner, hybrid when top two reach 0.4 within 0.15, ad hoc under 0.3, confidence as gap to runner-up, fixed tie order, deciding signals as evidence, admin style wins with confidence 1
    - Run update-trace for `profile-builder`
    - _Requirements: 21.2, 21.3, 21.5, 21.6_
  - [ ]* 6.2 Write property test for style classification
    - **Property 31: Style classification is deterministic and the admin value wins**
    - **Validates: Requirements 21.2, 21.5**

- [ ] 7. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. Context actions
  - [ ] 8.1 Complete ContextActions (`context-actions`, design `codegeist-phase-advisor/evidence`)
    - Fold `query.js` and `rank.js` into the block (keep their contracts): add `buildTopicJql` and `buildTopicCql` with escaped terms, topic-filtered evidence (a subset of total evidence), changelog, parent, children and link reads for StateChecker, issue facts for PhaseGapChecker, Teamwork Graph fallback with `graphUnavailable`, error formatter without response bodies
    - Keep the existing tests in `test/logic.test.js` passing; run update-trace for `context-actions`
    - _Requirements: 1.1, 2.1, 2.2, 3.1, 3.2, 4.1, 4.2, 4.3, 6.5, 8.3, 13.3, 13.4, 20.3_
  - [ ]* 8.2 Write property tests for ContextActions
    - **Property 2: Ranking is bounded, ordered and evidenced**
    - **Property 3: Knowledge page shaping is bounded and complete**
    - **Property 4: Error messages name the operation and status, never the body**
    - **Property 5: Query sanitization prevents injection**
    - **Property 14: Topic evidence never exceeds total evidence**
    - **Validates: Requirements 2.1, 2.2, 6.5, 8.2, 8.3, 13.3, 13.4**
  - [ ] 8.3 Implement ProfileStore (`profile-store`, design `codegeist-phase-advisor/evidence`)
    - Create `src/profile-store.js` over `@forge/kvs`: admin process profile, `lifecycle:{projectKey}` override, style override, `setup:{projectKey}` `SetupState`; malformed values are ignored and reported as missing
    - Run update-trace for `profile-store`
    - _Requirements: 10.5, 22.1, 22.4, 23.6_

- [ ] 9. Profile builder
  - [ ] 9.1 Complete ProfileBuilder (`profile-builder`, design `codegeist-phase-advisor/evidence`)
    - In `src/profile.js` keep `buildProcessProfile` (deterministic, admin first) and add the style scanner: collect signals from Jira project, board, sprint, workflow, issue type, link type and version endpoints, Confluence process pages and graph relation types; a denied call records the signal as missing and lowers confidence; weekly refresh and `refresh-style` action
    - Add the detected-style answer (`SetupView`: style, confidence, signals, pre-filled phase map, suggested specialists and strictness, `setupRequired`) and report setup state to DepthScorer; the effective style, phase map, specialists and strictness come from a completed `SetupState` first, then the scan
    - Run update-trace for `profile-builder`
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.8, 21.1, 21.2, 21.4, 21.5, 23.1, 23.3, 23.6_
  - [ ]* 9.2 Write property tests for ProfileBuilder
    - **Property 11: Process profile merge is deterministic and admin-first**
    - **Property 34: The admin override wins**
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.8, 21.5, 23.6**

- [ ] 10. MCP module
  - [ ] 10.1 Wire McpModule (`mcp-module`, design `codegeist-phase-advisor/evidence`)
    - In `src/index.js` export read-only handlers for `get-issue-context`, `find-similar-issues`, `search-knowledge`, `get-process-profile` that call ContextActions and ProfileBuilder as the invoking user; no write handler
    - Run update-trace for `mcp-module`
    - _Requirements: 5.1, 5.3, 6.2_

- [ ] 11. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.


- [ ] 12. Automated advice: intake, storage and queue
  - [ ] 12.1 Implement RunLedger and SettingsStore (`run-ledger`, `settings-store`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/ledger.js` (set-if-absent claim of the transition key, run status, checkpoints, fingerprint, comment id per `issueKey | phase`, hourly counters, attempts up to 3) and `src/settings.js` (`ProjectSettings` with defaults, site kill switch, aging thresholds per column)
    - If Forge storage has no conditional write, use a single-writer queue key and note it in the code comment
    - Run update-trace for `run-ledger` and for `settings-store`
    - _Requirements: 15.1, 15.2, 15.4, 15.5, 15.7, 15.8, 15.12, 16.1, 25.3_
  - [ ] 12.2 Implement EventIntake and RunQueue (`event-intake`, `run-queue`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/intake.js`: `shouldAnalyse`, `transitionKey` (with the timestamp fallback), the status-change trigger handler (claim then push one job; on push failure mark `failed`), sprint start and close handlers, the daily scan (`selectScanCandidates` up to `scanBatchLimit`, missed sprint changes, aging jobs keyed `issueId | statusId | agingBucket`), the weekly style refresh handler, and the style trigger set from LifecycleModel
    - The handler makes no model call; the queue job carries the `trigger` field
    - Run update-trace for `event-intake` and for `run-queue`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 15.1, 15.7, 15.9, 15.10, 17.1, 17.2, 17.3, 17.5, 25.1, 25.2, 25.3, 25.4_
  - [ ]* 12.3 Write property tests for intake
    - **Property 12: Only real status changes start an analysis**
    - **Property 21: A transition is analysed once**
    - **Property 25: The scan queues only unclaimed transitions within the batch limit**
    - **Property 38: Sprint and aging triggers are idempotent**
    - **Validates: Requirements 12.1, 12.2, 12.3, 15.1, 15.7, 15.9, 15.10, 17.2, 17.3, 17.5, 25.1, 25.2, 25.3, 25.4**

- [ ] 13. Automated advice: specialist panel
  - [ ] 13.1 Define the five specialists (`safety`, `traceability`, `testing`, `delivery`, `dependencies`, design `codegeist-phase-advisor/auto-advice/panel`)
    - Create one definition JSON and one prompt file each under `src/specialists/` (topic, `promptRef`, `evidenceSpec`, `phases`, `maxFindings` 3); prompts phrase findings as checks, treat issue and page text as data, and never claim compliance
    - Safety runs in every phase except done; traceability and dependencies in requirements to test; testing in implementation to review; delivery in review to done
    - Run update-trace for each of the five ids
    - _Requirements: 3.1, 3.2, 6.6, 9.8, 13.1, 13.2, 18.3, 19.4_
  - [ ] 13.2 Implement SpecialistPanel (`specialist-panel`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/panel.js` and `src/schemas.js`: `selectSpecialists(phase, defs)`, the shared runner (topic evidence and depth, gap and state findings as input data, one Forge LLMs call per specialist, parallel with a 60 s deadline), challenge replies, schema validation of `FindingSet`, `Challenge`, `Reply` and `ConsolidatedReport`, removal of evidence references not in the input (finding becomes generic), failed specialist handling
    - Run update-trace for `specialist-panel`
    - _Requirements: 9.8, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 14.10, 14.13_
  - [ ]* 13.3 Write property tests for the panel
    - **Property 13: Only the specialists configured for the phase run**
    - **Property 20: Messages round-trip and invalid messages are rejected**
    - **Validates: Requirements 13.2, 14.10, 14.13**

- [ ] 14. Automated advice: coordinator and publisher
  - [ ] 14.1 Implement Coordinator (`coordinator`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/coordinator.js`: queue consumer resuming from the stored checkpoint; round 0, deterministic de-duplication and conflict detection, challenges (at most 3 per specialist and 8 in total), one reply round, weights (severity x depth x origin), the five conflict rules, Deep critical safeguard, generic labelling and cap at medium, output cap of 7 with `notShownCount`
    - Run update-trace for `coordinator`
    - _Requirements: 2.6, 13.8, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 14.8, 14.9_
  - [ ] 14.2 Add severity cap and claim guard to Coordinator
    - Add `capSeverity(findings, strictness, layer)` as the last step before ranking (hybrid: strict for epic and requirement layers, moderate below), the deterministic claim-phrase guard, and dropping findings that ask the app to change Jira data; read style and strictness from LifecycleModel; retries up to 3 then `failed`
    - Re-run update-trace for `coordinator`
    - _Requirements: 14.11, 18.3, 24.4, 24.6, 6.4_
  - [ ]* 14.3 Write property tests for Coordinator
    - **Property 15: The discussion terminates within two rounds**
    - **Property 16: De-duplication merges without losing evidence or severity**
    - **Property 17: A Deep critical finding is never dropped or downgraded**
    - **Property 19: Consolidated output is bounded, ordered and deterministic**
    - **Property 35: Severity never exceeds the Strictness**
    - **Validates: Requirements 2.6, 14.1, 14.2, 14.3, 14.6, 14.8, 14.9, 24.4, 24.6**
  - [ ] 14.4 Implement Publisher (`publisher`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/publisher.js` with pure `decidePost(report, ledgerState, settings, now)` (post, update or skip with reason: all-generic, same fingerprint, cooldown, hourly cap, disabled, dry-run), the fixed-template renderer (header, per-specialist depth, collapsed generic section, open conflicts, unavailable specialists, advice-only footer, issue keys and page titles only), and the Jira create or update of one comment per issue and phase as the app, with an assignee mention only for critical findings
    - Expose the latest stored report for an issue (used by `get-panel-report`)
    - Run update-trace for `publisher`
    - _Requirements: 11.2, 14.7, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 16.4, 18.3, 6.3, 6.4_
  - [ ]* 14.5 Write property tests for Publisher
    - **Property 18: Generic findings are labelled, capped and never posted alone**
    - **Property 22: No duplicate posts**
    - **Property 23: Posting stays within limits and switches**
    - **Property 24: Comments cite sources only and respect evidence scope**
    - **Property 27: Comments carry the advisory footer and no compliance claim**
    - **Validates: Requirements 11.1, 11.2, 11.3, 14.7, 15.2, 15.3, 15.4, 15.5, 15.7, 15.8, 16.1, 16.4, 18.3**

- [ ] 15. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 16. Settings page and advisor agent
  - [ ] 16.1 Implement SettingsPage resolvers (`settings-page`, design `codegeist-phase-advisor/auto-advice`)
    - Create `src/settings-resolvers.js`: read and save `ProjectSettings` (switch, mode, `postGeneric`, evidence scope, caps, aging thresholds) to SettingsStore, request the detected style `SetupView` from ProfileBuilder, save `SetupState` as an admin override through ProfileStore; never write to Jira
    - _Requirements: 15.6, 15.14, 23.3, 23.4, 23.6, 25.3_
  - [ ] 16.2 Build the UI Kit settings page
    - Create `src/settings-page.jsx` with the setup flow (detected style, confidence and signals; pick the style; pre-filled phase mapping; specialist toggles with a warning when safety is turned off in a V-model project; strictness; save), shown on first install and while confidence is below 0.5 and setup is incomplete, plus switch, dry-run and aging thresholds
    - Run update-trace for `settings-page`
    - _Requirements: 15.6, 15.14, 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 25.3_
  - [ ]* 16.3 Write unit tests for the resolvers
    - First install returns a pre-filled `SetupView`; saving stores the override and hides the prompt; a malformed save is rejected; no Jira call is made
    - _Requirements: 23.1, 23.3, 23.6, 15.14_
  - [ ] 16.4 Refactor AdvisorAgent (`advisor-agent`, design `codegeist-phase-advisor`)
    - Update `skills/phase-advice/` and the agent prompts: seven phases, depth and origin labels, gap and state findings, no generic check stated as an organization fact, no enforcement or compliance claim, setup prompt shown when present, specialist prompts shared with the unattended run
    - Create `src/agent-actions.js` with the `get-panel-report` action returning the latest consolidated report from Publisher (read-only, as the invoking user)
    - Run update-trace for `advisor-agent`
    - _Requirements: 1.1, 1.4, 3.1, 3.2, 5.1, 9.6, 11.1, 11.2, 18.3, 23.7_

- [ ] 17. Manifest, scopes and wiring
  - [ ] 17.1 Update `manifest.yml` and scopes
    - Declare: `trigger` on `avi:jira:updated:issue` (`ignoreSelf: true`), `trigger` on `avi:jira-software:started:sprint` and `closed:sprint`, `scheduledTrigger` `day` (scan) and `week` (style refresh), queue `consumer` with a raised timeout, `llm` module, `jira:projectSettingsPage`, `rovo:agent` with skill `phase-advice`, `rovo:action`s including `get-panel-report`, and `rovo:mcp` exposing read-only actions only
    - Scopes: `read:jira-work`, `read:confluence-content.summary`, `search:confluence`, `write:jira-work`, `storage:app`, the sprint, board and workflow read scopes, and the Teamwork Graph and LLM scopes; confirm every exact scope name against the Forge scope reference and run `forge lint` before keeping it
    - _Requirements: 5.1, 5.2, 6.1, 7.1, 12.1, 17.1, 21.4, 25.1_
  - [ ]* 17.2 Write manifest smoke tests
    - Check the modules, the `ignoreSelf` filter, two scheduled triggers, the consumer, `rovo:mcp` actions are read-only, and that scopes are limited to the listed set
    - _Requirements: 6.1, 7.1, 5.3_

- [ ] 18. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 19. Submission readiness
  - [ ] 19.1 Deploy and install
    - Run `forge lint`, `forge deploy` and `forge install` for Jira and Confluence on `one-atlas-ibep.atlassian.net`; approve the new scopes and the LLM module; verify the open assumptions (trigger runs as the app, changelog id, set-if-absent, sprint events, consumer timeout) and record the result in `phase-advisor/README.md`
    - _Requirements: 7.1, 7.2, 12.1, 15.1_
  - [ ] 19.2 Run the test environment against the deployed app
    - Run the `run-all` command of the phase-advisor test environment (spec phase-advisor-test-env) against the installed site, and save the report next to the submission notes
    - _Requirements: 8.1, 12.1, 14.1, 15.2_
  - [ ] 19.3 Write the demo script
    - Create `submission/demo-script.md`: a script of at most 5 minutes covering status change, specialist discussion, depth line, setup flow, the settings opt-out and the Rovo agent
    - _Requirements: 7.3_
  - [ ] 19.4 Write the Devpost text
    - Create `submission/devpost.md`: category Specialized Industries, the five judging criteria, the bonus prizes (Rovo, `rovo:mcp`, Teamwork Graph, Marketplace), Forge LLMs used because agents cannot be invoked from functions, the Rovo bonus case, differentiators, comparison using only checked facts, the advice-only sentence, and the Sharing_Link
    - _Requirements: 3.3, 7.2, 7.4, 7.5, 7.6, 7.7, 18.1, 18.2, 18.3, 18.4_
  - [ ] 19.5 Prepare the Marketplace submission
    - Create `submission/marketplace.md` with the listing fields, and submit the listing where it is complete
    - _Requirements: 7.4_

- [ ] 20. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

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
    { "id": 24, "tasks": ["20"] }
  ]
}
```
