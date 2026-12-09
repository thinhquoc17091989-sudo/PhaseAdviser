# phase-advisor-test-env/seeding

```mermaid
flowchart TD
  RunControl[Run control]
  Verification[Verification]
  JiraApi[[Jira Cloud REST and agile API]]
  ConfluenceApi[[Confluence REST]]
  %% type: Node.js module
  SeedRunner[Seed runner]
  %% type: Node.js module
  JiraSeeder[Jira seeder]
  %% type: Node.js module
  ConfluenceSeeder[Confluence seeder]
  %% type: Node.js module
  LinkSeeder[Link and traceability seeder]
  %% type: Node.js module
  TransitionDriver[Transition driver]
  %% type: JSON state file outside the repository
  Ledger[(Marker and state ledger)]
  %% type: Node.js module
  ResetTool[Reset tool]
  TwgAdapter[TWG CLI adapter]
  RunControl -->|run plan, fallback types, reset request, trigger request| SeedRunner
  SeedRunner -->|run result, created counts| RunControl
  SeedRunner -->|projects, boards, issues| JiraSeeder
  SeedRunner -->|space, pages| ConfluenceSeeder
  SeedRunner -->|issue links, page links, goals| LinkSeeder
  SeedRunner -->|status paths for planted problems| TransitionDriver
  SeedRunner -->|reset request| ResetTool
  Ledger -->|created keys, limitations| SeedRunner
  SeedRunner -->|issue keys, planted problems, limitations| Verification
  JiraSeeder -->|lookup, record created ids| Ledger
  ConfluenceSeeder -->|lookup, record created ids| Ledger
  LinkSeeder -->|lookup, record created links| Ledger
  TransitionDriver -->|lookup, record done transitions| Ledger
  ResetTool -->|list marked ids, clear| Ledger
  JiraSeeder -->|projects, boards, sprints, issues, marker label · REST| JiraApi
  ConfluenceSeeder -->|space, pages, marker title prefix · REST| ConfluenceApi
  LinkSeeder -->|issue links, parent links · REST| JiraApi
  LinkSeeder -->|page to issue links, page properties · REST| ConfluenceApi
  TransitionDriver -->|transitions, resolution · REST| JiraApi
  ResetTool -->|search by marker, delete · REST| JiraApi
  ResetTool -->|search by marker, delete · REST| ConfluenceApi
  JiraSeeder -->|jira space create, board create, sprint create, update, complete, space version create, workitem create-bulk, marker label| TwgAdapter
  ConfluenceSeeder -->|confluence space create, content create, marker title prefix| TwgAdapter
  LinkSeeder -->|workitem link workitem, page to issue links| TwgAdapter
  TransitionDriver -->|workitem transition, resolution| TwgAdapter
  ResetTool -->|search by marker, workitem delete| TwgAdapter
  TwgAdapter -->|created ids, error status| JiraSeeder
  TwgAdapter -->|created ids, error status| ConfluenceSeeder
  TwgAdapter -->|link results, error status| LinkSeeder
  TwgAdapter -->|transition results, error status| TransitionDriver
  TwgAdapter -->|marked objects, delete results| ResetTool
```

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| RunControl |  |  | approved | - |
| Verification |  |  | approved | - |
| JiraApi |  |  | approved | - |
| ConfluenceApi |  |  | approved | - |
| SeedRunner | Runs the steps in order (projects, issues, pages, links, transitions), skips anything the ledger already holds, seeds only the styles the config lists, stops with the capability and project name when the site lacks one, passes the fallback types to the seeders, writes nothing in dry-run and passes keys and planted problems on for the expected-results file | R101 R102 R105 R111 | approved | src/seed-runner.js, test/seed-runner.test.js |
| JiraSeeder | Creates the five style projects (PAS, PAK, PAV, PAH, PAA) with jira space create, boards, sprints (create, update, complete; assigned by numeric sprint id, existing sprints adopted), versions and the issues with titles, components and versions of each project's product domain through workitem create-bulk, each with the PA-TEST label; uses the fallback issue types where the admin setup is missing; where Jira cannot set a parent link between issues on the same hierarchy level it creates a trace link ("derived from" or "implements") instead; a field the site rejects is recorded as a limitation and the run continues | R101 R102 R105 R108 R110 R111 | approved | src/jira-seeder.js, test/jira-seeder.test.js, test/seeding.hierarchy.test.js, test/seeding.jira.test.js |
| ConfluenceSeeder | Creates the shared process space and one domain space per product domain with confluence space create, and their pages with confluence content create, with no process pages in the Ad hoc domain space; every page is marked dummy and carries the PA-TEST title prefix | R103 R105 R108 R110 R111 | approved | src/confluence-seeder.js, test/confluence-seeder.test.js, test/seeding.confluence.test.js |
| LinkSeeder | Creates issue links with workitem link workitem (fallback link types where needed), parent links, page-to-issue links (domain pages only to issues of their own project; an existing page link is adopted, not repeated) and page properties so that every relation type Phase Advisor reads appears once; creates the cross-domain link; leaves the Ad hoc project and the generic-only case unlinked | R103 R104 R105 R110 R111 | approved | src/link-seeder.js, test/link-seeder.test.js, test/seeding.links.test.js |
| TransitionDriver | Moves issues with workitem transition so the changelog shows backward moves, skipped phases and resolution before done; reads the real issue status before skipping a step; on a trigger request performs the scenario-trigger transitions that start a Phase Advisor run; records values that twg cannot back-date as limitations | R102 R109 R111 | approved | src/transition-driver.js, test/transition-driver.test.js |
| Ledger | Holds the PA-TEST marker, created ids per object kind, completed steps and recorded limitations, so a repeated seed creates nothing and a reset knows what to remove | R105 | approved | src/ledger.js, test/ledger.test.js |
| ResetTool | Finds objects by the marker (ledger first, search as fallback) and deletes only those with workitem delete and the space delete command, never an object without the marker, then clears the ledger; recreates them on request | R105 R111 | approved | src/reset-tool.js, test/reset-tool.test.js |
| TwgAdapter |  |  | approved | src/twg-adapter.js, test/twg-adapter.property.test.js, test/twg-adapter.unit.test.js |
