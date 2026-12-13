import { inspect } from 'node:util';
import { afterEach, describe, expect, jest, test } from '@jest/globals';
import { HttpError } from '@/types/http.js';
import { classifyGithubError } from '@/utils/github-error.js';
import {
  getJson,
  postJson,
  postProviderJson,
  withProviderDeadline,
} from '@/utils/http.js';
import {
  diagnosticLeakMarkers,
  unsafeDiagnostic,
} from '../fixtures/http-diagnostics.js';

describe('http utils', () => {
  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('parses successful GET and POST responses', async () => {
    jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(Response.json({ ok: 1 }))
      .mockResolvedValueOnce(Response.json({ hello: 'world' }));

    await expect(
      postJson('https://api.example.com', { a: 1 }, {}, 'POST'),
    ).resolves.toEqual({ ok: 1 });
    await expect(
      getJson('https://api.example.com', {}, 'GET'),
    ).resolves.toEqual({ hello: 'world' });
  });

  test.each([
    JSON.stringify({ message: unsafeDiagnostic, retry_after: 90 }),
    `{broken ${unsafeDiagnostic}`,
    unsafeDiagnostic.repeat(64_000),
  ])(
    'discards provider error bodies without reading them (%#)',
    async (text) => {
      const response = new Response(text, {
        status: 429,
        statusText: 'synthetic-bearer-secret',
        headers: { 'Retry-After': '12' },
      });
      const readBody = jest.spyOn(response, 'text');
      const getReader = jest.spyOn(response.body!, 'getReader');
      const cancelBody = jest.spyOn(response.body!, 'cancel');
      jest.spyOn(globalThis, 'fetch').mockResolvedValue(response);

      const failure = postJson(
        'https://api.example.com',
        { unsafeDiagnostic },
        {},
        'Test provider',
      );
      await expect(failure).rejects.toMatchObject({
        message: 'Test provider (HTTP 429): rate limit exceeded',
        category: 'rate-limited',
        status: 429,
        retryAfter: 12,
      });
      const diagnostic = await failure.catch((error: unknown) =>
        inspect(error, { showHidden: true }),
      );
      for (const marker of diagnosticLeakMarkers)
        expect(diagnostic).not.toContain(marker);
      expect(readBody).not.toHaveBeenCalled();
      expect(getReader).not.toHaveBeenCalled();
      expect(cancelBody).toHaveBeenCalledTimes(1);
    },
  );

  test('omits nested transport errors and malformed success JSON', async () => {
    const error = new Error(unsafeDiagnostic, {
      cause: new Error(unsafeDiagnostic),
    });
    jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(error)
      .mockResolvedValueOnce(new Response(`{malformed ${unsafeDiagnostic}`));

    const transportFailure = getJson(
      'https://api.example.com',
      {},
      'Test provider',
    );
    await expect(transportFailure).rejects.toEqual(
      new HttpError('Test provider', 'network'),
    );
    await expect(transportFailure).rejects.not.toHaveProperty('cause');

    const invalidJson = getJson('https://api.example.com', {}, 'GitHub lookup');
    await expect(invalidJson).rejects.toMatchObject({
      category: 'invalid-response',
      status: 200,
      message: 'GitHub lookup (HTTP 200): invalid response',
    });
    await expect(invalidJson.catch(classifyGithubError)).resolves.toMatchObject(
      {
        status: 'invalid-response',
      },
    );
  });

  test('classifies GitHub secondary rate limits from bounded JSON and retains numeric retry hints', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(
        {
          message: `You have exceeded a secondary rate limit. ${unsafeDiagnostic}`,
          retry_after: '90',
        },
        { status: 403 },
      ),
    );

    const failure = getJson('https://api.example.com', {}, 'GitHub lookup', {
      githubRateLimits: true,
    });
    await expect(failure).rejects.toMatchObject({
      message: 'GitHub lookup (HTTP 403): rate limit exceeded',
      retryAfter: 90,
    });
    await expect(failure).rejects.not.toHaveProperty('body');
    await expect(failure.catch(classifyGithubError)).resolves.toEqual({
      status: 'rate-limited',
      statusCode: 403,
      message: 'GitHub API rate limit exceeded',
      retryAfter: 90,
    });
  });

  test('a GitHub permission failure stays unauthenticated with Retry-After', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(
        {
          message: 'Resource not accessible by integration',
          detail: unsafeDiagnostic,
        },
        {
          status: 403,
          headers: { 'Retry-After': '60', 'X-RateLimit-Remaining': '10' },
        },
      ),
    );

    const failure = getJson('https://api.example.com', {}, 'GitHub lookup', {
      githubRateLimits: true,
    });
    await expect(failure).rejects.toMatchObject({
      category: 'authentication',
      status: 403,
      retryAfter: undefined,
    });
    await expect(failure.catch(classifyGithubError)).resolves.toEqual({
      status: 'unauthenticated',
      statusCode: 403,
      message: 'GitHub API forbidden (403)',
    });
  });

  test('uses typed GitHub headers for a primary limit without waiting for its body', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
    const cancel = jest.fn<() => void>();
    const response = new Response(new ReadableStream<Uint8Array>({ cancel }), {
      status: 403,
      headers: {
        'X-RateLimit-Remaining': '0',
        'X-RateLimit-Reset': String(Math.floor(Date.now() / 1000) + 60),
      },
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    await expect(
      getJson('https://api.example.com', {}, 'GitHub lookup', {
        githubRateLimits: true,
      }),
    ).rejects.toMatchObject({
      category: 'rate-limited',
      status: 403,
      retryAfter: 60,
    });
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test('stops sampling a large GitHub 403 and preserves the permission classification', async () => {
    const encoder = new TextEncoder();
    const cancel = jest.fn<() => void>();
    let chunks = 0;
    const response = new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          chunks += 1;
          const text = chunks < 6 ? 'x'.repeat(1024) : 'secondary rate limit';
          controller.enqueue(encoder.encode(text));
        },
        cancel,
      }),
      { status: 403 },
    );
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(response);

    await expect(
      getJson('https://api.example.com', {}, 'GitHub lookup', {
        githubRateLimits: true,
      }).catch(classifyGithubError),
    ).resolves.toEqual({
      status: 'unauthenticated',
      statusCode: 403,
      message: 'GitHub API forbidden (403)',
    });
    expect(chunks).toBeLessThan(6);
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  test('a stalled GitHub error stream cannot hide its HTTP status', async () => {
    jest.useFakeTimers();
    const cancel = jest.fn(() => new Promise<void>(() => {}));
    const response = new Response(new ReadableStream<Uint8Array>({ cancel }), {
      status: 429,
    });
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(response);

    const assertion = expect(
      getJson('https://api.example.com', {}, 'GitHub lookup', {
        githubRateLimits: true,
      }),
    ).rejects.toMatchObject({ category: 'rate-limited', status: 429 });
    await jest.advanceTimersByTimeAsync(1_000);
    await assertion;
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('provider requests', () => {
  const providerUrl = 'https://api.example.com/v1/responses';
  const callProvider = () =>
    postProviderJson(providerUrl, { prompt: 1 }, {}, 'Test provider');

  /** A transport that only settles when its abort signal fires, like native fetch. */
  const rejectOnAbort = (init?: RequestInit) =>
    new Promise<never>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new DOMException('aborted', 'AbortError')),
      );
    });

  let usingFakeTimers = false;
  const useFakeTimers = () => {
    jest.useFakeTimers();
    usingFakeTimers = true;
  };

  afterEach(() => {
    // WHY: Timer counts only exist under fake timers. Those tests prove no
    // deadline or backoff timer outlives a request.
    if (usingFakeTimers) expect(jest.getTimerCount()).toBe(0);
    usingFakeTimers = false;
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('times out stalled headers without retrying', async () => {
    useFakeTimers();
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation((_url, init) => rejectOnAbort(init));

    const assertion = expect(callProvider()).rejects.toMatchObject({
      category: 'timeout',
      status: undefined,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('times out a stalled body and keeps its status', async () => {
    useFakeTimers();
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (_url, init) => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"partial"'));
            init?.signal?.addEventListener('abort', () =>
              controller.error(new DOMException('aborted', 'AbortError')),
            );
          },
        });
        return new Response(body, { status: 200 });
      });

    const assertion = expect(callProvider()).rejects.toMatchObject({
      category: 'timeout',
      status: 200,
    });
    await jest.advanceTimersByTimeAsync(60_000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('does not resend after a received body fails to read', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.error(new Error('connection reset'));
      },
    });
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(body, { status: 200 }));

    await expect(callProvider()).rejects.toMatchObject({
      category: 'network',
      status: 200,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('retries a failed connection, then recovers', async () => {
    useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(1);
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(Response.json({ ok: 1 }));

    const result = callProvider();
    await jest.advanceTimersByTimeAsync(499);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual({ ok: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test.each([
    [503, 750],
    [529, 750],
    [408, 500],
    [429, 1_000],
  ])(
    'retries HTTP %i after a jittered %ims backoff, then recovers',
    async (status, delayMs) => {
      useFakeTimers();
      jest.spyOn(Math, 'random').mockReturnValue(1);
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response('', { status }))
        .mockResolvedValueOnce(Response.json({ ok: 1 }));

      const result = callProvider();
      await jest.advanceTimersByTimeAsync(delayMs - 1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toEqual({ ok: 1 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  test('waits exactly for a short Retry-After', async () => {
    useFakeTimers();
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('', { status: 429, headers: { 'Retry-After': '2' } }),
      )
      .mockResolvedValueOnce(Response.json({ ok: 1 }));

    const result = callProvider();
    await jest.advanceTimersByTimeAsync(1_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual({ ok: 1 });
  });

  test('uses backoff when Retry-After asks for no wait', async () => {
    useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(1);
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('', { status: 503, headers: { 'Retry-After': '0' } }),
      )
      .mockResolvedValueOnce(Response.json({ ok: 1 }));

    const result = callProvider();
    await jest.advanceTimersByTimeAsync(749);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toEqual({ ok: 1 });
  });

  test('fails fast when Retry-After is longer than the cap', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response('', { status: 429, headers: { 'Retry-After': '600' } }),
      );

    await expect(callProvider()).rejects.toMatchObject({
      category: 'rate-limited',
      status: 429,
      retryAfter: 600,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test.each([400, 401, 403, 404, 422])(
    'never resends HTTP %i',
    async (status) => {
      const fetchMock = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(new Response('', { status }));

      await expect(callProvider()).rejects.toMatchObject({ status });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  test('never resends a response that is not JSON', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('not json', { status: 200 }));

    await expect(callProvider()).rejects.toMatchObject({
      category: 'invalid-response',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('never resends a payload that cannot be serialized', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    await expect(
      postProviderJson(providerUrl, circular, {}, 'Test provider'),
    ).rejects.toMatchObject({ category: 'invalid-request' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('stops when the retry budget is spent', async () => {
    useFakeTimers();
    jest.spyOn(Math, 'random').mockReturnValue(0);
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('', { status: 503 }));

    const assertion = expect(callProvider()).rejects.toMatchObject({
      category: 'http',
      status: 503,
    });
    await jest.advanceTimersByTimeAsync(0);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('completes within the worst-case bound', async () => {
    // Longest path: a retryable 429 with the longest honoured Retry-After,
    // then a retry whose headers never arrive.
    useFakeTimers();
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response('', { status: 429, headers: { 'Retry-After': '10' } }),
      )
      .mockImplementationOnce((_url, init) => rejectOnAbort(init));

    const assertion = expect(callProvider()).rejects.toMatchObject({
      category: 'timeout',
    });
    await jest.advanceTimersByTimeAsync(10_000 + 60_000);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('requests in one generation share its 130s budget', async () => {
    useFakeTimers();
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementationOnce((_url, init) => rejectOnAbort(init))
      .mockImplementationOnce((_url, init) => rejectOnAbort(init))
      .mockResolvedValueOnce(
        new Response('', { status: 429, headers: { 'Retry-After': '10' } }),
      )
      .mockImplementationOnce((_url, init) => rejectOnAbort(init));

    const statuses: unknown[] = [];
    const record = (call: Promise<unknown>) =>
      call.catch((error: HttpError) =>
        statuses.push(error.status ?? error.category),
      );
    const run = withProviderDeadline(async () => {
      // Two stalled calls spend 120s of the budget.
      await record(callProvider());
      await record(callProvider());
      // A 10s Retry-After no longer fits, so the 429 is not retried.
      await record(callProvider());
      // The next attempt only gets the 10s that remain.
      await record(callProvider());
      // With the budget spent, no request is sent at all.
      await record(callProvider());
    });

    await jest.advanceTimersByTimeAsync(129_999);
    expect(statuses).toEqual(['timeout', 'timeout', 429]);
    await jest.advanceTimersByTimeAsync(1);
    await run;
    expect(statuses).toEqual(['timeout', 'timeout', 429, 'timeout', 'timeout']);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  test('a nested generation keeps the outer deadline', async () => {
    useFakeTimers();
    jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation((_url, init) => rejectOnAbort(init));
    const stall = () => callProvider().catch(() => undefined);

    let settledAt: number | undefined;
    const run = withProviderDeadline(async () => {
      await stall();
      await stall();
      await withProviderDeadline(stall);
      settledAt = Date.now();
    });

    const start = Date.now();
    await jest.advanceTimersByTimeAsync(130_000);
    await run;
    expect(settledAt! - start).toBe(130_000);
  });

  test('GitHub requests keep a single attempt and no deadline', async () => {
    const fetchMock = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 503 }));

    await expect(
      postJson('https://api.github.com', {}, {}, 'GitHub App token'),
    ).rejects.toMatchObject({ status: 503 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]?.signal).toBeUndefined();
  });
});
