# Phase Advisor

Forge app (Jira and Confluence) that gives phase-aware, advice-only guidance on Jira issues.

## Deployment status (updated 2026-12-11)

**Deployed to the development environment, not installed on any site yet.** Last deploy: app version 2.1.0.

| Step | Result |
|---|---|
| `forge lint` | Passes: no issues (after the two manifest fixes below). |
| `npm test` | 350 pass, 0 fail, 9 todo (359 total). Same before and after the manifest fixes. |
| `forge deploy -e development` | **Done.** Version 2.0.0, then 2.1.0 with the new icon. The earlier DLP block (HTTP 403 on upload) did not occur on this machine and network. |
| `forge install` | **Not run.** `forge install list` reports the app is not installed anywhere. |
| Test data (`test-env/`, via `twg`) | **Not run.** `twg login` could not be completed with the account available (it requires the company account). See "Test data without twg" below. |

### Tool versions used

| Tool | Version | Install |
|---|---|---|
| Node.js | 26.15.0 | `winget upgrade --id OpenJS.NodeJS.LTS` |
| Forge CLI | 16.1.0 | `npm install -g --allow-scripts=@forge/cli,cloudflared,keytar @forge/cli@latest` |
| Teamwork Graph CLI | 1.5.0 | `npm install -g @atlassian/twg-cli` |

Forge CLI 16.x needs Node `^22.23.4 || ^24.22.1 || >=26.12.1`; with Node 24.19 only CLI 14.2.0 runs. On Node 26 the CLI prints "Forge CLI supports Node.js 22.x or 24.x" on every command. This is a warning only; deploy works. If anything misbehaves, use Node 24.22.1 or later on the 24 line instead.

The `--allow-scripts` flag matters: without it npm 11 skips the install scripts of `@forge/cli`, `keytar` and `cloudflared`.

### Changes made to deploy

1. **Function key too long.** Forge limits function keys to 23 characters. `analyze-change-request-fn` was renamed to `analyze-cr-fn` (manifest only; the `analyze_change_request` action and the `index.analyzeChangeRequest` handler are unchanged).
2. **Issue panel had no icon.** `jira:issuePanel` requires `icon`. Added `static/icons/phase-advisor.svg` (isometric blocks, one red and cracked) as resource `icons`, referenced as `icon: resource:icons;phase-advisor.svg`.
3. The `app.rovo` block is active in `manifest.yml` and accepted by CLI 16.1.0, so the old "`app.rovo` required from 5 Jan 2027" warning is gone.

### Forge login: a gotcha in the IDE

`forge login` in a normal terminal stores the token in the Windows Credential Manager (`keytar`). A process started by an IDE extension or agent may not reach it and falls back to the file store `%LOCALAPPDATA%\Atlassian\Forge`, which stays empty, so `forge whoami` says "Not logged in" there even though it works in the terminal. Fix: set the token as environment variables before starting the IDE:

```
setx FORGE_EMAIL "<your Atlassian email>"
setx FORGE_API_TOKEN "<Forge CLI scoped token from https://go.atlassian.com/forge-cli-api-token>"
```

Then restart the IDE from a new terminal. `setx` stores the token in plain text in the user environment; remove it with `reg delete HKCU\Environment /v FORGE_API_TOKEN /f` when done.

### Continue on another computer

1. Install Node (22.23.4+, 24.22.1+ or 26.12.1+), then the Forge CLI with `--allow-scripts` (table above). Install `twg` only if you will seed test data.
2. `git clone https://github.com/thinhquoc17091989-sudo/PhaseAdviser`, then `cd phase-advisor` and `npm install`.
3. `forge login` (or set `FORGE_EMAIL` / `FORGE_API_TOKEN`), then `forge whoami`. The account must be a collaborator on app `712862de-2337-4b1e-878a-81a722321116` (the `app.id` in `manifest.yml`) and a site admin where you install.
4. `forge lint`, `npm test`, `forge deploy -e development`. The issue panel shows the diagram in a UI Kit Frame (`static/diagram`); its script `static/diagram/diagram.js` is a committed bundle of `src/frame/diagram-frame.js`. After changing the frame source, run `npm run build:frame` (a test fails until the bundle matches).
5. Install. Pick the site first (see below):
   ```
   forge install -e development --site <site>.atlassian.net --product jira
   forge install -e development --site <site>.atlassian.net --product confluence
   ```
   Use `forge install --upgrade ...` if it is already installed there. Approve the scope and LLM consent prompts; a site admin may have to open the consent link it prints.
6. Find it in Jira: the **Phase Advisor** button on the issue view (issue panel), **Project settings → Phase Advisor** (do the setup here first), the change flag after a transition into review, and the **Phase Advisor** agent in Rovo chat. Logs: `forge logs -e development`. Live code without redeploy: `forge tunnel`.
7. Run the open-assumption checks below.

### Which site

The earlier target was the company site `one-atlas-ibep.atlassian.net`. Installing a development build there may need company approval. The alternative is a free developer site (https://go.atlassian.com/cloud-dev, Jira and Confluence, you are admin) with a personal Atlassian account, used for both `forge login` and `twg login`. Not decided yet.

### Test data without twg

All `twg` calls go through one module, `src/twg-adapter.js` (`createTwgAdapter(options).run(op, flags)`; see `test/support/fake-twg-adapter.js` for the same interface). Options if `twg login` stays unavailable:

1. Use a personal developer site and account, where `twg login` may work (recommended, try first).
2. Write a REST adapter with the same interface over the Jira and Confluence REST APIs (site URL, email, API token). Seeding, query, link, transition and delete work; the Teamwork Graph checks are skipped, which the test environment already allows.
3. Skip seeding and create a few issues and pages by hand.

## Open assumptions (not yet verified on the live site)

Each needs the installed app. Check them after installing (step 5 above) and replace "unverified" with the result.

| Assumption | How to check | Result |
|---|---|---|
| The status-change trigger runs as the app and `ignoreSelf` stops the advisory comment from retriggering | Move an issue; confirm one comment, no loop; `forge logs -e development` | unverified |
| The changelog item id used in `transitionKey` is present in `avi:jira:updated:issue` payloads | Log the event payload on one transition | unverified |
| Set-if-absent claim in the ledger (conditional write in `@forge/kvs`) rejects a second claim | Replay the same event twice; one job queued | unverified |
| Sprint start/close events fire (`avi:jira-software:started:sprint`, `closed:sprint`) | Start and close a test sprint; check logs | unverified |
| Queue consumer finishes inside its timeout (900 s) with five LLM calls | Time one analysis in `forge logs` | unverified |
| LLM module `claude` is approved and callable | First analysis run; check for LLM errors | unverified |

## Parked modules (task 21.2)

The modules of deferred blocks stay in `src/`, unused: `coordinator.js`, `specialists/`, `lifecycle.js`, `profile.js`, `gaps.js`, `state.js`, `publisher.js` and the queue consumer. Their `@doppel` markers and tests stay. Nothing new imports them. Their manifest entries (triggers, queue consumer) are removed in task 39, so they no longer run.
