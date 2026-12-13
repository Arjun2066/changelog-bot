import { AsyncLocalStorage } from 'node:async_hooks';
import { HttpError } from '@/types/http.js';
import { isRecord } from '@/utils/is.js';
import { safeJsonParse } from '@/utils/json.js';

const GITHUB_ERROR_SAMPLE_BYTES = 4_096;
const GITHUB_ERROR_SAMPLE_TIMEOUT_MS = 1_000;
const MILLISECONDS_PER_SECOND = 1_000;
const RATE_LIMIT_TEXT = /rate limit|secondary rate/i;
const SECONDARY_RATE_LIMIT_TEXT = /\bsecondary rate\b/i;

// WHY: Provider calls are optional work with a deterministic fallback, so they
// must end in bounded time. Worst case: two attempts of 60s plus one 10s wait.
// Generation with reasoning models can be slow, so one attempt is generous.
// A whole generation, including its own retry, shares that same 130s budget.
const PROVIDER_ATTEMPT_TIMEOUT_MS = 60_000;
const PROVIDER_GENERATION_BUDGET_MS = 130_000;
const PROVIDER_MAX_ATTEMPTS = 2;
const PROVIDER_BACKOFF_BASE_MS = 500;
const PROVIDER_BACKOFF_MAX_MS = 10_000;
const PROVIDER_MAX_RETRY_AFTER_MS = 10_000;
const PROVIDER_RETRYABLE_STATUS = new Set([408, 429, 500, 502, 503, 504, 529]);
const RATE_LIMIT_BACKOFF_MULTIPLIER = 2;
const SERVER_ERROR_BACKOFF_MULTIPLIER = 1.5;

/** Epoch deadline shared by every provider request in one generation. */
const providerDeadline = new AsyncLocalStorage<number>();

/** Options for interpreting failed JSON requests. */
type JsonRequestOptions = {
  /** Recognize GitHub's 403 rate-limit responses and legacy retry metadata. */
  githubRateLimits?: boolean;
  /** Check for a secondary limit even when the primary-limit headers suffice. */
  inspectSecondaryRateLimit?: boolean;
  /** Abort the request after this many milliseconds, including reading the body. */
  timeoutMs?: number;
};

function retrySeconds(value: unknown): number | undefined {
  const seconds =
    typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())
      ? Number(value)
      : value;
  return typeof seconds === 'number' &&
    seconds >= 0 &&
    seconds <= Number.MAX_SAFE_INTEGER
    ? seconds
    : undefined;
}

function retryAfterHeader(value: string | null): number | undefined {
  const seconds = retrySeconds(value);
  if (seconds !== undefined) return seconds;
  if (!value || !/^[A-Za-z]{3}, /.test(value)) return undefined;
  const date = Date.parse(value);
  return Number.isFinite(date)
    ? Math.max(0, Math.ceil((date - Date.now()) / MILLISECONDS_PER_SECOND))
    : undefined;
}

function discardBody(body: Response['body']): void {
  // Cancellation can depend on the peer or another consumer of a tee.
  void body?.cancel().catch(() => undefined);
}

async function sampleGithubErrorBody(body: NonNullable<Response['body']>) {
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  const timeout = setTimeout(cancel, GITHUB_ERROR_SAMPLE_TIMEOUT_MS);
  const decoder = new TextDecoder();
  let remainingBytes = GITHUB_ERROR_SAMPLE_BYTES;
  let text = '';
  try {
    while (remainingBytes > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      const sample = value.subarray(0, remainingBytes);
      text += decoder.decode(sample, { stream: true });
      remainingBytes -= sample.byteLength;
    }
    return text + decoder.decode();
  } catch {
    // A broken stream must preserve the original HTTP status.
    return text;
  } finally {
    clearTimeout(timeout);
    cancel();
    reader.releaseLock();
  }
}

/**
 * Reduce an HTTP response to a safe error and release its body stream.
 * @param response Failed HTTP response.
 * @param operation Fixed, locally defined provider and operation label.
 * @param options Enables GitHub-specific rate-limit detection.
 * @returns Error containing the operation, category, status, and typed rate-limit metadata.
 */
export async function buildHttpError(
  response: Response,
  operation: string,
  options: JsonRequestOptions = {},
): Promise<HttpError> {
  const { status, body, headers } = response;
  let retryAfter = retryAfterHeader(headers?.get('retry-after') ?? null);
  let rateLimited = status === 429;
  let secondaryRateLimit: boolean | undefined;

  if (options.githubRateLimits && (status === 403 || status === 429)) {
    const primaryLimitReached = headers?.get('x-ratelimit-remaining') === '0';
    // Retry-After supplies timing. A 403 still needs a rate-limit signal.
    rateLimited ||= primaryLimitReached;
    if (primaryLimitReached && retryAfter === undefined) {
      const reset = retrySeconds(headers.get('x-ratelimit-reset'));
      if (reset !== undefined) {
        retryAfter = Math.max(
          0,
          Math.ceil(reset - Date.now() / MILLISECONDS_PER_SECOND),
        );
      }
    }
    if (
      body &&
      !body.locked &&
      (options.inspectSecondaryRateLimit ||
        !primaryLimitReached ||
        retryAfter === undefined)
    ) {
      // Some GitHub responses report secondary limits or retry hints only in
      // the body. Project the bounded sample to a boolean and a number.
      const sample = await sampleGithubErrorBody(body);
      const parsed = safeJsonParse<unknown>(sample);
      const message = isRecord(parsed) ? parsed.message : sample;
      if (
        typeof message === 'string' &&
        SECONDARY_RATE_LIMIT_TEXT.test(message)
      ) {
        secondaryRateLimit = true;
      }
      rateLimited ||=
        typeof message === 'string' && RATE_LIMIT_TEXT.test(message);
      if (rateLimited && retryAfter === undefined && isRecord(parsed)) {
        retryAfter = retrySeconds(parsed.retry_after ?? parsed.retryAfter);
      }
    } else {
      discardBody(body);
    }
  } else {
    discardBody(body);
  }

  if (rateLimited)
    return new HttpError(
      operation,
      'rate-limited',
      status,
      retryAfter,
      secondaryRateLimit,
    );
  const category = status === 401 || status === 403 ? 'authentication' : 'http';
  return new HttpError(
    operation,
    category,
    status,
    status === 403 && options.githubRateLimits ? undefined : retryAfter,
  );
}

/**
 * Arm an abort timer for one request.
 * @param timeoutMs Deadline in milliseconds, or undefined for none.
 * @returns Signal that aborts at the deadline, and a function to disarm it.
 */
function startDeadline(timeoutMs?: number) {
  if (timeoutMs === undefined) return undefined;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return { signal: controller.signal, clear: () => clearTimeout(timer) };
}

async function requestJson<T>(
  url: string,
  init: RequestInit,
  operation: string,
  options?: JsonRequestOptions,
): Promise<T> {
  // WHY: The deadline stays armed until the body is read, because a server
  // can send headers promptly and then stall the body indefinitely.
  const deadline = startDeadline(options?.timeoutMs);
  // Only the deadline aborts this signal, so an aborted signal means a timeout.
  const transportError = (status?: number) =>
    new HttpError(
      operation,
      deadline?.signal.aborted ? 'timeout' : 'network',
      status,
    );

  try {
    const response = await fetch(url, {
      ...init,
      signal: deadline?.signal,
    }).catch(() => {
      // Fetch errors can retain the request URL and credentials in nested causes.
      throw transportError();
    });
    if (!response.ok) throw await buildHttpError(response, operation, options);

    const text = await response.text().catch(() => {
      throw transportError(response.status);
    });
    const data = safeJsonParse<T>(text);
    if (data === undefined) {
      throw new HttpError(operation, 'invalid-response', response.status);
    }
    return data;
  } finally {
    deadline?.clear();
  }
}

/**
 * Exponential backoff with full jitter, capped at the provider maximum.
 * @param attempt Zero-based index of the attempt that just failed.
 * @param multiplier Slows the curve for rate limits and server errors.
 * @returns Delay in milliseconds.
 */
function providerBackoffDelay(attempt: number, multiplier: number): number {
  return (
    Math.random() *
    Math.min(
      PROVIDER_BACKOFF_MAX_MS,
      PROVIDER_BACKOFF_BASE_MS * multiplier * 2 ** attempt,
    )
  );
}

/**
 * Decide whether a failed provider attempt is worth one more request.
 * @param error Failure thrown by the attempt.
 * @param attempt Zero-based index of the attempt that just failed.
 * @returns Delay in milliseconds before retrying, or undefined to stop.
 */
function providerRetryDelay(
  error: unknown,
  attempt: number,
): number | undefined {
  if (!(error instanceof HttpError)) return undefined;
  // WHY: A failed connection usually never reached the model. A failure while
  // reading a received body, or a timeout, may already be generating and
  // billed, so resending it risks a duplicate charge.
  if (error.category === 'network') {
    return error.status === undefined
      ? providerBackoffDelay(attempt, 1)
      : undefined;
  }
  if (
    error.status === undefined ||
    !PROVIDER_RETRYABLE_STATUS.has(error.status)
  ) {
    return undefined;
  }
  if (error.retryAfter !== undefined && error.retryAfter > 0) {
    const retryAfterMs = error.retryAfter * MILLISECONDS_PER_SECOND;
    // WHY: A longer wait means the provider is out for a while. Failing now
    // lets the deterministic fallback run instead of retrying into a wall.
    return retryAfterMs <= PROVIDER_MAX_RETRY_AFTER_MS
      ? retryAfterMs
      : undefined;
  }
  const multiplier =
    error.status === 429
      ? RATE_LIMIT_BACKOFF_MULTIPLIER
      : error.status >= 500
        ? SERVER_ERROR_BACKOFF_MULTIPLIER
        : 1;
  return providerBackoffDelay(attempt, multiplier);
}

/**
 * Decide when to send the next provider attempt.
 * @param error Failure thrown by the attempt.
 * @param attempt Zero-based index of the attempt that just failed.
 * @param deadline Epoch milliseconds when the shared budget runs out.
 * @returns Delay in milliseconds before retrying, or undefined to stop.
 */
function nextProviderRetryDelay(
  error: unknown,
  attempt: number,
  deadline: number,
): number | undefined {
  if (attempt + 1 >= PROVIDER_MAX_ATTEMPTS) return undefined;
  const delay = providerRetryDelay(error, attempt);
  // WHY: A wait that outlasts the budget leaves no time for the retry itself.
  if (delay === undefined || Date.now() + delay >= deadline) return undefined;
  return delay;
}

/**
 * POST JSON to an LLM provider with a per-attempt deadline and bounded retries.
 * Use only for optional provider work: GitHub calls keep `postJson` semantics.
 * @param url Target endpoint.
 * @param payload Serializable request body.
 * @param headers Headers to merge with `Content-Type: application/json`.
 * @param operation Fixed, locally defined provider and operation label.
 * @returns Parsed JSON payload.
 */
export async function postProviderJson<T>(
  url: string,
  payload: unknown,
  headers: Record<string, string>,
  operation: string,
): Promise<T> {
  // Outside a generation there is no shared budget, only the per-attempt one.
  const deadline = providerDeadline.getStore() ?? Infinity;
  for (let attempt = 0; ; attempt += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new HttpError(operation, 'timeout');
    try {
      return await postJson<T>(url, payload, headers, operation, {
        timeoutMs: Math.min(PROVIDER_ATTEMPT_TIMEOUT_MS, remainingMs),
      });
    } catch (error) {
      const delay = nextProviderRetryDelay(error, attempt, deadline);
      if (delay === undefined) throw error;
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
    }
  }
}

/**
 * Run one generation, retries included, under a single provider time budget.
 * Every `postProviderJson` call inside shares the deadline, so the whole
 * generation ends within one provider call's worst case.
 * @param run Generation to run.
 * @returns Result of `run`.
 */
export function withProviderDeadline<T>(run: () => Promise<T>): Promise<T> {
  // An enclosing generation keeps its own, earlier deadline.
  if (providerDeadline.getStore() !== undefined) return run();
  return providerDeadline.run(Date.now() + PROVIDER_GENERATION_BUDGET_MS, run);
}

/**
 * POST JSON and parse the success response.
 * @param url Target endpoint.
 * @param payload Serializable request body.
 * @param headers Headers to merge with `Content-Type: application/json`.
 * @param operation Fixed, locally defined provider and operation label.
 * @param options Options for classifying HTTP failures.
 * @returns Parsed JSON payload.
 */
export async function postJson<T>(
  url: string,
  payload: unknown,
  headers: Record<string, string>,
  operation: string,
  options?: JsonRequestOptions,
): Promise<T> {
  let body: string | undefined;
  try {
    body = JSON.stringify(payload);
  } catch {
    throw new HttpError(operation, 'invalid-request');
  }
  return requestJson<T>(
    url,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...headers,
      },
      body,
    },
    operation,
    options,
  );
}

/**
 * GET JSON and parse the success response.
 * @param url Target endpoint.
 * @param headers Request headers.
 * @param operation Fixed, locally defined provider and operation label.
 * @param options Options for classifying HTTP failures.
 * @returns Parsed JSON payload.
 */
export async function getJson<T>(
  url: string,
  headers: Record<string, string>,
  operation: string,
  options?: JsonRequestOptions,
): Promise<T> {
  return requestJson<T>(url, { headers }, operation, options);
}
