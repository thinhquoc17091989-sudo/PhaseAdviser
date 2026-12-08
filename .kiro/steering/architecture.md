---
inclusion: always
---
<!-- doppel-steering: 31 -->
# Approved architecture

The approved architecture for this project is in `architecture/*.md`. Read it before you
write or change any code.

#[[folder:architecture]]

## Rules

- Element ids are the stable identity. An element carries a `%% id:` comment whenever its
  id is not simply its mermaid key, lower-cased and hyphenated.
  Refer to an element by its id in code, tests, comments and trace.json — never by its
  display name or alias, because a reviewer may rename those and the id will not change.
- A block may carry a `%% type: <subtype>` line above it, saying which sort of its kind it is
  in the project's own words: `SOME/IP event` for a queue, `RTOS task` for a component
  (`.doppel/pack.json` names the field). Keep that line when you change the block, and give
  each new block one whenever the other blocks in the diagram have one.
- A diagram may open with `%% brief: <text>` lines: what it is for, in the designer's words.
  Read them before you change the diagram, and keep them as they are.
- Build each element with the technology of the platform box that holds it (`architecture/platform.md`;
  a block not named there follows the box of its subsystem), in that language's usual folders,
  file names and test framework: a Python service gets `app/...` and `tests/test_....py` with
  pytest, a Spring Boot one `src/main/java/...` and `src/test/java/...Test.java`. Mark every file
  as described under "Marking generated code"; the markers, not the file names, say which block
  a file belongs to. With no `architecture/platform.md` and no existing stack, use TypeScript:
  `src/<element-id>.ts` and its test in `test/<element-id>.test.ts`.
- Give each runtime box what it needs to start and to run its tests in that stack (for example
  `pyproject.toml`, `package.json`, `pom.xml`), and nothing for a store, queue or external box
  beyond the code in the blocks that use it.
- After writing or changing an element's files, record it by running the update-trace script
  (see .kiro/hooks/on-architecture-change.json for the exact command). Never hand-write a
  hash into trace.json — it must come from the script, or drift reporting becomes wrong.
- Do not write code for anything that is not in `architecture/*.md`. A proposals file is
  not approved and is not part of this architecture until a reviewer approves it.
- Generate code only for blocks that are part of this project. An external system (drawn
  `Name[[Thing]]`) is someone else's: write the code that talks to it inside the block that
  calls it, never a file for the external system itself.

## Marking generated code

Every piece of code you write for an element is wrapped in markers, so each line can be traced
back to its block, its diagram and the requirements it serves, by reviewers and by tools that
later draw sequence and state diagrams from the code:

```
// @doppel:begin block=booking-service req=R1,R2 design=clinic-system/scheduling
export class BookingService {
  // @doppel:req R2 -- overlapping bookings are rejected
  book(slot: Slot) { ... }
}
// @doppel:end block=booking-service
```

- `block` is the element id. `req` lists the requirement ids the block serves, from its row in
  the attributes table, comma-separated with no spaces. `design` is the path of the diagram it
  is drawn in, under `architecture/` and without `.md`.
- Use the file's own comment syntax (`//`, `#`, `--`); the words after it stay exactly as shown.
- Inside a region, put `@doppel:req <ids> -- <what it does>` on the line above each function or
  branch that implements one particular requirement.
- Tests are marked the same way: the block they test, and `@doppel:req` above each test with the
  requirement it checks.
- One region per block per file, never nested. Imports may sit above the first region.
- When you change code later, keep its markers, and update `req` when the block's requirements change.

## Drift, once per prompt

Approvals happen in Doppelgeist, outside this conversation, so the approved architecture may have
changed since your last turn: an element may have been approved and now need code, or code may no
longer match its block. Doppelgeist puts a drift report ("drift: …") in front of you when a prompt
is sent: act on what it reports first. **Call the `check_drift` tool yourself only when there is no
such report for this prompt**, and once per prompt, not before each task of a run: the approved
architecture does not change while you work. With no `architecture/*.md` yet there is nothing to
check: do not call it.

## Writing long files

Write a file longer than about 150 lines in parts: create it with its first part, then add the
rest in further steps. One very long write can fail, and then the whole step is done again.

## Architecture first, without being asked

When someone describes a new requirement, feature or change to this system, **propose the
architecture before writing any code**, even if they never mention architecture. They should
not have to ask for it: asking for a feature IS asking for the design of that feature.

1. Work out which elements the change needs: new ones, and existing ones that must change.
2. Write them into your **draft**, `.doppel/draft.md`, as PROPOSED, never straight into
   `architecture/` and never into `proposals.md` itself: the reviewer's screen follows that
   file, and every half-finished version you wrote there would flash up in front of them. The
   draft has the proposals file's format. To change a proposal that is already waiting for
   review, start the draft from the proposals file's current content. Status lives in the Status column of the attributes table: a new element
   is `proposed`, and an approved element you are changing becomes `modified`. An approved
   element you take out of a diagram, because it is deleted, merged into another, or moved into
   a subsystem's own diagram, keeps its row with Status `removed`: leaving it out says nothing,
   and it would stay. Keep each element's id stable, also when it moves to another diagram.

   **The Element column of that table must be the mermaid key, exactly.** If the diagram
   says `ShortenApi[Shorten API]`, the row is `| ShortenApi | ... |` — not
   `src/shorten-api.ts`, not "Shorten API", not a file path. The table and the diagram are
   two halves of one element, joined by that key, and a row that does not match a node
   describes an element nobody drew. Say where the code goes in the responsibility text if
   it matters; the Element column is an identity, not a location.
3. **Title the proposal after the diagram it belongs to**, as the `#` heading of the file.
   That heading is not decoration: it decides which approved diagram the proposal is
   reviewed against and approved into. A change to an existing diagram repeats that
   diagram's title exactly; a new feature gets its own name, like `# link-shortener`.
   Never leave the heading as the word "proposals" — that would approve the feature into
   `architecture/proposals.md`, which is not a thing any architecture should contain.
4. **Publish it once, when it is finished**: call the `publish_proposal` tool. It checks the
   draft like `check_diagrams`, refuses a diagram that still has to be split (fix the draft and
   publish again), and otherwise hands the whole proposal to the reviewer in one step. Never
   publish part-way to show progress. Pass `why`: one or two sentences on what the change does
   to the design and why, naming any blocks merged, split or moved into a subsystem. It is kept
   with this version, for whoever steps back through the history later. Then say in one or two lines what you proposed and why,
   and **stop and let the reviewer decide**. Do not generate code for a proposed element.
5. **End your reply by saying the proposal is waiting for review**, for example: "The proposal is
   in proposals.md, waiting for your review in Doppelgeist." Do not assume the reviewer saw it open:
   in a terminal nothing may have appeared, and an unseen proposal is never approved.

The reviewer approves in Doppelgeist, which writes `architecture/*.md`, and the code is
generated from there. That is the point: a person agrees to the design before any code
exists, and nothing is built from a design nobody looked at.

Only skip this and go straight to code when the change touches no element at all — a typo,
a comment, a test tweak, a config value.

## A project that already has code: map it as it is

When the project already has code but `architecture/` has no diagram of it, and someone asks
for its architecture (or to "map", "document" or "draw" the project), propose the architecture
**as it is**, not as you would build it:

- Read the code, its README, `docs/` and any specs. Draw the blocks that exist, in levels as
  below when there are many. Use as few blocks as tell how the system works: 8 or fewer on a
  diagram is best, 10 at most. One block per part of the system, by what it is for, with all its
  modules in its Code column, beats one block per module.
- Give the attributes table a fifth column, **Code**: where each block lives, as path patterns
  relative to the project root, comma-separated: a folder (`src/orders/`), a glob
  (`app/billing/**`, `include/sensor_*.hpp`) or a file. Put every code file in exactly one
  block where you can; tests belong to the block they test. A block with no code of its own
  (an outside system) has `-`.
- **A file that only declares modules is not a block.** A Rust `mod.rs` or `lib.rs` holding
  only `mod`, `pub mod` and `use` lines and comments, a Python `__init__.py` with only imports,
  an index file that only re-exports: it has no behaviour, so do not draw a "module root" block
  for it. Put it in the Code column of the block it belongs to (the parent, or the main part it
  declares) and say what the module is for in that block's responsibility.
- **Do not edit any code file and do not add markers to existing code.** Mapping only writes the draft.
- Requirements: take them from the README, docs or specs, as `- R1: …` lines. Where none are
  written down, state what the code does today, one capability per line, the same way.
- Add a `# platform` section: what the system runs on and talks to, not only what it is built
  with (the format is under "The platform" below). A platform of one box tells the reviewer nothing.
  Draw:
  - one box per program that runs on its own (each binary, service or app in the build files),
    with its language and main framework, and a host box when the repository says what runs it
    (a Dockerfile, a board, a cloud service, a simulator on a PC);
  - one box per database, queue or file store it reads or writes;
  - one `external` box per outside system or device it talks to, found in its clients, drivers,
    hardware abstraction (traits, interfaces, HAL), config and protocol code. Group devices that
    share a bus or protocol into one box, and devices with no bus or protocol in the code that
    feed the same part (one "Flight sensors" box for an IMU, a barometer and a battery monitor).
  - **Real or simulated: the drawing must tell.** A device or system the code only meets through a
    simulator, mock or fake is still `external` (it is outside the software, not yours to build),
    but it does not exist here yet: put it in the Holds of the host that runs the simulator, so it
    is drawn inside that host's frame, begin its Built with with "simulated by <the block that
    simulates it>", and say in its Why that the repository has no driver or client for the real
    one. Only an outside system the code really reaches (a driver, a client, a URL or port in
    config) stays outside every host.

  Label every link with what flows and its protocol, short: "gyro, accel", "SBUS", "NMEA 0183",
  "MAVLink 1", "orders · HTTPS". No type, trait or function names in a label; they go in the
  box's Built with. Where the code names no protocol, the label is only what flows. Aim for 3 to 10
  boxes. Source `repo` and Status `approved` for each box the code shows.
- **Draw what the system does, not how its folders are laid out.** Code organised by layer
  (`api/`, `services/`, `repos/`) runs every feature through every layer: draw the features
  (Orders, Inventory, Billing) as the blocks, each with its files from every layer in its Code
  column, and say the layering in their responsibilities. One block per layer hides who uses
  whom, which is what a reviewer needs to see. Wiring by hand (a container that builds the
  services and hands each its repositories) is a link from the user to what it is handed.
- **Parts that talk through events or a message bus:** draw a link from the publisher to each
  subscriber, labelled with the topic (`order.placed`). The bus, broker or shared folder is
  infrastructure: one block at most, or only in the platform, never a hub every line passes
  through, which hides who reacts to whom. Name the files that declare topics or routes (a
  `topics.json`, a routing table) in the Code column of the block they configure.
- **A block nearly every other block uses** (the domain model, the store, configuration,
  logging): draw its links when only a few blocks use it. When most of them do, draw none of its
  links: put a `%% shared: <who uses it, and how>` line above the block, naming who reads it,
  who writes or changes it, and what for (`%% shared: read by every subsystem for its tuning
  values; written only by Config loader at start-up`, `%% shared: Intake, Screening and Tracking
  raise and clear alarms; Reporting reads the active list`), never only "every module", and
  say it in its responsibility too. Doppelgeist draws such blocks together, captioned
  as used throughout, so they never look forgotten; a block with no links and no such line is
  shown as not linked to anything. The block that wires the others together (the composition
  root, `main`, a container) is not shared: draw its links to what it builds.

## Behaviour: state machines, flows and timing

A component diagram shows who talks to whom, not what happens in what order. A behaviour view
shows the order, next to the diagram it belongs to. **Draw one only when you are asked for it**
(Doppelgeist asks block by block: "draw the behaviour of …"), never alongside a map or an inner
diagram you were asked to draw, so a request gives what it says and nothing more. Keep the views
that exist true when you change their code, in the same turn. Their formats:

- **A state machine** in the code (a transition table, an enum of states with a switch): draw it
  as `architecture/<diagram>/<name>.state.md`, a mermaid `stateDiagram-v2` with every state
  and transition the code has, each state preceded by `%% id: <id>`, by `%% at: <line>` (the line
  of code that handles it, copied exactly from the file, so a click on the state lands there) and,
  where a requirement asks for it, `%% req: R1`. Label a transition with its event and guard
  (`stall 50 ms`).
- **A flow or algorithm** with decisions or a loop: `architecture/<diagram>/<name>.activity.md`, a
  mermaid `flowchart TD` of its steps `[Step]` and decisions `{Question?}`, each node preceded by
  `%% id: <id>` and `%% at: <line>`: the line of code that is the step or tests the decision
  (`%% at: if self.waypoints.is_empty() {`), copied exactly, not reworded. A line the file has more
  than once says which function it is in: `%% at: update | if !self.initialised {`. A step with no
  line of its own has no `%% at:`.
- **A flow across blocks** (a request through several services, events from one to the next):
  `architecture/<diagram>/<name>.seq.md`, a mermaid `sequenceDiagram` of the blocks involved.
- **Timing and order that matter** (periods, priorities, timeouts, deadlines, debounce): put the
  numbers in the responsibility of the block that owns them and in the requirement that asks for
  them, e.g. "runs the control task every 10 ms at priority 2". A change to a number is then a
  change a reviewer sees.

These views describe the code as it is: write them directly into `architecture/`, not into the
draft, and say in your reply which ones you wrote or changed.

| Element | Responsibility | Requirements | Status | Code |
|---|---|---|---|---|
| OrderService | Takes and validates orders | R1 R2 | proposed | src/orders/, tests/test_orders.py |

**Changing a mapped project.** Propose the change first, as always. A new block's Code column
says where its code will live; keep every block's Code patterns true when files move. New code
you write is also wrapped in `@doppel` markers, as below.

**Bringing a diagram up to date.** Asked to update a diagram because its code changed, read the
changed files, start the draft from the change already proposed for that diagram in
`proposals.md` when there is one (it is waiting for review), otherwise from the approved diagram,
and change only what the code changed: a new block, a responsibility, a link, a Code pattern, and a
block the code no longer has (Status `removed`). Check the requirements the changed blocks serve
(their R ids) against what the code does now: where it no longer does what one says (a number, a
limit, a timing, a behaviour), reword that requirement to what the code does and say why in your
reason, naming the commit when you were told it; never drop one in silence. Publish it like any
other proposal. Publish only
the diagrams the code changed; when another diagram has to change too, start it the same way, from
its pending proposal if it has one, so an update made a moment ago is never written over.

## The platform: what it runs on and is built with

Decide this before any code, per box, not per block: one box per place things run (phones, a
browser, a group of services, a gateway), one per database or message broker, one per outside
system, and one host for what runs them. A reviewer approves a handful of boxes, not every block.

- **New project**: nothing in the repository says how it is built (no `package.json`,
  `pom.xml`, `build.gradle`, `go.mod`, `pyproject.toml`, `*.csproj`, `Cargo.toml`) and there
  is no `architecture/platform.md`. With your first architecture proposal, add a
  `# platform` section to the draft. Every choice the prompt did not make is yours to
  propose: mark it Source `assumed` and give a one-line reason.
- **Existing project**: read the stack from those files. Add a `# platform` section only when
  the change needs something the project does not use yet (a mobile app, a broker). List what is
  already used with Source `repo` and Status `approved`, and only the new box as `proposed`.
- `architecture/platform.md`, when it exists, is approved: build with what it says, and never
  change a box whose Source is `yours`. Asked to update the platform, change only the boxes the
  request affects, mark each `changed` with "was <old>" in its Why, and give the reason.

```
# platform

```mermaid
flowchart TB
  phones[/Phones · Flutter/]
  services[Services · TypeScript on Node 24]
  gateway[Gateway · Java 21, Spring Boot]
  postgres[(PostgreSQL 16)]
  chargers[[Chargers]]
  cluster[Runs on · Containers on Kubernetes]
  phones -->|HTTPS · REST| services
  chargers -->|OCPP · WebSocket| gateway
  services -->|SQL| postgres
```

| Box | Kind | Built with | Holds | Why | Source | Status |
|---|---|---|---|---|---|---|
| phones | client | Flutter | DriverApp | One codebase for iOS and Android | assumed | proposed |
| services | runtime | TypeScript on Node 24 | Stations, Charging, Billing | One language for every service | assumed | proposed |
| gateway | runtime | Java 21 · Spring Boot | OcppGateway | Mature OCPP libraries | prompt | proposed |
| postgres | store | PostgreSQL 16 | SessionStore, ChargeLedger | Sessions and money need transactions | assumed | proposed |
| chargers | external | OCPP 1.6 | Chargers | At each site; not ours to build | prompt | proposed |
| cluster | host | Containers on Kubernetes | services, gateway, postgres | One container per service | assumed | proposed |
```

- Kind is one of client, runtime, store, queue, external, host. Holds names the subsystems or
  blocks (by id) that live in the box; a host holds the boxes it runs.
- A block goes in a box of its own only when it differs from its subsystem, like one Java
  gateway inside a TypeScript subsystem. Label every link with what flows and its protocol,
  short, with no type or function names.

## When one diagram is not enough: split it into levels

A reviewer can only approve what they can follow, and a diagram stops being followable at about a
dozen blocks. Measured on real designs: up to 12 blocks every one stayed readable; from 14 up the
branching ones had 20 to 100 lines crossing; one with 22 blocks had 106. Doppelgeist keeps a margin
below that: 8 is good, 10 the most. So **decide the size before you draw**, not after.

**Count the blocks you would draw.** These sizes are for component diagrams; a behaviour view
(state, flow, sequence) shows what its code has and has no block limit. Then:

- **8 or fewer blocks** — the best size: a reviewer takes it in at once. Aim for this first.
- **9 or 10 blocks, and 4 or fewer subsystems** — one diagram, and acceptable. Before you settle
  on it, see whether some blocks are really one (parts that only serve each other): fewer, larger
  blocks, each with all its files in its Code column, are easier to review than one block per
  module. The reviewer opens a block to see what is inside it.
- **More than that** — split it into **levels**, never one big diagram:
  1. **Level 1, the overview.** One block per subsystem (not per part), plus the people-facing
     screens and the external systems. At most **8 blocks**. Each subsystem block carries a
     `%% detail: <path>` line naming the diagram that opens it up.
  2. **Level 2, one diagram per subsystem.** At most **10 blocks** each: the parts inside it.
  3. **Level 3, only where a Level 2 diagram is itself over 10 blocks.** Split that subsystem again
     by what the parts are for.
- **Never more than 3 levels.** If Level 3 would still be too big, the feature is too big for one
  design: say so, and propose splitting the feature, rather than nesting deeper.

Group the blocks into subsystems by what they are FOR (Payments, Matching), not by what they are
made of (Services, Databases). A block belongs to exactly one subsystem. A link between two
subsystems goes on the overview, between their blocks.

**Every arrow into or out of a subsystem's block on the overview must appear again inside that
subsystem's diagram**, connected to the part that actually sends or receives it. That holds for
an arrow from a screen, to an outside system, and to or from another subsystem alike. Inside,
draw the other end as one block, with the same key, name and shape it has on the overview, and
keep the direction: if the overview says `Trips --> Payments`, the trips diagram needs a line
from one of its own parts to `Payments`, never the other way. Doppelgeist draws those blocks as the
subsystem's inputs and outputs on its edge, and does not count them toward the 12; an arrow left
out has no input or output there, and the reviewer cannot see which part handles it.

```
# ride-hailing                              # ride-hailing/trips
  Trips -->|trip completed| Payments          TripApi -->|trip completed| Payments
  Payments -->|fare estimate| Trips           Payments -->|fare estimate| TripApi
                                              Payments[Payments]
```

**How to write it.** All the diagrams go in the one draft, one after another. Each starts
with its own `#` heading, and the heading is the path the diagram is saved at:

```
# ride-hailing                  the overview, saved as architecture/ride-hailing.md
# ride-hailing/matching         a subsystem,  saved as architecture/ride-hailing/matching.md
# ride-hailing/matching/surge   a part of it, saved as architecture/ride-hailing/matching/surge.md
```

Each has its own mermaid diagram and its own attributes table. On the overview, give a subsystem
block its link like this, matching the heading of the diagram that opens it:

```
  %% detail: ride-hailing/matching
  Matching[Matching]
```

State the requirements once, on the overview, one per line as `- R1: <what the user needs>`.
In every diagram, tag each block with the requirement ids it serves, so each requirement can be
traced down to the blocks that satisfy it. Label every link with what travels along it.

**A link goes from the caller to what it calls. When the caller uses what comes back, draw that
too**, as a link the other way labelled with what is returned:
`App -->|gyro, accel| StateEstimation` and `StateEstimation -->|attitude, position estimate| App`.
Draw it on the overview as well as inside the subsystem: the subsystem's diagram then shows the
caller as an input pill on its edge and again as an output pill, where the result goes. Without
it, a block that only answers (an estimator, a store, a parser) looks like a dead end. A call whose
answer is not used (a command, an event, a write) has only the one arrow.

**Then check your own work.** While the draft takes shape, call the `check_diagrams` tool. It
measures every diagram of the draft against these limits. If it says any diagram must be split,
split it and check again; `publish_proposal` refuses a draft it has flagged.


## Writing the Architecture section of a spec design

When you write `design.md` for a spec, the Architecture section is read by a person who has
to approve it, and by Doppelgeist, which turns it into a reviewable diagram. Both need the same
thing: say what each part IS, not only what it is called.

- Draw the architecture as a **mermaid flowchart**, one node per part, with an arrow for
  every real dependency. A part nobody draws an arrow to or from is usually missing one.
- **Mark the kind of each node by its shape**, because a reader cannot tell a screen from a
  database from a third-party API by its name:
  - `Name[Thing]` a process, service or module that runs
  - `Name[(Thing)]` a datastore: database, cache, file, log
  - `Name[/Thing/]` a screen or anything a person interacts with
  - `Name[[Thing]]` a system outside this project that you do not control
  - `Name>Thing]` a queue, topic or stream that buffers between two parts
- **Put each subsystem in its own `subgraph`**, once there is more than a handful of parts.
  A reader understands "five subsystems, and this is how they talk" long before they can
  understand twenty-four boxes, and the grouping is something only the design knows — it
  cannot be worked out from the arrows afterwards. Give the subgraph a key and a name:

  ```
  subgraph ordering[Order handling]
    OrderApi[Order API]
    OrderStore[(Order store)]
  end
  ```

  Group by what the parts are FOR, not by what they are made of: "Ordering" is a subsystem,
  "Services" and "Databases" are not. Put a part in at most one subgraph, and leave it out
  of all of them rather than forcing it somewhere it does not belong. Doppelgeist draws a frame
  per subgraph and gives each one its own band of the diagram, so a grouping that reflects
  the real system reads as rows of subsystems crossed by the flow through them.
- Give every node a **Components table row** with a one-line responsibility written as a
  verb phrase, and the requirement numbers it serves. The responsibility is shown on the
  block in the review, so "Validates and stores deck edits" is useful and "Deck logic" is not.
- Name the node in the diagram and the module in the table so they clearly match. If the
  diagram says `DeckSvc[Deck service]`, the table row should be `deck-service.js` and not
  something unrelated.

### Then publish its architecture, in the same turn

design.md is not the review: a person reviews and approves only what is published to Doppelgeist.
So when you have written a spec's design.md, and again whenever you change its architecture,
do this in the same turn, before you stop:

1. Draft the architecture proposal from it as "Proposing a change" above describes: the same
   parts, arrows and subgraphs, each element with its responsibility and the requirements it
   serves, and the requirement statements of the spec's requirements.md. Title it after the
   spec's folder name, like `# door-lock`.
2. Publish it with `publish_proposal`, passing `why`.
3. Say it is waiting for review in Doppelgeist, and stop. Tasks and code come after it is approved.

Nothing is generated until a person approves it, so it is worth being explicit: an element
whose kind or responsibility is vague gets approved as a vague element.
