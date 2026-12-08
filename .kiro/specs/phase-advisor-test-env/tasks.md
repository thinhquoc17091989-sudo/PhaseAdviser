# Implementation Plan: Phase Advisor Test Environment

## Overview

The tool is a Node.js 22 command-line program in JavaScript modules, tested with `node:test` and `fast-check` (box `seedtool` in `architecture/platform.md`). Files go in `bin/`, `src/<element-id>.js` and `test/<element-id>.test.js`, where the element id is the mermaid key lower-cased and hyphenated (`ConfigGuard` becomes `config-guard`). Tasks follow the data flow: scaffold, config guard, scenario files, planner, ledger, seeders, reset, seed runner, verification, run control, documentation.

Conventions that apply to every task that writes code for an element:

- **Markers.** Wrap the code in `// @doppel:begin block=<element-id> req=<R ids> design=<diagram path>` and `// @doppel:end block=<element-id>`, one region per block per file. The R ids come from the element's row in the architecture attributes table. Put `// @doppel:req <id> -- <what it does>` above each function that serves one requirement. Mark each test file the same way, with `@doppel:req` above each test. Design paths are `phase-advisor-test-env/run-control`, `phase-advisor-test-env/seeding` and `phase-advisor-test-env/verification`.
- **Trace.** After writing an element's files, run `node .kiro/doppel/run.mjs mcp/update-trace.mjs <element-id>` (from `.kiro/hooks/on-architecture-change.json`). Never write a hash into `trace.json` by hand.
- **No scenario data in code.** All issue, page, people and link data comes from `test-env/scenarios/`.
- **Platform boxes.** The token comes only from `ATLASSIAN_API_TOKEN`. Atlassian Cloud, Teamwork Graph and Phase Advisor are external, so no file is written for them. Code that talks to them sits in the calling block.

## Tasks

- [ ] 1. Scaffold the project
  - Create `package.json` (Node 22, `"type": "module"`, scripts `test` = `node --test test/`), install `fast-check` as a dev dependency, add `bin/pa-test-env.js` as a stub, `.gitignore` entries for the ledger and `test-env/results/*` (keep `latest` samples), and `test/support/fake-site.js`.
  - `test/support/fake-site.js` is an in-memory fake of the Jira and Confluence REST clients. It records every request (method, path), supports create, search by marker and delete, and is used by the property tests. It is a test helper, not an architecture element, so it carries no markers.
  - No trace entry is needed (no element).
  - _Requirements: 5.1, 5.7, 7.1_

- [ ] 2. Config and allowlist guard (`config-guard`)
  - [ ] 2.1 Implement `src/config-guard.js`
    - Markers: block `config-guard`, req `R105,R107,R109`, design `phase-advisor-test-env/run-control`.
    - Load the single config file (site URL, allowlist, email, project keys, domain space keys, wait and poll times, results dir, report source). Read the token only from `ATLASSIAN_API_TOKEN`. Reject a missing field before any request.
    - Refuse an empty or missing allowlist and a site not on it, naming the rejected URL. Return write permission or a refusal.
    - Preflight: token variable set, site allowlisted, configured accounts and capabilities present. List every failed check.
    - Include the REST client wrapper used by all blocks that write: dry-run client rejects any non-GET method, retries HTTP 429 up to three times using `Retry-After`, and on failure reports only operation name and HTTP status (no body, no credentials).
    - Run the update-trace script for `config-guard`.
    - _Requirements: 5.4, 5.5, 5.6, 5.8, 7.4, 9.2, 9.11, 9.15_
  - [ ]* 2.2 Write property test for the guard
    - `test/config-guard.test.js`, markers for `config-guard`.
    - **Property 5: Guard refuses unknown sites before any write**
    - **Validates: Requirements 5.5, 5.6**
  - [ ]* 2.3 Write property test for error reporting
    - **Property 11: Failures leave no secret and no body**
    - **Validates: Requirements 5.4, 5.8**
  - [ ]* 2.4 Write unit tests for preflight and 429 retry
    - Each failed preflight check is named; exit code 2 mapping input is produced; retry stops after three attempts.
    - _Requirements: 9.2_

- [ ] 3. Scenario files and schema (`scenario-files`)
  - [ ] 3.1 Create the scenario schema validator and the shared scenario file
    - Files: `src/scenario-files.js` (loader and validator), `test-env/scenarios/shared.json` (Process_Space pages: definition of done, review gate checklist, ISO 26262, ASPICE, two design decision pages; dummy people with `@example.com` addresses). Every page states that it is dummy data.
    - Markers: block `scenario-files`, req `R101,R102,R103,R108,R109,R110`, design `phase-advisor-test-env/run-control`. JSON files cannot hold markers, so put the markers in the loader and name the data files in a comment.
    - A missing or invalid JSON file stops the run before any write and names the file.
    - Run the update-trace script for `scenario-files`.
    - _Requirements: 3.1, 3.4, 8.1, 10.9, 10.10, 10.11_
  - [ ] 3.2 Create the five style scenario files
    - `scrum-mobile-banking.json` (PAS, three sprints: closed, active, future; story points), `kanban-web-shop.json` (PAK, WIP limit, no sprints), `vmodel-brake-ecu.json` (PAV, requirement, safety goal, test case, change request types, link types "is tested by", "implements", "derived from", gated workflow), `hybrid-infotainment.json` (PAH, gates, Scrum board, cross-domain `depends on` link to a PAV interface issue), `adhoc-marketing-site.json` (PAA, at most four statuses, no board, at most one link, no process pages).
    - Each has the product domain, domain-space pages that link only to own-project issues, issues in all seven phases with layer, parent and child pair and at least two versions, components, people, and the planted problems of the catalogue in the design (ids, expected finding, phase, depth, limitation) plus the expected style and depth.
    - Run the update-trace script for `scenario-files`.
    - _Requirements: 1.2 to 1.6, 2.1, 2.2, 2.5, 2.6, 3.3, 10.2 to 10.6, 10.8_
  - [ ]* 3.3 Write property tests for the scenario data
    - `test/scenario-files.test.js`.
    - **Property 10: Planted-problem cases are schema-valid**
    - **Validates: Requirements 1.2, 1.3, 1.6, 2.1**
  - [ ]* 3.4 Write property test for reserved addresses
    - **Property 12: Seed data uses only reserved addresses**
    - **Validates: Requirements 8.1**
  - [ ]* 3.5 Write property test for domain pages
    - **Property 18: Domain pages link only to their own project, and Ad hoc has no process pages**
    - **Validates: Requirements 10.5, 10.6, 3.3**
  - [ ]* 3.6 Write property test for invalid scenario files
    - **Property 19: Invalid scenario files stop the run before any write**
    - **Validates: Requirements 10.10**

- [ ] 4. Seed planner (`scenario-planner`)
  - [ ] 4.1 Implement `src/scenario-planner.js`
    - Markers: block `scenario-planner`, req `R101,R102,R103,R105,R110`, design `phase-advisor-test-env/run-control`.
    - Build the desired state from the scenario files only, and with the ledger counts the change list shown in dry-run (nothing is written).
    - Run the update-trace script for `scenario-planner`.
    - _Requirements: 5.7, 10.9, 10.11_
  - [ ]* 4.2 Write property tests for the planner
    - **Property 6: Dry-run sends no write**
    - **Validates: Requirements 5.7**
    - **Property 7: Each planted problem has an expected result**
    - **Validates: Requirements 2.2, 6.1**

- [ ] 5. Marker and state ledger (`ledger`)
  - [ ] 5.1 Implement `src/ledger.js`
    - Markers: block `ledger`, req `R105`, design `phase-advisor-test-env/seeding`.
    - JSON file outside the repository: marker `PA-TEST`, site URL, ids per object kind, completed steps, limitations. Write the entry after each successful create so a failed run leaves a consistent ledger. Lookup, record, list marked ids and clear.
    - Run the update-trace script for `ledger`.
    - _Requirements: 5.1, 5.2, 5.8_
  - [ ]* 5.2 Write unit tests for the ledger
    - Entry written after each create; clear empties the file; lookup after reload.
    - _Requirements: 5.1, 5.8_

- [ ] 6. Jira seeder (`jira-seeder`)
  - [ ] 6.1 Implement `src/jira-seeder.js`
    - Markers: block `jira-seeder`, req `R101,R102,R105,R108,R110`, design `phase-advisor-test-env/seeding`.
    - Create the five projects (company-managed for Scrum, V-model, Hybrid; team-managed allowed only for Kanban and Ad hoc), boards, sprints, issue types, link types, workflows, and issues with the `PA-TEST` label. Ask the ledger first, then search by marker and adopt a match. Stop naming capability and project when the site rejects one.
    - Run the update-trace script for `jira-seeder`.
    - _Requirements: 1.1 to 1.7, 2.1, 2.5, 2.6, 5.1, 5.2, 10.3_
  - [ ]* 6.2 Write unit tests against the fake site
    - Each style project setup, the capability-missing message, a second run creates zero objects.
    - _Requirements: 1.1 to 1.7, 5.1_

- [ ] 7. Confluence seeder (`confluence-seeder`)
  - [ ] 7.1 Implement `src/confluence-seeder.js`
    - Markers: block `confluence-seeder`, req `R103,R105,R108,R110`, design `phase-advisor-test-env/seeding`.
    - Create the shared process space and one domain space per product domain, every page with the `PA-TEST` title prefix and a dummy-data statement; no process pages in the Ad hoc domain space. Use the ledger and marker search for idempotency.
    - Run the update-trace script for `confluence-seeder`.
    - _Requirements: 3.1, 3.3, 3.4, 5.1, 5.2, 10.4_
  - [ ]* 7.2 Write unit tests against the fake site
    - Five domain spaces plus the process space exist; Ad hoc space has no process page.
    - _Requirements: 3.3, 10.4_

- [ ] 8. Link and traceability seeder (`link-seeder`)
  - [ ] 8.1 Implement `src/link-seeder.js`
    - Markers: block `link-seeder`, req `R103,R104,R105,R110`, design `phase-advisor-test-env/seeding`.
    - Create issue links, parent links, page-to-issue links (domain pages only to own-project issues), page properties, assignees and goals where supported, and the cross-domain `depends on` link from the infotainment issue to the brake ECU interface issue. Leave the Ad hoc project and the generic-only case unlinked. Record created links in the ledger.
    - Run the update-trace script for `link-seeder`.
    - _Requirements: 3.2, 3.3, 4.1, 4.4, 4.5, 10.5, 10.6_
  - [ ]* 8.2 Write unit tests against the fake site
    - Cross-domain link exists with both keys; page links stay inside their project.
    - _Requirements: 10.5, 10.6_

- [ ] 9. Transition driver (`transition-driver`)
  - [ ] 9.1 Implement `src/transition-driver.js`
    - Markers: block `transition-driver`, req `R102,R109`, design `phase-advisor-test-env/seeding`.
    - Drive real transitions for backward move, skipped phase, parent ahead, resolution before done. On a trigger request perform the scenario-trigger transitions. Record values the API cannot back-date as limitations. Record done transitions in the ledger so a repeat does nothing.
    - Run the update-trace script for `transition-driver`.
    - _Requirements: 2.3, 2.4, 9.1_
  - [ ]* 9.2 Write unit tests against the fake site
    - Changelog shows the status items; limitations are recorded for aging and carry-over.
    - _Requirements: 2.3, 2.4_

- [ ] 10. Reset tool (`reset-tool`)
  - [ ] 10.1 Implement `src/reset-tool.js`
    - Markers: block `reset-tool`, req `R105`, design `phase-advisor-test-env/seeding`.
    - Take ids from the ledger, add marker search results (JQL on label, CQL on title prefix), delete only those, projects and spaces last, then clear the ledger. A failed reset can be repeated. Support `--recreate`.
    - Run the update-trace script for `reset-tool`.
    - _Requirements: 5.3_
  - [ ]* 10.2 Write property tests for reset
    - **Property 3: Reset removes only marked objects**
    - **Validates: Requirements 5.3**
    - **Property 4: Seed then reset restores the site**
    - **Validates: Requirements 5.3**

- [ ] 11. Seed runner (`seed-runner`)
  - [ ] 11.1 Implement `src/seed-runner.js`
    - Markers: block `seed-runner`, req `R101,R102,R105`, design `phase-advisor-test-env/seeding`.
    - Order the steps (projects, issues, pages, links, transitions), skip ledger entries, stop naming capability and project, write nothing in dry-run, delete nothing unless a reset request arrives. Return run result and created counts. Hand issue keys, planted problems and limitations to the expected-results file.
    - Run the update-trace script for `seed-runner`.
    - _Requirements: 1.7, 5.1, 5.7, 5.8, 9.12, 9.13_
  - [ ] 11.2 Write the expected-results file builder (`expected-results`)
    - Add `src/expected-results.js`, markers: block `expected-results`, req `R102,R106`, design `phase-advisor-test-env/verification`. Write `test-env/expected-results.json` as `{ styles[], problems[], limitations[], crossDomainLinks[] }`, readable as a checklist, with the issue keys filled in by the seed run. Provide read and write.
    - Run the update-trace script for `expected-results`.
    - _Requirements: 2.2, 6.1, 6.2, 10.6_
  - [ ]* 11.3 Write property tests for seeding
    - `test/seed-runner.test.js` with the fake site.
    - **Property 1: Seed is idempotent**
    - **Validates: Requirements 5.1**
    - **Property 2: Every created object carries the marker**
    - **Validates: Requirements 5.2**
  - [ ]* 11.4 Write property test for the expected-results round trip
    - **Property 8: Expected-results round trip**
    - **Validates: Requirements 6.2**

- [ ] 12. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 13. Object checker (`object-checker`)
  - [ ] 13.1 Implement `src/object-checker.js`
    - Markers: block `object-checker`, req `R106,R110`, design `phase-advisor-test-env/verification`.
    - Check that every expected project, issue, status item, page, domain space and link (including the cross-domain link) exists and carries the marker. Name every missing object; never stop at the first.
    - Run the update-trace script for `object-checker`.
    - _Requirements: 6.3, 10.7_
  - [ ]* 13.2 Write property test for missing objects
    - **Property 9: Verify reports every missing object and fails**
    - **Validates: Requirements 6.3, 6.6**

- [ ] 14. Graph visibility checker (`graph-checker`)
  - [ ] 14.1 Implement `src/graph-checker.js`
    - Markers: block `graph-checker`, req `R104,R107,R110`, design `phase-advisor-test-env/verification`.
    - Query the Teamwork Graph (read only, TWG API) for each expected relation. Retry until `graphWaitSeconds`. Report visible, not visible (relation type and both object ids) or skipped when the site has no graph access. Include the cross-domain link.
    - Run the update-trace script for `graph-checker`.
    - _Requirements: 4.2, 4.3, 7.3, 10.7_
  - [ ]* 14.2 Write unit tests with a stubbed graph
    - Visible after retry, not visible after the wait, skipped without access.
    - _Requirements: 4.3, 7.3_

- [ ] 15. Report comparer (`report-comparer`)
  - [ ] 15.1 Implement `src/report-comparer.js`
    - Markers: block `report-comparer`, req `R106`, design `phase-advisor-test-env/verification`.
    - Read the panel report through the `get-panel-report` action when reachable, else a stored dry-run report. Compare findings, style and depth with the expected results and return match or mismatch per problem. When no report can be read, point to the manual checklist.
    - Run the update-trace script for `report-comparer`.
    - _Requirements: 6.4, 6.5_
  - [ ]* 15.2 Write unit tests with a stored report
    - Match, mismatch, no report available.
    - _Requirements: 6.4, 6.5_

- [ ] 16. Output poller (`output-poller`)
  - [ ] 16.1 Implement `src/output-poller.js`
    - Markers: block `output-poller`, req `R109`, design `phase-advisor-test-env/verification`.
    - Poll the advisory comments (Jira REST) and the panel report of each seeded scenario until all are found or `pollTimeoutSeconds` ends. A scenario without output fails with "no output within timeout"; the others continue. Accept an injectable clock for tests.
    - Run the update-trace script for `output-poller`.
    - _Requirements: 9.3, 9.4_
  - [ ]* 16.2 Write unit tests with a fake clock
    - Found before the timeout; one scenario times out, the others still pass.
    - _Requirements: 9.3, 9.4_

- [ ] 17. Verify runner (`verify-runner`)
  - [ ] 17.1 Implement `src/verify-runner.js`
    - Markers: block `verify-runner`, req `R104,R106,R109`, design `phase-advisor-test-env/verification`.
    - Read the expected results, run the poller and the object, graph and report checks, collect every result without stopping at the first failure, and return the verify report, per-scenario poll results and an exit status that is non-zero on any failed required check. Skipped graph checks are not required.
    - Run the update-trace script for `verify-runner`.
    - _Requirements: 6.3, 6.6, 9.10_
  - [ ]* 17.2 Write unit tests for aggregation
    - All pass gives 0; one failure gives non-zero; skipped graph checks do not fail the run.
    - _Requirements: 6.6, 7.3_

- [ ] 18. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 19. Run log with token redaction (`run-log`)
  - [ ] 19.1 Implement `src/run-log.js`
    - Markers: block `run-log`, req `R109`, design `phase-advisor-test-env/run-control`.
    - Create the run id (UTC timestamp plus short random suffix). Write one line per step (timestamp, step, outcome) to `test-env/results/<run-id>/run.log`. Replace every occurrence of the token value with `[redacted]` before writing; the console uses the same writer.
    - Run the update-trace script for `run-log`.
    - _Requirements: 9.5, 9.16_
  - [ ]* 19.2 Write property test for the token
    - **Property 13: The token never appears in output**
    - **Validates: Requirements 9.15, 9.16**

- [ ] 20. Report writer and results folder (`report-writer`, `results-store`)
  - [ ] 20.1 Implement `src/report-writer.js`
    - Markers: block `report-writer`, req `R109`, design `phase-advisor-test-env/run-control`.
    - Write `report.md` and `report.json` to `test-env/results/<run-id>/`, then copy them to `test-env/results/latest.md` and `latest.json`. Earlier runs stay under their run id. Summary counts passed, failed and skipped in total and per style project. One entry per planted problem: issue key as a link, expected and actual finding, style, phase, depth, result, reason for a failure or skip.
    - Add a short `src/results-store.js` for the folder layout and the latest copy, markers: block `results-store`, req `R109`, design `phase-advisor-test-env/run-control`.
    - Run the update-trace script for `report-writer` and for `results-store`.
    - _Requirements: 9.6 to 9.9_
  - [ ]* 20.2 Write property test for the report
    - **Property 16: One report entry per planted problem**
    - **Validates: Requirements 9.7, 9.8**
  - [ ]* 20.3 Write unit tests for the latest copy and per-run folders
    - A second run keeps the first run's folder and replaces `latest`.
    - _Requirements: 9.9_

- [ ] 21. Command line (`cli`)
  - [ ] 21.1 Implement `bin/pa-test-env.js` and `src/cli.js`
    - Markers: block `cli`, req `R105,R106,R109`, design `phase-advisor-test-env/run-control`. The `bin` file only calls `src/cli.js`.
    - Parse `seed`, `reset` (with `--recreate`), `verify`, `run-all` (with `--reset`), `--dry-run`, `--config`, `--style`. Call the guard before any write, the planner for the plan, Seeding for seed and reset, Verification for verify, and the orchestrator for run-all. Print the summary and the latest report path. Exit codes: 0 pass, 1 check failed, 2 configuration, preflight or safety refusal, 3 request failure.
    - Run the update-trace script for `cli`.
    - _Requirements: 5.5, 5.7, 6.6, 9.10_
  - [ ]* 21.2 Write unit tests for argument parsing and exit-code mapping
    - Each command, unknown command, refusal gives 2, request failure gives 3.
    - _Requirements: 9.10_

- [ ] 22. Run-all orchestrator and exit-code rule (`run-orchestrator`)
  - [ ] 22.1 Implement `src/run-orchestrator.js`
    - Markers: block `run-orchestrator`, req `R109`, design `phase-advisor-test-env/run-control`.
    - Run in fixed order without prompts: preflight (stop before any write on failure, list every failed check), seed (reset first only with `--reset`, otherwise delete nothing), trigger, poll, verify, report. Write one run-log entry per step. A poll timeout fails only its scenario. Exit 0 only when every required check passed; any other case non-zero.
    - Run the update-trace script for `run-orchestrator`.
    - _Requirements: 9.1 to 9.4, 9.10 to 9.14_
  - [ ] 22.2 Wire `cli` to `run-orchestrator`
    - Replace any stub in `src/cli.js` with the real orchestrator call, then run the update-trace script for `cli` again.
    - _Requirements: 9.1_
  - [ ]* 22.3 Write property tests for run-all
    - `test/run-orchestrator.test.js` with the fake site.
    - **Property 14: Exit status is zero exactly when all required checks pass**
    - **Validates: Requirements 9.2, 9.4, 9.10**
    - **Property 15: No delete without `--reset`**
    - **Validates: Requirements 9.12, 9.13**
    - **Property 17: Run-all is idempotent on an unchanged site**
    - **Validates: Requirements 9.14**
  - [ ]* 22.4 Write unit tests for step order
    - Order is preflight, seed, trigger, poll, verify, report; the poll timeout message is "no output within timeout".
    - _Requirements: 9.1, 9.4_

- [ ] 23. Documentation
  - [ ] 23.1 Write `test-env/README.md`
    - Setup of the developer site (accounts, capabilities), config file and allowlist, setting `ATLASSIAN_API_TOKEN` once in the PowerShell profile or session, commands (`seed`, `reset`, `verify`, `run-all`, `--dry-run`, `--reset`), exit codes.
    - How the agent runs it: the three `run-all` commands from the design, then the user reads `test-env/results/latest.md`; older runs sit under `test-env/results/<run-id>/`.
    - Teamwork Graph note: seeding creates Jira and Confluence objects and the graph derives relations; there are no direct writes.
    - Planted-problem table with the `codegeist-phase-advisor` requirement each one tests, known limitations (no back-dating, graph delay), manual checklist for a report that cannot be read, and the scenario order for the demo video.
    - No code, so no markers or trace.
    - _Requirements: 4.1, 6.5, 8.2 to 8.5_
  - [ ] 23.2 Write the judge instructions
    - Add a "Submission description" section to `test-env/README.md`: prerequisites, commands, expected duration, install of the Phase Advisor sharing link, single config file with no secret, graph checks skipped without graph access.
    - _Requirements: 7.1, 7.2, 7.3, 7.4_

- [ ] 24. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, run `check_drift` and fix any reported drift, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP.
- Each task references requirements in `requirements.md`. The R ids in markers come from the architecture attributes tables.
- Property tests use `fast-check` with at least 100 runs and the tag `Feature: phase-advisor-test-env, Property N: <text>`.
- The one-time manual integration run against a real developer site (dry-run, seed, seed again with zero created, verify, reset) is not a coding task and is left to the user.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "2.4", "3.2", "5.1"] },
    { "id": 3, "tasks": ["3.3", "3.4", "3.5", "3.6", "4.1", "5.2", "6.1", "7.1"] },
    { "id": 4, "tasks": ["4.2", "6.2", "7.2", "8.1", "9.1"] },
    { "id": 5, "tasks": ["8.2", "9.2", "10.1"] },
    { "id": 6, "tasks": ["10.2", "11.1"] },
    { "id": 7, "tasks": ["11.2"] },
    { "id": 8, "tasks": ["11.3", "11.4"] },
    { "id": 9, "tasks": ["12"] },
    { "id": 10, "tasks": ["13.1", "14.1", "15.1", "16.1"] },
    { "id": 11, "tasks": ["13.2", "14.2", "15.2", "16.2", "17.1"] },
    { "id": 12, "tasks": ["17.2"] },
    { "id": 13, "tasks": ["18"] },
    { "id": 14, "tasks": ["19.1", "20.1"] },
    { "id": 15, "tasks": ["19.2", "20.2", "20.3", "21.1"] },
    { "id": 16, "tasks": ["21.2", "22.1"] },
    { "id": 17, "tasks": ["22.2"] },
    { "id": 18, "tasks": ["22.3", "22.4", "23.1"] },
    { "id": 19, "tasks": ["23.2"] },
    { "id": 20, "tasks": ["24"] }
  ]
}
```
