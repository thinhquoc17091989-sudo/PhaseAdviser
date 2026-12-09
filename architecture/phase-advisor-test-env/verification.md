# phase-advisor-test-env/verification

```mermaid
flowchart TD
  RunControl[Run control]
  Seeding[Seeding and reset]
  JiraApi[[Jira Cloud REST and agile API]]
  ConfluenceApi[[Confluence REST]]
  TeamworkGraph[[Teamwork Graph API]]
  PhaseAdvisor[[Phase Advisor app]]
  %% type: Node.js module
  VerifyRunner[Verify runner]
  %% type: JSON file in the repository
  ExpectedResults[(Expected-results file)]
  %% type: Node.js module
  ObjectChecker[Object checker]
  %% type: Node.js module
  GraphChecker[Graph visibility checker]
  %% type: Node.js module
  ReportComparer[Report comparer]
  %% type: Node.js module
  OutputPoller[Output poller]
  TwgAdapter[TWG CLI adapter]
  RunControl -->|verify and poll request, timeout| VerifyRunner
  VerifyRunner -->|verify report, per-scenario poll results, exit status| RunControl
  Seeding -->|issue keys, planted problems, limitations| ExpectedResults
  VerifyRunner -->|read expectations| ExpectedResults
  VerifyRunner -->|expected objects| ObjectChecker
  ObjectChecker -->|missing objects| VerifyRunner
  VerifyRunner -->|expected relations, wait time| GraphChecker
  GraphChecker -->|visible, not visible, skipped| VerifyRunner
  VerifyRunner -->|scenarios to wait for, timeout| OutputPoller
  OutputPoller -->|found, no output within timeout| VerifyRunner
  OutputPoller -->|comment reads · REST| JiraApi
  VerifyRunner -->|expected findings, style, depth| ReportComparer
  ReportComparer -->|match, mismatch| VerifyRunner
  ObjectChecker -->|object reads · REST| JiraApi
  JiraApi -->|issues, changelog, links| ObjectChecker
  ObjectChecker -->|page reads · REST| ConfluenceApi
  ConfluenceApi -->|pages, properties| ObjectChecker
  GraphChecker -->|relation queries · TWG API| TeamworkGraph
  TeamworkGraph -->|relations| GraphChecker
  ReportComparer -->|panel report request| PhaseAdvisor
  PhaseAdvisor -->|findings, style, depth| ReportComparer
  ObjectChecker -->|twg read commands for issues, pages, links| TwgAdapter
  TwgAdapter -->|issues, changelog, links, pages| ObjectChecker
  GraphChecker -->|twg graph relation queries| TwgAdapter
  TwgAdapter -->|relations| GraphChecker
  OutputPoller -->|twg comment reads| TwgAdapter
  TwgAdapter -->|comments| OutputPoller
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| RunControl |  |  | approved | - |
| Seeding |  |  | approved | - |
| JiraApi |  |  | approved | - |
| ConfluenceApi |  |  | approved | - |
| TeamworkGraph |  |  | approved | - |
| PhaseAdvisor |  |  | approved | - |
| VerifyRunner | Runs the polling and the three checks for the styles the config lists, collects each result, and returns a non-zero exit status when any check fails | R104 R106 R109 | approved | src/verify-runner.js, test/styles.test.js, test/verify-runner.aggregation.test.js, test/verify-runner.test.js |
| ExpectedResults | Machine-readable checklist: per style project the expected style, and per planted problem the issue key, finding concern, phase and depth, plus recorded limitations and fallback types in use | R102 R106 R111 | approved | src/expected-results.js, test/expected-results.test.js, test-env/expected-results.json |
| ObjectChecker | Checks through twg read commands that every expected project, issue, status item, page, domain space and link (including the cross-domain link) exists and carries the marker, and names each missing object | R106 R110 R111 | approved | src/object-checker.js, test/styles.test.js |
| GraphChecker | Queries the Teamwork Graph through twg for each expected relation, retries until the configured wait time, reports the type and both object ids when not visible, and reports skipped when the site has no graph access; includes the cross-domain link as visible, not visible or skipped | R104 R107 R110 R111 | approved | src/graph-checker.js, test/graph-checker.test.js |
| ReportComparer | Reads the panel report (through the action when reachable, else a stored dry-run report), compares findings, style and depth with the expected results, and points to the manual checklist when no report can be read | R106 | approved | src/report-comparer.js, test/report-comparer.cases.test.js, test/report-comparer.test.js |
| OutputPoller | Polls the advisory comments (and the panel report) of each seeded scenario through twg until all are found or the configured timeout in seconds ends; a scenario without output is failed with "no output within timeout" and the others continue | R109 R111 | approved | src/output-poller.js, test/output-poller.test.js |
| TwgAdapter |  |  | approved | src/twg-adapter.js, test/twg-adapter.property.test.js, test/twg-adapter.unit.test.js |
