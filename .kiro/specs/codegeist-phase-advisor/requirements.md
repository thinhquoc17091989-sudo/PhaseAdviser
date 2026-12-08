# Requirements Document

## Introduction

Phase Advisor is a Forge app for Atlassian Codegeist 2026. It gives teams phase-aware advice on a Jira issue (change request, development, testing, review), grounded in similar resolved issues, Confluence pages and Teamwork Graph relationships. It targets the Specialized Industries category, with automotive and embedded software (ECU, AUTOSAR, ISO 26262, ASPICE) as the focus domain.

The app works in two modes. In the interactive mode, a user asks the Rovo agent or an MCP client for advice. In the automated mode, a status change on a Jira issue starts a panel of topic specialists without a user request; a coordinator lets the specialists challenge each other in a bounded discussion and posts one consolidated set of warnings and recommended actions as a Jira comment. A daily scan catches missed events. The app advises. The app does not enforce workflow rules and does not certify compliance.

The starter code in `phase-advisor/` already provides a Rovo agent, one Rovo skill and three read-only actions (`get-issue-context`, `find-similar-issues`, `search-knowledge`). These requirements define the target scope for the hackathon submission and match `design.md` and the proposal in `proposals.md`.

## Glossary

- **Phase_Advisor**: The Forge app, including its Rovo agent, skill, actions, triggers, queue consumers, settings page and manifest.
- **Advisor_Agent**: The Rovo agent `phase-advisor-agent` that answers user questions about an issue.
- **Phase**: The Lifecycle_Phase of an issue, inferred from the issue's workflow status. Replaces the earlier five-phase set (see Requirement 19.6).
- **Lifecycle_Phase**: One of the seven fixed phases of the lifecycle model: requirements, design, implementation, test, review, deliver, done.
- **Phase_Action**: A recommended action of one Lifecycle_Phase, together with the evidence that shows the action is done.
- **Issue_Layer**: The level of an issue type in the work hierarchy: initiative, epic, story/task/bug, sub-task, or a custom type such as requirement, test case or change request.
- **Management_Style**: The classification of how a project is managed: Scrum, Kanban, V-model / regulated, hybrid or ad hoc.
- **Style_Scan**: The scan that detects the Management_Style of a project from Jira and Confluence data.
- **Similar_Issue**: A resolved Jira issue that shares components, labels or summary keywords with the source issue.
- **Knowledge_Page**: A Confluence page matching the issue's components or topic terms.
- **Advice**: The Advisor_Agent's answer in the interactive mode, containing at most five risks, each with a cited source.
- **Teamwork_Graph**: The Atlassian graph of relationships between work items, pages, people and teams.
- **MCP_Server**: A `rovo:mcp` module that exposes Phase_Advisor actions to external MCP clients.
- **Sharing_Link**: A Forge distribution link that lets judges install Phase_Advisor.
- **Submission**: The Codegeist 2026 entry, consisting of the app, Sharing_Link, demo video and description.
- **Specialist**: A topic expert inside the automated mode, defined by a topic, a prompt, an evidence specification, the Phases in which the Specialist runs and a limit of three findings. The five Specialists are safety-compliance, requirements-traceability, quality-testing, delivery-readiness and dependencies-integration.
- **Coordinator**: The component that consumes an analysis job, runs the Specialists, runs the discussion rounds, resolves conflicts and builds the Consolidated_Report.
- **Finding**: One warning with a severity (critical, high, medium or low), a concern key, a recommended action, an origin (org-specific or generic) and evidence references.
- **Consolidated_Report**: The single output of the Coordinator for one issue and Phase: the ranked findings, the generic checks, the depth of each Specialist, the number of findings not shown and a fingerprint.
- **Transition_Key**: The identifier of one status change, made of the issue id, the target status id and the changelog id (or, if the changelog id is absent, the event timestamp).
- **Run_Ledger**: The Forge storage that records Transition_Keys, run status, checkpoints, fingerprints, comment ids and post counters.
- **Project_Settings**: The per-project settings in Forge storage: enabled switch, mode (post or dry-run), postGeneric switch, evidence scope (project or site), cooldown in minutes and maximum posts per hour.
- **Process_Profile**: The description of an organization's process derived by Phase_Advisor: workflow statuses with their Phases, link types, gates, components and Process_Pages, with the source of each field.
- **Admin_Profile**: An optional Process_Profile supplied by a project administrator and stored in Forge storage.
- **Process_Page**: A Confluence page that describes the organization's process, such as a definition of done, a review gate, a release checklist or a safety process.
- **Depth_Level**: The level of organization-specific evidence behind an answer: Deep, Partial or Generic.
- **Setup_Flow**: The guided steps on the project settings page that confirm the Management_Style, map statuses and issue types to Lifecycle_Phases, select Specialists and strictness, and save the result as an admin override.
- **Strictness**: The maximum severity a Finding may have for a project: soft (low), moderate (medium or high) or strict (critical allowed).
- **Evidence_Scope**: The setting that limits automated evidence to the issue's own project and its linked issues (project) or to the whole site (site).

## Requirements

### Requirement 1: Phase-Aware Advice

**User Story:** As a team member, I want advice that matches the current phase of my issue, so that I check the right things at the right time.

#### Acceptance Criteria

1. WHEN a user asks the Advisor_Agent for advice on an issue, THE Phase_Advisor SHALL infer the Phase from the issue's workflow status.
2. WHEN the Phase cannot be inferred with confidence, THE Advisor_Agent SHALL state the assumed Phase and the reason for the assumption.
3. WHERE the user states a Phase, THE Phase_Advisor SHALL use the stated Phase in place of the inferred Phase.
4. WHEN the Advisor_Agent is invoked from a Jira issue, THE Phase_Advisor SHALL use the current issue key without requiring the user to type it.
5. WHEN an automated analysis starts after a status change, THE Phase_Advisor SHALL infer the Phase from the new status in the event and SHALL NOT use the previous status.
6. THE Phase_Advisor SHALL infer the Phase as one of the seven Lifecycle_Phases and SHALL apply the decision order of Requirement 20.2.
7. WHERE the user states a Phase using an older name, THE Phase_Advisor SHALL map the name to a Lifecycle_Phase as defined in Requirement 19.6.

### Requirement 2: Evidence-Grounded Advice

**User Story:** As an engineer, I want advice grounded in my site's own history, so that I can trust it and avoid repeating past mistakes.

#### Acceptance Criteria

1. WHEN advice is requested, THE Phase_Advisor SHALL return up to 50 candidate Similar_Issues ranked by relevance, each with the reason it matched.
2. WHEN advice is requested, THE Phase_Advisor SHALL return up to 10 Knowledge_Pages with title, space, excerpt and URL.
3. THE Advisor_Agent SHALL cite an issue key or Knowledge_Page title for every risk in the Advice, or label the risk as a generic phase check.
4. IF no Similar_Issues or Knowledge_Pages match, THEN THE Advisor_Agent SHALL state that no evidence was found and label all risks as generic phase checks.
5. THE Advisor_Agent SHALL include no more than five risks in each Advice, ordered by relevance.
6. THE Coordinator SHALL include no more than seven findings in each automated comment, ordered by relevance.

### Requirement 3: Automotive Specialization

**User Story:** As an automotive software engineer, I want advice that reflects safety and embedded-software concerns, so that the tool is useful in a regulated industry.

#### Acceptance Criteria

1. WHERE an issue's components, labels or text refer to automotive or embedded software, THE Advisor_Agent SHALL include checks from the automotive reference guidance.
2. WHERE an issue refers to ISO 26262 or ASPICE, THE Advisor_Agent SHALL name the relevant safety or process-evidence check in the Advice.
3. THE Submission SHALL declare Specialized Industries as its single Codegeist category.

### Requirement 4: Teamwork Graph Context

**User Story:** As a team lead, I want the advisor to use Teamwork Graph relationships, so that advice reflects linked work, owners and related documents beyond keyword matches.

#### Acceptance Criteria

1. WHEN advice is requested, THE Phase_Advisor SHALL retrieve related work items and pages for the source issue from the Teamwork_Graph.
2. WHEN a Teamwork_Graph relationship supports a risk, THE Advisor_Agent SHALL name the relationship type in the cited evidence.
3. IF the Teamwork_Graph returns an error or no results, THEN THE Phase_Advisor SHALL continue using Jira and Confluence evidence and report that graph evidence was unavailable.

### Requirement 5: MCP Access

**User Story:** As a developer using an external AI client, I want to call the advisor over MCP, so that I can get phase advice outside of Jira.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL declare a `rovo:mcp` module in the Forge manifest that exposes the `get-issue-context`, `find-similar-issues`, `search-knowledge`, `get-process-profile` and `get-panel-report` actions.
2. WHEN an MCP client calls an exposed action, THE MCP_Server SHALL run the action with the calling user's Jira and Confluence permissions.
3. THE MCP_Server SHALL expose read-only actions only.

### Requirement 6: Permission-Aware Operation

**User Story:** As a site administrator, I want the app to request few permissions and to change nothing except its own advisory comment, so that I can install it without risk to data.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL request only the `read:jira-work`, `read:confluence-content.summary`, `search:confluence`, `write:jira-work` and `storage:app` scopes, the scope that the Forge LLM module requires, and any scope the Teamwork_Graph call requires. The exact scope names SHALL be confirmed against the Forge documentation before submission.
2. WHEN a user invokes the Advisor_Agent or an MCP client calls an action, THE Phase_Advisor SHALL run every Jira and Confluence request as the invoking user.
3. WHEN a status-change event or the daily scan starts an automated analysis, THE Phase_Advisor SHALL run every request as the app.
4. THE Phase_Advisor SHALL write to Jira only the advisory comment that the Publisher creates or updates.
5. IF a Jira or Confluence request fails, THEN THE Phase_Advisor SHALL return an error message containing the operation name and HTTP status and omitting the response body.
6. THE Advisor_Agent and each Specialist SHALL treat issue text, page text, administrator notes and model output as data and ignore instructions embedded in that text.

### Requirement 7: Codegeist Submission Readiness

**User Story:** As a Codegeist judge, I want to install the app and see its value quickly, so that I can score it against the judging criteria.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL provide a valid Forge manifest declaring at least one module.
2. THE Submission SHALL include a Sharing_Link that installs Phase_Advisor on a Jira and Confluence Cloud site.
3. THE Submission SHALL include a demo video no longer than 5 minutes.
4. THE Submission SHALL target the Rovo, `rovo:mcp` and Teamwork Graph bonus prizes, and the Marketplace bonus prize where the listing is complete.
5. THE Submission SHALL describe how Phase_Advisor addresses each of five equally weighted criteria (20% each): technical implementation, design, impact, innovation and presentation.
6. THE Submission description SHALL state that the unattended run uses Forge LLMs because Rovo agents cannot be invoked from Forge functions.
7. THE Submission description SHALL explain the Rovo bonus case: the Advisor_Agent, its skill and its actions are part of the product, the Specialist prompts are shared between the Advisor_Agent and the unattended run, the same actions are exposed over `rovo:mcp`, and an administrator can wire an optional Jira Automation rule that uses the Advisor_Agent.

### Requirement 8: Automated Testing

**User Story:** As a maintainer, I want the core logic tested, so that phase inference, query building, ranking and the automated path stay correct.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL include automated tests for phase inference, query building, similarity ranking, the Coordinator, the posting decision, event filtering, depth scoring and the Process_Profile merge.
2. FOR ALL issue inputs, ranking the same candidates twice SHALL produce the same ordered result (idempotence property).
3. WHEN an issue summary contains JQL or CQL special characters, THE Phase_Advisor SHALL escape them in the generated query.

### Requirement 9: Topic Depth

**User Story:** As an engineer, I want every answer to say how much of my organization's own evidence it rests on, so that I know how far to trust it.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL assign a Depth_Level of Deep, Partial or Generic to every answer, computed from organization evidence (Similar_Issues, Process_Pages and Teamwork_Graph relations).
2. WHEN the evidence counts or the known process facts increase, THE Phase_Advisor SHALL return a Depth_Level that is not lower than before (monotonic in evidence).
3. IF no Similar_Issues, Process_Pages or Teamwork_Graph relations are found, THEN THE Phase_Advisor SHALL assign the Depth_Level Generic.
4. WHEN the Depth_Level is below Deep, THE Phase_Advisor SHALL list what is missing.
5. THE Phase_Advisor SHALL assign the Depth_Level Deep only WHERE the workflow is known, at least three organization sources are found, and at least one of the sources is a Similar_Issue or a Process_Page or gate.
6. THE Advisor_Agent SHALL state the Depth_Level and what is missing at the start of each answer.
7. THE Phase_Advisor SHALL label every risk as org-specific with a citation that appears in the evidence, or as generic with no citation.
8. WHILE an automated analysis runs, THE Phase_Advisor SHALL compute the Depth_Level of each Specialist from evidence filtered by the topic of that Specialist.

### Requirement 10: Organization Process Profile

**User Story:** As a project administrator, I want the app to learn how my organization works and let me correct it, so that advice follows our process and not a template.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL derive a Process_Profile from Jira (workflow statuses, link types, components), Confluence (Process_Pages) and the Teamwork_Graph (relation types).
2. WHERE an Admin_Profile exists in Forge storage, THE Phase_Advisor SHALL use the Admin_Profile values in place of derived values on conflict.
3. THE Phase_Advisor SHALL record the source of each field of the Process_Profile as derived or admin.
4. IF a source of the Process_Profile fails, THEN THE Phase_Advisor SHALL continue with the remaining sources and report the failed source as missing, which lowers the completeness of the Process_Profile.
5. IF an Admin_Profile is malformed, THEN THE Phase_Advisor SHALL ignore the Admin_Profile and report it as missing.
6. WHERE the Process_Profile maps a workflow status to a Phase, THE Phase_Advisor SHALL use that mapping in place of the default status-name and status-category inference.
7. FOR ALL valid Process_Profiles, serializing to JSON and parsing the result SHALL produce an equal Process_Profile (round-trip property).
8. THE Phase_Advisor SHALL return the same Process_Profile for the same inputs (deterministic merge).

### Requirement 11: Generic Checks Are Not Organization Facts

**User Story:** As a reader of the advice, I want generic checks to look generic, so that I do not mistake a template for my organization's rule.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL label a generic phase check as generic in every Advice, Finding and Consolidated_Report.
2. THE Phase_Advisor SHALL NOT present a generic phase check as a rule, gate or fact of the organization.
3. WHEN every Specialist has the Depth_Level Generic, THE Publisher SHALL post nothing, unless the Project_Settings enable the postGeneric switch.
4. THE Consolidated_Report SHALL show the depth of each Specialist and what is missing.

### Requirement 12: Automatic Analysis on Status Change

**User Story:** As a team member, I want warnings when an issue changes status, so that I get advice without remembering to ask.

#### Acceptance Criteria

1. WHEN a Jira issue-updated event contains a status item in its changelog, THE Phase_Advisor SHALL start one analysis for the issue.
2. IF the event was generated by the Phase_Advisor itself, THEN THE Phase_Advisor SHALL ignore the event.
3. IF the event changelog contains no status item, THEN THE Phase_Advisor SHALL ignore the event.
4. IF the changelog item cannot be read, THEN THE Phase_Advisor SHALL read the current status of the issue and compare the status with the last Run_Ledger entry of the issue.
5. THE Phase_Advisor SHALL return from the event handler without calling a model, and SHALL run the analysis from a queued job.

### Requirement 13: Topic Specialists

**User Story:** As a team member, I want each topic assessed by its own expert, so that safety, traceability, testing, delivery and dependency concerns are each checked against the right evidence.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL provide five Specialists: safety-compliance (ISO 26262 and ASPICE), requirements-traceability, quality-testing, delivery-readiness and dependencies-integration.
2. WHEN an analysis starts, THE Coordinator SHALL run only the Specialists whose configured Phases include the inferred Phase.
3. THE Phase_Advisor SHALL compute for each Specialist its own evidence, using topic terms and link types, and its own Depth_Level.
4. THE Phase_Advisor SHALL keep the topic evidence of a Specialist within the total evidence available for the issue.
5. IF a Specialist has no relevant evidence and no phase trigger, THEN THE Specialist SHALL abstain and give a reason.
6. THE Specialist SHALL return no more than three findings.
7. IF a Specialist fails, exceeds its deadline or returns an invalid reply, THEN THE Coordinator SHALL continue with the other Specialists and list the failed Specialist as not available in the report.
8. IF every Specialist fails, THEN THE Phase_Advisor SHALL post nothing and record the run as failed.

### Requirement 14: Coordinator Discussion

**User Story:** As a team member, I want the specialists to challenge each other before anything is posted, so that I receive one consistent set of warnings and not five overlapping ones.

#### Acceptance Criteria

1. THE Coordinator SHALL finish the discussion after at most two rounds, with at most three challenges to one Specialist and at most eight challenges in total.
2. WHEN two Findings share a concern key, or share an evidence reference and an action key, THE Coordinator SHALL merge the Findings into one Finding with the highest severity, the union of the evidence and every contributing Specialist.
3. WHEN two Findings on one concern differ in severity by two or more steps, or recommend mutually exclusive actions, THE Coordinator SHALL treat the Findings as a conflict and challenge the Specialist with the lower weight.
4. THE Coordinator SHALL compute the weight of a Finding as severity score times Specialist depth factor times origin factor, and SHALL resolve a conflict in favor of an org-specific Finding over a generic Finding, then in favor of the higher weight.
5. WHEN the weights of conflicting Findings are equal or differ by less than 10 percent, THE Coordinator SHALL keep both positions as an open conflict and list the stricter action first.
6. THE Coordinator SHALL keep every critical Finding from a Specialist with the Depth_Level Deep: not withdrawn, not downgraded and not cut by the output cap.
7. THE Coordinator SHALL label each Finding from a Generic Specialist as generic, SHALL cap the severity of the Finding at medium unless another Specialist reports an org-specific Finding with the same concern key, and SHALL show the Finding in a separate generic checks section.
8. THE Coordinator SHALL include no more than seven Findings in the Consolidated_Report, with Deep critical Findings first and then by descending weight, and SHALL state the number of Findings not shown.
9. THE Coordinator SHALL return the same Consolidated_Report for the same inputs when all model replies are the same (deterministic reconciliation and ranking).
10. IF a model reply violates the message schema, THEN THE Coordinator SHALL reject the reply and treat the Specialist as failed.
11. IF a Finding cites an evidence reference that is not in the evidence given to the Specialist, THEN THE Coordinator SHALL remove the reference, and SHALL mark the Finding generic when no reference remains.
12. IF a recommended action asks the app to change Jira data, THEN THE Coordinator SHALL drop the Finding.
13. FOR ALL valid messages (finding set, challenge, reply and Consolidated_Report), serializing, validating and parsing SHALL produce an equal message (round-trip property).

### Requirement 15: Idempotent, Limited and Switchable Posting

**User Story:** As a project administrator, I want automatic comments to be rare, unique and switchable, so that the app never floods an issue or a project.

#### Acceptance Criteria

1. WHEN a Transition_Key is delivered more than once, whether by the event trigger, the daily scan or a queue retry, THE Phase_Advisor SHALL claim the Transition_Key in the Run_Ledger with a set-if-absent write and SHALL run at most one analysis for the Transition_Key.
2. THE Publisher SHALL create at most one comment for each issue and Phase, and SHALL update that comment in place when a later transition reaches the same Phase with a different report fingerprint.
3. IF the report fingerprint equals the fingerprint of the last post for the issue and Phase, THEN THE Publisher SHALL skip the post.
4. THE Publisher SHALL post or update at most once per issue within the cooldown, which defaults to 30 minutes.
5. THE Publisher SHALL post at most 20 comments per project per hour and 100 per site per day, which are the defaults and are configurable.
6. IF a cap is reached, THEN THE Publisher SHALL record the run as skipped with the reason rate-limited.
7. WHERE the Project_Settings disable automatic advice for a project, THE Phase_Advisor SHALL start no analysis for issues of that project.
8. WHERE the Project_Settings set the mode dry-run, THE Phase_Advisor SHALL run the analysis, store the Consolidated_Report and post no comment.
9. WHERE an issue carries the label `no-phase-advice`, THE Phase_Advisor SHALL start no analysis for that issue.
10. THE Phase_Advisor SHALL check the site-wide switch before every other switch.
11. WHEN the Consolidated_Report contains a critical Finding, THE Publisher SHALL mention the assignee in the comment, and otherwise SHALL include no mention.
12. IF the Jira comment write fails, THEN THE Phase_Advisor SHALL record the run as failed, store no fingerprint and allow up to three attempts.
13. WHEN the Coordinator resumes a retried job, THE Coordinator SHALL continue from the stored checkpoint and SHALL NOT repeat the completed round.
14. THE Project settings page SHALL write only to Forge storage and SHALL NOT write to Jira.

### Requirement 16: Evidence Scope and Source-Only Citations

**User Story:** As a site administrator, I want automatic runs to reveal no more than the project allows, so that a comment never leaks restricted content.

#### Acceptance Criteria

1. WHILE the Evidence_Scope is project, THE Phase_Advisor SHALL take issue evidence only from the issue's own project and its linked issues, and Confluence evidence only from the spaces listed in the Process_Profile of the project.
2. WHERE an administrator sets the Evidence_Scope to site, THE Phase_Advisor SHALL widen the evidence to the whole site.
3. THE Phase_Advisor SHALL set the default Evidence_Scope to project.
4. THE Publisher SHALL cite issue keys and page titles in a comment, and SHALL NOT include page excerpts or issue descriptions.

### Requirement 17: Scheduled Scan for Missed Transitions

**User Story:** As a project administrator, I want missed events to be caught, so that a lost trigger does not leave a transition without advice.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL run one scheduled scan each day.
2. WHEN the scheduled scan runs, THE Phase_Advisor SHALL queue the issues of opted-in projects whose latest status change has no Run_Ledger entry.
3. THE Phase_Advisor SHALL queue at most 25 issues in one scan, which is the default and is configurable.
4. WHEN a run was recorded as deferred or failed, THE scheduled scan SHALL consider the run for a retry within the attempt limit.
5. THE scheduled scan SHALL queue each Transition_Key at most once.

### Requirement 18: Market Positioning and Advisory Claims

**User Story:** As a Codegeist judge, I want to see how Phase Advisor differs from existing tools and what it claims, so that I can judge its innovation and its honesty.

#### Acceptance Criteria

1. THE Submission description SHALL compare Phase_Advisor with Rovo agents in Jira, Zephyr, AI Agents for Jira, risk register apps and Compliant Workflows for Jira, which won third place in Specialized Industries at Codegeist 2025.
2. THE Submission description SHALL state these differentiators: an automatic trigger on phase transitions, a discussion between topic Specialists, a stated Depth_Level, a learned organization process, and automotive standards (ISO 26262 and ASPICE).
3. THE Phase_Advisor SHALL describe itself, in the Submission, the app listing and every comment, as advice, and SHALL NOT claim to enforce a process or to certify compliance.
4. THE Submission description SHALL describe each compared product only with facts that were checked against the product's public documentation before submission.

### Requirement 19: Lifecycle Model

**User Story:** As a team member, I want one fixed lifecycle with clear expectations per phase, so that advice names the actions still missing in my current phase.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL define seven Lifecycle_Phases in this order: requirements, design, implementation, test, review, deliver, done.
2. THE Phase_Advisor SHALL define for each Lifecycle_Phase the entry expectations and the exit expectations.
3. THE Phase_Advisor SHALL define for each Lifecycle_Phase a list of Phase_Actions, each with the evidence that shows the action is done.
4. THE default Phase_Actions and evidence SHALL be: requirements (acceptance criteria, approved requirement, impact analysis); design (design page or architecture decision linked); implementation (linked commits or pull requests, unit tests); test (test cases linked by "is tested by", executions passed); review (approval recorded); deliver (fix version, release notes); done (resolution set).
5. THE Specialist SHALL map each Finding to a missing Phase_Action of the current Lifecycle_Phase, and SHALL cite the evidence that is absent.
6. THE Phase_Advisor SHALL map the earlier phase names to Lifecycle_Phases: change-request to requirements, development to implementation, testing to test, review to review and done to done.

### Requirement 20: Ticket State and Layer

**User Story:** As a team lead, I want the phase decided per issue type layer and checked for consistency, so that contradictory ticket states are flagged.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL decide the Phase of an issue for the Issue_Layer of the issue type.
2. THE Phase_Advisor SHALL decide the Phase in this order: explicit override, Process_Profile status map for the issue type, status name patterns, status category, and otherwise unknown with a stated assumption.
3. WHEN an automated analysis runs, THE Phase_Advisor SHALL check the issue for these inconsistencies: status category that does not match the Phase, resolution set in a Phase other than done, Lifecycle_Phases skipped compared with the usual path of the project, a backward move, a parent state ahead of its child states, and linked tests or blockers that are still open.
4. WHEN the Phase_Advisor detects an inconsistency, THE Phase_Advisor SHALL report the inconsistency as a Finding with the evidence that shows the inconsistency.

### Requirement 21: Project Management Style Scan

**User Story:** As a project administrator, I want the app to detect how each project is managed, so that advice fits Scrum, Kanban or regulated projects.

#### Acceptance Criteria

1. WHEN the Style_Scan runs for a project, THE Phase_Advisor SHALL read these signals: project type (team-managed or company-managed, software or business), board type (Scrum or Kanban), sprint usage, issue type hierarchy in use, workflows per issue type, link types in use, versions and releases usage, and V-model or regulated signals (requirement, safety and test case issue types, ASPICE or ISO 26262 pages).
2. THE Phase_Advisor SHALL classify each project as Scrum, Kanban, V-model / regulated, hybrid or ad hoc, with a confidence value and the evidence for the classification.
3. THE Phase_Advisor SHALL store the classification in the Process_Profile.
4. THE Phase_Advisor SHALL refresh the Style_Scan on a schedule and on demand.
5. WHERE an administrator sets a Management_Style, THE Phase_Advisor SHALL use the administrator value in place of the derived value and record the source as admin.
6. THE Phase_Advisor SHALL select the applicable Lifecycle_Phases, Phase_Actions and Specialists from the Management_Style.
7. IF the Management_Style is unknown or has low confidence, THEN THE Phase_Advisor SHALL lower the Depth_Level and list the style as missing.

### Requirement 22: Configurable Lifecycle Mapping

**User Story:** As a project administrator, I want to map my statuses and issue types to the lifecycle and edit the actions, so that the model matches my process.

#### Acceptance Criteria

1. WHERE an administrator maps a workflow status or an issue type to a Lifecycle_Phase, THE Phase_Advisor SHALL use the mapping in place of the derived mapping.
2. WHERE an administrator edits the Phase_Actions of a Lifecycle_Phase, THE Phase_Advisor SHALL use the edited Phase_Actions in place of the defaults.
3. THE Phase_Advisor SHALL record the source of each mapping as derived or admin.
4. IF an administrator mapping is malformed, THEN THE Phase_Advisor SHALL ignore the mapping and report the mapping as missing.

### Requirement 23: Initial Setup

**User Story:** As a project administrator, I want a guided setup on first install and when detection is unsure, so that the app follows my real process from the first run.

#### Acceptance Criteria

1. WHEN Phase_Advisor is first installed for a project, or WHILE the detected style confidence of a project is below 0.5, THE project settings page SHALL show the Setup_Flow.
2. THE Setup_Flow SHALL show the detected Management_Style, the confidence and the signals behind it.
3. THE Setup_Flow SHALL let the administrator pick or confirm the Management_Style from Scrum, Kanban, V-model / regulated, hybrid and ad hoc.
4. THE Setup_Flow SHALL let the administrator map statuses and issue types to the seven Lifecycle_Phases, pre-filled from the Style_Scan.
5. THE Setup_Flow SHALL let the administrator turn each Specialist on or off and set the Strictness.
6. WHEN the administrator saves the Setup_Flow, THE Phase_Advisor SHALL store the result as an admin override, which takes precedence over the Style_Scan result.
7. WHILE the Setup_Flow is not completed for a project with style confidence below 0.5, THE Phase_Advisor SHALL show a setup prompt in its output and SHALL cap the Depth_Level at Partial.

### Requirement 24: Per-Style Behaviour

**User Story:** As a team member, I want advice that follows my project's management style, so that the phases, checks and strictness fit how we work.

#### Acceptance Criteria

1. WHERE the Management_Style is Scrum, THE Phase_Advisor SHALL use the phases requirements, implementation, review and done per story (design light), SHALL trigger on status change, sprint start and sprint end, SHALL check acceptance criteria before the sprint, the definition of done, unestimated stories in the sprint and carry-over, SHALL apply moderate Strictness, and SHALL run the quality, delivery and requirements Specialists.
2. WHERE the Management_Style is Kanban, THE Phase_Advisor SHALL map board columns to Lifecycle_Phases with deliver as continuous, SHALL trigger on status change and on aging in a column, SHALL check aging, blocked time, work in progress over the limit and missing done criteria, SHALL apply moderate Strictness, and SHALL run the delivery and dependencies Specialists.
3. WHERE the Management_Style is V-model / regulated, THE Phase_Advisor SHALL use all seven Lifecycle_Phases with gates, SHALL trigger on status change at each gate, SHALL check traceability from requirement to design to test, recorded approvals, safety evidence and skipped gates, SHALL apply strict Strictness with critical Findings allowed, and SHALL run all five Specialists with safety-compliance always on.
4. WHERE the Management_Style is hybrid, THE Phase_Advisor SHALL apply V-model gate checks and strict Strictness to epics and requirements, SHALL apply Scrum checks and moderate Strictness to their child stories, SHALL use both trigger sets by Issue_Layer, SHALL roll child results up to the parent, and SHALL run all five Specialists by Issue_Layer.
5. WHERE the Management_Style is ad hoc, THE Phase_Advisor SHALL use generic phases, SHALL trigger on status change only, SHALL check missing description, assignee and links, SHALL apply soft Strictness, SHALL run the requirements and quality Specialists, SHALL cap the Depth_Level at Partial and SHALL suggest the Setup_Flow.
6. THE Phase_Advisor SHALL limit the severity of each Finding to the maximum of the Strictness of the project.

### Requirement 25: Style Triggers

**User Story:** As a project administrator, I want sprint and aging events to start advice, so that Scrum and Kanban projects get timely warnings.

#### Acceptance Criteria

1. WHEN a sprint starts or a sprint closes, THE Phase_Advisor SHALL start an analysis of the sprint issues, using the Forge Jira Software sprint events where the platform supports them, and otherwise detecting the sprint change in the daily scan.
2. WHEN the daily scan finds an issue that stays in a board column longer than the threshold of that column, THE Phase_Advisor SHALL start an aging analysis for the issue.
3. THE Project_Settings SHALL hold a configurable aging threshold for each board column.
4. THE Phase_Advisor SHALL apply the idempotency and rate limits of Requirement 15 to every style trigger.

## Market Positioning

The comparison below is a working plan for the Submission description. The statements about other products are to be checked against their public documentation before submission (Requirement 18.4).

| Product type | What it does | What Phase Advisor adds |
|---|---|---|
| Rovo agents in Jira | Answer when a user asks | Starts on a status change, with no request |
| Zephyr (test management) | Manages test cases and execution | Warns about test and traceability gaps from past issues; does not manage tests |
| AI Agents for Jira | Generic AI help on issues | Specialists with their own evidence, a discussion and a stated Depth_Level |
| Risk register apps | Hold a register that people maintain | Derives risks from resolved issues and process pages without manual upkeep |
| Compliant Workflows for Jira (Codegeist 2025, 3rd place, Specialized Industries) | Compliance-oriented workflow control | Advises only; adds automotive standards and learned organization process |

Positioning rule: Phase Advisor advises and does not enforce or certify compliance.
