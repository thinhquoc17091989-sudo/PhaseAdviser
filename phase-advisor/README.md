# Phase Advisor: the Forge app

The Forge app for Jira and Confluence. It pins lessons learnt to the parts of the architecture and shows them on the change requests that touch those parts. What it does and why: see the [main README](../README.md).

## Status (updated 2026-12-22)

| | |
|---|---|
| Deployed | **production** and **development** |
| Shared | installation link for Jira and Confluence (see the Devpost page) |
| Tests | `npm test`: 614 tests, 603 pass, 0 fail, 11 todo |
| Submitted version | git tag [`codegeist-2026`](https://github.com/thinhquoc17091989-sudo/PhaseAdviser/tree/codegeist-2026) |

The 11 todo tests are hand-written targets for the BIKE demo data that the rules do not meet yet (`test/bike-acceptance.test.js`).

## What is in the manifest

| Module | Key | What it does |
|---|---|---|
| `jira:issuePanel` | `phase-advisor-issue-panel` | The panel on a work item: parts touched, lessons, questions, Add a lesson |
| `jira:projectSettingsPage` | `phase-advisor-settings` | Setup, knowledge sources, rule packs, the bike-share example |
| `jira:issueViewBackgroundScript` | `phase-advisor-change-flag` | The flag with the open-question count |
| `trigger` | `issue-updated-trigger` | On `avi:jira:updated:issue`, handles a status change of the work item |
| `rovo:agent`, `rovo:skill` | `phase-advisor-agent`, `phase-advice` | Ask Phase Advisor |
| `rovo:mcp` | `phase-advisor-mcp` | The same read-only actions for other AI clients |
| `action` | 11 actions | `get-cr-risks`, `explain-risk`, `find-lessons`, `get-architecture-part` and more |
| `llm` | `panel-llm` | Forge LLM: likely path, lesson matching, 5-why |

Scopes: `read:jira-work`, `read:page:confluence`, `search:confluence`, `read:space:confluence`, `write:page:confluence`, `read:label:confluence`, `write:label:confluence`, `storage:app`.

## Folders

| Folder | What is in it |
|---|---|
| `src/` | Resolvers, the panel and settings UI (`*.jsx`), rule engine, model reader, lessons, Rovo actions |
| `src/packs/` | Rule packs (impact, verification, interfaces, security) |
| `src/examples/` | The bike-share example loaded from Settings (built by `scripts/build-example.mjs`) |
| `src/frame/` | Source of the diagram shown in a UI Kit Frame |
| `static/diagram/` | The built diagram frame (`diagram.js` is a committed bundle) |
| `test/` | Node test runner tests |

## Run, test, deploy

You need Node.js 22.23.4+, 24.22.1+ or 26.12.1+, and the Forge CLI:

```
npm install -g --allow-scripts=@forge/cli,cloudflared,keytar @forge/cli@latest
```

The `--allow-scripts` flag matters: without it npm 11 skips the install scripts of `@forge/cli`, `keytar` and `cloudflared`.

```
npm install
npm test
forge lint
forge deploy -e development
forge install -e development --site <site>.atlassian.net --product jira
forge install -e development --site <site>.atlassian.net --product confluence
```

- Already installed: use `forge install --upgrade` instead. **A scope change needs this upgrade**, or the new scope is not granted.
- After changing `src/frame/`, run `npm run build:frame`. A test fails until the bundle matches.
- Logs: `forge logs -e development`. Live code without a redeploy: `forge tunnel`.
- Your account must be a contributor on app `712862de-2337-4b1e-878a-81a722321116` to deploy it. For your own copy, run `forge register` first.

## Gotchas

- **"fetch failed" behind a corporate proxy.** Set `NODE_USE_ENV_PROXY=1` so Node uses `HTTPS_PROXY`.
- **`forge whoami` says "Not logged in" inside an IDE.** `forge login` stores the token in the Windows Credential Manager, which a process started by an IDE may not reach. Set `FORGE_EMAIL` and `FORGE_API_TOKEN` as environment variables before starting the IDE instead.
- **Confluence labels need two scopes.** Adding a label needs `read:label:confluence` as well as `write:label:confluence`. Without the read scope the call fails, and pages are saved but never found.
- **The panel does not open by itself the first time.** On a work item, click the Apps button under the title and choose Phase Advisor.
