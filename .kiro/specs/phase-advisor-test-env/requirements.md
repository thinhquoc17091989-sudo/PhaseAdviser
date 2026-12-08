# Requirements Document

## Introduction

The Test Environment is a reproducible set of dummy Jira, Confluence and Teamwork Graph data on an Atlassian Cloud developer site. It is used to test and verify the Phase Advisor Forge app (spec `codegeist-phase-advisor`, especially Requirements 12 to 22) and to record the demo video. A seed script creates, resets and verifies the data through the Teamwork Graph CLI `twg`, using the OAuth session of the signed-in user. Judges can run the same script on their own site after signing in with `twg` and allowlisting their site. This spec covers the environment and its scripts only. It does not change the Phase Advisor app.

## Glossary

- **Test_Environment**: The dummy data on the Target_Site, the Seed_Script, the Expected_Results file and the documentation.
- **Target_Site**: An Atlassian Cloud site on which the Test_Environment is created, for example the hackathon demo site `one-atlas-ibep.atlassian.net`, which already holds 25 demo projects.
- **Seed_Script**: The command-line script that creates, resets and verifies the Test_Environment by calling the TWG_CLI.
- **Style_Project**: A Jira project created for one Management_Style: Scrum, Kanban, V-model / regulated, Hybrid or Ad hoc, as defined in the `codegeist-phase-advisor` spec.
- **Process_Space**: The single Confluence space that holds the dummy process and standards pages.
- **Seed_Marker**: A label, property or title prefix (`PA-TEST`) that identifies an object created by the Seed_Script.
- **Planted_Problem**: A deliberately created defect in the data that Phase Advisor must detect: missing acceptance criteria, skipped phase, backward move, parent ahead of children, open linked test, resolution before done, aging item, carry-over, missing traceability, or generic-only case with no evidence.
- **Expected_Results**: A versioned file that lists, for each Planted_Problem and Style_Project, the expected finding, the expected Management_Style and the expected Depth_Level.
- **Verify_Command**: The Seed_Script command that compares the observed state of the Target_Site and the Phase Advisor output with the Expected_Results.
- **Site_Allowlist**: The configured list of Target_Site URLs on which the Seed_Script may write.
- **TWG_CLI**: The Teamwork Graph command-line tool `twg` (version 1.4.5 or later), through which the Seed_Script performs every read and write.
- **TWG_Session**: The OAuth sign-in of the user in the TWG_CLI, created by the user with `twg login`. The Seed_Script only checks the TWG_Session.
- **Admin_Setup**: A one-time, documented, manual step by a site administrator that creates what the TWG_CLI cannot create: the gated V-model workflow, the issue types Requirement, Safety Goal, Test Case and Change Request, and the link types "is tested by", "implements", "derived from" and "depends on".
- **Fallback_Type**: The closest existing issue type, link type or workflow that the Seed_Script uses when the Admin_Setup is not done.
- **Demo_Object**: Any object on the Target_Site that the Seed_Script did not create, including the existing demo projects and the projects HAM and TALLY.
- **Test_Agent**: The coding agent (Kiro) that runs the Run_All_Command without user interaction.
- **Run_All_Command**: The single non-interactive Seed_Script command (`run-all`) that performs Preflight, seeding, Scenario_Triggers, polling, verification and reporting.
- **Preflight**: The set of checks that run before any write request: a usable TWG_Session, Target_Site in the Site_Allowlist, project keys not yet in use, and required accounts and capabilities present.
- **Scenario_Trigger**: A Jira transition or change that the Seed_Script performs so that Phase Advisor starts an analysis run.
- **Run_Id**: A unique identifier of one Run_All_Command execution.
- **Run_Log**: The log file of one run, with one entry per step.
- **Results_Report**: The Markdown file and the JSON file that a run writes for the user to review.
- **Product_Domain**: The invented product that one Style_Project models: mobile banking app (Scrum, key PAS), web shop operations (Kanban, key PAK), automotive brake ECU (V-model / regulated, key PAV), vehicle infotainment system (Hybrid, key PAH) and marketing website (Ad hoc, key PAA).
- **Domain_Space**: The Confluence space that holds the pages of one Product_Domain.
- **Scenario_File**: A JSON file under `test-env/scenarios/` that holds the scenario data of one Style_Project, or the shared pages and people.
- **Cross_Domain_Link**: A dependency link between an issue of one Style_Project and an issue of another Style_Project.

## Requirements

### Requirement 1: Jira Style Projects

**User Story:** As a tester, I want one Jira project per management style, so that I can check the style scan and the style-specific advice.

#### Acceptance Criteria

1. WHEN the Seed_Script runs the seed command, THE Seed_Script SHALL create five Style_Projects: Scrum, Kanban, V-model / regulated, Hybrid and Ad hoc.
2. THE Seed_Script SHALL configure the Scrum project with a Scrum board, at least three sprints (one closed, one active, one future) and story points on stories.
3. THE Seed_Script SHALL configure the Kanban project with a Kanban board, a work-in-progress limit on at least one column and no sprints.
4. THE Seed_Script SHALL configure the V-model / regulated project with the issue types Requirement, Safety Goal, Test Case and Change Request, the link types "is tested by", "implements" and "derived from", and a workflow with gated transitions, as created by the Admin_Setup.
5. THE Seed_Script SHALL configure the Hybrid project with requirement and epic gates and Scrum stories on a Scrum board.
6. THE Seed_Script SHALL configure the Ad hoc project with at most four statuses, no board and at most one issue link in total.
7. IF the Target_Site lacks a Jira capability that a Style_Project needs (for example a Scrum board on a team-managed project), THEN THE Seed_Script SHALL stop with a message that names the capability and the project, except for the types covered by Requirement 11 criterion 5.

### Requirement 2: Lifecycle Coverage and Planted Problems

**User Story:** As a tester, I want issues in every phase and known defects planted, so that every detection of Phase Advisor has a case to test.

#### Acceptance Criteria

1. THE Seed_Script SHALL create in each Style_Project at least one issue in each of the seven Lifecycle_Phases, with at least one parent and child layer pair and at least two versions.
2. THE Seed_Script SHALL create at least one instance of each Planted_Problem in at least one Style_Project, and SHALL record the issue key, the Style_Project and the Planted_Problem name in the Expected_Results.
3. THE Seed_Script SHALL create the backward move and the resolution-before-done cases by transitioning issues through the Jira API so that the changelog shows the status items.
4. THE Seed_Script SHALL create the aging item and the carry-over case with a due date and sprint history that the Jira API permits, and SHALL record any value that the API cannot back-date as a limitation in the Expected_Results.
5. THE Seed_Script SHALL create the generic-only case as an issue in a project that has no similar resolved issues, no linked pages and no Process_Space reference.
6. THE Seed_Script SHALL create issues of the layers initiative, epic, story, task, bug and sub-task where the Style_Project issue types allow.

### Requirement 3: Confluence Process Content

**User Story:** As a tester, I want process pages linked to issues, so that Phase Advisor can build a Process_Profile and reach the Deep depth level.

#### Acceptance Criteria

1. THE Seed_Script SHALL create one Process_Space containing pages for the definition of done, the review gate checklist, the ISO 26262 process, the ASPICE process, and at least two design and architecture decision pages.
2. THE Seed_Script SHALL link each process page to at least one Jira issue through a Jira issue link, a smart link or a page property.
3. THE Seed_Script SHALL leave the Ad hoc project and the generic-only case without any Process_Space page that references them, so that the expected Depth_Level is Generic.
4. THE Seed_Script SHALL write only invented content in the pages and SHALL state in each page that the content is dummy data.

### Requirement 4: Teamwork Graph Relations

**User Story:** As a tester, I want to know which relations the Teamwork Graph shows, so that I can verify the graph evidence that Phase Advisor reads.

#### Acceptance Criteria

1. THE Test_Environment documentation SHALL state that seeding creates Jira and Confluence objects and links (issue links, parent links, page-to-issue links, assignees and Jira goals where the site supports them), and that the Teamwork Graph derives its relations from those objects and does not accept direct writes from the Seed_Script.
2. WHEN the Seed_Script runs the verify command, THE Seed_Script SHALL query the Teamwork Graph through the TWG_CLI for the seeded issues and pages and SHALL report each expected relation as visible or not visible.
3. IF a relation is not yet visible, THEN THE Seed_Script SHALL retry for up to a configured wait time and then report the relation as not visible with its type and the two object identifiers.
4. THE Seed_Script SHALL create relations between issues, pages, people and goals so that each relation type that Phase Advisor reads appears at least once.
5. THE Seed_Script SHALL use a fixed set of dummy people accounts that the Target_Site administrator creates or invites, and SHALL report a missing account before seeding.

### Requirement 5: Safe, Idempotent and Resettable Seeding

**User Story:** As a maintainer, I want seeding that is repeatable and safe, so that I can rebuild the environment at any time without touching real data.

#### Acceptance Criteria

1. WHEN the seed command runs a second time with no change, THE Seed_Script SHALL create no duplicate project, issue, page or link, and SHALL report the number of objects created as zero.
2. THE Seed_Script SHALL tag every object that the Seed_Script creates with the Seed_Marker.
3. WHEN the reset command runs, THE Seed_Script SHALL delete only the objects that carry the Seed_Marker and SHALL then recreate them on request.
4. THE Seed_Script SHALL use the TWG_Session for all access and SHALL request, store, print or log no credential, token or password in the repository, in logs, in the Run_Log, in the Results_Report or in the Expected_Results.
5. IF the configured Target_Site URL is not in the Site_Allowlist, THEN THE Seed_Script SHALL stop before any write request and report the rejected URL.
6. IF the Site_Allowlist is empty or missing, THEN THE Seed_Script SHALL stop before any write request.
7. THE Seed_Script SHALL support a dry-run mode that lists the planned changes and sends no write request.
8. IF a TWG_CLI call fails, THEN THE Seed_Script SHALL report the operation name and the exit status or HTTP status, omit the response body, and stop the run in a state that a repeated seed command completes.

### Requirement 6: Expected Results and Verification

**User Story:** As a tester, I want a documented expectation for every planted case, so that I can verify Phase Advisor against a checklist and automatically where possible.

#### Acceptance Criteria

1. THE Expected_Results SHALL list for each Style_Project the expected Management_Style and, for each Planted_Problem, the issue key, the expected Finding concern, the expected Phase and the expected Depth_Level.
2. THE Expected_Results SHALL be a machine-readable file that the Seed_Script reads and that a person can read as a checklist.
3. WHEN the verify command runs, THE Verify_Command SHALL check that every seeded object in the Expected_Results exists on the Target_Site, and SHALL report each missing object.
4. WHERE the Phase Advisor panel report is available through the `get-panel-report` action or a stored dry-run report, THE Verify_Command SHALL compare the findings, the Management_Style and the Depth_Level with the Expected_Results and report each match or mismatch.
5. WHERE the report cannot be read automatically, THE Test_Environment documentation SHALL provide a manual checklist with the steps to trigger the analysis and the expected comment content.
6. THE Verify_Command SHALL exit with a non-zero status when any check fails.

### Requirement 7: Judge Reproducibility

**User Story:** As a Codegeist judge, I want to reproduce the environment on my own site, so that I can see Phase Advisor work on realistic data.

#### Acceptance Criteria

1. THE Test_Environment SHALL run on any Atlassian Cloud site that has Jira Software, Confluence and permission for the TWG_Session user to create projects and spaces, using only the Seed_Script, a configuration file and a TWG_Session of that site.
2. THE Test_Environment documentation SHALL include a short section for the Submission description that states the prerequisites (including `twg login` and the Admin_Setup), the commands, the expected duration and the install of the Phase Advisor Sharing_Link.
3. WHERE a judge uses a site that has no Teamwork Graph access, THE Seed_Script SHALL skip the graph checks and report them as skipped.
4. THE Seed_Script SHALL run with a single configuration file that contains the Site_Allowlist, the project keys, the space keys and the TWG profile name, and no secret.

### Requirement 8: Dummy Data and Documentation

**User Story:** As a maintainer, I want invented data and clear instructions, so that the environment is safe to share and easy to operate.

#### Acceptance Criteria

1. THE Test_Environment SHALL contain only invented names, text and identifiers, with no real personal data and no data of a real company, and SHALL use the reserved domain `example.com` for any email address in seed data.
2. THE Test_Environment documentation SHALL describe how to set up the Target_Site, sign in with `twg login`, configure the Site_Allowlist, do the Admin_Setup, seed, reset, verify and run the dry-run mode.
3. THE Test_Environment documentation SHALL list each Planted_Problem with the Requirement of `codegeist-phase-advisor` that the Planted_Problem tests.
4. THE Test_Environment documentation SHALL list the known limitations, including values that the API cannot back-date, the Teamwork Graph delay and each Fallback_Type in use.
5. THE Test_Environment documentation SHALL describe the scenario order for the demo video.

### Requirement 9: Agent-Run Test Mode

**User Story:** As a user, I want the coding agent to run all tests and give me a report, so that I only review results and do no manual testing.

#### Acceptance Criteria

1. WHEN the Test_Agent starts the Run_All_Command, THE Seed_Script SHALL execute Preflight, seeding, the Scenario_Triggers, polling for the Phase Advisor output, verification and report writing in this order without any prompt or manual step.
2. IF a Preflight check fails, THEN THE Seed_Script SHALL stop before any write request, name each failed check, and exit with a non-zero status.
3. WHEN the Scenario_Triggers have run, THE Seed_Script SHALL poll for the Phase Advisor comments or the panel report of each seeded scenario until all are found or a configured timeout in seconds expires.
4. IF the timeout expires before the Phase Advisor output of a scenario is found, THEN THE Seed_Script SHALL mark that scenario as failed with the reason "no output within timeout" and continue with the remaining scenarios.
5. THE Seed_Script SHALL write one Run_Log entry per step, with timestamp, step name and outcome, to a file named by the Run_Id.
6. WHEN a run ends, THE Seed_Script SHALL write a Results_Report as one Markdown file and one JSON file named by the Run_Id.
7. THE Results_Report SHALL contain a summary of passed, failed and skipped checks in total and per Style_Project.
8. THE Results_Report SHALL contain for each Planted_Problem the issue key as a link to the issue, the expected and actual finding, Management_Style, Lifecycle_Phase and Depth_Level, the result pass or fail, and the reason for each failure or skip.
9. WHEN a run ends, THE Seed_Script SHALL copy the Results_Report to a fixed "latest" path and keep the Results_Reports of earlier runs under their Run_Id.
10. WHEN every required check passes, THE Run_All_Command SHALL exit with status 0, and in every other case THE Run_All_Command SHALL exit with a non-zero status.
11. THE Run_All_Command SHALL write only to Target_Sites in the Site_Allowlist and SHALL pass `--site <Target_Site>` explicitly on every TWG_CLI call.
12. WHEN the Run_All_Command runs without the `--reset` flag, THE Seed_Script SHALL delete no object.
13. WHEN the Run_All_Command runs with the `--reset` flag, THE Seed_Script SHALL delete only objects that carry the Seed_Marker before seeding.
14. WHEN the Run_All_Command runs a second time on an unchanged Target_Site, THE Seed_Script SHALL create no duplicate object.
15. THE Seed_Script SHALL authenticate only through the TWG_Session and SHALL need no API token or environment variable.
16. THE Seed_Script SHALL write no credential to any console output, Run_Log, Results_Report or file.

### Requirement 10: Product Domain per Style Project on One Site

**User Story:** As a tester, I want each style project to model its own realistic product on one shared site, so that I can check page relevance, cross-project dependencies and the shared Teamwork Graph with a single Phase Advisor install.

#### Acceptance Criteria

1. THE Test_Environment SHALL create all five Style_Projects, all Domain_Spaces and the Process_Space on one Target_Site that has one Confluence instance, one Teamwork Graph and one Phase Advisor install.
2. THE Seed_Script SHALL assign one Product_Domain to each Style_Project: mobile banking app to Scrum (key PAS), web shop operations to Kanban (key PAK), automotive brake ECU under ISO 26262 and ASPICE to V-model / regulated (key PAV), vehicle infotainment system to Hybrid (key PAH) and marketing website to Ad hoc (key PAA).
3. THE Seed_Script SHALL create for each Style_Project issue titles, components and versions that belong to its Product_Domain.
4. THE Seed_Script SHALL create one Domain_Space for each Product_Domain, with pages that belong to that Product_Domain, in addition to the shared Process_Space.
5. THE Seed_Script SHALL link each Domain_Space page only to issues of its own Style_Project, so that the relevance of a page to its project can be checked.
6. THE Seed_Script SHALL create at least one Cross_Domain_Link, with the vehicle infotainment issue "depends on" a brake ECU interface issue, and SHALL record the two issue keys in the Expected_Results.
7. WHEN the Seed_Script runs the verify command, THE Verify_Command SHALL check that each Cross_Domain_Link exists in Jira and report its visibility in the Teamwork Graph as visible, not visible or skipped.
8. THE Test_Environment SHALL use only invented names and dummy content in every Product_Domain.
9. THE Test_Environment SHALL store the scenario data as one Scenario_File per Style_Project and one Scenario_File for the shared pages and people under `test-env/scenarios/`.
10. IF a Scenario_File is missing or is not valid JSON, THEN THE Seed_Script SHALL stop before any write request and name the file.
11. THE Seed_Script SHALL read all issue, page, people and link data from the Scenario_Files and SHALL contain no scenario data in its code.

### Requirement 11: TWG_CLI Access and Shared Demo Site

**User Story:** As a tester, I want the tool to work through my signed-in `twg` session on a shared demo site, so that I need no API token and cannot damage existing demo data.

#### Acceptance Criteria

1. WHEN Preflight runs, THE Seed_Script SHALL run `twg doctor -o json` and SHALL require `connectivity.ok` to be true and the Target_Site to be in the Site_Allowlist.
2. IF the TWG_Session is missing or expired, THEN THE Seed_Script SHALL stop before any write request and tell the user to run `twg login`.
3. IF a project key PAS, PAK, PAV, PAH or PAA already exists on the Target_Site, THEN THE Seed_Script SHALL stop before any write request and name the key, unless the project carries the Seed_Marker.
4. THE Seed_Script SHALL modify, transition, link or delete no Demo_Object.
5. WHERE the Admin_Setup is not done, THE Seed_Script SHALL use the Fallback_Type for each missing issue type, link type or workflow and SHALL record each fallback as a limitation in the Results_Report.
6. WHEN Preflight runs, THE Seed_Script SHALL report for each element of the Admin_Setup whether the Target_Site provides it, using the TWG_CLI read commands for issue types, link types and transitions.
7. THE Seed_Script SHALL create projects, boards, sprints, versions, work items, links, transitions, spaces and pages only through TWG_CLI commands.
