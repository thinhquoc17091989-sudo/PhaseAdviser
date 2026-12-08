# Implementation Plan: Phase Advisor Test Environment

## Overview

The tool is a Node.js 22 command-line program in JavaScript modules, tested with `node:test` and `fast-check` (box `seedtool` in `architecture/platform.md`). Every read and write goes through `twg.exe` with the OAuth session from `twg login`: there is no REST client, no API token and no environment variable. Files go in `bin/`, `src/<element-id>.js` and `test/<element-id>.test.js`; the element id is the mermaid key lower-cased and hyphenated (`TwgAdapter` becomes `twg-adapter`). Tasks follow the data flow: scaffold, adapter, guard and preflight, scenarios, planner, ledger, seeders, reset, expected results, verification, run control, documentation, agent run.

Conventions for every task that writes code for an element:

- **Markers.** Wrap the code in `// @doppel:begin block=<element-id> req=<R ids> design=<diagram path>` and `// @doppel:end block=<element-id>`, one region per block per file. R ids come from the element's row in the architecture attributes table. Put `// @doppel:req <id> -- <what it does>` above each function that serves one requirement. Mark test files the same way, with `@doppel:req` above each test. Design paths: `phase-advisor-test-env/run-control`, `phase-advisor-test-env/seeding`, `phase-advisor-test-env/verification`. `twg-adapter` is drawn in the overview, so its design path is `phase-advisor-test-env`.
- **Trace.** After writing an element's files, run `node .kiro/doppel/run.mjs mcp/update-trace.mjs <element-id>` (from `.kiro/hooks/on-architecture-change.json`). Never write a hash into `trace.json` by hand.
- **twg flags.** Confirm exact commands and flags with `twg help describe` (and `twg <command> --help`) before coding each call; do not guess them.
- **No scenario data in code.** All issue, page, people and link data comes from `test-env/scenarios/`.
- **Externals.** Atlassian Cloud (`JiraApi`), `ConfluenceApi`, `TeamworkGraph` and `PhaseAdvisor` get no file. Code that reaches them goes through `twg-adapter` (the panel report read in `report-comparer` is the one other call).

## Tasks

- [ ] 1. Scaffold the project
  - Create `package.json` (Node 22, `"type": "module"`, script `test` = `node --test test/`), add `fast-check` as a dev dependency, a stub `bin/pa-test-env.js`, `.gitignore` entries for the ledger and `test-env/results/*` (keep the latest sample).
  - Create `test/support/fake-twg-adapter.js`: an in-memory site behind the same interface as `twg-adapter`. It records every command with its flags, supports create, search by marker, link, transition, delete and doctor, and can be told to fail. It is a test helper, not an element, so no markers and no trace entry.
  - _Requirements: 5.1, 5.7, 7.1_

- [ ] 2. TWG CLI adapter (`twg-adapter`)
  - [ ] 2.1 Implement `src/twg-adapter.js`
    - Markers: block `twg-adapter`, req `R105,R109,R111`, design `phase-advisor-test-env`.
    - Spawn `twg.exe` with `TWG_AGENT_DEFAULTS=1`, always add `--site` from the allowlisted config, request JSON, parse it. A non-zero exit or unparsable output becomes an error with operation name and exit status only (no body). Retry rate-limit failures up to three times. In dry-run accept read commands only and reject writes before spawning. Read no token and log no output.
    - Run the update-trace script for `twg-adapter`.
    - _Requirements: 5.4, 5.7, 5.8, 9.11, 9.15, 9.16, 11.1, 11.7_
  - [ ]* 2.2 Write property tests for the adapter
    - `test/twg-adapter.test.js` with a stubbed process.
    - **Property 11: Failures report the operation and status only**
    - **Validates: Requirements 5.4, 5.8**
    - **Property 20: Every twg call carries `--site` from the allowlist**
    - **Validates: Requirements 9.11, 11.1**
  - [ ]* 2.3 Write unit tests for spawn arguments, environment and dry-run
    - Child environment, JSON parsing, error mapping, write rejected in dry-run.
    - _Requirements: 5.7, 9.15_

- [ ] 3. Config guard and preflight (`config-guard`)
  - [ ] 3.1 Implement config loading and the allowlist guard in `src/config-guard.js`
    - Markers: block `config-guard`, req `R105,R107,R109,R111`, design `phase-advisor-test-env/run-control`.
    - Load the single config file (site URL, allowlist, project keys, domain space keys, `twgProfile`, wait and poll times, results dir, report source; no secret). Reject a missing field before any request. Refuse an empty or missing allowlist and a site not on it, naming the URL; return write permission or a refusal. Allowlist for the demo: `https://one-atlas-ibep.atlassian.net`.
    - Run the update-trace script for `config-guard`.
    - _Requirements: 5.5, 5.6, 7.4, 9.2, 11.1_
  - [ ] 3.2 Add preflight and fallback selection to `src/config-guard.js`
    - Through `twg-adapter` read commands: `twg doctor -o json` with `connectivity.ok` (else message "run `twg login`"), site allowlisted, keys PAS, PAK, PAV, PAH, PAA free or carrying the `PA-TEST` marker (any other existing project stops the run and names the key), dummy accounts present, admin setup detection (issue types Requirement, Safety Goal, Test Case, Change Request; link types "is tested by", "implements", "derived from", "depends on"; the gated V-model workflow). For each missing element select the closest fallback type. List every failed check; return fallbacks as limitations.
    - Run the update-trace script for `config-guard`.
    - _Requirements: 9.2, 11.2, 11.3, 11.4, 11.5, 11.6_
  - [ ]* 3.3 Write property test for the guard
    - `test/config-guard.test.js`.
    - **Property 5: Guard refuses unknown sites before any write**
    - **Validates: Requirements 5.5, 5.6**
  - [ ]* 3.4 Write property tests for preflight
    - **Property 22: Missing admin setup selects a fallback and is reported**
    - **Validates: Requirements 11.5, 11.6**
    - **Property 21: No write touches an object without the seed marker** (pre-existing unmarked project key stops the run)
    - **Validates: Requirements 11.3, 11.4**
  - [ ]* 3.5 Write unit tests for preflight messages
    - Expired session says to run `twg login`; every failed check is listed; refusal maps to exit 2.
    - _Requirements: 9.2, 11.2_

- [ ] 4. Scenario files (`scenario-files`)
  - [ ] 4.1 Create the loader, schema validator and `shared.json`
    - `src/scenario-files.js`, markers: block `scenario-files`, req `R101,R102,R103,R108,R109,R110`, design `phase-advisor-test-env/run-control`. A missing or invalid JSON file stops the run before any write and names the file. JSON files cannot hold markers, so name the data files in a comment in the loader.
    - `test-env/scenarios/shared.json`: Process_Space pages (definition of done, review gate checklist, ISO 26262, ASPICE, two design decision pages) and dummy people with `@example.com` addresses; every page says it is dummy data.
    - Run the update-trace script for `scenario-files`.
    - _Requirements: 3.1, 3.4, 8.1, 10.9, 10.10, 10.11_
  - [ ] 4.2 Create the Scrum and Kanban scenario files
    - `scrum-mobile-banking.json` (PAS: closed, active and future sprint, story points) and `kanban-web-shop.json` (PAK: WIP limit, no sprints). Each has product domain, domain-space pages linking only to own-project issues, issues in all seven phases with layer, parent and child pair and at least two versions, components, people, planted problems of the catalogue, expected style and depth.
    - Run the update-trace script for `scenario-files`.
    - _Requirements: 1.2, 1.3, 2.1, 2.2, 2.5, 2.6, 3.3, 10.2 to 10.6, 10.8_
  - [ ] 4.3 Create the V-model, Hybrid and Ad hoc scenario files
    - `vmodel-brake-ecu.json` (PAV: requirement, safety goal, test case and change request types; "is tested by", "implements", "derived from"; gated workflow; design pages in PAVD), `hybrid-infotainment.json` (PAH: gates, Scrum board, cross-domain `depends on` link to a PAV interface issue), `adhoc-marketing-site.json` (PAA: at most four statuses, no board, at most one link, no process pages in its domain space). Same content rules as 4.2.
    - Run the update-trace script for `scenario-files`.
    - _Requirements: 1.4, 1.5, 1.6, 2.1, 2.2, 3.3, 10.2 to 10.8_
  - [ ]* 4.4 Write property tests for the scenario data
    - `test/scenario-files.test.js`.
    - **Property 10: Planted-problem cases are schema-valid**
    - **Validates: Requirements 1.2, 1.3, 1.6, 2.1**
    - **Property 12: Seed data uses only reserved addresses**
    - **Validates: Requirements 8.1**
    - **Property 18: Domain pages link only to their own project, and Ad hoc has no process pages**
    - **Validates: Requirements 10.5, 10.6, 3.3**
    - **Property 19: Invalid scenario files stop the run before any write**
    - **Validates: Requirements 10.10**

- [ ] 5. Seed planner (`scenario-planner`)
  - [ ] 5.1 Implement `src/scenario-planner.js`
    - Markers: block `scenario-planner`, req `R101,R102,R103,R105,R110`, design `phase-advisor-test-env/run-control`.
    - Build the desired state from the scenario files only and, with the ledger counts, the change list shown in dry-run.
    - Run the update-trace script for `scenario-planner`.
    - _Requirements: 5.7, 10.9, 10.11_
  - [ ]* 5.2 Write property tests for the planner
    - **Property 6: Dry-run sends no write**
    - **Validates: Requirements 5.7**
    - **Property 7: Each planted problem has an expected result**
    - **Validates: Requirements 2.2, 6.1**

- [ ] 6. Marker and state ledger (`ledger`)
  - [ ] 6.1 Implement `src/ledger.js`
    - Markers: block `ledger`, req `R105`, design `phase-advisor-test-env/seeding`.
    - JSON file outside the repository: marker `PA-TEST`, site URL, ids per object kind, completed steps, limitations, fallbacks. Write an entry after each successful create. Lookup, record, list marked ids, clear.
    - Run the update-trace script for `ledger`.
    - _Requirements: 5.1, 5.2, 5.8_
  - [ ]* 6.2 Write unit tests for the ledger
    - Entry after each create; clear empties; lookup after reload.
    - _Requirements: 5.1, 5.8_

- [ ] 7. Seeders (through `twg-adapter`)
  - [ ] 7.1 Implement `src/jira-seeder.js`
    - Markers: block `jira-seeder`, req `R101,R102,R105,R108,R110,R111`, design `phase-advisor-test-env/seeding`.
    - Create the five projects (`jira space create`; company-managed for Scrum, V-model, Hybrid; team-managed only for Kanban and Ad hoc), boards, sprints, versions and issues (`workitem create-bulk`) with the `PA-TEST` label and domain titles, components and versions. Use the fallback issue types from preflight. Ask the ledger, then search by marker and adopt a match. Stop naming capability and project when the site rejects one.
    - Run the update-trace script for `jira-seeder`.
    - _Requirements: 1.1 to 1.7, 2.1, 2.5, 2.6, 5.1, 5.2, 10.3_
  - [ ] 7.2 Implement `src/confluence-seeder.js`
    - Markers: block `confluence-seeder`, req `R103,R105,R108,R110,R111`, design `phase-advisor-test-env/seeding`.
    - Create the shared process space and one domain space per domain (`confluence space create`) and their pages (`confluence content create`), each with the `PA-TEST` title prefix and a dummy-data statement; no process pages in the Ad hoc domain space.
    - Run the update-trace script for `confluence-seeder`.
    - _Requirements: 3.1, 3.3, 3.4, 5.1, 5.2, 10.4_
  - [ ] 7.3 Implement `src/link-seeder.js`
    - Markers: block `link-seeder`, req `R103,R104,R105,R110,R111`, design `phase-advisor-test-env/seeding`.
    - Create issue links (`workitem link workitem`, fallback link types where needed), parent links, page-to-issue links (domain pages only to own-project issues), page properties, and the cross-domain `depends on` link from the infotainment issue to the brake ECU interface issue. Leave the Ad hoc project and the generic-only case unlinked. Record links in the ledger.
    - Run the update-trace script for `link-seeder`.
    - _Requirements: 3.2, 3.3, 4.1, 4.4, 4.5, 10.5, 10.6_
  - [ ]* 7.4 Write unit tests against the fake adapter
    - Each style project setup, the capability-missing message, five domain spaces plus the process space, cross-domain link with both keys, page links stay in their project, a second run creates zero objects.
    - _Requirements: 1.1 to 1.7, 3.3, 5.1, 10.4 to 10.6_

- [ ] 8. Transition driver (`transition-driver`)
  - [ ] 8.1 Implement `src/transition-driver.js`
    - Markers: block `transition-driver`, req `R102,R109,R111`, design `phase-advisor-test-env/seeding`.
    - With `workitem transition` drive backward move, skipped phase, parent ahead, resolution before done; on a trigger request perform the scenario-trigger transitions. Record values that cannot be back-dated as limitations. Record done transitions in the ledger.
    - Run the update-trace script for `transition-driver`.
    - _Requirements: 2.3, 2.4, 9.1_
  - [ ]* 8.2 Write unit tests against the fake adapter
    - Changelog shows the status items; limitations recorded for aging and carry-over.
    - _Requirements: 2.3, 2.4_

- [ ] 9. Reset tool (`reset-tool`)
  - [ ] 9.1 Implement `src/reset-tool.js`
    - Markers: block `reset-tool`, req `R105,R111`, design `phase-advisor-test-env/seeding`.
    - Take ids from the ledger, add marker search results through `twg-adapter` (label and title prefix), delete only those with `workitem delete` and the space delete command, projects and spaces last, then clear the ledger. A failed reset can be repeated. Support `--recreate`.
    - Run the update-trace script for `reset-tool`.
    - _Requirements: 5.3_
  - [ ]* 9.2 Write property test for reset
    - **Property 3: Reset removes only marked objects**
    - **Validates: Requirements 5.3**

- [ ] 10. Seed runner and expected results
  - [ ] 10.1 Implement `src/seed-runner.js`
    - Markers: block `seed-runner`, req `R101,R102,R105,R111`, design `phase-advisor-test-env/seeding`.
    - Order the steps (projects, issues, pages, links, transitions), skip ledger entries, pass fallback types to the seeders, stop naming capability and project, write nothing in dry-run, delete nothing unless a reset request arrives. Return run result and created counts; hand keys, planted problems and limitations to `expected-results`.
    - Run the update-trace script for `seed-runner`.
    - _Requirements: 1.7, 5.1, 5.7, 5.8, 9.12, 9.13_
  - [ ] 10.2 Implement `src/expected-results.js`
    - Markers: block `expected-results`, req `R102,R106,R111`, design `phase-advisor-test-env/verification`.
    - Read and write `test-env/expected-results.json` as `{ styles[], problems[], limitations[], crossDomainLinks[] }` with the fallbacks in use.
    - Run the update-trace script for `expected-results`.
    - _Requirements: 2.2, 6.1, 6.2, 10.6_
  - [ ]* 10.3 Write property tests for seeding
    - `test/seed-runner.test.js` with the fake adapter.
    - **Property 1: Seed is idempotent**
    - **Validates: Requirements 5.1**
    - **Property 2: Every created object carries the marker**
    - **Validates: Requirements 5.2**
    - **Property 4: Seed then reset restores the site**
    - **Validates: Requirements 5.3**
  - [ ]* 10.4 Write property test for the expected-results round trip
    - **Property 8: Expected-results round trip**
    - **Validates: Requirements 6.2**

- [ ] 11. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 12. Verification parts
  - [ ] 12.1 Implement `src/object-checker.js`
    - Markers: block `object-checker`, req `R106,R110,R111`, design `phase-advisor-test-env/verification`.
    - Through `twg` read commands check that every expected project, issue, status item, page, domain space and link (including the cross-domain link) exists and carries the marker. Name every missing object.
    - Run the update-trace script for `object-checker`.
    - _Requirements: 6.3, 10.7_
  - [ ] 12.2 Implement `src/graph-checker.js`
    - Markers: block `graph-checker`, req `R104,R107,R110,R111`, design `phase-advisor-test-env/verification`.
    - Query Teamwork Graph relations through `twg` (read only), retry until `graphWaitSeconds`; report visible, not visible (type and both ids) or skipped without graph access. Include the cross-domain link.
    - Run the update-trace script for `graph-checker`.
    - _Requirements: 4.2, 4.3, 7.3, 10.7_
  - [ ] 12.3 Implement `src/report-comparer.js`
    - Markers: block `report-comparer`, req `R106`, design `phase-advisor-test-env/verification`.
    - Read the panel report through the `get-panel-report` action when reachable, else a stored dry-run report; compare findings, style and depth with the expected results; point to the manual checklist when none can be read.
    - Run the update-trace script for `report-comparer`.
    - _Requirements: 6.4, 6.5_
  - [ ] 12.4 Implement `src/output-poller.js`
    - Markers: block `output-poller`, req `R109,R111`, design `phase-advisor-test-env/verification`.
    - Poll advisory comments (twg comment reads) and the panel report per scenario until found or `pollTimeoutSeconds`; a scenario without output fails with "no output within timeout" and the others continue. Injectable clock.
    - Run the update-trace script for `output-poller`.
    - _Requirements: 9.3, 9.4_
  - [ ] 12.5 Implement `src/verify-runner.js`
    - Markers: block `verify-runner`, req `R104,R106,R109`, design `phase-advisor-test-env/verification`.
    - Read expected results, run poller and the three checks, collect every result without stopping at the first failure, return verify report, per-scenario poll results and exit status (non-zero on any failed required check; skipped graph checks are not required).
    - Run the update-trace script for `verify-runner`.
    - _Requirements: 6.3, 6.6, 9.10_
  - [ ]* 12.6 Write property test for verify
    - **Property 9: Verify reports every missing object and fails**
    - **Validates: Requirements 6.3, 6.6**
  - [ ]* 12.7 Write unit tests for the checkers and poller
    - Graph visible after retry, not visible, skipped; report match, mismatch, none available; poller found, one timeout while others pass (fake clock); aggregation gives 0 only when all required checks pass.
    - _Requirements: 4.3, 6.4, 6.5, 6.6, 7.3, 9.3, 9.4_

- [ ] 13. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 14. Run log (`run-log`)
  - [ ] 14.1 Implement `src/run-log.js`
    - Markers: block `run-log`, req `R109`, design `phase-advisor-test-env/run-control`.
    - Create the run id (UTC timestamp plus short suffix); write one line per step (timestamp, step, outcome) to `test-env/results/<run-id>/run.log`; the console uses the same writer. No credential is read, so none is logged.
    - Run the update-trace script for `run-log`.
    - _Requirements: 9.5, 9.16_
  - [ ]* 14.2 Write property test for credentials
    - **Property 13: No credential is read, written or logged**
    - **Validates: Requirements 5.4, 9.15, 9.16**

- [ ] 15. Report writer and results folder (`report-writer`, `results-store`)
  - [ ] 15.1 Implement `src/report-writer.js` and `src/results-store.js`
    - Markers: block `report-writer` (req `R109,R111`) and block `results-store` (req `R109`), design `phase-advisor-test-env/run-control`, one region per file.
    - Write `report.md` and `report.json` to `test-env/results/<run-id>/` and copy to `latest.md` and `latest.json`; earlier runs stay under their run id. Summary counts passed, failed, skipped in total and per style project; one entry per planted problem (linked key, expected and actual finding, style, phase, depth, result, reason); fallback types listed as limitations.
    - Run the update-trace script for `report-writer` and `results-store`.
    - _Requirements: 9.6 to 9.9_
  - [ ]* 15.2 Write tests for the report
    - **Property 16: One report entry per planted problem**
    - **Validates: Requirements 9.7, 9.8**
    - Unit test: a second run keeps the first run's folder and replaces `latest`. _Requirements: 9.9_

- [ ] 16. Command line (`cli`)
  - [ ] 16.1 Implement `bin/pa-test-env.js` and `src/cli.js`
    - Markers: block `cli`, req `R105,R106,R109`, design `phase-advisor-test-env/run-control`. The `bin` file only calls `src/cli.js`.
    - Parse `seed`, `reset` (`--recreate`), `verify`, `run-all` (`--reset`), `--dry-run`, `--config`, `--style`. Call the guard before any write, the planner for the plan, Seeding for seed and reset, Verification for verify. Print summary and latest report path. Exit codes: 0 pass, 1 check failed, 2 configuration, preflight or safety refusal, 3 request failure.
    - Run the update-trace script for `cli`.
    - _Requirements: 5.5, 5.7, 6.6, 9.10_
  - [ ]* 16.2 Write unit tests for parsing and exit codes
    - Each command, unknown command, refusal gives 2, request failure gives 3.
    - _Requirements: 9.10_

- [ ] 17. Run-all orchestrator (`run-orchestrator`)
  - [ ] 17.1 Implement `src/run-orchestrator.js`
    - Markers: block `run-orchestrator`, req `R109`, design `phase-advisor-test-env/run-control`.
    - Fixed order without prompts: preflight (stop before any write, list every failed check), seed (reset first only with `--reset`, otherwise delete nothing), trigger, poll, verify, report. One run-log entry per step. A poll timeout fails only its scenario. Exit 0 only when every required check passed.
    - Run the update-trace script for `run-orchestrator`.
    - _Requirements: 9.1 to 9.4, 9.10 to 9.14_
  - [ ] 17.2 Wire `cli` to `run-orchestrator`
    - Call the orchestrator for `run-all` in `src/cli.js`; run the update-trace script for `cli` again.
    - _Requirements: 9.1_
  - [ ]* 17.3 Write property tests for run-all
    - `test/run-orchestrator.test.js` with the fake adapter.
    - **Property 14: Exit status is zero exactly when all required checks pass**
    - **Validates: Requirements 9.2, 9.4, 9.10**
    - **Property 15: No delete without `--reset`**
    - **Validates: Requirements 9.12, 9.13**
    - **Property 17: Run-all is idempotent on an unchanged site**
    - **Validates: Requirements 9.14**
  - [ ]* 17.4 Write unit tests for step order
    - Order is preflight, seed, trigger, poll, verify, report; timeout message is "no output within timeout".
    - _Requirements: 9.1, 9.4_

- [ ] 18. Documentation
  - [ ] 18.1 Write `test-env/README.md`
    - Run `twg login` once (no token, no environment variable); install `twg` 1.4.5 or later. Admin setup: issue types, link types, gated workflow, dummy accounts, and the fallback if skipped. Config file and allowlist. Commands (`seed`, `reset`, `verify`, `run-all`, `--dry-run`, `--reset`) and exit codes. How the agent runs it (the three `run-all` commands) and that the user reads `test-env/results/latest.md`. Teamwork Graph note (relations are derived, never written). Planted-problem table with the `codegeist-phase-advisor` requirement each tests, limitations (no back-dating, graph delay), manual checklist for an unreadable report, demo order.
    - No code, so no markers or trace.
    - _Requirements: 4.1, 6.5, 8.2 to 8.5_
  - [ ] 18.2 Add the judge instructions
    - A "Submission description" section in `test-env/README.md`: prerequisites, `twg login`, commands, expected duration, Phase Advisor install link, one config file with no secret, graph checks skipped without graph access.
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

- [ ] 19. Agent run on the allowlisted site
  - [ ] 19.1 Run the dry run
    - Create `test-env/config.json` for `https://one-atlas-ibep.atlassian.net` (allowlist the same site), confirm `twg doctor -o json` is connected, then run `node bin/pa-test-env.js run-all --config test-env/config.json --dry-run`. Fix any preflight or plan problem; confirm no write command was sent.
    - _Requirements: 5.7, 9.1, 11.2_
  - [ ] 19.2 Run `run-all` and hand over
    - Run `node bin/pa-test-env.js run-all --config test-env/config.json`. Report the exit code and tell the user to review `test-env/results/latest.md`. Do not edit the report or retry with `--reset` unless the user asks.
    - _Requirements: 9.1, 9.6, 9.10_

- [ ] 20. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, run `check_drift` and fix any reported drift, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP.
- R ids in markers come from the architecture attributes tables; requirement references point to `requirements.md`.
- Property tests use `fast-check` with at least 100 runs, the fake adapter in `test/support/`, and the tag `Feature: phase-advisor-test-env, Property N: <text>`.
- Tasks 19.1 and 19.2 need a live `twg login` session; the user reviews `test-env/results/latest.md` afterwards.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.1", "4.1", "6.1"] },
    { "id": 3, "tasks": ["3.2", "3.3", "4.2", "4.3", "5.1", "6.2", "7.1", "7.2", "7.3", "8.1", "9.1"] },
    { "id": 4, "tasks": ["3.4", "3.5", "4.4", "5.2", "7.4", "8.2", "9.2", "10.1", "10.2"] },
    { "id": 5, "tasks": ["10.3", "10.4"] },
    { "id": 6, "tasks": ["11"] },
    { "id": 7, "tasks": ["12.1", "12.2", "12.3", "12.4"] },
    { "id": 8, "tasks": ["12.5"] },
    { "id": 9, "tasks": ["12.6", "12.7"] },
    { "id": 10, "tasks": ["13"] },
    { "id": 11, "tasks": ["14.1", "15.1"] },
    { "id": 12, "tasks": ["14.2", "15.2", "16.1"] },
    { "id": 13, "tasks": ["16.2", "17.1"] },
    { "id": 14, "tasks": ["17.2"] },
    { "id": 15, "tasks": ["17.3", "17.4", "18.1"] },
    { "id": 16, "tasks": ["18.2"] },
    { "id": 17, "tasks": ["19.1"] },
    { "id": 18, "tasks": ["19.2"] },
    { "id": 19, "tasks": ["20"] }
  ]
}
```
