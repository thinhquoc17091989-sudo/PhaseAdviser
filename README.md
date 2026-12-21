# Phase Advisor

**Lessons learnt that find the next change.**

Teams write lessons learnt and then never see them again. The pages sit in a folder, a developer has to know what to search for, and a lesson they do find is often about some other product.

Phase Advisor pins every lesson to the parts of the architecture it is about. When a new change request (CR) touches those parts, the lessons show up inside the Jira ticket. Nobody has to search for them.

It is a Forge app for Jira and Confluence Cloud, built for [Atlassian Codegeist 2026](https://codegeist2026.devpost.com).

## Demo video

**[Watch the demo (5 min, with voice)](submission/phase-advisor-demo.mp4)**. On GitHub, open the file and press *View raw* to play it in the browser.

| Time | Scene |
|---|---|
| 0:00 | The problem, the idea, and why the architecture links a lesson to a change |
| 0:36 | **Live demo in Jira:** a new change request, the parts it touches, the matching lesson, Ask Phase Advisor, and code trace |
| 2:51 | **Appendix A:** keeping the architecture in step with the code, with Doppelgeist; the team reviews and approves before it is published to Confluence |
| 3:54 | **Appendix B:** adding a lesson learnt with the 5-why helper |
| 4:18 | **Appendix C:** settings, and loading the demo data for a project with no architecture yet |

## What it does

Open a CR in Jira and the Phase Advisor panel shows:

- **The parts the CR touches.** It finds them from `block:<id>` labels, components and part names in the text. Parts one link away count as the likely path.
- **The top 3 lessons for those parts.** Each one says why it matches, what situation to watch for and which check would catch it. A lesson pinned to a part the CR changes always counts.
- **Risks from rule packs.** Impact, verification and interfaces are always on. Security is an optional example pack, and admins can add their own rules. Each risk cites the facts it is based on.
- **Add a lesson.** A form with a 5-why helper. The lesson is saved as a Confluence page and pinned to the parts the CR touched, so the next CR on those parts finds it.

There is also a **Rovo agent** and a `rovo:mcp` server with the same read-only actions, so other AI clients get the same answers.

Phase Advisor gives advice only. It never changes Jira. It writes to Confluence only when a person saves a lesson. AI answers are suggestions, and the rules and the matched parts don't depend on them.

## Where the architecture comes from

Phase Advisor reads a tool-neutral format: a `model.json` with blocks and links, plus one SVG per view, published on a Confluence page. See [docs/architecture-format.md](docs/architecture-format.md).

Any tool, or a person by hand, can produce it. **[Doppelgeist](https://github.com/thinhquoc17091989-sudo/Doppelgeist-Next)** is one producer. It links requirements, design and code with `@doppel` markers in the source, so the parts the lessons point to stay the parts that are in the code today.

## Repository layout

| Folder | What is in it |
|---|---|
| [phase-advisor/](phase-advisor/) | The Forge app: manifest, source, tests, example lessons |
| [docs/](docs/) | Architecture exchange format, AI strategy, older handover notes |
| [architecture/](architecture/) | The app's own architecture model |
| [test-env/](test-env/) | Scripts that seed demo projects on a test site |
| [submission/](submission/) | Devpost text, demo script, video slides |

## Install and run

You need Node.js 22.23.4+, 24.22.1+ or 26.12.1+, and the Forge CLI.

```
npm install -g --allow-scripts=@forge/cli,cloudflared,keytar @forge/cli@latest
cd phase-advisor
npm install
npm test
forge login
forge register        # only for your own copy of the app
forge deploy -e development
forge install -e development --site <your-site>.atlassian.net --product jira
forge install -e development --site <your-site>.atlassian.net --product confluence
```

Then go to **Project settings → Phase Advisor** in Jira to set it up, and open a CR to see the panel. More detail is in [phase-advisor/README.md](phase-advisor/README.md).

## Support the work

Phase Advisor and Doppelgeist are built and maintained by one developer. If they help your team, you can [sponsor me on GitHub](https://github.com/sponsors/thinhquoc17091989-sudo). Sponsorship supports development. It does not buy support or guarantee features.

Bug reports and ideas are welcome as [GitHub issues](https://github.com/thinhquoc17091989-sudo/PhaseAdviser/issues).

## License

[MIT](LICENSE). Atlassian, Jira, Confluence, Rovo and Forge are trademarks of Atlassian. This project is not made, endorsed or supported by Atlassian.
