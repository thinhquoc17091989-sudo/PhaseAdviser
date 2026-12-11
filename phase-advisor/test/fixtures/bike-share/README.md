# Bike-share demo fixtures

Real data from the demo, frozen for tests. All of it is invented demo data.

| File | What it is | Where it comes from |
|---|---|---|
| `published-v1/model.json` | Architecture in the exchange format, schema v1 | BikeShare repo, `main`, `.doppel/export/` |
| `published-v1/bike-share.svg` | Top view, block groups carry `data-block` | same |
| `published-v1/bike-share/riding.svg` | Riding subsystem view | same |
| `crs.json` | BIKE-1 to BIKE-4: summary, status, labels, description (ADF, as the Jira REST API returns it) | Jira project BIKE |
| `expected.json` | What the analysis must and must not find per CR | written by hand from the model |

Flat copies for the exchange-format tests (derived from `published-v1/`, test only, never imported by `src/`):

| File | What it is |
|---|---|
| `model.json` | The model with the optional v2 fields added by hand (edge `data`, `consumers`, `protocol`, `auth`; block `owner`, `external`, `privileged`, `trustZone`) |
| `model-v1.json` | The model without any v2 field |
| `bike-share.svg` | Top view with `data-block` groups |
| `bike-share-no-blocks.svg` | Same SVG with every `data-block` attribute removed |
| `issues/BIKE-1.json` to `BIKE-4.json` | One issue each: summary, labels, `components` (block names taken from the `block:` labels), ADF description |

`published-v2/` (the model after BIKE-2) is added once the `cr/terminal-signing` architecture is approved and
exported; it drives the ArchitectureDiff case in `expected.json` (`diffPending`).

Site URLs and account ids are stripped; this repository is public.
