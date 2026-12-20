/**
 * Forge LLMs for every AI helper: one model choice and one way to read a reply.
 *
 * - A reply's `content` is plain text or a list of parts ([{ type: 'text', text }]): both are read as text.
 * - `@forge/llm` may not list its models. Then the known model ids are tried in order, newest small model
 *   first; the first one that answers is used from then on. When none answers, one warning goes to the log
 *   (`forge logs`), because every caller turns a failure into "no AI answer" without a word.
 */

// Forge LLM model ids (https://go.atlassian.com/forge-llms-api-reference/#supported-models)
export const FORGE_MODELS = ['claude-haiku-4-5-20251001', 'claude-sonnet-4-5-20250929', 'claude-sonnet-4-20250514', 'claude-3-5-haiku-20241022'];

let working = null;

/** For tests: forget the model that answered. */
export function resetModelChoice() { working = null; }

export async function defaultLlm() {
  const mod = await import('@forge/llm');
  return typeof mod.chat === 'function' ? mod : (mod.default?.chat ? mod.default : { chat: mod.default });
}

/** The reply's text: a string, or the text parts of a list joined. */
export function replyText(resp) {
  if (typeof resp === 'string') return resp;
  const c = resp?.choices?.[0]?.message?.content ?? resp?.content ?? resp?.text ?? '';
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : (p?.text ?? ''))).join('');
  return typeof c === 'string' ? c : '';
}

function modelIds(listed) {
  const arr = Array.isArray(listed) ? listed : (listed?.models ?? listed?.data ?? []);
  return arr.map((m) => (typeof m === 'string' ? m : (m?.id ?? m?.name))).filter((m) => typeof m === 'string');
}

/**
 * Sends `request` ({ messages, ... }) with a model: the one that answered before, else from the client's
 * list when it has one, else each of `preferred` in turn until one answers. Throws the last error when none does.
 */
export async function chatWithModel(client, request, preferred = FORGE_MODELS) {
  if (typeof client?.list === 'function') {
    const ids = modelIds(await client.list());
    if (ids.length === 0) return null;
    const pick = preferred.map((p) => ids.find((id) => id === p) ?? ids.find((id) => id.startsWith(p))).find(Boolean) ?? ids[0];
    return client.chat({ ...request, model: pick });
  }
  const order = working ? [working, ...preferred.filter((m) => m !== working)] : preferred;
  let last = null;
  for (const model of order) {
    try {
      const resp = await client.chat({ ...request, model });
      working = model;
      return resp;
    } catch (e) {
      last = e;
    }
  }
  console.warn(`Forge LLM: no model answered (${order.join(', ')}): ${last?.message ?? last}`);
  throw last ?? new Error('no model answered');
}
