const APP = 'https://app.hasdata.com';

/** A failed HasData call. The model reads `message`, so it says what happened and what to do next. */
export class HasDataError extends Error {
  override readonly name = 'HasDataError';
  /** HTTP status, absent when the API could not be reached. */
  readonly status?: number;
  /** Error code from the API, for example `not_enough_credits`. */
  readonly code?: string;
  /** Request id to pass to HasData support. */
  readonly requestId?: string;

  constructor(message: string, details: { status?: number; code?: string; requestId?: string; cause?: unknown } = {}) {
    super(message, { cause: details.cause });
    this.status = details.status;
    this.code = details.code;
    this.requestId = details.requestId;
  }

  static missingKey(): HasDataError {
    return new HasDataError(
      `The HasData API key is missing. Set HASDATA_API_KEY or pass { apiKey } to the tool. Get a key at ${APP}/sign-up`,
    );
  }

  static timeout(cause: unknown): HasDataError {
    return new HasDataError('HasData did not answer in time. Continue without this result or ask for less at once.', { cause });
  }

  static unreadable(cause: unknown): HasDataError {
    return new HasDataError('HasData could not be reached or its answer was cut off. Retry once.', { cause });
  }

  static fromResponse(status: number, text: string, names: Record<string, string> = {}): HasDataError {
    const body = parseBody(text);
    const code = typeof body.code === 'string' ? body.code : undefined;
    const id = (body.requestMetadata as { id?: unknown } | undefined)?.id;
    return new HasDataError(`HasData API error ${status}: ${explain(status, code, reasonOf(body, text, names))}`, {
      status,
      code,
      requestId: typeof id === 'string' ? id : undefined,
    });
  }
}

function parseBody(text: string): Record<string, unknown> {
  try {
    const body: unknown = JSON.parse(text);
    return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function reasonOf(body: Record<string, unknown>, text: string, names: Record<string, string>): string {
  if (Array.isArray(body.errors)) {
    // The model knows the parameters under the names of the tool
    const shown = Object.fromEntries(Object.entries(names).map(([name, apiName]) => [apiName, name]));
    const fields = (body.errors as { field?: string; message?: string }[])
      .map((error) => [error?.field && (shown[error.field] ?? error.field), error?.message].filter(Boolean).join(': '))
      .filter(Boolean);
    if (fields.length) return fields.join('; ').slice(0, 1_000);
  }
  const reason = [body.errorType, body.errorMessage, body.message]
    .filter((part): part is string => typeof part === 'string' && part !== '')
    .join(': ');
  return (reason || (text.trimStart().startsWith('<') ? '' : text)).slice(0, 500);
}

function explain(status: number, code: string | undefined, reason: string): string {
  const because = reason ? ` (${reason})` : '';
  if (status === 401) {
    return `the API key was not accepted. Do not retry. The key has to be replaced with a working one from ${APP}/api-keys`;
  }
  if (code === 'not_enough_credits') {
    return `the workspace is out of credits. Do not retry. Credits can be added at ${APP}/pricing`;
  }
  if (status === 402) {
    return `the last payment for the plan did not go through. Do not retry. The card can be updated at ${APP}/pricing`;
  }
  if (status === 403) {
    return `the workspace may not make this request${because}. Do not retry.`;
  }
  if (status === 429) {
    return `too many requests at the same time for this plan${because}. Make the calls one after another and retry.`;
  }
  if (status === 422) {
    return `the parameters were rejected${because}. Fix them and call again.`;
  }
  if (status === 404) {
    return 'this API does not exist. Do not retry. The @hasdata/ai-sdk package may need an update.';
  }
  return `the request failed${because}. Retry once, then continue without this result.`;
}
