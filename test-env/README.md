# Phase Advisor Test Environment

Dummy Jira, Confluence and Teamwork Graph data for testing the Phase Advisor Forge app (spec `codegeist-phase-advisor`) and for recording the demo video. A Node.js command-line tool builds, resets and checks the data. Every read and write goes through the Teamwork Graph CLI `twg`, using your OAuth session. The tool needs no API token and no environment variable. All data is invented; email addresses use `example.com`.

## Prerequisites

1. **Node.js 22** and the repository dependencies (`npm install`).
2. **`twg` 1.4.5 or later** on the PATH. Check with `twg --version`.
3. **Sign in once:** `twg login` (OAuth in the browser). Nothing else is needed. If the session expires, preflight stops before any write and tells you to run `twg login` again.
4. A site with Jira Software and Confluence, where your user may create projects and spaces. The demo site is `https://one-atlas-ibep.atlassian.net`.

## Admin setup (once, manual)

`twg` cannot create workflows, issue types or link types. A site administrator does this once:

| What | Names |
|---|---|
| Issue types | Requirement, Safety Goal, Test Case, Change Request |
| Link types | "is tested by", "implements", "derived from", "depends on" |
| Gated V-model workflow | Statuses including the gates `Gate Review` and `Verified` (override the names with `adminSetup.gatedStatuses` in the config) |
| Dummy accounts | Invite the five people in `scenarios/shared.json` (`alex.example@example.com`, `blake.sample@example.com`, `casey.demo@example.com`, `drew.placeholder@example.com`, `emery.test@example.com`). List the addresses in `dummyAccounts` in the config so preflight can check them |

**If you skip it:** preflight selects the closest existing type for each missing element and records it as a limitation in the report. It does not fail.

| Missing | Fallback |
|---|---|
| Requirement, Safety Goal | Story |
| Test Case | Bug |
| Change Request | Task |
| "is tested by", "implements", "derived from" | Relates |
| "depends on" | Blocks |
| Gated workflow | The default workflow |

Missing dummy accounts are a failed preflight check, not a fallback.

## Config file and allowlist

One file, `test-env/config.json`, with no secret. Sample:

```json
{
  "siteUrl": "https://one-atlas-ibep.atlassian.net",
  "allowlist": ["https://one-atlas-ibep.atlassian.net"],
  "twgProfile": "default",
  "spaceKey": "PATEST",
  "projectKeys": { "scrum": "PAS", "kanban": "PAK", "vmodel": "PAV", "hybrid": "PAH", "adhoc": "PAA" },
  "domainSpaceKeys": { "scrum": "PASD", "kanban": "PAKD", "vmodel": "PAVD", "hybrid": "PAHD", "adhoc": "PAAD" },
  "graphWaitSeconds": 300,
  "pollTimeoutSeconds": 600,
  "resultsDir": "test-env/results",
  "reportSource": "action",
  "dummyAccounts": ["alex.example@example.com", "blake.sample@example.com"]
}
```

Optional fields: `adminSetup.gatedStatuses`, `projectTemplates` (see Limitations), `leadAccountId`, `scenarioDir`.

**Allowlist.** The tool writes only to a site listed in `allowlist`. An empty or missing list, or a `siteUrl` not on it, stops the run before any request and names the URL. To use your own site, set `siteUrl` and put the same URL in `allowlist`. Every `twg` call carries `--site <siteUrl>`.

**Safety.** Every created object carries the marker `PA-TEST` (label on issues, title prefix on pages and spaces). The tool modifies and deletes only marked objects. If one of the project keys PAS, PAK, PAV, PAH or PAA already exists without the marker, preflight stops and names the key. Existing demo projects are never touched.

## Commands

Run from the repository root.

```powershell
node bin/pa-test-env.js <command> [--config <file>] [--dry-run] [--style <name>]
```

| Command | What it does |
|---|---|
| `seed` | Creates the missing projects, spaces, pages, issues, links and transitions. A second run creates zero objects. |
| `reset` | Deletes marked objects only (ledger ids plus a search for the marker). `--recreate` seeds again afterwards. |
| `verify` | Checks that every expected object exists, checks Teamwork Graph visibility, compares the Phase Advisor report. Writes the report. |
| `run-all` | Preflight, seed, triggers, poll, verify, report, with no prompts. `--reset` deletes marked objects first; without it nothing is deleted. |
| `--dry-run` | Lists the planned changes and sends no write request. Reads (`twg doctor`, queries) still run. |
| `--style <name>` | Limits the run to one style (`scrum`, `kanban`, `vmodel`, `hybrid`, `adhoc`). Without it, the optional config field `styles` (for example `["kanban","vmodel","scrum"]`) limits `run-all`, `verify` and `seed`; with neither, all five styles are used. |

### Exit codes

| Code | Meaning |
|---|---|
| 0 | Every required check passed. Skipped graph checks are not required. |
| 1 | A check failed. |
| 2 | Configuration, preflight or safety refusal (bad config, site not on the allowlist, expired session, key in use, missing scenario file). |
| 3 | A `twg` request failed. The message holds the operation name and exit status only. A repeated `seed` continues where it stopped. |

## How the agent runs it

After `twg login` and writing `test-env/config.json`, the coding agent runs:

```powershell
node bin/pa-test-env.js run-all --config test-env/config.json --dry-run  # plan only, no write
node bin/pa-test-env.js run-all --config test-env/config.json            # normal run
node bin/pa-test-env.js run-all --config test-env/config.json --reset    # rebuild from marked objects
```

**The user reads `test-env/results/latest.md`.** It has the summary of passed, failed and skipped checks (total and per style project), one entry per planted problem (issue link, expected and actual finding, style, phase, depth, result, reason) and the fallback types in use. `latest.json` is the same in machine-readable form. Earlier runs stay in `test-env/results/<run-id>/` with `report.md`, `report.json` and `run.log` (one line per step: timestamp, step, outcome).

## Teamwork Graph

Seeding creates Jira and Confluence objects and links: issue links, parent links, page-to-issue links, assignees and goals where the site supports them. The Teamwork Graph **derives** its relations from these objects. The tool never writes to the graph. `verify` only reads it and reports each expected relation as visible, not visible (relation type and both ids) or skipped. It retries until `graphWaitSeconds`, because the graph updates with a delay. On a site without graph access the graph checks are skipped.

## Scenarios

Five style projects on one site, each with its own invented product and Confluence space. All data is in `test-env/scenarios/*.json`; the code holds none.

| Style | Product | Project | Domain space | Expected style | Expected depth |
|---|---|---|---|---|---|
| Scrum | Mobile banking app | PAS | PASD | Scrum | Deep |
| Kanban | Web shop operations | PAK | PAKD | Kanban | Partial |
| V-model / regulated | Automotive brake ECU (ISO 26262, ASPICE) | PAV | PAVD | V-model / regulated | Deep |
| Hybrid | Vehicle infotainment system | PAH | PAHD | Hybrid | Partial |
| Ad hoc | Marketing website | PAA | PAAD | Ad hoc | Generic |

The shared process space `PATEST` holds the definition of done, review gate checklist, ISO 26262, ASPICE and two design decision pages. Domain pages link only to issues of their own project. The Ad hoc project has no process pages. One cross-domain link: the infotainment issue (PAH) "depends on" a brake ECU interface issue (PAV).

### Planted problems

| Problem id | Case | Project | Tests (`codegeist-phase-advisor`) |
|---|---|---|---|
| `missing-ac` | Story in the active sprint without acceptance criteria | PAS | Requirement 19 (lifecycle model) |
| `backward-move` | Status moved from Done back to In Progress | PAS | Requirement 20 (ticket state) |
| `carry-over` | Story moved through two sprints without finishing. **Not seeded for now: needs a sprint that closes while the issue is open.** | PAS | Requirement 20 |
| `resolution-early` | Resolution set while not in a done status | PAK | Requirement 20 |
| `aging-item` | Open long past its due date | PAK | Requirements 19, 20 |
| `skipped-phase` | Status jumps from Implementation to Done, skipping Test and Review | PAV | Requirement 20 |
| `open-linked-test` | Requirement Done while its linked test case is open | PAV | Requirement 20 |
| `missing-trace` | Requirement without an "is tested by" link | PAV | Requirements 3 (automotive), 19 |
| `parent-ahead` | Parent epic Done while a child story is open | PAH | Requirement 20 |
| `generic-only` | Issue with no similar issues, pages or process reference | PAA | Requirements 9 (topic depth), 11 (generic checks) |

Style detection (expected style per project) tests Requirement 21. Requirements 12 (automatic analysis on status change) and 22 (configurable mapping) are tested by the trigger transitions and the manual checklist.

The expected finding, phase and depth of each case are in `test-env/expected-results.json`, built by `seed`.

## Follow-up: align expected results with the current Phase Advisor

The expected results in `test-env/expected-results.json` and the scenario files still describe the earlier Phase Advisor design. They must move to:

- **The BIKE project.** The expected findings are to be recorded against the BIKE project instead of the five style projects (PAS, PAK, PAV, PAH, PAA).
- **The `block:` labels.** Issues carry `block:` labels that tie them to architecture blocks, and the expected findings must cite them.
- **The pack risks.** The expected findings must match the risks from the pack, not the earlier planted-problem list.

This is a change to the spec `phase-advisor-test-env`, not to `codegeist-phase-advisor`. Until it is made, treat the planted-problem table and the expected results below as out of date.

## Limitations

- **No back-dating.** `twg` cannot set created or resolved dates. Aging uses an old due date. Values that cannot be back-dated are recorded as limitations in `expected-results.json` and the report.
- **`carry-over` is not seeded for now.** Jira cannot add an issue to a closed sprint, and Sprint 1 is already closed on the live site, so the planted problem was removed from `scrum-mobile-banking.json` and `expected-results.json` (issue PAS-12 stays, without a planted problem). To bring it back: on a fresh site (after `reset`), seed so that the issue is put into Sprint 1 while it is still open, then close Sprint 1 with the issue unfinished and move it to Sprint 2. Then add this to the issue `pas-story-carry-over` in the scenario file and run `seed` to rebuild the expected results:
  ```json
  "plantedProblem": { "id": "carry-over", "expectedFinding": "Story moved through two sprints without finishing", "expectedPhase": "implementation", "expectedDepth": "Deep", "limitation": "Sprint moves are real, but the sprint close date cannot be back-dated" }
  ```
- **Dummy-account check is off in the demo config.** `test-env/config.json` has no `dummyAccounts`, so preflight does not check that the five scenario people exist on the site.
- **Graph delay.** Teamwork Graph relations appear some time after seeding. `verify` retries up to `graphWaitSeconds` and then reports "not visible".
- **Fallback types.** Each fallback type in use (see Admin setup) is listed in the report as a limitation. Detection that depends on the real type or workflow can then differ from the expected result.
- **Known open points.**
  - The Ad hoc project uses a team-managed Kanban template, so it has a board, although the scenario describes it as having no board. The other Ad hoc limits (at most four statuses, at most one link) hold.
  - The project template keys are unverified on every site. If the site rejects one, override it with `projectTemplates` in the config (`{ "company": { "scrum": "...", "kanban": "...", "basic": "..." }, "team": { "kanban": "..." } }`).
  - The trigger transitions are derived from the planted-problem issues. Scenario files hold no separate `triggers` list unless you add one.
- **Phase Advisor output.** The app answers asynchronously. If no comment or panel report appears within `pollTimeoutSeconds`, that scenario fails with "no output within timeout" and the others continue.

## Manual checklist

Use this when the panel report cannot be read automatically (`report-comparer` points here).

1. Run `seed` (or `run-all --dry-run` to see the plan first), then confirm `verify` reports no missing object.
2. Install Phase Advisor on the site and open one issue of the project.
3. For each row of the planted-problem table, open the issue key from `test-env/expected-results.json`. Move it through the status named in its scenario file to trigger an analysis.
4. Wait for the advisory comment and open the Phase Advisor panel.
5. Check, per issue:
   - the finding for the planted problem is present and cites its evidence;
   - the management style matches the style table;
   - the depth level matches the style table (Deep, Partial or Generic);
   - the lifecycle phase matches `expectedPhase`;
   - the comment has at most seven findings, ordered by relevance;
   - for PAA `generic-only`, the advice is marked generic and not shown as an organization rule.
6. Record any mismatch with the issue key and the expected and actual value.

## Demo order

1. Show the site and the five projects with their domain spaces (`verify` passed, or `latest.md`).
2. **PAS, Scrum:** `missing-ac`, then `backward-move` (`carry-over` is not seeded for now). Shows style detection and Deep depth.
3. **PAK, Kanban:** `resolution-early`, `aging-item`. Partial depth.
4. **PAV, V-model:** `skipped-phase`, `open-linked-test`, `missing-trace`. Automotive checks and Deep depth.
5. **PAH, Hybrid:** `parent-ahead` and the cross-domain "depends on" link to PAV.
6. **PAA, Ad hoc:** `generic-only`. Generic depth, advice marked generic.
7. End with `test-env/results/latest.md` and the Teamwork Graph visibility lines.

## Submission description

Instructions for judges who want to rebuild the test data on their own Atlassian Cloud site. The tool runs on any site with Jira Software and Confluence where your user may create projects and spaces. It needs only the seed script, one configuration file and a `twg` session of that site.

### Prerequisites

1. Node.js 22 and `npm install` in the repository root.
2. `twg` 1.4.5 or later on the PATH (`twg --version`).
3. An Atlassian Cloud site with Jira Software and Confluence, and a user who may create projects and spaces.
4. Optional: the admin setup under "Admin setup" (issue types, link types, gated workflow, dummy accounts). Without it the tool uses fallback types and lists them as limitations in the report.

### Sign in

Run `twg login` once and finish the OAuth sign-in in the browser. There is no API token and no environment variable. Check the session with `twg doctor -o json`.

### Install the Phase Advisor

Install link (Sharing_Link): **PLACEHOLDER: `<Sharing_Link>` is not in the repository yet. Replace this line with the Forge distribution link before submitting.**

Open the link, choose your site, and confirm the install for Jira and Confluence. The seed script works without the app. Only the advice comparison and the manual checklist need it.

### Configuration: one file, no secret

1. Copy the sample from "Config file and allowlist" to `test-env/config.json`.
2. Set `siteUrl` to your site and put the same URL in `allowlist`. The tool writes only to an allowlisted site and stops before any request otherwise.
3. Change the project keys and space keys if they are taken. Set `twgProfile` to your `twg` profile name.

The file holds the allowlist, project keys, space keys and profile name. It holds no password, token or key.

### Commands

```powershell
node bin/pa-test-env.js run-all --config test-env/config.json --dry-run   # plan only, no write
node bin/pa-test-env.js run-all --config test-env/config.json             # seed, trigger, poll, verify, report
node bin/pa-test-env.js run-all --config test-env/config.json --reset     # delete marked objects first, then rebuild
```

Then read `test-env/results/latest.md`. To remove everything afterwards: `node bin/pa-test-env.js reset --config test-env/config.json`. Only objects with the `PA-TEST` marker are deleted.

### Expected duration

The duration depends on the site and has not been measured on a range of sites. The plan has about 156 create calls (projects, spaces, pages, issues, links), each one `twg` request. Plan for the seed step to take from several minutes to roughly half an hour on a slow or rate-limited site. A second run creates nothing and finishes faster. Add up to `graphWaitSeconds` (300 by default) for Teamwork Graph relations to appear, and up to `pollTimeoutSeconds` (600 by default) per scenario for Phase Advisor output. A `--dry-run` sends no write and takes seconds.

### Without Teamwork Graph access

If the site has no Teamwork Graph access, the graph checks are reported as skipped. Skipped checks do not make the run fail: the exit code is 0 when every other required check passes.
