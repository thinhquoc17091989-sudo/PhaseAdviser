# Demo script (at most 5 minutes)

Story: Phase Advisor is a general advisor for change requests. It maps a CR to architecture blocks and reports risks per rule pack. Security is one example pack.

Setup before recording:
- Jira project BIKE with BIKE-1 to BIKE-4 and the bike-share architecture published in Confluence in the exchange format (`docs/architecture-format.md`).
- Security pack **off** for BIKE in the project settings page.
- The app deployed and installed (see `phase-advisor/README.md`; the deploy was blocked by a proxy when this was written).

What the rules produce today may differ from the hand-written targets in `phase-advisor/test/fixtures/bike-share/expected.json`. Nine targets run as `todo` in `phase-advisor/test/bike-acceptance.test.js`. **Run each CR before recording and say only what the panel shows.** The expected points below come from requirement 52 and from the passing tests.

| Time | Show | Say |
|---|---|---|
| 0:00 | Title and one sentence | "Reviewing a change request means knowing what it touches and what could go wrong. Phase Advisor reads your architecture and tells you, with the facts." |
| 0:20 | The Confluence architecture: parent page with `model.json`, child page with an SVG. Open `docs/architecture-format.md` briefly. | "The input is a documented exchange format. Any tool or a person can produce it. We are not tied to one diagram tool." |
| 0:50 | Project settings page: core packs always on, security off, custom pack field. | "Impact, verification and interfaces are always on. Security is an optional example pack, off by default. Administrators can add their own packs." |
| 1:20 | BIKE-4 "battery level on status page", security off. Open the issue panel. | "The panel names the blocks the CR touches, from the `block:` labels and the text." Show impacted blocks, then risks. Expect impact or interfaces risks and no security risk. |
| 2:00 | Click Details on one risk. | "Each risk has its pack, rule, tags and severity. The facts link to the architecture page or to the CR field. Nothing here is a guess without a source." Mark one risk handled with a note. |
| 2:30 | BIKE-3 "reservation 15 minutes" (R10). | "Same CR view, different risks." Expect impact and verification risks. Point to a block without a test or a requirement without a mapped test, only if the panel shows it. |
| 3:15 | Switch security on for BIKE. Open BIKE-1 or BIKE-2, reload the panel. | "With the security pack on, security risks appear next to the core risks. STRIDE is only a tag on these." Show one security risk next to a core risk. |
| 4:00 | Rovo chat with the Phase Advisor agent on BIKE-2: "What should I watch out for on this issue?" | "The agent calls the same `get-cr-risks` action and explains each risk with its citations. The same actions are available to other AI clients over `rovo:mcp`." |
| 4:40 | The issue panel once more, with the line on the freshness of the architecture. | "Advice only. It writes nothing to Jira or Confluence, and it does not claim to enforce a process or certify compliance." |
| 4:55 | End card | Name, install link. |

Do not show or claim:
- a clickable diagram (the panel shows the view as an image);
- the unattended specialist panel, phase inference or the scheduled scan (parked, not in the manifest);
- Teamwork Graph use (no `read:graph:*` scope in the manifest).

If a result differs from the table above, describe what the panel shows. The known differences are listed under "What it does not do" in `devpost.md`.
