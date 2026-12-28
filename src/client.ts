import { HasDataError } from './errors.js';
import { VERSION } from './version.js';

export interface HasDataOptions {
  /** HasData API key. Read from `HASDATA_API_KEY` when omitted. */
  apiKey?: string;
  /** Request parameters you fix yourself, for example `{ gl: 'de' }`. The model cannot change them. */
  params?: Record<string, unknown>;
  /** Longest tool result in characters, so one page cannot fill the context. Default 40,000. */
  maxCharacters?: number;
  /** How long one tool call may take, waiting for a free slot included. Default 300,000 ms. */
  timeoutMs?: number;
  /** Replaces the tool description the model reads. */
  description?: string;
  /** Custom `fetch`, for example for tests. */
  fetch?: typeof fetch;
}

export interface Endpoint {
  method: 'GET' | 'POST';
  url: string;
  /** API names of the parameters the tool shows under another name. */
  names?: Record<string, string>;
}

// The API itself stops a request before that
const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMER_MS = 2 ** 31 - 1;
const RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 15_000];

const withoutBrackets = (name: string) => name.replace(/\[\]$/, '');

/** Joins the model's input with the developer's `params`, which win, under the names the API knows. */
function mergeParams(input: object, params: object = {}, names: Record<string, string> = {}): [string, unknown][] {
  const merged = new Map<string, [string, unknown]>();
  for (const source of [input, params]) {
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || value === null) continue;
      const name = names[key] ?? key;
      merged.set(withoutBrackets(name), [name, value]);
    }
  }
  return [...merged.values()];
}

function buildRequest({ method, url }: Endpoint, params: [string, unknown][]) {
  if (method === 'POST') return { url, body: JSON.stringify(Object.fromEntries(params)) };

  const target = new URL(url);
  for (const [name, value] of params) {
    if (Array.isArray(value)) {
      // The API reads lists as `name[]=a&name[]=b`
      for (const item of value) target.searchParams.append(`${withoutBrackets(name)}[]`, String(item));
    } else {
      target.searchParams.set(name, String(value));
    }
  }
  return { url: target.toString(), body: undefined };
}

function readApiKey(options: HasDataOptions): string {
  const apiKey = (options.apiKey ?? globalThis.process?.env?.HASDATA_API_KEY)?.trim();
  if (!apiKey) throw HasDataError.missingKey();
  // `fetch` would put the whole key into its error message
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw HasDataError.fromResponse(401, '');
  return apiKey;
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** Calls one HasData endpoint: parsed JSON, or text when the API returns the page itself. */
export async function request(
  endpoint: Endpoint,
  input: object,
  options: HasDataOptions,
  abortSignal?: AbortSignal,
): Promise<unknown> {
  const apiKey = readApiKey(options);
  const { url, body } = buildRequest(endpoint, mergeParams(input, options.params, endpoint.names));

  // Joined by hand, because edge runtimes and early Node 20 have no AbortSignal.any
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(
    () => {
      timedOut = true;
      controller.abort();
    },
    Math.min(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, MAX_TIMER_MS),
  );
  const onAbort = () => controller.abort(abortSignal?.reason);
  if (abortSignal?.aborted) onAbort();
  abortSignal?.addEventListener('abort', onAbort, { once: true });

  let lastError: HasDataError | undefined;
  try {
    for (let attempt = 0; ; attempt++) {
      const response = await (options.fetch ?? fetch)(url, {
        method: endpoint.method,
        body,
        signal: controller.signal,
        headers: {
          'x-api-key': apiKey,
          'x-request-source': 'ai-sdk',
          'user-agent': `hasdata-ai-sdk/${VERSION}`,
          ...(body ? { 'content-type': 'application/json' } : {}),
        },
      });
      const text = await response.text();
      if (response.ok) {
        const isJson = (response.headers.get('content-type') ?? '').includes('application/json');
        return isJson ? JSON.parse(text) : text;
      }

      lastError = HasDataError.fromResponse(response.status, text, endpoint.names);
      // Models call tools in parallel, so a plan's concurrency limit is routine and free to retry
      if (response.status !== 429) throw lastError;
      const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)] ?? 0;
      await wait(delay * (0.75 + Math.random() / 2), controller.signal);
    }
  } catch (error) {
    if (abortSignal?.aborted || error instanceof HasDataError) throw error;
    if (timedOut) throw lastError ?? HasDataError.timeout(error);
    throw HasDataError.unreadable(error);
  } finally {
    clearTimeout(timer);
    abortSignal?.removeEventListener('abort', onAbort);
  }
}
