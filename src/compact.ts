export const DEFAULT_MAX_CHARACTERS = 40_000;

type Json = Record<string, unknown>;

const size = (value: unknown) => JSON.stringify(value)?.length ?? 0;

/** Cuts text to the limit and says so, so the model does not take a part for the whole. */
export function truncateText(text: string, maxCharacters = DEFAULT_MAX_CHARACTERS): { text: string; truncated: boolean } {
  if (text.length <= maxCharacters) return { text, truncated: false };
  // Do not cut an emoji in half
  const end = /[\uD800-\uDBFF]/.test(text[maxCharacters - 1] ?? '') ? maxCharacters - 1 : maxCharacters;
  return { text: text.slice(0, end), truncated: true };
}

interface Largest {
  size: number;
  path: string;
  set: (value: unknown) => void;
}

function findLargest<T>(root: Json, pick: (value: unknown) => value is T): (Largest & { value: T }) | undefined {
  let largest: (Largest & { value: T }) | undefined;
  const visit = (value: unknown, path: string, set: (next: unknown) => void) => {
    if (pick(value)) {
      const own = size(value);
      if (!largest || own > largest.size) largest = { size: own, path, set, value };
    }
    if (!value || typeof value !== 'object') return;
    const node = value as Json;
    for (const key of Object.keys(node)) {
      visit(node[key], Array.isArray(value) ? `${path}[]` : path ? `${path}.${key}` : key, (next) => {
        node[key] = next;
      });
    }
  };
  visit(root, '', () => {});
  return largest;
}

const isLongList = (value: unknown): value is unknown[] => Array.isArray(value) && value.length > 1;
const isLongText = (value: unknown): value is string => typeof value === 'string' && value.length > 200;

/**
 * Fits an API response into the limit: the longest lists lose items from the end first, then long texts are cut.
 * `truncated` tells the model what is missing.
 */
export function fitResponse(response: unknown, maxCharacters = DEFAULT_MAX_CHARACTERS): unknown {
  if (typeof response === 'string') {
    const { text, truncated } = truncateText(response, maxCharacters);
    return truncated ? { content: text, truncated: `first ${text.length} of ${response.length} characters` } : text;
  }
  if (!response || typeof response !== 'object' || Array.isArray(response)) return response;

  const { requestMetadata, ...rest } = structuredClone(response) as Json;
  const id = (requestMetadata as Json | undefined)?.id;
  const result: Json = id ? { requestId: id, ...rest } : rest;

  const originalLengths = new Map<string, number>();
  let excess: number;
  while ((excess = size(result) - maxCharacters) > 0) {
    const list = findLargest(result, isLongList);
    if (list) {
      const share = Math.min(0.5, excess / list.size);
      const keep = Math.max(1, Math.floor(list.value.length * (1 - share)));
      originalLengths.set(list.path, Math.max(originalLengths.get(list.path) ?? 0, list.value.length));
      list.set(list.value.slice(0, Math.min(keep, list.value.length - 1)));
      continue;
    }
    const text = findLargest(result, isLongText);
    if (!text) break;
    originalLengths.set(text.path, Math.max(originalLengths.get(text.path) ?? 0, text.value.length));
    text.set(truncateText(text.value, Math.max(200, text.value.length - Math.max(excess, 100))).text);
  }
  if (originalLengths.size) {
    result.truncated = `Shortened to fit: ${[...originalLengths.keys()].join(', ')}. Narrow the request to see the rest.`;
  }
  return result;
}

/** Drops empty fields, so the model does not pay for them. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(
    Object.entries(value).filter(
      ([, field]) => field !== undefined && field !== null && field !== '' && !(Array.isArray(field) && !field.length),
    ),
  ) as T;
}
