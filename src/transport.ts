import pRetry from 'p-retry';

import { errorFromResponse, VPNDetectionError } from './errors.js';
import { createClient } from './generated/client/index.js';
import type { Client, Config } from './generated/client/index.js';

/**
 * The generated client, sending no `client` of its own with a request. Each generated call names the client
 * it goes through in its options, which all reach `new Request`, and Deno's Request reads a `client` there
 * as a `Deno.HttpClient`: it threw a TypeError on ours, which the generated client swallows, so through
 * 6.2.2 every request under Deno failed as `no response from the API` with nothing sent. The generated
 * calls use `get` and `post` alone, which a test holds them to.
 */
export function portableClient(config: Config): Client {
    const generated = createClient(config);
    return { ...generated, get: withoutClient(generated.get), post: withoutClient(generated.post) };
}

function withoutClient(send: Client['get']): Client['get'] {
    return ((options) => send({ ...options, client: undefined } as typeof options)) as Client['get'];
}

// The generated client puts a non-2xx body on `error` rather than `data`, and
// types `response` as optional because a transport failure produces neither.
export interface Res { data?: unknown, error?: unknown, response?: Response }

export function unwrap<T>(res: Res): T {
    if (res.response === undefined) {
        throw new VPNDetectionError('network', 'no response from the API');
    }
    if (!res.response.ok) {
        throw errorFromResponse(res.response.status, res.response.headers, res.error ?? res.data);
    }
    return res.data as T;
}

// A user and password in a URL, after the scheme or a leading `//`. The URL parser reads any run of either
// slash there, and drops tabs, newlines and leading blanks wherever they are.
const LOGIN = /^([a-z][a-z0-9+.-]*:[/\\]*|[/\\]{2,})[^/\\?#]*@/i;

// Any `@` in a URL naming a host, past a line or paragraph separator too. A password holding an unescaped `/`,
// `?` or `#` ends the host early, so LOGIN misses its `@`, and the URL parser refuses the whole, or takes it.
const AT = /^([a-z][a-z0-9+.-]*:|[/\\]{2}).*@/is;

// A URL naming a host, up to where the host and any login before it end. The URL parser reads `\` as `/`.
const AUTHORITY = /^(?:[a-z][a-z0-9+.-]*:[/\\]*|[/\\]{2,})[^/\\?#]*/i;

function parsedText(url: string): string {
    return url.replace(/[\t\n\r]/g, '').replace(/^[\u0000-\u0020]+/, '');
}

/**
 * The base URL as given, or refused where it holds a login this runtime cannot send: the `Request` of
 * Node.js and of a browser takes no URL with one, so every call would fail. Deno's sends it as basic auth,
 * and there it stays. An `@` past the host is refused everywhere: `https://alice:123/456@host` names the host
 * `alice`, and the key would go there. No message repeats any of the URL.
 */
export function checkBaseUrl(baseUrl: string): string {
    const text = parsedText(baseUrl);
    if (AT.test(text)) {
        try {
            new Request(baseUrl);
        } catch {
            throw new VPNDetectionError(
                'bad_request', 'baseUrl must not hold a user or password, which fetch cannot send',
            );
        }
        const authority = AUTHORITY.exec(text);
        if (authority !== null && text.includes('@', authority[0].length)) {
            throw new VPNDetectionError('bad_request', 'baseUrl must not hold an @ past its host. In a user name '
                + 'or password, write /, ? and # as %2F, %3F and %23; elsewhere, write the @ as %40');
        }
    }
    return baseUrl;
}

/** A URL less any user and password in it, for a link meant for a visitor's browser. */
export function withoutLogin(url: string): string {
    const text = parsedText(url);
    // An empty login, a bare `@`, is left as it is: it names nobody.
    const cut = text.replace(LOGIN, (all, before: string) => (/[^:@]/.test(all.slice(before.length)) ? before : all));
    return cut === text ? url : cut;
}

/**
 * A 2xx the call cannot read as its answer: a proxy's HTML page, a cut-off,
 * empty or non-object body, or an object without what the call returns. The
 * server's fault, so a retried `server_error` carrying the status. The
 * generated client handed each back as data, so `lookup` answered a Result
 * holding nothing for `{}`, `list` answered `undefined`, `metadata` the page
 * itself, and a batch threw a raw TypeError (5.5.1, measured 2026-10-12).
 */
export function readable<T>(res: Res, valid: (data: unknown) => boolean): T {
    const data = unwrap<unknown>(res);
    if (!valid(data)) {
        const status = res.response!.status;
        throw new VPNDetectionError('server_error', `unreadable answer from the API, status ${status}`, status);
    }
    return data as T;
}

/** An object holding every member named, none of them missing. */
export function hasMembers(value: unknown, members: readonly string[]): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        && members.every((member) => (value as Record<string, unknown>)[member] !== undefined);
}

/**
 * Bound one attempt, and report an expiry as our own error rather than the
 * runtime's `TimeoutError`, whose message says nothing about which call gave up.
 *
 * The signal is built per call, so a retried request gets a fresh budget - the
 * same per-attempt semantics the Go and Python clients have. Aborting `cancel`
 * ends the attempt at once, rejecting with its reason.
 */
// The longest delay setTimeout runs as asked. It runs anything longer, and
// anything that is not a positive number, as 1 ms.
export const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Refuses a timeout no attempt can meet where it is set, on the client or the
 * call, rather than failing every call as a timeout 1 ms in.
 */
export function checkTimeout(timeoutMs: number | undefined): number | undefined {
    if (timeoutMs !== undefined
        && !(typeof timeoutMs === 'number' && timeoutMs >= 1 && timeoutMs <= MAX_TIMEOUT_MS)) {
        throw new VPNDetectionError(
            'bad_request', `timeoutMs must be from 1 to ${MAX_TIMEOUT_MS} milliseconds, got ${String(timeoutMs)}`,
        );
    }
    return timeoutMs;
}

/**
 * A retry count p-retry can run, refused where it is set, on the client or the
 * call: through 5.10.0 a negative, NaN or non-number failed every call with
 * p-retry's own TypeError as a `network` error, and a fraction ended a failing
 * call as one too (measured 2026-10-23). `Infinity` is p-retry's own unbounded
 * count.
 */
export function checkRetries(retries: number | null | undefined): number | undefined {
    // Unset, as `??` has always read a null.
    if (retries === undefined || retries === null) {
        return undefined;
    }
    if (!(typeof retries === 'number' && retries >= 0 && (Number.isInteger(retries) || retries === Infinity))) {
        throw new VPNDetectionError('bad_request', `retries must be a whole number from 0, got ${String(retries)}`);
    }
    return retries;
}

/**
 * How many batch requests may be in flight, refused where it is set, on the
 * client or the call: through 5.10.3 the client handed any value to p-limit,
 * which threw its own bare TypeError (measured 2026-11-07). `Infinity` is
 * p-limit's own unbounded count, and `null` reads as unset.
 */
export function checkConcurrency(concurrency: number | null | undefined): number | undefined {
    if (concurrency === undefined || concurrency === null) {
        return undefined;
    }
    if (!(typeof concurrency === 'number' && concurrency >= 1
        && (Number.isInteger(concurrency) || concurrency === Infinity))) {
        throw new VPNDetectionError(
            'bad_request', `concurrency must be a whole number of at least 1, got ${String(concurrency)}`,
        );
    }
    return concurrency;
}

export async function deadline<T>(
    timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>, cancel?: AbortSignal,
): Promise<T> {
    cancel?.throwIfAborted();
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let stop: (() => void) | undefined;
    // Raced, not left to the signal alone: aborting releases the socket, but only
    // a transport that HONORS the signal then settles, and a substituted `fetch`
    // need not. Clearing the timer stops the losing side rejecting into nothing.
    const expiry = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
            controller.abort();
            reject(new VPNDetectionError('network', `request timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        if (cancel !== undefined) {
            stop = () => {
                controller.abort(cancel.reason);
                reject(cancel.reason);
            };
            cancel.addEventListener('abort', stop, { once: true });
        }
    });
    try {
        return await Promise.race([fn(controller.signal), expiry]);
    } finally {
        clearTimeout(timer!);
        if (stop !== undefined) {
            cancel?.removeEventListener('abort', stop);
        }
    }
}

// p-retry owns the backoff schedule; the extra sleep here is what honors a
// server-supplied Retry-After, which p-retry has no way to know about. A 429
// carrying that header is the only 429 worth retrying, which is why the wait
// and the retry decision both key off the same field. One past what setTimeout
// runs as asked is waited out on the backoff alone, still a throttle.
export async function withRetry<T>(retries: number, fn: () => Promise<T>): Promise<T> {
    try {
        return await pRetry(fn, {
            retries: retries,
            shouldRetry: ({ error }) => !(error instanceof VPNDetectionError) || error.retryable,
            onFailedAttempt: async ({ error, retriesLeft }) => {
                // p-retry runs this hook before it checks retriesLeft, so with no
                // retry left a wait here would only delay the failure.
                if (retriesLeft <= 0) {
                    return;
                }
                const seconds = error instanceof VPNDetectionError ? error.retryAfterSeconds : undefined;
                if (seconds !== undefined && seconds > 0 && seconds * 1000 <= MAX_TIMEOUT_MS) {
                    await new Promise((r) => setTimeout(r, seconds * 1000));
                }
            },
        });
    } catch (err) {
        throw asError(err);
    }
}

export function asError(err: unknown): VPNDetectionError {
    if (err instanceof VPNDetectionError) {
        return err;
    }
    const cause = (err as { cause?: unknown })?.cause;
    if (cause instanceof VPNDetectionError) {
        return cause;
    }
    return new VPNDetectionError('network', err instanceof Error ? err.message : String(err));
}
