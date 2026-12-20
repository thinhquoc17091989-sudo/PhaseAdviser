# Phase Advisor: change request impact and risk advice (Devpost text)

Status of this text: matches the app as built. Items marked **TO DO before submitting** cannot be filled in from the repository.

## Tagline

Phase Advisor shows which architecture blocks a Jira change request touches and which risks that raises, with the facts behind each risk. It gives advice only.

## What it does

A reviewer opens a change request (CR) in Jira. The Phase Advisor issue panel then shows:

- **Impacted blocks.** The CR is mapped to blocks of the project's architecture from `block:<id>` labels, the issue components, and block names in the summary and description. Blocks one edge away count as indirectly touched.
- **Risks per rule pack.** Each risk names its pack, rule, tags and severity, and cites the facts it rests on. A fact links to the architecture page or to the CR field it came from. The modal of a risk also lists checks, files and tests where the model has them.
- **Handled marks.** A reviewer can mark a risk handled with a note. The mark is stored in Forge storage. A handled question can be reopened.
- **Comments and "Relevant here?".** Each lesson and each question has a comment thread; a question's handled notes show in the same thread. On a lesson, each person answers "Relevant to this CR?" once; a lesson more people found not relevant moves to the end of the list, greyed, but stays visible. Comments are kept with the Jira issue in Forge storage, appear in the Timeline, and the Rovo agent reads them.
- **Top 3 lessons learnt.** Above the questions, one line each, the panel lists the team's lessons that apply to the parts the CR touches, each with why it matches, the situation to watch for, and the check that would catch it. A lesson on a part the CR changes always counts. The AI adds points only when it can quote the CR words that show the same situation.
- **AI sketch and new part.** From the parts the CR touches, the AI sketches the other parts the behaviour likely passes through, along existing links only. When the CR asks for something no part does yet, the panel suggests a new part and quotes the CR. A person answers Yes or No; only that answer counts, and it goes into the Timeline.
- **Add a lesson.** One form in the panel holds the whole lesson. A 5-why helper beside it fills the form from a pasted, reviewed 5-why, or, without one, asks the next "why" after each answer. Fields the AI filled are tagged until the person edits them, and Save waits for the seven fields a good lesson needs. The lesson is saved as a Confluence page labelled `lessons-learnt`, as the person who saves it.
- **Freshness and diagram.** The panel shows how current the architecture page is and the view image when the model carries one. It reports what could not be done: no architecture published, an unreadable model, `block:` labels that match no block, and rules skipped for missing model fields.
- **A flag** with the open-risk count after a transition into review.

### Rule packs

| Pack | Switch | Examples of what it checks |
|---|---|---|
| Impact | always on | neighbours of a changed block, data shared with other blocks, requirements a changed block carries |
| Verification | always on | changed block without a test file, CR requirement without a mapped test |
| Interfaces | always on | changed edge label, data read by more than one consumer, an external system that must change |
| Security (example) | off by default, per project | plain link across a boundary, second entry path to a privileged action, privileged action without audit record. STRIDE letters appear as tags only here |
| Custom | per project | rules an administrator adds in the project settings page. A rule that does not match the rule format is rejected, and the first invalid field is named |

Security is one example pack among several. The core packs run on any project.

### Tool-neutral input: the exchange format

Phase Advisor does not depend on one architecture tool. It reads a documented format (`docs/architecture-format.md`):

- `model.json` with views, blocks, edges and constraints, and optional version 2 fields (edge `data`, `consumers`, `protocol`, `auth`; block `owner`, `external`, `privileged`, `trustZone`);
- one SVG per view, with `data-block="<block id>"` on each block group;
- a Confluence layout: a parent page labelled `phase-advisor-architecture` holding `model.json`, and child pages holding the SVGs.

Any tool, or a person by hand, can produce it. The demo data comes from a bike-share model.

### Rovo agent and `rovo:mcp`

- The **Phase Advisor Rovo agent** uses the `phase-advice` skill. For a CR it calls `get-cr-risks`, names the touched blocks and explains each risk with its pack, rule, tags, citations and checks.
- The skill has six read-only actions: `get-issue-context`, `find-similar-issues`, `search-knowledge`, `get-process-profile`, `get-panel-report`, `get-cr-risks`.
- The `rovo:mcp` module exposes the same read-only actions plus `analyze_change_request`, so an external AI client gets the same result as the panel.
- Actions run as the invoking user. The app requests `read:jira-work`, `read:page:confluence`, `search:confluence` and `storage:app`, plus `read:space:confluence`, `write:page:confluence` and `write:label:confluence` for saving lesson pages.

## How it fits the five judging criteria

| Criterion (20% each) | How Phase Advisor addresses it |
|---|---|
| Technical implementation | Forge app with Jira issue panel, project settings page, issue background script, Rovo agent and skill, `rovo:mcp` and read-only actions. A rule engine with named checks, a parser for the exchange format, and automated tests. |
| Design | One panel per issue: blocks first, then risks, with each fact linked to its source. Severity, pack and handled status are shown as lozenges. |
| Impact | A reviewer sees what a change touches and what to check before approving, from the architecture the team already keeps. |
| Innovation | Risks come from named rules over the architecture model, not from free-text guessing, so each risk can be traced to facts. The input format is tool-neutral and the packs are extendable per project. |
| Presentation | Demo video of at most 5 minutes (see `demo-script.md`). |

## Bonus prizes

The submission targets the Rovo, `rovo:mcp` and Teamwork Graph bonus prizes, and the Marketplace bonus prize if the listing is complete.

- **Rovo and `rovo:mcp`:** as described above.
- **Teamwork Graph:** **TO DO before submitting.** The manifest does not request `read:graph:*` scopes, so do not claim Teamwork Graph use until the code uses it.
- **Marketplace:** **TO DO before submitting.** Depends on the listing.

## How it differs from other tools

**TO DO before submitting (Requirement 18.4):** state each compared product only with facts checked against its public documentation, and fill in the table below. The product types to compare are Rovo agents in Jira, Zephyr, AI Agents for Jira, risk register apps and Compliant Workflows for Jira (third place, Specialized Industries, Codegeist 2025).

| Product type | What it does (checked source) | What Phase Advisor adds |
|---|---|---|
| General Rovo agents in Jira | to be checked | Rules over a published architecture model, so every risk cites facts from that model |
| Test management (Zephyr) | to be checked | Links a CR to blocks, and flags blocks and CR requirements without mapped tests |
| Risk register apps | to be checked | Risks are derived from the model per CR, not entered by hand |
| Compliant Workflows for Jira | to be checked | Advice on the impact of one CR, not workflow enforcement |

## What it does not do

- It gives advice. It does not enforce a process or certify compliance, in any comment, panel text or the app listing.
- It writes nothing to Jira. It writes to Confluence only when a person saves a lesson from the panel.
- AI answers are suggestions. They never change the impacted blocks or the rule risks, and a reply that names an unknown part or a quote that is not in the CR is dropped. Without the AI, the panel works the same, with the concerns scored by parts only.
- Some hand-written acceptance targets for the BIKE demo data are not met yet. They run as `todo` in `phase-advisor/test/bike-acceptance.test.js`. Examples: a CR that already names a requirement is not listed again under "requirements the block carries"; when the block names of one CR are split over summary and description, the interface rules do not fire; the security rules check the whole model, not only the blocks the CR touches; and the red marking in the diagram overlay can colour more blocks than the hand-written target. What the demo shows is therefore the output of the rules as they are.
- The block boxes for a clickable diagram are in the exchange format, but the app shows the view as an image. It has no clickable renderer yet.
- The unattended specialist panel, phase inference and the scheduled scan are parked in the code and not wired into the manifest. This text claims nothing about them.
- Forge LLMs are used for three things only: the AI sketch with the new-part suggestion, matching lessons to the CR, and reading a pasted 5-why, and asking the next why. Each answer is cached by the CR text and is a suggestion (see `docs/ai-strategy.html`).
- The panel holds what it read from Confluence (the architecture page, its view pages and the lesson list) for a time the project picks on the settings page: every open, 15 minutes (the default), 1 hour, 3 hours or a day. The Jira ticket is always read fresh. A person can press "Refresh now" in the panel, and saving a lesson refreshes it. What one person found is held for that person only.

## What's next

- **Read what a pull request changed, as an organization add-on.** Today Phase Advisor sees only what Jira gives every project about the code of a ticket: how many pull requests and commits there are, their state and when they last changed. It notes that in the Timeline. Reading the files a pull request changes would let it say which architecture parts the code touches and which questions the change already covers. That needs access to the code host (Bitbucket or GitHub), which is set up differently in each organization, so it is planned as an add-on per organization, not as part of the app. Until then, Doppelgeist keeps the architecture in step with the code, and Phase Advisor re-checks the questions when a new architecture version is published.

## Install and test

- **Sharing link:** **TO DO before submitting.** Deploy, install on a Jira and Confluence Cloud site, and put the sharing link here.
- Publish the demo architecture for project BIKE as described in `docs/architecture-format.md`, create BIKE-1 to BIKE-4, and follow `demo-script.md`.

## Built with

Atlassian Forge (Node.js 24, UI Kit), Jira and Confluence Cloud, Rovo agents and `rovo:mcp`.
