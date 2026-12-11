# phase-advisor-test-env

```mermaid
flowchart TD
  %% type: command-line user
  Operator[/Operator/]
  %% detail: phase-advisor-test-env/run-control
  %% type: Node.js command line
  RunControl[Run control]
  %% detail: phase-advisor-test-env/seeding
  %% type: Node.js modules
  Seeding[Seeding and reset]
  %% detail: phase-advisor-test-env/verification
  %% type: Node.js modules
  Verification[Verification]
  JiraApi[[Atlassian Cloud site, reached through twg]]
  PhaseAdvisor[[Phase Advisor app]]
  %% type: Node.js module that spawns twg.exe
  TwgAdapter[TWG CLI adapter]
  Operator -->|seed, reset, verify, dry-run, run-all commands| RunControl
  RunControl -->|summary, latest report path, exit status| Operator
  RunControl -->|run plan, fallback types, reset request, trigger request| Seeding
  Seeding -->|run result, created counts| RunControl
  RunControl -->|verify and poll request, timeout| Verification
  Verification -->|verify report, per-scenario poll results, exit status| RunControl
  Seeding -->|issue keys, planted problems, limitations| Verification
  Seeding -->|projects, boards, issues, transitions, links, marker ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· REST| JiraApi
  Verification -->|object reads ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· REST| JiraApi
  JiraApi -->|issues, changelog, links| Verification
  Verification -->|panel report request| PhaseAdvisor
  PhaseAdvisor -->|findings, style, depth| Verification
  RunControl -->|doctor and read requests for preflight| TwgAdapter
  TwgAdapter -->|doctor result, issue types, link types, transitions| RunControl
  Seeding -->|twg write commands, marker| TwgAdapter
  TwgAdapter -->|command results, created ids, error status| Seeding
  Verification -->|twg read commands| TwgAdapter
  TwgAdapter -->|issues, pages, comments, relations| Verification
  TwgAdapter -->|twg commands ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â· OAuth session, HTTPS| JiraApi
  JiraApi -->|JSON output| TwgAdapter
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| Operator | Runs the seed, reset, verify, dry-run and run-all commands (the coding agent for run-all) and reads the summary and latest.md | R105 R107 R109 | approved | - |
| RunControl | Subsystem: parses the command, loads the single config file, refuses non-allowlisted sites, runs preflight through the TWG CLI adapter, builds the desired state from the scenario files, orchestrates run-all, writes the log and the results report and prints the result | R101 R105 R107 R109 R110 R111 | approved | - |
| Seeding | Subsystem: creates the style projects, domain content, issues, spaces, pages, links and real transitions through twg commands, records every created id under the PA-TEST marker, performs the scenario triggers, and resets only marked objects | R101 R102 R103 R105 R108 R109 R110 R111 | approved | - |
| Verification | Subsystem: checks that expected objects exist, polls for the Phase Advisor output with a timeout, checks Teamwork Graph visibility with retry, compares the Phase Advisor report with the expected results and sets the exit status; all reads go through the TWG CLI adapter | R104 R106 R109 R110 R111 | approved | - |
| JiraApi | The Atlassian Cloud site (Jira, Confluence, Teamwork Graph) that twg talks to with the user's OAuth session; target of every write and read | R101 R102 R103 R104 R111 | approved | - |
| PhaseAdvisor | The Phase Advisor Forge app under test: source of the panel report | R106 | approved | - |
| TwgAdapter | Spawns twg.exe with TWG_AGENT_DEFAULTS=1, always passes --site from the allowlist, passes the proxy and CA certificate variables to the child process, parses the JSON output, reads the doctor report when doctor exits with status 1, maps failures to an operation name and exit status without the response body, allows only read commands in dry-run, and never reads or logs a credential (the OAuth session belongs to twg login) | R105 R109 R111 | approved | src/twg-adapter.js, test/twg-adapter.property.test.js, test/twg-adapter.unit.test.js |

| Requirement | Statement |
|---|---|
| R101 | One Jira project per management style (Scrum, Kanban, V-model / regulated, Hybrid, Ad hoc), each with the board, issue types, link types and workflow its style needs; where the one-time admin setup is missing, the closest fallback type is used and reported. |
| R102 | Every lifecycle phase has issues, and every planted problem exists at least once, created through real transitions where the changelog matters. |
| R103 | One Confluence space holds dummy process pages that are linked to Jira issues. |
| R104 | Teamwork Graph relations derived from the seeded objects are checked and reported as visible, not visible or skipped. |
| R105 | Seeding is idempotent, marks every object, can be reset, writes only to allowlisted sites, uses only the signed-in twg session and has a dry-run mode. |
| R106 | An expected-results file lists every planted problem; the verify command compares it with the site and with the Phase Advisor report and fails on any mismatch. |
| R107 | A judge can reproduce the environment on their own site with one configuration file that holds no secret. |
| R108 | All data is invented, and the documentation states the steps, limitations and demo order. |
| R109 | The coding agent runs one non-interactive run-all command (preflight, seed, trigger, poll with timeout, verify, report); the user reviews latest.md. No credential reaches logs or reports, the exit status is 0 only when every required check passes, and nothing is deleted without --reset. The config field styles can limit run-all, verify and seed to the listed styles (kanban, vmodel, scrum). |
| R110 | Each style project models its own invented product domain with its own Confluence space, loaded only from scenario files, with at least one cross-domain dependency link; the Ad hoc domain space holds no process pages. |
| R111 | Every read and write goes through the TWG CLI with the user's OAuth session on an allowlisted site (passed with --site on every call); preflight runs twg doctor, checks free project keys and the admin setup, and no object without the PA-TEST marker is modified. |
