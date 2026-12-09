// Test helper, not an architecture element: an in-memory Atlassian site behind the
// same interface as the TWG CLI adapter. No markers, no trace entry.
//
// Interface (what the real adapter must also offer):
//   adapter.run(op, flags = {}) -> Promise<result>
//     op is one of: doctor, create, search, link, transition, delete
//   Reads: doctor, search. Writes: create, link, transition, delete.
//   Every call is recorded in adapter.commands as { op, write, flags, site }.
//   In dry-run a write is rejected before it takes effect (and not recorded as executed).
//   Failures carry the operation name and exit status only, never a body.

export const WRITE_OPS = new Set(['create', 'link', 'transition', 'delete']);
export const READ_OPS = new Set(['doctor', 'search']);

export class TwgError extends Error {
  constructor(operation, exitStatus) {
    super(`twg ${operation} failed with exit status ${exitStatus}`);
    this.name = 'TwgError';
    this.operation = operation;
    this.exitStatus = exitStatus;
  }
}

/**
 * @param {object} [options]
 * @param {string} [options.site]        value passed as --site on every command
 * @param {boolean} [options.dryRun]     reject write commands
 * @param {boolean} [options.connected]  doctor connectivity.ok
 * @param {Array<object>} [options.objects] initial site objects
 *        { id, kind, key?, title?, labels?: string[], status?, links?: [] }
 * @param {Array<{op:string, exitStatus?:number, times?:number, when?:(flags)=>boolean}>} [options.failures]
 */
export function createFakeTwgAdapter(options = {}) {
  const site = options.site ?? 'https://one-atlas-ibep.atlassian.net';
  const dryRun = options.dryRun ?? false;
  const connected = options.connected ?? true;
  const objects = new Map();
  const commands = [];
  const failures = (options.failures ?? []).map((f) => ({ times: Infinity, exitStatus: 1, ...f }));
  let nextId = 1;

  for (const o of options.objects ?? []) {
    objects.set(o.id, { labels: [], links: [], ...o });
    const n = Number(String(o.id).replace(/\D/g, ''));
    if (Number.isFinite(n) && n >= nextId) nextId = n + 1;
  }

  const snapshot = () =>
    JSON.parse(JSON.stringify([...objects.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)))));

  async function run(op, flags = {}) {
    const write = WRITE_OPS.has(op);
    if (!write && !READ_OPS.has(op)) throw new TwgError(op, 2);
    if (dryRun && write) throw new TwgError(op, 2);
    commands.push({ op, write, flags: structuredClone(flags), site });

    const failure = failures.find((f) => f.op === op && f.times > 0 && (!f.when || f.when(flags)));
    if (failure) {
      failure.times -= 1;
      throw new TwgError(op, failure.exitStatus);
    }

    switch (op) {
      case 'doctor':
        return { connectivity: { ok: connected } };
      case 'create': {
        const id = flags.id ?? `${flags.kind ?? 'obj'}-${nextId++}`;
        const obj = {
          id,
          kind: flags.kind ?? 'issue',
          key: flags.key,
          title: flags.title ?? '',
          labels: [...(flags.labels ?? [])],
          status: flags.status ?? 'To Do',
          links: [],
        };
        objects.set(id, obj);
        return structuredClone(obj);
      }
      case 'search': {
        let found = [...objects.values()];
        if (flags.marker !== undefined) {
          found = found.filter(
            (o) => o.labels.includes(flags.marker) || (o.title ?? '').startsWith(flags.marker),
          );
        }
        if (flags.kind !== undefined) found = found.filter((o) => o.kind === flags.kind);
        return structuredClone(found);
      }
      case 'link': {
        const from = objects.get(flags.from);
        if (!from || !objects.has(flags.to)) throw new TwgError(op, 1);
        from.links.push({ type: flags.type, to: flags.to });
        return { from: flags.from, to: flags.to, type: flags.type };
      }
      case 'transition': {
        const obj = objects.get(flags.id);
        if (!obj) throw new TwgError(op, 1);
        obj.status = flags.to;
        return { id: obj.id, status: obj.status };
      }
      case 'delete': {
        if (!objects.delete(flags.id)) throw new TwgError(op, 1);
        for (const o of objects.values()) o.links = o.links.filter((l) => l.to !== flags.id);
        return { id: flags.id, deleted: true };
      }
      default:
        throw new TwgError(op, 2);
    }
  }

  return {
    run,
    site,
    commands,
    /** Commands that changed or would change the site. */
    get writes() {
      return commands.filter((c) => c.write);
    },
    /** Plain-data copy of the site, sorted by id, for equality checks. */
    snapshot,
    /** Make the next matching calls fail. */
    failOn(op, exitStatus = 1, times = Infinity, when) {
      failures.push({ op, exitStatus, times, when });
    },
    clearFailures() {
      failures.length = 0;
    },
  };
}
