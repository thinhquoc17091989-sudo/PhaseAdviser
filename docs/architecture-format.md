# Architecture exchange format

Phase Advisor reads the architecture of a system from one documented format. It does not care
which tool produced it. Doppelgeist writes this format on approval; a C4/Structurizr or draw.io
adapter, or a person with a text editor, can write the same thing.

The format has two parts:

1. `model.json`: the blocks, the edges between them and what each block carries.
2. One SVG per view, whose block groups carry `data-block="<block id>"`.

Phase Advisor treats every part of it as untrusted data.

## model.json, schema version 1

Top level:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schemaVersion` | number | yes | `1` |
| `project` | string | no | Name of the system |
| `views` | View[] | yes | One entry per diagram |
| `blocks` | Block[] | yes | Parts of the system, external systems, stores, screens |
| `edges` | Edge[] | yes | Directed links between blocks |
| `contexts` | Context[] | no | A block shown in a view it does not belong to (an input or output of a subsystem) |
| `platform` | PlatformBox[] | no | What the parts run on |
| `constraints` | Constraint[] | no | Regulations, standards and budgets that apply to blocks |

**View**: `id` (string, path-like, for example `bike-share/rental`), `parent` (view id or `null`),
`title`, `svg` (file name or `null`), `approved` (optional: `{ commit, at, by }`, used only for
the freshness line).

**Block**:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `id` | string | yes | Stable id, lower-case and hyphenated; the same id is used in the SVG |
| `name` | string | yes | Display name |
| `view` | string | yes | Id of the view the block belongs to |
| `type` | string | yes | `component`, `external`, `store`, `queue` or `ui` |
| `role` | string | yes | `internal` or `external` |
| `stereotype` | string | no | The kind in the project's own words, for example `REST service` |
| `detail` | string | no | Id of the view that opens this block up |
| `requirements` | `{ id, text }[]` | no | Requirements the block carries |
| `code` | string[] | no | Code files or folders (file level only) |
| `tests` | string[] | no | Test files |
| `box` | `{ x, y, w, h }` | no | Position in the view's SVG; needed only by the clickable renderer |

**Edge**: `from` and `to` (block ids), `verb` (what flows, for example `unlock request · HTTPS`),
`view` (where it is drawn).

**Context**: `id` (block id), `view` (where it appears), `from` (view it belongs to).

**PlatformBox**: `id`, `name`, `kind` (`client`, `runtime`, `store`, `queue`, `external`,
`host`), `tech`, `runs` (ids of blocks or views it holds).

**Constraint**: `id`, `text`, optional `applies` (block ids; without it the rule holds for the whole
system, as Doppelgeist exports the rules of `architecture/platform.md`). A building rule such as "plain
Node.js, no framework" belongs here, not among the requirements: requirements are behaviour to test.

## Optional version 2 fields

These fields are optional. A rule pack uses them when they are present. A rule that needs a
missing field is **skipped** and listed as skipped. It is never reported as a risk.

| On | Field | Type | Used by |
|---|---|---|---|
| Edge | `data` | string[] | interfaces, security: what flows (for example `payment card`, `user id`) |
| Edge | `consumers` | string[] | interfaces: other blocks that read the same data |
| Edge | `protocol` | string | interfaces, security: for example `HTTP`, `HTTPS`, `MQTT` |
| Edge | `auth` | string | security: for example `none`, `token`, `mTLS`, `signed` |
| Block | `owner` | string | impact: who to involve |
| Block | `external` | boolean | interfaces, security: outside this system |
| Block | `privileged` | string[] | security: privileged operations it offers |
| Block | `trustZone` | string | security: for example `public`, `internal`, `partner` |

Without these fields, a pack falls back to what version 1 holds: the edge verb (for example
`· HTTP` at the end of the verb) and the block role.

## SVG convention

- One SVG per view, named in `views[].svg`.
- Each block is drawn as one group: `<g data-block="<block id>"> … </g>`. The id is the block id
  from `model.json`.
- Labels are plain text (`<text>`), so they can be read and searched.
- No scripts, no `foreignObject`, no event attributes (`on*`) and no external references. Phase
  Advisor removes them anyway before it shows the SVG.
- Producer-specific attributes (for example `data-doppelgeist-view`) are allowed and ignored.

- Optional: `data-commit="<commit>"` on the `<svg>` root, the commit the diagram was drawn from
  (full or short).

If an SVG has no `data-block` ids, Phase Advisor shows it as it is, without colouring, and still
lists the risks.

## Snapshot

`model.json` with all its views is one approved snapshot. Phase Advisor evaluates the risks on the
whole snapshot, never on one view. It then shows the diagram of every view the change touches (up
to four), most relevant first: a view counts when one of its own blocks is changed or affected, when
a risk concerns an edge drawn on it, or when it is the `detail` view of a changed block. A block
that a view shows only as context does not make that view count.

Before showing the diagrams, Phase Advisor checks them against the snapshot and warns, without
dropping any risk, when:

- the views were approved at different commits, or some views are approved and others not;
- an SVG's `data-commit` differs from its view's `approved.commit`;
- an SVG lacks a `data-block` for a block of its view, or has one for a block that is neither on the
  view nor in its `contexts`;
- a view's child page is missing.

A change request that is done keeps the diagrams it was analysed with.

## Confluence layout

Phase Advisor finds the architecture without configuration:

- **Parent page**: labelled `phase-advisor-architecture`, with the Jira project key in its title
  or as a second label (for example `BIKE`). Its body holds `model.json` in one code block.
- **Child pages**: one per view, holding that view's SVG in a code block. A summary table or the
  Mermaid source may sit next to it; Phase Advisor does not read them.
- **History**: Confluence page versions. Phase Advisor compares the version it saw at the first
  analysis of a change request with the latest one.

Any producer can write this tree: Doppelgeist on approval, an adapter script, or a person by
hand.

## Linking a change request to blocks

Phase Advisor maps a Jira change request to blocks in this order:

1. **Labels** `block:<block id>`, for example `block:rental-api`. The id must equal a block `id` in
   `model.json` exactly. A label whose id is not in the published model is reported as "block not
   in the published architecture" and is ignored otherwise.
2. **Components**: when the Jira project uses components, a component whose name equals a block
   `name` maps to that block.
3. **Text**, only when the change request has no `block:` label: block names and requirement ids
   (for example `R10`) found in the summary and description.
4. **LLM fallback**, only when steps 1 to 3 matched nothing and the app may use the Forge LLM: the
   model proposes blocks; a block is kept only when its id exists in `model.json` and its quote
   occurs word for word in the change request.

Blocks one edge away from a mapped block count as indirectly touched.
## Example model.json

```json
{
  "schemaVersion": 1,
  "project": "bike-share",
  "views": [{ "id": "bike-share", "parent": null, "title": "Bike share", "svg": "bike-share.svg" }],
  "blocks": [
    { "id": "rider-app", "name": "Rider app", "view": "bike-share", "type": "ui", "role": "external" },
    { "id": "rental-api", "name": "Rental API", "view": "bike-share", "type": "component", "role": "internal",
      "requirements": [{ "id": "R10", "text": "A reservation holds a bike for 10 minutes." }],
      "code": ["src/rental/"], "tests": ["test/rental.test.js"] },
    { "id": "station-terminal", "name": "Station terminal", "view": "bike-share", "type": "external", "role": "external" },
    { "id": "status-page", "name": "Status page", "view": "bike-share", "type": "ui", "role": "external" }
  ],
  "edges": [
    { "from": "rider-app", "to": "rental-api", "verb": "reserve, unlock · HTTPS" },
    { "from": "rental-api", "to": "station-terminal", "verb": "unlock command · HTTP" },
    { "from": "station-terminal", "to": "rental-api", "verb": "dock events, battery level · HTTP" },
    { "from": "rental-api", "to": "status-page", "verb": "station status · HTTPS" }
  ]
}
```
