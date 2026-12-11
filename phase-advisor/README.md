# Phase Advisor

Forge app (Jira and Confluence) that gives phase-aware, advice-only guidance on Jira issues.

## Deployment status (task 19.1)

Site: `one-atlas-ibep.atlassian.net`. Environment: development. Forge CLI 14.2.0, Node 24.16.0.

| Step | Result |
|---|---|
| `forge lint` | Passes: 0 errors, 1 warning (`app.rovo` required for `rovo:skill` / `rovo:mcp` from 5 Jan 2027). |
| `forge deploy -e development` | **Blocked.** The package upload returned HTTP 403 with a corporate "data loss prevention" page ("The transfer attempt has been blocked..."). The app was not changed on the site. Last deployment on record is 2026-11-18. |
| `forge install` (Jira, Confluence) | **Not run.** Installing or upgrading without a successful deploy would install the old 2026-11-18 build. |

### What the user must do

1. Run the deploy from a network or machine where the Forge upload host is allowed by the DLP proxy, or ask IT to allow the Forge upload (S3 presigned URL) for this app package. Then, in `phase-advisor/`:
   ```
   forge deploy -e development
   forge install --upgrade -e development --site one-atlas-ibep.atlassian.net --product jira
   forge install --upgrade -e development --site one-atlas-ibep.atlassian.net --product confluence
   ```
   If the app is not installed yet, use `forge install` without `--upgrade`.
2. Approve the scope prompt (new scopes: sprint, board, workflow, status reads, `read:graph:*`, `write:jira-work`, `storage:app`) and the LLM module. `forge install --upgrade` asks for this interactively; a site admin may have to open the consent link it prints.
3. Then run the checks below.

### `app.rovo` block

Left commented out in `manifest.yml`. CLI 14.2.0 rejects it, and a newer CLI needs Node >= 24.22.1. Lint only warns, and the warning becomes an error from 5 Jan 2027. Node was not upgraded. Before that date: install Node >= 24.22.1 (for example via nvm-windows, per user), `npm i -g @forge/cli@latest`, uncomment the block, redeploy.

## Open assumptions (not yet verified on the live site)

Each needs the deployed app. Check them after step 1 and replace "unverified" with the result.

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
