import { mkdir, writeFile, copyFile, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

// @doppel:begin block=results-store req=R109 design=phase-advisor-test-env/run-control
// Results folder: test-env/results/<run-id>/ holds report.md, report.json and run.log for one run;
// test-env/results/latest.md and latest.json are copies of the newest report. A new run never
// touches an earlier run's folder, it only replaces the two latest files.
export const DEFAULT_RESULTS_DIR = 'test-env/results';

// A run id is a UTC timestamp plus a short suffix, for example 20260112T091500Z-a3f9.
// Anything else (a path separator, "..") is refused so a run id cannot leave the results folder.
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export function createResultsStore({ resultsDir = DEFAULT_RESULTS_DIR } = {}) {
  const root = resolve(resultsDir);

  // @doppel:req R109 -- one folder per run id under the results folder
  function runDir(runId) {
    if (typeof runId !== 'string' || !RUN_ID.test(runId) || runId.includes('..')) {
      throw new Error(`invalid run id: ${JSON.stringify(runId)}`);
    }
    return join(root, runId);
  }

  async function ensureRunDir(runId) {
    const dir = runDir(runId);
    await mkdir(dir, { recursive: true });
    return dir;
  }

  // @doppel:req R109 -- report.md and report.json go to the run folder, then replace latest.md and latest.json
  async function saveReport(runId, { markdown, json }) {
    const dir = await ensureRunDir(runId);
    const mdPath = join(dir, 'report.md');
    const jsonPath = join(dir, 'report.json');
    await writeFile(mdPath, markdown, 'utf8');
    await writeFile(jsonPath, typeof json === 'string' ? json : `${JSON.stringify(json, null, 2)}\n`, 'utf8');
    const latestMd = join(root, 'latest.md');
    const latestJson = join(root, 'latest.json');
    await copyFile(mdPath, latestMd);
    await copyFile(jsonPath, latestJson);
    return { dir, markdown: mdPath, json: jsonPath, latestMarkdown: latestMd, latestJson };
  }

  async function readLatest() {
    return JSON.parse(await readFile(join(root, 'latest.json'), 'utf8'));
  }

  return { resultsDir: root, runDir, ensureRunDir, saveReport, readLatest };
}
// @doppel:end block=results-store
