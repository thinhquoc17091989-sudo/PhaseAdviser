# Requirements Document

## Introduction

Phase Advisor is a Forge app for Atlassian Codegeist 2026. It is a general change-request (CR) impact and risk advisor: for a Jira change request, it shows which architecture blocks the change touches and which risks follow, each risk citing a block, edge, requirement or code fact of the architecture model. Past status transitions and pattern counts over similar issues are never evidence.

The analysis runs rule packs over the model. Three core packs are always on: impact, verification and interfaces. Optional packs are switched on per project: security, as one example pack used in the demo (STRIDE letters are tags of this pack only), and custom packs written in the same rule format. A rule whose optional model fields are missing is skipped, not reported as a risk.

The architecture comes from a documented, tool-neutral exchange format (`docs/architecture-format.md`): `model.json` schema v1 plus one SVG per view whose block groups carry `data-block` ids, delivered as a Confluence page tree labelled `phase-advisor-architecture` or written by hand. Doppelgeist is one producer; C4/Structurizr, draw.io or a person can produce the same format. The app reads only the format.

The issue panel shows one headline, the view SVG coloured by risk, a freshness line and the list of risks; a modal shows each risk's facts, checks, files and tests and lets the user mark it handled. A flag counts the open risks when the CR moves into review. A Rovo agent and an MCP tool return the same result. The app is read-only toward Jira and Confluence, writes only app storage, needs no configuration, ships no demo data and advises without enforcing or claiming compliance.

Requirements 1 to 37 describe the earlier, process-phase direction. Requirements 38 to 51 define the current direction; where they conflict, Requirements 38 to 51 apply. The earlier requirements that stay in scope are 2 (reworded by 38 to 40), 5, 7, 8, 12, 15, 18, 35 and 36; the rest are deferred, as listed in `proposals.md`.
## Glossary

- **Phase_Advisor**: The Forge app, including its Rovo agent, skill, actions, triggers, queue consumers, settings page and manifest.
- **Advisor_Agent**: The Rovo agent `phase-advisor-agent` that answers user questions about an issue.
- **Phase**: The Lifecycle_Phase of an issue, inferred from the issue's workflow status. Replaces the earlier five-phase set (see Requirement 19.6).
- **Lifecycle_Phase**: One of the seven fixed phases of the lifecycle model: requirements, design, implementation, test, review, deliver, done.
- **Phase_Action**: A recommended action of one Lifecycle_Phase, together with the evidence that shows the action is done.
- **Issue_Layer**: The level of an issue type in the work hierarchy: initiative, epic, story/task/bug, sub-task, or a custom type such as requirement, test case or change request.
- **Management_Style**: The classification of how a project is managed: Scrum, Kanban, V-model / regulated, hybrid or ad hoc.
- **Style_Scan**: The scan that detects the Management_Style of a project from Jira and Confluence data.
- **Similar_Issue**: A resolved Jira issue that shares components, labels or summary keywords with the source issue. A Similar_Issue is only a source of cited technical Facts, never a pattern count.
- **Knowledge_Page**: A Confluence page matching the issue's components or topic terms.
- **Advice**: The Advisor_Agent's answer in the interactive mode, containing at most five Risks, each citing Fact ids.
- **Teamwork_Graph**: The Atlassian graph of relationships between work items, pages, people and teams.
- **MCP_Server**: A `rovo:mcp` module that exposes Phase_Advisor actions to external MCP clients.
- **Sharing_Link**: A Forge distribution link that lets judges install Phase_Advisor.
- **Submission**: The Codegeist 2026 entry, consisting of the app, Sharing_Link, demo video and description.
- **Specialist**: A topic expert inside the automated mode, defined by a topic, a prompt, an evidence specification, the Phases in which the Specialist runs and a limit of three findings. The five Specialists are safety-compliance, requirements-traceability, quality-testing, delivery-readiness and dependencies-integration.
- **Coordinator**: The component that consumes an analysis job, runs the Specialists, runs the discussion rounds, resolves conflicts and builds the Consolidated_Report.
- **Finding**: One warning of a Specialist with a severity (critical, high, medium or low), a concern key, a recommended action, an origin (org-specific or generic) and cited Fact ids. A Finding that survives reconciliation becomes a Risk.
- **Consolidated_Report**: The single output of the Coordinator for one issue and Phase: the ranked Risks, the generic checks, the depth of each Specialist, the number of Risks not shown and a fingerprint. The report is shown in the issue panel, not in the Jira comment (Requirement 34).
- **Transition_Key**: The identifier of one status change, made of the issue id, the target status id and the changelog id (or, if the changelog id is absent, the event timestamp).
- **Run_Ledger**: The Forge storage that records Transition_Keys, run status, checkpoints, fingerprints, comment ids and post counters.
- **Project_Settings**: The per-project settings in Forge storage: enabled switch, mode (post or dry-run), postGeneric switch, evidence scope (project or site), cooldown in minutes and maximum posts per hour.
- **Process_Profile**: The description of an organization's process derived by Phase_Advisor: workflow statuses with their Phases, link types, gates, components and Process_Pages, with the source of each field.
- **Admin_Profile**: An optional Process_Profile supplied by a project administrator and stored in Forge storage.
- **Process_Page**: A Confluence page that describes the organization's process, such as a definition of done, a review gate, a release checklist or a safety process.
- **Depth_Level**: The level of organization-specific evidence behind an answer: Deep, Partial or Generic, computed from the number of cited Facts (Requirement 31).
- **Setup_Flow**: The guided steps on the project settings page that confirm the Management_Style, map statuses and issue types to Lifecycle_Phases, select Specialists and strictness, and save the result as an admin override.
- **Strictness**: The maximum severity a Finding may have for a project: soft (low), moderate (medium or high) or strict (critical allowed).
- **Evidence_Scope**: The setting that limits automated evidence to the issue's own project and its linked issues (project) or to the whole site (site).
- **Fact**: One structured technical statement extracted from an issue or Confluence page, with id, Fact_Category, statement, quote, source (issue key or page title and URL) and confidence.
- **Fact_Category**: One of function, interface/communication, memory/resource, timing/performance, safety/security, diagnostics, verification, dependency/release.
- **System_Model**: The plain data structure of Blocks and Edges built from Facts, stored per issue with provenance.
- **Block**: A component or interface of the system in the System_Model, with a layout column and row, a risk flag and Fact ids.
- **Risk_Diagram**: The block diagram of the System_Model in the issue panel, with risky Blocks in red. It is the main output of the app.
- **Edge**: A directed relation between two Blocks (a link, "uses" or "writes to").
- **Risk**: A technical hazard on one Block, with category, severity, cited Fact ids, why it matters and two to three "Check whether ..." steps.
- **Renderer**: Code that draws the System_Model: the Forge UI Kit renderer or the Custom UI SVG renderer.
- **Content_Hash**: A hash of the normalised text of one source, used to skip extraction of unchanged sources and to cache LLM output.

- **Change_Request**: The Jira issue whose impact and risks Phase_Advisor analyses (CR).
- **Architecture_Model**: The `model.json` of the exchange format: views, blocks, edges, contexts, platform and constraints.
- **Exchange_Format**: The documented format of `docs/architecture-format.md`: Architecture_Model schema v1 plus one SVG per view with `data-block` ids.
- **Architecture_Pages**: The Confluence page tree labelled `phase-advisor-architecture`: a parent page with the Jira project key and `model.json`, and one child page per view with its SVG.
- **Impacted_Block**: A block the Change_Request touches directly (matched by a `block:<block id>` label, a component name equal to the block name, or, without block labels, the block name or a requirement id in the CR text, or, when nothing matched, a block the Forge LLM proposes with a verbatim CR quote) or indirectly (one edge away).
- **Rule_Pack**: A named set of rules in one rule format. Core packs: impact, verification, interfaces. Optional packs: security (example) and custom packs.
- **Rule**: One check of a Rule_Pack, with id, pack, tags, severity, the model fields it needs and the elements it cites.
- **Pack_Risk**: A risk raised by a Rule: `{ id, pack, rule, tags[], severity, blocks[], edges[], facts[{text, source}], focus, checks[] }`.
- **Review_State**: The app storage per issue: the analysis, the handled marks per risk and the flag markers per transition.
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

1. Superseded by R26 and R30: Similar_Issues are no longer ranked as evidence. WHEN advice is requested, THE Phase_Advisor SHALL use a resolved Similar_Issue only as a source of cited Facts (for example a documented root cause).
2. WHEN advice is requested, THE Phase_Advisor SHALL return up to 10 Knowledge_Pages with title, space, excerpt and URL as sources for Fact extraction (R26).
3. THE Advisor_Agent SHALL cite the Fact ids (with issue key or Knowledge_Page title) for every risk in the Advice, or label the risk as a generic phase check.
4. IF no Facts are found, THEN THE Advisor_Agent SHALL state that no evidence was found and label all risks as generic phase checks.
5. THE Advisor_Agent SHALL include no more than five risks in each Advice, ordered by relevance.
6. Superseded by R34: the automated comment is one line with a link; the Risks are shown in the issue panel (R33).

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

1. THE Phase_Advisor SHALL include automated tests for phase inference, query building, Fact validation, risk rules, the Coordinator, the posting decision, event filtering, depth scoring and the Process_Profile merge.
2. Superseded by R37: determinism and property tests are defined there.
3. WHEN an issue summary contains JQL or CQL special characters, THE Phase_Advisor SHALL escape them in the generated query.

### Requirement 9: Topic Depth

**User Story:** As an engineer, I want every answer to say how much of my organization's own evidence it rests on, so that I know how far to trust it.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL assign a Depth_Level of Deep, Partial or Generic to every answer, computed from the number of cited Facts (Requirement 31), including Facts from Process_Pages and Teamwork_Graph relations.
2. WHEN the evidence counts or the known process facts increase, THE Phase_Advisor SHALL return a Depth_Level that is not lower than before (monotonic in evidence).
3. IF no Facts are found, THEN THE Phase_Advisor SHALL assign the Depth_Level Generic.
4. WHEN the Depth_Level is below Deep, THE Phase_Advisor SHALL list what is missing.
5. THE Phase_Advisor SHALL assign the Depth_Level Deep only WHERE the workflow is known and the cited Facts reach the Deep threshold of Requirement 31.
6. THE Advisor_Agent SHALL state the Depth_Level and what is missing at the start of each answer.
7. THE Phase_Advisor SHALL label every risk as org-specific with Fact ids that exist in the System_Model, or as generic with no Fact id.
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
3. WHEN every Specialist has the Depth_Level Generic, THE Publisher SHALL post no comment, unless the Project_Settings enable the postGeneric switch.
4. THE issue panel SHALL show the depth of each Specialist and what is missing.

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
2. WHEN two Findings share a concern key, or share a Fact id and an action key, THE Coordinator SHALL merge the Findings into one Finding with the highest severity, the union of the evidence and every contributing Specialist.
3. WHEN two Findings on one concern differ in severity by two or more steps, or recommend mutually exclusive actions, THE Coordinator SHALL treat the Findings as a conflict and challenge the Specialist with the lower weight.
4. THE Coordinator SHALL compute the weight of a Finding as severity score times Specialist depth factor times origin factor, and SHALL resolve a conflict in favor of an org-specific Finding over a generic Finding, then in favor of the higher weight.
5. WHEN the weights of conflicting Findings are equal or differ by less than 10 percent, THE Coordinator SHALL keep both positions as an open conflict and list the stricter action first.
6. THE Coordinator SHALL keep every critical Finding from a Specialist with the Depth_Level Deep: not withdrawn, not downgraded and not cut by the output cap.
7. THE Coordinator SHALL label each Finding from a Generic Specialist as generic, SHALL cap the severity of the Finding at medium unless another Specialist reports an org-specific Finding with the same concern key, and SHALL show the Finding in a separate generic checks section.
8. THE Coordinator SHALL include no more than seven Risks in the Consolidated_Report, with Deep critical Risks first and then by descending weight, and SHALL state the number of Risks not shown. The Jira comment does not carry these Risks (R34).
9. THE Coordinator SHALL return the same Consolidated_Report for the same inputs when all model replies are the same (deterministic reconciliation and ranking).
10. IF a model reply violates the message schema, THEN THE Coordinator SHALL reject the reply and treat the Specialist as failed.
11. IF a Finding cites a Fact id that is not in the System_Model given to the Specialist, THEN THE Coordinator SHALL remove the reference, and SHALL mark the Finding generic when no reference remains.
12. IF a recommended action asks the app to change Jira data, THEN THE Coordinator SHALL drop the Finding.
13. FOR ALL valid messages (finding set, challenge, reply and Consolidated_Report), serializing, validating and parsing SHALL produce an equal message (round-trip property).

### Requirement 15: Idempotent, Limited and Switchable Posting

**User Story:** As a project administrator, I want automatic comments to be rare, unique and switchable, so that the app never floods an issue or a project.

#### Acceptance Criteria

1. WHEN a Transition_Key is delivered more than once, whether by the event trigger, the daily scan or a queue retry, THE Phase_Advisor SHALL claim the Transition_Key in the Run_Ledger with a set-if-absent write and SHALL run at most one analysis for the Transition_Key.
2. THE Publisher SHALL create at most one one-line comment (R34) for each issue and Phase, and SHALL update that comment in place when a later transition reaches the same Phase with a different report fingerprint.
3. IF the report fingerprint equals the fingerprint of the last post for the issue and Phase, THEN THE Publisher SHALL skip the post.
4. THE Publisher SHALL post or update at most once per issue within the cooldown, which defaults to 30 minutes.
5. THE Publisher SHALL post at most 20 comments per project per hour and 100 per site per day, which are the defaults and are configurable.
6. IF a cap is reached, THEN THE Publisher SHALL record the run as skipped with the reason rate-limited.
7. WHERE the Project_Settings disable automatic advice for a project, THE Phase_Advisor SHALL start no analysis for issues of that project.
8. WHERE the Project_Settings set the mode dry-run, THE Phase_Advisor SHALL run the analysis, store the Consolidated_Report and post no comment.
9. WHERE an issue carries the label `no-phase-advice`, THE Phase_Advisor SHALL start no analysis for that issue.
10. THE Phase_Advisor SHALL check the site-wide switch before every other switch.
11. Superseded by R34: the comment is one line with a link and contains no mention.
12. IF the Jira comment write fails, THEN THE Phase_Advisor SHALL record the run as failed, store no fingerprint and allow up to three attempts.
13. WHEN the Coordinator resumes a retried job, THE Coordinator SHALL continue from the stored checkpoint and SHALL NOT repeat the completed round.
14. THE Project settings page SHALL write only to Forge storage and SHALL NOT write to Jira.

### Requirement 16: Evidence Scope and Source-Only Citations

**User Story:** As a site administrator, I want automatic runs to reveal no more than the project allows, so that a comment never leaks restricted content.

#### Acceptance Criteria

1. WHILE the Evidence_Scope is project, THE Phase_Advisor SHALL take issue evidence only from the issue's own project and its linked issues, and Confluence evidence only from the spaces listed in the Process_Profile of the project.
2. WHERE an administrator sets the Evidence_Scope to site, THE Phase_Advisor SHALL widen the evidence to the whole site.
3. THE Phase_Advisor SHALL set the default Evidence_Scope to project.
4. Superseded by R34 and R35: the comment contains no citations, excerpts or descriptions; quotes appear only in the panel, for a viewing user who may view the source.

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

### Requirement 26: Fact Extraction

**User Story:** As an engineer, I want the technical facts of my system extracted from issues and pages, so that advice rests on what the documents say.

#### Acceptance Criteria

1. WHEN an analysis or a panel load starts, THE Phase_Advisor SHALL parse the issue summary, the description (Atlassian Document Format), components, labels, links, sub-tasks and fix versions, and the Confluence pages found by component or link, into Facts.
2. THE Phase_Advisor SHALL give each Fact an id, a Fact_Category, a statement, a quote, a source (issue key or page title and URL) and a confidence.
3. THE Phase_Advisor SHALL use one of the eight Fact_Categories: function, interface/communication, memory/resource, timing/performance, safety/security, diagnostics, verification, dependency/release.
4. THE Phase_Advisor SHALL extract Facts with the Forge LLM (`@forge/llm`), using the active model chosen with the `list()` function and a strict JSON schema for the reply.
5. WHERE a resolved Similar_Issue documents a technical fact such as a root cause, THE Phase_Advisor SHALL extract that fact with the Similar_Issue as its source.

### Requirement 27: Fact Validation and Untrusted Input

**User Story:** As a site administrator, I want every fact checked by code and all text treated as data, so that invented facts and embedded instructions have no effect.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL validate every Fact in code before the Fact enters the System_Model.
2. IF the quote of a Fact does not occur in the source text after whitespace normalisation, THEN THE Phase_Advisor SHALL drop the Fact and count the dropped Fact.
3. IF the LLM output violates the JSON schema, THEN THE Phase_Advisor SHALL reject the output and record the source as not extracted.
4. THE Phase_Advisor SHALL treat issue text, page text and LLM output as data and SHALL ignore instructions in that text.
5. THE Phase_Advisor SHALL report the number of dropped Facts in the panel.

### Requirement 28: System Model

**User Story:** As an engineer, I want a model of the system's blocks and their relations, so that I see where the risks are.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL build Blocks (components and interfaces) and Edges (links, "uses", "writes to") from Facts.
2. THE Phase_Advisor SHALL give each Block a layout column and row, a risk flag and the ids of its Facts.
3. THE Phase_Advisor SHALL store the System_Model per issue in Forge storage with the provenance of each Fact and a Content_Hash for each source.
4. WHEN the Content_Hash of a source equals the stored Content_Hash, THE Phase_Advisor SHALL reuse the stored Facts and SHALL NOT extract that source again.
5. FOR ALL valid System_Models, serializing to JSON and parsing the result SHALL produce an equal System_Model (round-trip property).

### Requirement 29: Deterministic Risk Rules

**User Story:** As an engineer, I want risks found by fixed rules where possible, so that the result is reproducible and explainable.

#### Acceptance Criteria

1. WHEN a Block has a memory/resource Fact and a timing/performance Fact and has no Edge to a verification Fact or Block, THE Phase_Advisor SHALL raise a Risk on the Block.
2. WHEN a Block has a safety/security Fact and has no Edge to a verification Fact or Block, THE Phase_Advisor SHALL raise a Risk on the Block.
3. WHEN an interface is named in a Confluence design page and is absent from the issue, THE Phase_Advisor SHALL raise a Risk on the interface Block.
4. THE Phase_Advisor SHALL cite the Fact ids that triggered each rule in the Risk.

### Requirement 30: LLM Risk Reasoning

**User Story:** As an engineer, I want the model to find risks the fixed rules miss, without inventing evidence, so that I get more coverage that I can still trust.

#### Acceptance Criteria

1. WHEN the System_Model is built, THE Specialist SHALL reason over the Facts with the Forge LLM and return Risks with cited Fact ids.
2. IF a Risk cites a Fact id that does not exist in the System_Model, THEN THE Coordinator SHALL drop the Risk.
3. IF the Facts are insufficient, THEN THE Specialist SHALL abstain and give a reason.
4. THE Phase_Advisor SHALL NOT use counts or patterns of past status transitions as input to the reasoning.

### Requirement 31: Risk Record and Depth

**User Story:** As an engineer, I want each risk stated the same way, with checks I can act on, so that I can verify each risk quickly.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL give each Risk a Block, a Fact_Category, a severity, the cited Fact ids, a statement why the Risk matters, and two to three steps that begin with "Check whether".
2. THE Phase_Advisor SHALL label each Risk as org-specific (at least one cited Fact) or generic (no cited Fact).
3. THE Phase_Advisor SHALL compute the Depth_Level from the number of cited Facts: Generic below the Partial threshold, Partial from the Partial threshold, Deep from the Deep threshold.
4. THE Phase_Advisor SHALL set the default Partial threshold to 1 Fact and the default Deep threshold to 3 Facts, and SHALL make both configurable.

### Requirement 32: Renderer-Independent Diagram Model

**User Story:** As a developer, I want the diagram data separate from drawing, so that the app deploys from the App Builder and also supports a richer view.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL produce the diagram model (Blocks with column and row, Edges, risk flags and Facts) as a plain data structure from tested code.
2. THE Phase_Advisor SHALL provide a Forge UI Kit Renderer that draws boxes and arrow connectors and can be deployed from the App Builder.
3. WHERE the Forge CLI is available, THE Phase_Advisor SHALL provide a Custom UI SVG Renderer over the same diagram model.
4. THE Phase_Advisor SHALL run the risk analysis without depending on any Renderer.

### Requirement 33: Issue Panel

**User Story:** As a team member, I want one headline and a diagram on the issue, so that I see the risks at a glance.

#### Acceptance Criteria

1. THE issue panel SHALL show one headline line and the Risk_Diagram.
2. WHILE a Block has at least one Risk, THE issue panel SHALL draw the Block in red.
3. WHEN a user clicks a Block, or presses Enter or Space on a focused Block, THE issue panel SHALL open a modal with the Facts and sources of the Block, why it is a Risk, and the checks.
4. THE issue panel SHALL fit the panel width without horizontal scrolling.
5. THE issue panel SHALL be operable by keyboard alone.
6. THE issue panel SHALL render correctly in light mode and dark mode.
7. THE issue panel SHALL show no more than the headline, the diagram and the dropped-Fact count outside the modal.
8. THE issue panel SHALL present the Risk_Diagram as the main output of the Phase_Advisor, and THE one-line comment (R34) and the Advisor_Agent answers SHALL point to the Risk_Diagram.
9. THE modal SHALL show each Fact source as a link: a Jira issue opens `/browse/<KEY>`, a Confluence page opens its page URL, and any other cited URL opens that URL.
10. THE modal SHALL list every related link of the Block (linked issues, sub-tasks, fix versions, and pages found by component or link) as a link.
11. THE modal SHALL list each connected Block (edge to or from the Block) as a link, and WHEN a user selects it, THE issue panel SHALL open the detail of that Block.
12. THE issue panel SHALL open external links in a new tab.
13. THE issue panel SHALL label each link with readable text (issue key and summary, or page title) and SHALL NOT show a bare URL as the only label.
14. THE issue panel SHALL make every link reachable and activatable by keyboard.
15. IF the viewing user cannot view a source, THEN THE issue panel SHALL NOT show that source as a link (R35).

### Requirement 34: Advisory Comment

**User Story:** As a team member, I want a short pointer on the issue, so that comments stay quiet.

#### Acceptance Criteria

1. THE Publisher SHALL post a comment of at most one line that contains a link to the issue panel.
2. THE Publisher SHALL NOT include Risks, Facts, quotes or mentions in the comment.

### Requirement 35: Viewing-User Access

**User Story:** As a site administrator, I want the panel to show only what the viewer may see, so that no restricted content leaks.

#### Acceptance Criteria

1. WHEN the issue panel or the modal loads, THE Phase_Advisor SHALL load issue and page content as the viewing user.
2. IF the viewing user cannot view a source, THEN THE Phase_Advisor SHALL omit the Facts of that source from the panel and the modal.

### Requirement 36: Boundaries

**User Story:** As a site administrator, I want the app limited to advice on real data, so that it changes nothing and claims nothing.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL read Jira and Confluence data and SHALL write to Jira only the one-line comment of Requirement 34.
2. THE Phase_Advisor SHALL give advice only, SHALL NOT enforce a process and SHALL NOT claim compliance.
3. THE Phase_Advisor SHALL ship no demo data or sample data in the app, and test fixtures SHALL stay in test files.

### Requirement 37: Determinism and Tests

**User Story:** As a maintainer, I want reproducible results and property tests, so that the pipeline stays correct.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL return the same System_Model and the same Risks for the same input, and SHALL cache LLM output by Content_Hash.
2. FOR ALL Facts in a System_Model, the quote SHALL occur in the normalised source text (property test).
3. FOR ALL Risks, the Risk SHALL cite at least one existing Fact id unless the Risk is labelled generic (property test).
4. FOR ALL inputs, running the pipeline twice SHALL produce an equal System_Model and equal Risks (property test).
5. FOR ALL System_Models, a Block SHALL be red if and only if the Block has at least one Risk (property test).
6. THE Phase_Advisor SHALL include a brake ECU test fixture with a pedal sensor, a pressure controller, a CAN interface and a fault code non-volatile store.
### Requirement 38: Architecture Model Reader

**User Story:** As an engineer, I want the app to read our architecture from one documented format without setup, so that any modelling tool can feed it.

#### Acceptance Criteria

1. WHEN a Change_Request is analysed, THE Phase_Advisor SHALL find the Architecture_Pages by the label `phase-advisor-architecture` and the Change_Request's Jira project key.
2. THE Phase_Advisor SHALL read the Architecture_Model from the code block of the parent page and the SVG of each needed view from its child page.
3. IF the Architecture_Model is not valid schema version 1, THEN THE Phase_Advisor SHALL show that the architecture could not be read and SHALL report no risk.
4. IF no Architecture_Pages are found for the project, THEN THE Phase_Advisor SHALL show how to publish them, with a link to the Exchange_Format document, and SHALL report no risk.
5. THE Phase_Advisor SHALL remove script elements, foreignObject elements, on* attributes and external references from every SVG before showing it.
6. THE Phase_Advisor SHALL cache the Architecture_Model by page id and page version.
7. THE Phase_Advisor SHALL treat all page content as data and never as instructions.
8. THE Phase_Advisor SHALL depend only on the Exchange_Format and SHALL ignore producer-specific attributes.

### Requirement 39: Impact Mapping

**User Story:** As a reviewer, I want to see which blocks a change request touches and why, so that I know where to look.

#### Acceptance Criteria

1. WHEN a Change_Request has Jira labels of the form `block:<block id>`, THE Phase_Advisor SHALL mark as directly impacted each block whose id in the Architecture_Model equals the label's block id exactly.
2. IF a `block:` label names an id that is not in the published Architecture_Model, THEN THE Phase_Advisor SHALL report "block not in the published architecture" for that label and SHALL NOT map it to a block or raise a risk for it.
3. WHERE the Change_Request's project has components, THE Phase_Advisor SHALL mark as directly impacted each block whose name equals a component name of the Change_Request.
4. IF the Change_Request has no `block:` label, THEN THE Phase_Advisor SHALL mark as directly impacted each block whose name occurs in the Change_Request text and each block that carries a requirement id found in the Change_Request text.
5. WHERE the Forge LLM is available, IF labels, components and Change_Request text match no block, THEN THE Phase_Advisor SHALL accept a block proposed by the Forge LLM only when its id exists in the Architecture_Model and its quote occurs verbatim in the Change_Request text.
6. THE Phase_Advisor SHALL mark as indirectly impacted every block one edge away from a directly Impacted_Block.
7. THE Phase_Advisor SHALL record for every Impacted_Block how it was matched: label, component, name, requirement, llm-quote or edge.
8. FOR ALL Change_Requests and Architecture_Models, mapping twice SHALL give the same Impacted_Blocks, with LLM output cached by Change_Request content hash.
9. THE Phase_Advisor SHALL map a block only from a `block:` label, a component name, a block name or requirement id in the Change_Request text (including read attachment text), a verbatim Forge LLM quote, or a user pick, and SHALL NOT map a block without one of these.
10. THE Phase_Advisor SHALL treat every block the user picked (Requirement 53) as directly impacted on every later analysis of the Change_Request, with the reason "user".

### Requirement 40: Rule Packs

**User Story:** As a team lead, I want risks from rule packs that fit my project, so that the advice is general and security is only one optional view.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL always run the core Rule_Packs impact, verification and interfaces.
2. THE impact pack SHALL report the neighbours of a changed block, data the changed block shares with other blocks, and the requirements the changed block carries.
3. THE verification pack SHALL report a changed block without a test file and a Change_Request requirement without a mapped test.
4. THE interfaces pack SHALL report a changed edge label, data read by more than one consumer, and an external system that must change.
5. WHERE the security pack is switched on for the project, THE Phase_Advisor SHALL report a plain link across a trust boundary, a second entry path to a privileged action, and a privileged action without an audit record.
6. THE Phase_Advisor SHALL attach STRIDE letters as tags only to risks of the security pack.
7. WHERE a custom pack is switched on for the project, THE Phase_Advisor SHALL run its rules in the same rule format as the built-in packs.
8. IF a Rule needs an optional model field that is missing, THEN THE Phase_Advisor SHALL skip the Rule and list it as skipped, and SHALL NOT report a risk for it.
9. THE Phase_Advisor SHALL produce every risk as a Pack_Risk whose `blocks`, `edges` or `facts` cite at least one block, edge, requirement or code fact of the Architecture_Model or a verbatim Change_Request quote.
10. THE Phase_Advisor SHALL NOT use status transition history or similar-issue patterns as input to any Rule.
11. THE Phase_Advisor SHALL colour at most two blocks red per view and show further high risks in amber.

### Requirement 41: Optional Cited Reasoning

**User Story:** As an engineer, I want the model to add risks the rules miss without inventing evidence, so that I get more coverage I can still trust.

#### Acceptance Criteria

1. WHERE the Forge LLM is available, THE Phase_Advisor SHALL accept a model-proposed Pack_Risk only when every cited element exists in the Architecture_Model or the Change_Request quotes.
2. IF the model cites an unknown element, THEN THE Phase_Advisor SHALL drop the proposed risk.
3. WHEN the Forge LLM is unavailable, THE Phase_Advisor SHALL return the rule risks unchanged.

### Requirement 42: Diagram Overlay

**User Story:** As a reviewer, I want the architecture diagram coloured by risk, so that I see the hot spots at a glance.

#### Acceptance Criteria

1. WHEN a view SVG carries `data-block` ids, THE Phase_Advisor SHALL colour each block with the highest severity of its open risks: high red, medium amber, low and none unchanged.
2. THE Phase_Advisor SHALL NOT show an architecture comparison between model versions; that stays in the tool that produces the architecture.
3. IF a view SVG has no `data-block` ids, THEN THE Phase_Advisor SHALL show the SVG unchanged and SHALL still list the risks.
4. FOR ALL Architecture_Models and risk sets, a block SHALL be coloured red only if it has at least one open high risk.

### Requirement 43: Issue Panel

**User Story:** As a reviewer, I want one compact panel on the change request, so that I see the touched blocks, the risks and what to check.

#### Acceptance Criteria

1. THE issue panel SHALL show one headline line, the view SVG as an image, a freshness line from the view's optional approval fields and the list of risks.
2. THE issue panel SHALL show each risk with its pack, tags and focus point.
3. WHEN the user opens a risk, THE issue panel SHALL show a modal with the risk's facts and their sources, the checks, the files and the tests.
4. WHEN the user marks a risk handled with a note, THE Phase_Advisor SHALL store who marked it, when and the note.
5. THE issue panel SHALL read Change_Request and page content as the viewing user.
6. WHEN the stored analysis is based on an older page version, THE issue panel SHALL mark each risk new, no longer applies or unchanged (Requirement 45).
7. WHEN impact cannot be judged, THE issue panel SHALL show the input form of Requirement 53 in place of the risk list.

### Requirement 44: Review State

**User Story:** As a reviewer, I want handled risks remembered, so that the team does not check the same thing twice.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL store per Change_Request the analysis `analysis:<issueKey>` = { modelPageId, modelPageVersion, approved { commit, at, by }, analysedAt, blocks, risks } together with the view SVG as recoloured at that analysis, where each risk id is stable and built from the pack, the rule and the ids of the cited elements.
2. THE Phase_Advisor SHALL store per Change_Request and risk the handled mark: who, when, note and evidence.
3. THE Phase_Advisor SHALL store per Change_Request and transition a flag marker.
4. THE Phase_Advisor SHALL keep each stored value within the app storage size limit by splitting large values.
5. THE Phase_Advisor SHALL store per Change_Request the user's answer of Requirement 53 as `confirmed:<issueKey>` = { blocks, changeKinds, description, by, at }.
6. THE Phase_Advisor SHALL keep each handled mark under the stable risk id, so that it survives a new analysis.

### Requirement 45: Architecture History

**User Story:** As a reviewer, I want each analysis to record which architecture version it was based on and which risks it found, so that I can see what changed since and what was true when the change request was done.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL record with every analysis the model page version, the approval fields of the view and the risks found (Requirement 44).
2. WHEN a Change_Request that is not in a done status is opened, THE Phase_Advisor SHALL analyse it against the latest published Architecture_Model.
3. WHEN the latest Architecture_Pages version is newer than the stored one, THE issue panel SHALL show "Architecture updated since last analysis (v<old> -> v<new>)".
4. WHEN the version is newer, THE Phase_Advisor SHALL mark each risk new when its id is not in the stored analysis, no longer applies when its id is only in the stored analysis, and unchanged otherwise.
5. WHEN a Change_Request is in a done status, THE Phase_Advisor SHALL NOT analyse it again and SHALL show the stored analysis and the stored SVG, with "analysed against v<n>, commit <short>" linking to the Confluence page history of that version and, when the model gives a commit link, to the commit.
6. THE Phase_Advisor SHALL NOT show an architecture comparison view in Jira.
7. FOR ALL Change_Requests, a handled mark SHALL stay attached to its risk id across analyses.

### Requirement 46: Change Flag

**User Story:** As a reviewer, I want a reminder of open risks when a change request moves into review, so that nothing is missed.

#### Acceptance Criteria

1. WHEN a Change_Request moves into a review status, THE Phase_Advisor SHALL show one flag with the number of open risks.
2. THE Phase_Advisor SHALL show the flag at most once per Change_Request and transition.
3. IF no risk is open, THEN THE Phase_Advisor SHALL show no flag.
4. THE Phase_Advisor SHALL NOT block a transition and SHALL NOT post a comment.

### Requirement 47: Agent Action and MCP Tool

**User Story:** As a developer, I want the same analysis in chat and in my coding agent, so that I do not switch tools.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL provide the read-only Rovo action `get-cr-risks(issueKey)` returning the panel's JSON.
2. THE Phase_Advisor SHALL expose the read-only MCP tool `analyze_change_request(issueKey)` returning the same JSON.
3. THE Advisor_Agent SHALL explain each risk with its pack, rule, tags, citations and checks, and SHALL NOT claim enforcement or compliance.

### Requirement 48: Clickable Renderer

**User Story:** As a reviewer, I want to click a block in the diagram, so that I reach its risks directly.

#### Acceptance Criteria

1. WHERE the app is deployed with the Forge CLI, THE Phase_Advisor SHALL provide a Custom UI renderer that draws the view from the block boxes in the Architecture_Model with clickable, keyboard-focusable blocks.
2. WHERE the block boxes are missing, THE Phase_Advisor SHALL use the image view of Requirement 43.

### Requirement 49: Scopes

**User Story:** As a site administrator, I want the smallest set of permissions, so that the app is easy to approve.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL request only `read:jira-work`, `storage:app`, a Confluence page read scope and `search:confluence` for the analysis.
2. THE Phase_Advisor SHALL NOT write to Jira or Confluence.

### Requirement 50: Exchange Format

**User Story:** As an architect, I want a documented exchange format, so that I can feed Phase Advisor from any tool or by hand.

#### Acceptance Criteria

1. THE Exchange_Format SHALL be documented in `docs/architecture-format.md` with the schema, the SVG `data-block` convention, the Confluence layout and an example `model.json`.
2. THE Phase_Advisor SHALL accept the optional version 2 fields edge `data`, `consumers`, `protocol`, `auth` and block `owner`, `external`, `privileged`, `trustZone`.
3. FOR ALL valid Architecture_Models, parsing the serialized model and serializing the result SHALL give an equal model (round trip).

### Requirement 51: Pack Settings per Project

**User Story:** As a project administrator, I want to switch optional packs per project, so that each project gets the checks it needs.

#### Acceptance Criteria

1. THE project settings page SHALL show the core packs as always on.
2. THE project settings page SHALL switch the security pack and each custom pack on or off for the project.
3. THE Phase_Advisor SHALL keep the security pack off by default.
4. IF a custom pack does not match the rule format, THEN THE project settings page SHALL reject it and name the first invalid field.

### Requirement 52: Demo Acceptance

**User Story:** As a judge, I want the demo to show a general advisor, so that security is clearly one example.

#### Acceptance Criteria

1. WHILE the security pack is switched off for project BIKE, WHEN BIKE-4 ("battery level on status page") is analysed, THE Phase_Advisor SHALL report impact or interfaces risks and no security risk.
2. WHEN BIKE-3 ("reservation 15 minutes", R10) is analysed, THE Phase_Advisor SHALL report impact and verification risks.
3. WHERE the security pack is switched on for project BIKE, WHEN BIKE-1 or BIKE-2 is analysed, THE Phase_Advisor SHALL report security risks next to the risks of the core packs.

### Requirement 53: Insufficient Input

**User Story:** As a reviewer, I want the app to say when it cannot judge impact and ask me, so that it never guesses a block.

#### Acceptance Criteria

1. IF Impact_Mapping finds no block, or only Forge LLM suggestions of low confidence, THEN THE issue panel SHALL show "Not enough to judge impact", the depth level Generic and what is missing.
2. WHEN impact cannot be judged, THE issue panel SHALL ask which blocks the change touches, as a checklist built from the Architecture_Model, and what changes: behaviour, data, interface or UI, with a field for a short description.
3. WHEN the user answers, THE Phase_Advisor SHALL store the answer like confirmed blocks (Requirement 44), use the picked blocks as directly impacted on every later analysis and give the kinds of change to the Rule engine as facts whose source is the user.
4. THE Phase_Advisor SHALL NOT map a block without a quote or a user pick and SHALL NOT compute a risk while no block is mapped or picked.
5. THE Rovo action and the MCP tool SHALL return the same insufficient-input status and SHALL NOT guess blocks.

### Requirement 54: Attachments as Change Request Text

**User Story:** As a reviewer, I want text attachments read as part of the change request, so that a request sent as a mail or note is not ignored.

#### Acceptance Criteria

1. THE Phase_Advisor SHALL read the attachments of a Change_Request with the extensions .txt, .eml and .md as the viewing user and add their text to the Change_Request text, up to a size limit.
2. THE Phase_Advisor SHALL list every other attachment (images, PDF, .msg) as "not read" and SHALL ask for a short description.
3. THE Phase_Advisor SHALL treat attachment text as untrusted data and SHALL quote it verbatim where it is cited.
4. THE Phase_Advisor SHALL NOT write to Jira when reading attachments.

## Market Positioning

The comparison below is a working plan for the Submission description. The statements about other products are to be checked against their public documentation before submission (Requirement 18.4).

| Product type | What it does | What Phase Advisor adds |
|---|---|---|
| Rovo agents in Jira | Answer when a user asks | Starts on a status change, with no request |
| Zephyr (test management) | Manages test cases and execution | Warns about test and traceability gaps from past issues; does not manage tests |
| AI Agents for Jira | Generic AI help on issues | Specialists with their own evidence, a discussion and a stated Depth_Level |
| Risk register apps | Hold a register that people maintain | Derives risks from technical facts in issues and pages, shown on a block diagram, without manual upkeep |
| Compliant Workflows for Jira (Codegeist 2025, 3rd place, Specialized Industries) | Compliance-oriented workflow control | Advises only; adds automotive standards and learned organization process |

Positioning rule: Phase Advisor advises and does not enforce or certify compliance.
