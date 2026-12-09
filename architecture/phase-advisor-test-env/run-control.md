# phase-advisor-test-env/run-control

```mermaid
flowchart TD
  Operator[/Operator/]
  Seeding[Seeding and reset]
  Verification[Verification]
  %% type: Node.js entry point
  Cli[Command line]
  %% type: Node.js module
  ConfigGuard[Config and allowlist guard]
  %% type: Node.js module
  ScenarioPlanner[Seed planner]
  %% type: JSON files in the repository
  ScenarioFiles[(Scenario files)]
  %% type: Node.js module
  RunOrchestrator[Run-all orchestrator]
  %% type: Node.js module
  ReportWriter[Report writer]
  %% type: Node.js module that never logs credentials
  RunLog[Run log]
  %% type: JSON and Markdown files, git-ignored except latest sample
  ResultsStore[(Results folder)]
  TwgAdapter[TWG CLI adapter]
  Operator -->|seed, reset, verify, dry-run, run-all commands| Cli
  Cli -->|summary, latest report path, exit status| Operator
  Cli -->|config path, target site, mode| ConfigGuard
  ConfigGuard -->|validated config, preflight result, fallback types, write permission or refusal| Cli
  Cli -->|scenario request| ScenarioPlanner
  ScenarioPlanner -->|desired state, change list| Cli
  ScenarioPlanner -->|read scenarios| ScenarioFiles
  Cli -->|run-all request, reset flag| RunOrchestrator
  RunOrchestrator -->|run result, exit status| Cli
  RunOrchestrator -->|preflight request| ConfigGuard
  RunOrchestrator -->|scenario request| ScenarioPlanner
  RunOrchestrator -->|step entries| RunLog
  RunOrchestrator -->|run result, poll results, verify report| ReportWriter
  ReportWriter -->|write latest and per-run report| ResultsStore
  RunLog -->|log file by run id| ResultsStore
  Cli -->|run plan, fallback types, reset request, trigger request| Seeding
  Seeding -->|run result, created counts| Cli
  RunOrchestrator -->|run plan, fallback types, reset request, trigger request| Seeding
  Seeding -->|run result, created counts| RunOrchestrator
  Cli -->|verify and poll request, timeout| Verification
  Verification -->|verify report, per-scenario poll results, exit status| Cli
  RunOrchestrator -->|verify and poll request, timeout| Verification
  Verification -->|verify report, per-scenario poll results, exit status| RunOrchestrator
  ConfigGuard -->|doctor and read requests for preflight| TwgAdapter
  TwgAdapter -->|doctor result, issue types, link types, transitions| ConfigGuard
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Operator |  |  | approved | - |
| Seeding |  |  | approved | - |
| Verification |  |  | approved | - |
| Cli | Parses seed, reset, verify, dry-run and run-all (with --reset), loads the ledger at start, calls the guard before any write, limits the run to the styles listed in the config field styles, passes the plan and the fallback types to Seeding or the run to the orchestrator, prints the summary and returns a non-zero exit status on failure | R105 R106 R109 | approved | src/cli.js, bin/pa-test-env.js, test/cli.test.js, test/styles.test.js |
| ConfigGuard | Loads the config file (site URL, project keys, space key, allowlist, TWG profile name, graph wait time, optional styles list; no secret), stops before any write when the site is not in the allowlist or the allowlist is empty or missing; runs preflight: twg doctor -o json with connectivity.ok, site allowlisted, project keys PAS, PAK, PAV, PAH, PAA free or marked, accounts present, admin setup present (issue types, link types, gated workflow, read through the adapter), and selects a fallback type for each missing element per project from that project's own issue type names; names each failed check and tells the user to run twg login when the session is missing | R105 R107 R109 R111 | approved | src/config-guard.js, test/config-guard.preflight.property.test.js, test/config-guard.preflight.test.js, test/config-guard.property.test.js, test/config-guard.test.js, test/styles.test.js |
| ScenarioPlanner | Builds the desired state of projects, domain spaces, issues, pages and links from the scenario files only (no scenario data in code) and, with the ledger counts, the list of changes shown in dry-run | R101 R102 R103 R105 R110 | approved | src/scenario-planner.js, test/scenario-planner.test.js |
| ScenarioFiles | Holds one JSON file per style project (its product domain, domain-space pages, issues, phase, layer, links, planted problem and expected result) and one for the shared pages and people, under test-env/scenarios/; a missing or invalid file stops the run before any write | R101 R102 R103 R108 R109 R110 | approved | src/scenario-files.js, test/scenario-files.test.js, test-env/scenarios/ |
| RunOrchestrator | Runs run-all in a fixed order without prompts: preflight, seed (reset first only with --reset), trigger transitions, poll for Phase Advisor output until the timeout, verify, report; marks a scenario failed with "no output within timeout" and continues; sets exit 0 only when every required check passed | R109 | approved | src/run-orchestrator.js, test/run-orchestrator.steps.test.js, test/run-orchestrator.test.js |
| ReportWriter | Writes the Results_Report as Markdown and JSON: summary per project and total, one entry per planted problem (linked key, expected and actual finding, style, phase, depth, result, reason) and the fallback types in use as limitations; copies it to test-env/results/latest.md and latest.json and keeps earlier runs under test-env/results/<run-id>/ | R109 R111 | approved | src/report-writer.js, test/report-writer.test.js |
| RunLog | Writes one entry per step (timestamp, step, outcome) to a file named by the run id; contains no credential because none is ever read | R109 | approved | src/run-log.js, test/run-log.test.js |
| ResultsStore | Holds latest.md, latest.json and one folder per run id with the report and the log | R109 | approved | src/results-store.js, test/results-store.test.js, test-env/results/ |
| TwgAdapter |  |  | approved | src/twg-adapter.js, test/twg-adapter.property.test.js, test/twg-adapter.unit.test.js |
