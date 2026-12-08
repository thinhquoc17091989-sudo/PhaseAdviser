# platform

```mermaid
flowchart TB
  seedtool[Seed tool · Node.js 22, JavaScript modules, node:test with fast-check]
  twg[[twg CLI]]
  files[(Scenario, expected-results and ledger files)]
  site[[Atlassian Cloud developer site]]
  advisor[[Phase Advisor Forge app]]
  pc[Runs on · Developer PC]
  seedtool -->|read, write| files
  seedtool -->|twg commands, JSON output · process spawn| twg
  twg -->|REST · HTTPS, OAuth session from twg login| site
  seedtool -->|panel report · HTTPS or stored file| advisor
```

| Box | Kind | Built with | Holds | Why | Source | Status |
|---|---|---|---|---|---|---|
| seedtool | runtime | Node.js 22, JavaScript modules, node:test with fast-check | run-control, seeding, verification, twg-adapter | Same language as the Forge app, so judges need no second toolchain | assumed | approved |
| twg | external | Teamwork Graph CLI twg 1.4.5 or later | - | Every read and write goes through it with the user's OAuth session, so no API token exists; the user installs it and runs twg login once | prompt | approved |
| files | store | JSON and Markdown files | scenario-files, expected-results, ledger, results-store | Readable as a checklist, versioned in the repository except the ledger and run results; test-env/results holds latest.md, latest.json and one folder per run id | assumed | approved |
| site | external | Atlassian Cloud | jira-api | The developer site (allowlisted, for example one-atlas-ibep.atlassian.net) is the target and is not ours to build; Confluence and the Teamwork Graph are reached through the same site | prompt | approved |
| advisor | external | Forge app | phase-advisor | The app under test, built in spec codegeist-phase-advisor | prompt | approved |
| pc | host | Developer PC | seedtool, twg, files | The tool runs from the command line; no server is needed | assumed | approved |
