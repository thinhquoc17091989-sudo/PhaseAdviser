# Design Document

## Overview

The Test Environment is a Node.js command-line tool that builds, resets and checks dummy Jira and Confluence data on an Atlassian Cloud site. The data tests the Phase Advisor app (spec `codegeist-phase-advisor`) and supports the demo video. Scenario files describe the desired state. The tool creates it only through the Teamwork Graph CLI `twg`, using the OAuth session of the user who ran `twg login` (no API token), tags every object with `PA-TEST`, records created ids in a ledger, and writes an expected-results file. A verify command checks the site, the Teamwork Graph and the Phase Advisor report against that file. A `run-all` command lets the coding agent do everything without prompts (preflight, seed, trigger, poll, verify, report) so the user only reads `test-env/results/latest.md`. Each style project models its own invented product domain with its own Confluence space.

Design decisions:

- **Scenario files are data, code is generic.** Adding a style project or planted problem means editing JSON, not code.
- **A ledger plus a marker.** The ledger gives fast idempotency. The marker (label on issues, title prefix on pages and spaces) lets reset work even when the ledger is lost.
- **No direct Teamwork Graph writes.** The graph derives relations from Jira and Confluence objects (Requirement 4.1). Verification only reads it.
- **One TWG CLI adapter.** Every read and write goes through it. It holds no credential, so there is nothing to leak (Requirements 5.4, 9.15, 11).
- **Node.js 22.** It matches the Forge app toolchain. The tool spawns `twg.exe` and needs no HTTP library.
- **Admin setup or fallback.** `twg` cannot create workflows, issue types or link types. A site administrator does that once (Admin_Setup). Without it, preflight selects the closest existing type and the report lists each fallback as a limitation.

Assumptions: the Target_Site is the allowlisted demo site `one-atlas-ibep.atlassian.net` (25 demo projects exist and are never touched) or a judge's own site, with Jira Software and Confluence. The user has run `twg login` and `twg` is 1.4.5 or later. The administrator invites the dummy accounts. Company-managed projects are used for Style_Projects that need custom issue types, link types and gated workflows. Team-managed projects are used only for Kanban and Ad hoc, where a simple workflow is enough.

## Architecture

The architecture is proposed in Doppelgeist as `phase-advisor-test-env` with the subsystem diagrams `run-control`, `seeding` and `verification`. The overview below shows the same parts. The `run-all` mode adds the orchestrator, report writer, run log and results folder to Run control, and an output poller to Verification.

```mermaid
flowchart TD
    Operator[/Operator/]
    RunControl[Run control]
    Seeding[Seeding and reset]
    Verification[Verification]
    TwgAdapter[TWG CLI adapter]
    JiraApi[[Atlassian Cloud site, reached through twg]]
    PhaseAdvisor[[Phase Advisor app]]
    Operator -->|seed, reset, verify, dry-run, run-all commands| RunControl
    RunControl -->|summary, latest report path, exit status| Operator
    RunControl -->|run plan, fallback types, reset request, trigger request| Seeding
    Seeding -->|run result, created counts| RunControl
    RunControl -->|verify and poll request, timeout| Verification
    Verification -->|verify report, per-scenario poll results, exit status| RunControl
    Seeding -->|issue keys, planted problems| Verification
    RunControl -->|doctor and read requests| TwgAdapter
    Seeding -->|twg write commands| TwgAdapter
    Verification -->|twg read commands| TwgAdapter
    TwgAdapter -->|JSON results, error status| RunControl
    TwgAdapter -->|JSON results, error status| Seeding
    TwgAdapter -->|JSON reads| Verification
    TwgAdapter -->|twg commands · OAuth, HTTPS| JiraApi
    Verification -->|panel report request| PhaseAdvisor
```

The Atlassian externals (Jira, Confluence, Teamwork Graph) are one site block, because `twg` reaches all three with one OAuth session. The TWG CLI adapter is a new block outside the three subsystems; Run control, Seeding and Verification all call it. The three subsystems contain:

- **Run control**: Command line, Config and allowlist guard, Seed planner, Scenario files, Run-all orchestrator, Report writer, Run log, Results folder.
- **Seeding and reset**: Seed runner, Jira seeder, Confluence seeder, Link and traceability seeder, Transition driver, Marker and state ledger, Reset tool.
- **Verification**: Verify runner, Expected-results file, Object checker, Graph visibility checker, Report comparer, Output poller.

### Platform

| Box | Kind | Built with | Source |
|---|---|---|---|
| Seed tool | runtime | Node.js 22, JavaScript modules, `node:test` with fast-check; spawns `twg` | assumed |
| twg CLI | external | Teamwork Graph CLI 1.4.5 or later, OAuth session from `twg login` | prompt |
| Files | store | JSON and Markdown: scenarios, expected results, ledger, run logs and reports | assumed |
| Developer PC | host | Runs the command line and `twg` locally | assumed |
| Atlassian Cloud site | external | Jira Software, Confluence, Teamwork Graph; allowlisted `one-atlas-ibep.atlassian.net` | prompt |
| Phase Advisor Forge app | external | Forge | prompt |

## Components and Interfaces

| Component | Responsibility | Requirements |
|---|---|---|
| Command line | Parses `seed`, `reset`, `verify`, `run-all`, `--dry-run`, `--reset`; prints summary; sets exit status | 5, 6, 9 |
| Config and allowlist guard | Loads config (no secret), refuses unknown sites, runs the preflight checks and selects fallback types | 5.5, 5.6, 7.4, 9.2, 11.1 to 11.3, 11.5, 11.6 |
| TWG CLI adapter | Spawns `twg.exe`, always passes `--site`, parses JSON, maps failures to operation name and exit status, allows reads only in dry-run, never touches credentials | 5.4, 5.7, 5.8, 9.11, 9.15, 9.16, 11.7 |
| Seed planner | Builds desired state and the dry-run change list from scenario files | 5.7, 10.9, 10.11 |
| Run-all orchestrator | Runs preflight, seed (reset first only with `--reset`), triggers, polling, verify and report in order, without prompts; computes the exit status | 9.1, 9.10 to 9.14 |
| Report writer | Writes the Markdown and JSON report, copies it to `latest`, keeps earlier runs by run id | 9.6 to 9.9 |
| Run log | One entry per step with timestamp, step and outcome; holds no credential because none is read | 9.5, 9.16 |
| Output poller | Polls advisory comments and the panel report per scenario until found or the timeout ends | 9.3, 9.4 |
| Seed runner | Orders the steps, skips ledger entries, stops on missing capability, hands keys to verification | 1.7, 5.1, 5.8 |
| Jira seeder | Projects, boards, sprints, issue types, link types, workflows, issues | 1, 2.1, 2.5, 2.6 |
| Confluence seeder | Process space, one domain space per product domain, dummy pages | 3.1, 3.4, 10.4 |
| Link and traceability seeder | Issue, parent, page-to-issue links, page properties, cross-domain link | 3.2, 3.3, 4.4, 10.5, 10.6 |
| Transition driver | Real transitions for backward move, skipped phase and resolution before done; scenario triggers | 2.3, 2.4, 9.1 |
| Marker and state ledger | Marker, created ids, completed steps, limitations | 5.1 to 5.3 |
| Reset tool | Deletes only marked objects | 5.3 |
| Verify runner | Runs the three checks, aggregates, exit status | 6.3, 6.6 |
| Object checker | Existence and marker check of expected objects, including the cross-domain link | 6.3, 10.7 |
| Graph visibility checker | Relation queries with retry, skipped without graph access; cross-domain link visibility | 4.2, 4.3, 7.3, 10.7 |
| Report comparer | Compares panel report with expected results | 6.4, 6.5 |

### Command line interface

```
node bin/pa-test-env.js <command> [--config <file>] [--dry-run] [--style <name>]

seed      create missing objects; a second run creates none
reset     delete marked objects only; --recreate seeds again afterwards
verify    object, graph and report checks; non-zero exit on any failure
run-all   preflight, seed, triggers, poll, verify, report; no prompts; --reset deletes marked objects first
--dry-run list planned changes (seed, reset); sends no write request
```

Authentication: none in the tool. The user runs `twg login` once; the tool needs no environment variable and no token. The config holds the optional TWG profile name. Exit codes: 0 success (every required check passed), 1 check failed, 2 configuration, preflight or safety refusal, 3 request failure. Any non-zero code means the run is not a pass.

## Run-all mode (Requirement 9)

Steps, in order, each logged: **preflight** (see "Preflight" below; stop before any write and name each failed check), **seed** (`--reset` first deletes marked objects; without it nothing is deleted), **trigger** (the Transition driver performs the transitions that start Phase Advisor), **poll** (Output poller waits per scenario until the advisory comment or panel report appears or `pollTimeoutSeconds` ends; a missing output fails that scenario with "no output within timeout" and the others continue), **verify** (object, graph and report checks), **report**.

- **Run id**: UTC timestamp plus a short random suffix, for example `20260112T091500Z-a3f9`.
- **Run log**: `test-env/results/<run-id>/run.log`, one line per step: timestamp, step name, outcome. The tool never reads a credential, so no entry can contain one; the console uses the same writer. Fallback types in use are listed as limitations.
- **Report**: `report.md` and `report.json` in `test-env/results/<run-id>/`, copied to `test-env/results/latest.md` and `latest.json`. The summary counts passed, failed and skipped checks in total and per style project. The report has one entry per planted problem: the issue key as a link, expected and actual finding, style, phase and depth, result, and the reason for a failure or skip.
- **Exit status**: 0 only when every required check passed; skipped graph checks do not count as required. Otherwise non-zero.

### How the agent runs it

The user signs in once; no environment variable or token is needed:

```powershell
twg login                                  # OAuth in the browser, once
# test-env/config.json: siteUrl (https://one-atlas-ibep.atlassian.net), allowlist (the same site), project keys, space keys, twgProfile
```

The agent then runs, from the repository root:

```powershell
node bin/pa-test-env.js run-all --config test-env/config.json            # normal run
node bin/pa-test-env.js run-all --config test-env/config.json --reset    # rebuild from marked objects
node bin/pa-test-env.js run-all --config test-env/config.json --dry-run  # plan only, no write
```

The user reviews `test-env/results/latest.md`. Failed entries name the reason. Older runs stay under `test-env/results/<run-id>/`. If the session has expired, preflight stops and tells the user to run `twg login` again.

### Preflight (Requirement 11)

1. `twg doctor -o json` must report `connectivity.ok` true; otherwise stop and say "run `twg login`".
2. The configured site is in the allowlist, and the allowlist is not empty.
3. Project keys PAS, PAK, PAV, PAH and PAA are free, or the existing project carries the `PA-TEST` marker. Any other existing project stops the run and names the key. Existing demo projects are never touched.
4. Dummy accounts exist.
5. Admin setup check through read commands: issue types Requirement, Safety Goal, Test Case, Change Request; link types "is tested by", "implements", "derived from", "depends on"; the gated V-model workflow (its transitions). Each element is reported as present or missing.
6. For each missing element the guard selects a Fallback_Type (for example Story for Requirement, Bug for Test Case, "Relates" for a missing link type, the default workflow for the gated one). The choice goes to Seeding and into the report as a limitation.

## TWG CLI adapter

The adapter is the only code that starts a process. It runs `twg.exe` with `TWG_AGENT_DEFAULTS=1` in the child environment, always adds `--site <Target_Site>` (taken from the allowlisted config), requests JSON output, and parses it. A non-zero exit status or unparsable output becomes an error that carries the operation name and exit status only, never the output body. In dry-run the adapter accepts read commands only and rejects any write command before spawning. It reads no token, password or environment secret and logs no command output.

| Step | `twg` command |
|---|---|
| Session check | `doctor -o json` |
| Create style project | `jira space create` |
| Create board | `jira board create` |
| Create, start and close sprints | `jira sprint create`, `jira sprint update`, `jira sprint complete` |
| Create versions | `jira space version create` |
| Create issues | `jira workitem create-bulk` |
| Issue links | `jira workitem link workitem` |
| Status paths and triggers | `jira workitem transition` |
| Reset | `jira workitem delete` (marked objects only) |
| Create spaces | `confluence space create` |
| Create pages | `confluence content create` |
| Verify and poll | the matching read commands for issues, pages, comments and Teamwork Graph relations |

Exact flag names are taken from `twg <command> --help` during implementation.

### What `twg` cannot do

| Gap | Handling |
|---|---|
| Create the gated V-model workflow | Admin_Setup; otherwise the default workflow as Fallback_Type, reported as a limitation |
| Create issue types Requirement, Safety Goal, Test Case, Change Request | Admin_Setup; otherwise Story, Bug or Task as Fallback_Type |
| Create link types "is tested by", "implements", "derived from", "depends on" | Admin_Setup; otherwise the closest existing link type |
| Back-date created or resolved dates | Aging uses an old due date, carry-over uses real sprint moves; recorded as a limitation in expected results |

## Data Models

Config file (`config.json`, no secret):

```json
{ "siteUrl": "https://one-atlas-ibep.atlassian.net", "allowlist": ["https://one-atlas-ibep.atlassian.net"],
  "twgProfile": "default", "spaceKey": "PATEST",
  "projectKeys": { "scrum": "PAS", "kanban": "PAK", "vmodel": "PAV", "hybrid": "PAH", "adhoc": "PAA" },
  "domainSpaceKeys": { "scrum": "PASD", "kanban": "PAKD", "vmodel": "PAVD", "hybrid": "PAHD", "adhoc": "PAAD" },
  "graphWaitSeconds": 300, "pollTimeoutSeconds": 600, "resultsDir": "test-env/results", "reportSource": "action" }
```

Scenario file (one per Style_Project):

```text
StyleScenario  { style, projectKey, projectType: company|team, issueTypes[], linkTypes[],
                 workflow{statuses[], gates[]}, board{type: scrum|kanban|none, wipLimits?, sprints[]},
                 versions[], issues[], expected{style, depth} }
IssueSpec      { ref, type, layer: initiative|epic|story|task|bug|sub-task, phase, summary, parentRef?,
                 links[{type, toRef}], pageRefs[], assignee, storyPoints?, dueDate?, versions[],
                 statusPath[], plantedProblem? }
PlantedProblem { id, expectedFinding, expectedPhase, expectedDepth, limitation? }
```

Expected-results file: `{ styles[{style, projectKey, expectedStyle}], problems[{problemId, style, issueKey, finding, phase, depth}], limitations[] }`. Issue keys are filled in by the seed run.

Ledger (outside the repository): `{ marker: "PA-TEST", siteUrl, projects{}, issues{ref: key}, pages{ref: id}, links[], completedSteps[], limitations[], fallbacks{} }`.

### Style projects

| Style | Setup | Expected style | Expected depth |
|---|---|---|---|
| Scrum | Scrum board, three sprints (closed, active, future), story points | Scrum | Deep |
| Kanban | Kanban board, WIP limit on one column, no sprints | Kanban | Partial |
| V-model / regulated | Requirement, safety goal, test case, change request types; "is tested by", "implements", "derived from"; gated workflow | V-model / regulated | Deep |
| Hybrid | Requirement and epic gates, Scrum stories on a Scrum board | Hybrid | Partial |
| Ad hoc | At most four statuses, no board, at most one issue link | Ad hoc | Generic |

### Product domains (Requirement 10)

All five projects and spaces live on one site, so one Confluence, one Teamwork Graph and one Phase Advisor install serve all of them. Space keys below are defaults; the config file can change them.

| Style | Product domain (invented) | Project key | Domain space | Process pages |
|---|---|---|---|---|
| Scrum | Mobile banking app | PAS | PASD | Shared process space only |
| Kanban | Web shop operations | PAK | PAKD | Shared process space only |
| V-model / regulated | Automotive brake ECU (ISO 26262, ASPICE) | PAV | PAVD | Shared process space, plus design pages in PAVD |
| Hybrid | Vehicle infotainment system | PAH | PAHD | Shared process space only |
| Ad hoc | Marketing website | PAA | PAAD | None, and no process page references PAA |

Rules: each domain page links only to issues of its own project. Domain pages are design and architecture pages of that product, not process pages. The Ad hoc domain space holds no process pages (no definition of done, gate checklist or standard), so the project keeps expected depth Generic. The shared process space (`PATEST`) is not linked to PAA.

Cross-domain link: the infotainment issue `PAH-<n>` ("depends on" in the Jira link type `Blocks` or a custom `depends on` type) points to a brake ECU interface issue `PAV-<n>`. Both keys go into the expected-results file. Verify checks the link in Jira and reports its Teamwork Graph visibility as visible, not visible or skipped.

Scenario folder layout (all issue, page, people and link data lives here; the code holds none):

```text
test-env/
  config.json                  site URL, allowlist, keys, no secret
  scenarios/
    shared.json                process space pages, people
    scrum-mobile-banking.json  PAS: domain, domain-space pages, issues, links, problems
    kanban-web-shop.json       PAK
    vmodel-brake-ecu.json      PAV
    hybrid-infotainment.json   PAH, with the cross-domain link
    adhoc-marketing-site.json  PAA
  expected-results.json        built by seed
  results/                     latest.md, latest.json, <run-id>/{report.md, report.json, run.log}
```

A missing or invalid JSON file stops the run before any write and names the file.

### Planted-problem catalogue

| Problem id | Case | Style project | Created by | Tests (codegeist-phase-advisor) |
|---|---|---|---|---|
| missing-ac | Story without acceptance criteria | Scrum | Jira seeder | R19 |
| skipped-phase | Status jumps over test and review | V-model | Transition driver | R20 |
| backward-move | Done to In progress | Scrum | Transition driver | R20 |
| parent-ahead | Parent Done, child open | Hybrid | Transition driver | R20 |
| open-linked-test | Done requirement with open test case | V-model | Link seeder | R20 |
| resolution-early | Resolution set before Done | Kanban | Transition driver | R20 |
| aging-item | Old due date, still open | Kanban | Jira seeder | R19, R20 |
| carry-over | Story moved through two sprints | Scrum | Jira seeder | R20 |
| missing-trace | Requirement without test link | V-model | Link seeder | R3, R19 |
| generic-only | Issue with no similar issues, pages or process reference | Ad hoc | Jira seeder | R9, R11 |

## Idempotency, reset and safety

- **Idempotency.** Each object has a stable `ref`. Before a create, the seeder asks the ledger. If the ledger has no entry, it searches by marker (JQL on the `PA-TEST` label, CQL on the title prefix) and adopts a match. A second run therefore creates zero objects.
- **Reset.** Reset takes ids from the ledger, adds marker search results, and deletes only those. Projects and the space are deleted last. A failed reset is repeated safely.
- **Safety.** The guard runs before the first write. It refuses an empty or missing allowlist and a site not on it, and names the rejected URL. Authentication is the `twg login` session only. Logs hold the operation name and exit status only, never output bodies. Dry-run uses an adapter that rejects any write command. The tool modifies, transitions, links or deletes no Demo_Object: reset and every later write act only on objects that carry the marker.

## Handling limits

| Limit | Handling |
|---|---|
| Back-dating, workflow, issue types, link types | See "What `twg` cannot do" |
| Team-managed projects cannot hold custom workflows with gates or custom link types | V-model and Hybrid are created as company-managed; if the site rejects it, the run stops naming the capability and project |
| Scrum board on team-managed projects | Scrum and Hybrid use company-managed projects |
| Dummy accounts need an administrator | The planner checks the configured account ids before seeding and reports each missing one |
| Teamwork Graph delay | Verify retries until `graphWaitSeconds`, then reports not visible |
| Site without graph access | Graph checks are reported as skipped |
| Report not readable by script | Manual checklist in the documentation |

## Error Handling

- A failed `twg` call reports the operation name and exit status (or HTTP status when twg gives one), omits the body, stops the run, and leaves the ledger consistent, because the ledger entry is written after each successful create. A repeated seed continues.
- A missing capability stops the run before writes to that project, naming both.
- Rate limits reported by `twg` are retried with a delay up to three times.
- A missing or expired `twg` session, a missing account or a missing config field is reported before any write; the message for a session says to run `twg login`.
- A project key that exists without the marker stops the run before any write and names the key.
- A missing admin-setup element is not an error: the fallback type is used and reported.
- Verify never stops at the first failure; it collects all results and exits non-zero at the end.
- A failed preflight check stops run-all before any write, lists every failed check and exits 2.
- A poll timeout fails only that scenario; the run continues and exits non-zero at the end.
- A scenario file that is missing or not valid JSON stops the run before any write and names the file.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The properties run against a fake `twg` adapter that keeps an in-memory site and records every command.

### Property 1: Seed is idempotent

For any valid scenario set and any starting site state, running seed twice results in the same site state as running it once, and the second run reports zero created objects.

**Validates: Requirements 5.1**

### Property 2: Every created object carries the marker

For any valid scenario set, every object created by seed carries the `PA-TEST` marker and appears in the ledger.

**Validates: Requirements 5.2**

### Property 3: Reset removes only marked objects

For any site state that mixes marked and unmarked objects, reset deletes every marked object and leaves every unmarked object unchanged.

**Validates: Requirements 5.3**

### Property 4: Seed then reset restores the site

For any site state without marked objects and any scenario set, seed followed by reset yields the original state.

**Validates: Requirements 5.3**

### Property 5: Guard refuses unknown sites before any write

For any site URL and allowlist where the URL is not in the allowlist, or the allowlist is empty or missing, the run is refused and the adapter records zero write commands.

**Validates: Requirements 5.5, 5.6**

### Property 6: Dry-run sends no write

For any scenario set and site state, a dry-run records zero write commands and lists exactly the changes a real run would make.

**Validates: Requirements 5.7**

### Property 7: Each planted problem has an expected result

For any valid scenario set, every planted problem yields exactly one expected-results entry with an issue key, finding concern, phase and depth, and every style project yields an expected style.

**Validates: Requirements 2.2, 6.1**

### Property 8: Expected-results round trip

For any expected-results value, serialising it to JSON and parsing it gives an equal value.

**Validates: Requirements 6.2**

### Property 9: Verify reports every missing object and fails

For any expected-results file and any site state with a subset of objects removed, verify reports exactly the removed objects and exits non-zero when that subset is non-empty.

**Validates: Requirements 6.3, 6.6**

### Property 10: Planted-problem cases are schema-valid

For any scenario file, the style limits of Requirement 1 hold (Ad hoc has at most four statuses and one link; Kanban has no sprints; Scrum has one closed, one active and one future sprint) and each style project covers all seven phases.

**Validates: Requirements 1.2, 1.3, 1.6, 2.1**

### Property 11: Failures report the operation and status only

For any failing `twg` call and any output body, the reported message contains the operation name and exit status and does not contain the body.

**Validates: Requirements 5.4, 5.8**

### Property 12: Seed data uses only reserved addresses

For any scenario file, every email address ends in `@example.com`.

**Validates: Requirements 8.1**

### Property 13: No credential is read, written or logged

For any run (including failing runs) and any secret-like value planted in the process environment or in `twg` output, the adapter's child environment holds only `TWG_AGENT_DEFAULTS` and the inherited session settings the test allows, and the console output, run log, report files, ledger and expected-results file contain the value in no place.

**Validates: Requirements 5.4, 9.15, 9.16**

### Property 20: Every twg call carries `--site` from the allowlist

For any command sequence produced by seed, reset, verify or run-all, every `twg` invocation includes `--site` with a value that is in the allowlist.

**Validates: Requirements 9.11, 11.1**

### Property 21: No write touches an object without the seed marker

For any site state that mixes marked objects, unmarked demo objects and existing project keys, every write, transition, link and delete command targets only an object that carries the marker or one that the run itself created, and a pre-existing unmarked project with a configured key stops the run before any write.

**Validates: Requirements 11.3, 11.4**

### Property 22: Missing admin setup selects a fallback and is reported

For any site state in which some admin-setup elements are missing, preflight selects a fallback type for exactly the missing elements, and the report lists each of them as a limitation.

**Validates: Requirements 11.5, 11.6**

### Property 14: Exit status is zero exactly when all required checks pass

For any set of check results, run-all exits with 0 if and only if every required check passed, and exits non-zero in every other case, including a failed preflight and a poll timeout.

**Validates: Requirements 9.2, 9.4, 9.10**

### Property 15: No delete without `--reset`

For any scenario set and site state, a run-all without `--reset` records zero delete commands; with `--reset` every delete targets an object that carries the marker.

**Validates: Requirements 9.12, 9.13**

### Property 16: One report entry per planted problem

For any scenario set and any mix of results (pass, fail, skip), the report contains exactly one entry for each planted problem, with a linked issue key, expected and actual values and a result, and the per-project and total counts equal the number of entries by result.

**Validates: Requirements 9.7, 9.8**

### Property 17: Run-all is idempotent on an unchanged site

For any scenario set, a second run-all on the unchanged site creates zero objects.

**Validates: Requirements 9.14**

### Property 18: Domain pages link only to their own project, and Ad hoc has no process pages

For any valid scenario set, every domain-space page links only to issues of its own project, the Ad hoc domain space has no process page, and each cross-domain link names two issues of different projects.

**Validates: Requirements 10.5, 10.6, 3.3**

### Property 19: Invalid scenario files stop the run before any write

For any scenario directory in which a file is missing or contains invalid JSON, the run stops, the message names that file, and the adapter records zero write commands.

**Validates: Requirements 10.10**

## Testing Strategy

All tests use a fake `twg` adapter (an in-memory site that records each command and its flags); no test starts `twg.exe`. Property-based tests cover the pure and fake-backed logic: planner, ledger, guard, preflight and fallback selection, seeder idempotency, reset selection, expected-results build and comparison, error reporting. Use `node:test` with `fast-check`, at least 100 runs per property, one test per property, tagged `Feature: phase-advisor-test-env, Property N: <text>`.

Unit and example tests cover: the run-all step order, the latest-report copy and the per-run folders, the poll timeout message, the five domain rows and the cross-domain link, the adapter's spawn arguments, environment and JSON and error parsing (with a stubbed process), the `twg doctor` failure message, each style project setup against the fake adapter, the capability-missing message, the graph retry and skipped paths, and the report comparison with a stored report.

Integration tests run once, manually, against the allowlisted developer site with a real `twg login` session: seed, seed again (zero created), verify, reset, with the dry-run first. Jira and Confluence behaviour, back-dating limits and graph delay are checked there, not by property tests, because they belong to the external services.
