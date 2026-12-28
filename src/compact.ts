export const DEFAULT_MAX_CHARACTERS = 40_000;
const MIN_TEXT = 200;

type Json = Record<string, unknown>;

const size = (value: unknown) => JSON.stringify(value)?.length ?? 0;

/** Cuts text to the limit and says so, so the model does not take a part for the whole. */
export function truncateText(text: string, maxCharacters = DEFAULT_MAX_CHARACTERS): { text: string; truncated: boolean } {
  if (text.length <= maxCharacters) return { text, truncated: false };
  // Do not cut an emoji in half
  const end = /[\uD800-\uDBFF]/.test(text[maxCharacters - 1] ?? '') ? maxCharacters - 1 : maxCharacters;
  return { text: text.slice(0, end), truncated: true };
}

interface Part {
  value: unknown[] | string;
  size: number;
  path: string;
  replace: (value: unknown) => void;
}

/** The largest part that can be shortened; a list of two or three items only when nothing else is left. */
function findLargest(root: Json): Part | undefined {
  let largest: Part | undefined;
  let shortList: Part | undefined;
  const visit = (value: unknown, path: string, replace: Part['replace']) => {
    if (typeof value === 'string') {
      if (value.length > MIN_TEXT && size(value) > (largest?.size ?? 0)) largest = { value, size: size(value), path, replace };
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value) && value.length > 1) {
      const part = { value, size: size(value), path, replace };
      if (value.length > 3) {
        if (part.size > (largest?.size ?? 0)) largest = part;
      } else if (part.size > (shortList?.size ?? 0)) shortList = part;
    }
    const node = value as Json;
    for (const key of Object.keys(node)) {
      visit(node[key], Array.isArray(value) ? `${path}[]` : path ? `${path}.${key}` : key, (next) => {
        node[key] = next;
      });
    }
  };
  visit(root, '', () => {});
  return largest ?? shortList;
}

/**
 * Fits an API response into the limit: the largest list loses items from the end, or the largest text is cut,
 * until the rest fits. `truncated` tells the model what is missing.
 */
export function fitResponse(response: unknown, maxCharacters = DEFAULT_MAX_CHARACTERS): unknown {
  if (typeof response === 'string') {
    const { text, truncated } = truncateText(response, maxCharacters);
    return truncated ? { content: text, truncated: `first ${text.length} of ${response.length} characters` } : text;
  }
  if (!response || typeof response !== 'object') return response;

  const { requestMetadata, ...rest } = structuredClone(Array.isArray(response) ? { items: response } : response) as Json;
  const id = (requestMetadata as Json | undefined)?.id;
  const result: Json = id ? { requestId: id, ...rest } : rest;
  if (size(result) <= maxCharacters) return Array.isArray(response) ? response : result;

  // Leaves room for the note
  const limit = Math.max(maxCharacters - 400, maxCharacters / 2);
  const shortened = new Set<string>();
  let excess: number;
  while ((excess = size(result) - limit) > 0) {
    const part = findLargest(result);
    if (!part) {
      return { requestId: id, content: truncateText(JSON.stringify(result), limit / 2).text, truncated: 'Only the start of the response fits.' };
    }
    shortened.add(part.path);
    const keep = Math.max(0.5, 1 - excess / part.size);
    const length = Math.min(part.value.length - 1, Math.floor(part.value.length * keep));
    part.replace(typeof part.value === 'string' ? truncateText(part.value, Math.max(MIN_TEXT, length)).text : part.value.slice(0, Math.max(1, length)));
  }
  const paths = [...shortened];
  result.truncated = `Shortened to fit: ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ' and more' : ''}. Narrow the request to see the rest.`;
  return result;
}

/** Drops empty fields, so the model does not pay for them. */
export function compact<T extends object>(value: T): T {
  const isEmpty = (field: unknown) =>
    field === undefined || field === null || field === '' || (typeof field === 'object' && !Object.keys(field).length);
  return Object.fromEntries(Object.entries(value).filter(([, field]) => !isEmpty(field))) as T;
}
