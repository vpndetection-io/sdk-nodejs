import { LRUCache } from 'lru-cache';

import { isBogon, isWritten, publicAddress, unmapped, unzoned } from '../bogon.js';
import { VPNDetection, type CacheOptions } from '../client.js';
import { VPNDetectionError } from '../errors.js';
import { checkRetries, checkTimeout } from '../transport.js';
import type { Result } from '../types.js';

import {
    checkBounds, constraintCount, matchesCondition, missingMembers, type BlockCondition,
} from './condition.js';
import { CRAWLER_TERMS } from './crawlers.gen.js';

/** The most crawler agents one address is looked up with while it is remembered. */
export const MAX_AGENTS_PER_ADDRESS = 4;

// The API reads an agent's first 1,024 bytes of UTF-8 and no more.
const AGENT_BYTES = 1024;

/** How long an address's crawler agents are remembered: the client's default cache TTL. */
const AGENTS_TTL_MS = 60 * 60 * 1000;

/**
 * Whether a `User-Agent` names a crawler, the only kind of agent whose verdict can be
 * `verified` or `spoofed`. It errs toward a match, which costs a lookup.
 */
export function namesCrawler(agent: string): boolean {
    const lower = agent.replace(/[A-Z]/g, (c) => c.toLowerCase());
    return CRAWLER_TERMS.some((term) => lower.includes(term));
}

/**
 * Enough of an incoming request for a selector to work with, whatever
 * framework it came from. An adapter supplies one of these per request.
 */
export interface RequestView {
    /** A request header by name, case-insensitively. */
    header(name: string): string | undefined;
    /** The framework's own client-address accessor, whatever that resolves to here. */
    frameworkIp(): string | undefined;
}

/**
 * How the client address is decided.
 *
 * There is no portable answer: a framework's own accessor may return the
 * socket peer, or may already have walked a proxy chain, depending on the
 * framework and on how the application configured it. You know your framework
 * and your edge, so this is yours to choose.
 */
export type IpSelector<Req> = (request: Req) => string | undefined;

/** How the request's own `User-Agent` is read, for `allowBots`. */
export type UserAgentSelector<Req> = (request: Req) => string | undefined;

/** What a lookup attached to the request, whether or not it succeeded. */
export interface Lookup {
    /**
     * The address that was classified, as the selector resolved it, less a port written after it
     * (`192.0.2.1:443`, `[2001:db8::1]:443`) and the brackets around an IPv6 address.
     */
    ip?: string;
    /** The answer. Absent when the lookup failed. */
    result?: Result;
    /** Why the lookup failed. Absent when it succeeded. */
    error?: VPNDetectionError;
    /** Whether the condition matched. Always false when no condition was configured. */
    blocked: boolean;
    /**
     * `true` when `allowBots` is on, the client address is public and the request's `User-Agent` named a
     * crawler, but the lookup went without it: the address was already past {@link MAX_AGENTS_PER_ADDRESS}
     * crawler agents this hour, or the crawler's name came after the 1,024 bytes an agent is cut to. Left
     * out otherwise. Check it before reading a missing `result.userAgent` as your plan not serving a
     * verdict, since here none was asked for.
     */
    agentWithheld?: boolean;
}

/** What to do when a condition names a member the plan does not serve. */
export type MissingFieldAction = 'warn' | 'throw' | 'ignore';

export interface MiddlewareOptions<Req> {
    /**
     * An existing client to use. Prefer this if you already hold one: two
     * clients mean two caches, and a cache is per instance because two keys can
     * be on different plans and entitled to different fields.
     */
    client?: VPNDetection;
    /** Your API key. Ignored when `client` is given. */
    apiKey?: string;
    /** Ignored when `client` is given. */
    baseUrl?: string;
    /** Ignored when `client` is given. Pass `false` to disable caching. */
    cache?: CacheOptions | false;
    /**
     * How long a lookup may hold the request, in milliseconds, from 1 to
     * 2147483647. Default 2500. Any other value is refused when the middleware
     * is built.
     *
     * This sits on the request path, so it is a much tighter bound than the
     * client's own 30s default.
     */
    timeoutMs?: number;
    /**
     * Retry attempts for a transient failure, a whole number from 0, refused
     * otherwise when the middleware is built. Default 0, unlike the client's 2:
     * on a request path, failing open quickly beats holding a visitor while we
     * try again.
     */
    retries?: number;
    /** How the client address is decided. Defaults to the framework's own accessor. */
    ipSelector?: IpSelector<Req>;
    /**
     * What to block on. Omit it to only enrich the request and leave the
     * decision to your own code.
     */
    blockCondition?: BlockCondition | BlockCondition[];
    /**
     * Block when the lookup itself fails. Default false, so our outage does not
     * become yours.
     */
    failClosed?: boolean;
    /**
     * Let a verified crawler through. Default false. On, the lookup sends the request's own
     * `User-Agent` when it names a crawler, and a request whose answer's `userAgent.verdict` is
     * `verified` is never blocked, whatever `blockCondition` matches; the answer is still attached.
     * Any other agent, an absent or an empty header sends none, since the verdict could only be
     * `not_bot`. One address is looked up with at most {@link MAX_AGENTS_PER_ADDRESS} crawler
     * agents an hour: past those, the lookup sends none, and the request passes as a crawler only
     * where the answer's `bot.verified` is true. An agent longer than 1,024 bytes of UTF-8 is cut to
     * them, between two characters, since the API reads no more. Off, no agent is sent, so the cache
     * keeps one entry per address. A verdict needs a plan that answers `userAgent`: a served answer
     * without one is reported once under `onMissingField`.
     */
    allowBots?: boolean;
    /**
     * What to do when the condition names a member your plan does not serve, or when `allowBots`
     * sent an agent and the answer carries no verdict. Default `warn`. On a free key that includes
     * `isBot` and `asn.type`, which are a paid plan's: such a term never matches.
     */
    onMissingField?: MissingFieldAction;
    /** Skip classification for this request entirely. From plain JavaScript, an `async` one is awaited. */
    skip?: (request: Req) => boolean;
    /**
     * Where warnings go. Defaults to `console.warn`. One that throws, or whose promise rejects, has its line
     * written to `console.error` instead, as `onError`'s is. A lookup that fails as `network`, `server_error`
     * or `rate_limited` is told here, at most once a minute per middleware, whatever the number of
     * requests it fails, and so, once when it is built, is a middleware with no API key and no client.
     */
    onWarn?: (message: string) => void;
    /**
     * Where the error-level logs go. Defaults to `console.error`. A lookup that fails as `quota_exceeded`, a
     * key past its quota (a 429) or an answer with `capReached` true (none is today), is a failed one: it
     * fails open with nothing attached but the error, `failClosed` refuses it, and this is told at most once
     * a minute per middleware, whatever the number of requests it fails. So is one the API refused the key
     * of, `unauthorized` or `forbidden`, and one answered with a 404, which a wrong `baseUrl` gets: those
     * two share a minute of their own.
     */
    onError?: (message: string) => void;
}

export interface Core<Req> {
    /** Classify one request. Answers `undefined` when `skip` claimed it. */
    evaluate(request: Req): Promise<Lookup | undefined>;
}

/**
 * The framework-agnostic half of a middleware: resolve an address, classify it,
 * and decide whether the condition matched.
 *
 * Adapters own the framework-shaped parts - reading a request, attaching the
 * answer, and refusing a request - and share everything here. `userAgent`
 * reads the request's `User-Agent`, which `allowBots` needs; an adapter gets
 * one from `bindSelectors`.
 */
export function createCore<Req>(
    options: MiddlewareOptions<Req>,
    defaultIpSelector: IpSelector<Req>,
    userAgent?: UserAgentSelector<Req>,
): Core<Req> {
    const condition = options.blockCondition;
    if (condition !== undefined) {
        // Each entry of a list is a condition of its own, since any one of them blocking is enough.
        const entries = Array.isArray(condition) && condition.length > 0 ? condition : [condition];
        const empty = entries.findIndex((one) => constraintCount(one) === 0);
        if (empty !== -1) {
            const name = entries === condition ? `blockCondition[${empty}]` : 'blockCondition';
            throw new Error(
                `vpndetection: ${name} constrains nothing, which would block every request. `
                + 'A member set to false or null is ignored; state the positive signals you act on.',
            );
        }
    }
    checkBounds(condition);
    if (options.allowBots !== undefined && options.allowBots !== null && typeof options.allowBots !== 'boolean') {
        throw new Error(`vpndetection: allowBots must be true or false, got ${typeof options.allowBots}`);
    }
    const allowBots = options.allowBots === true;
    if (allowBots && userAgent === undefined) {
        throw new Error('vpndetection: allowBots needs the request\'s User-Agent; pass createCore a userAgent selector');
    }

    // Each is called on every request, so one that is no function would raise on each one.
    for (const [name, value] of [['skip', options.skip], ['ipSelector', options.ipSelector]] as const) {
        if (value !== undefined && value !== null && typeof value !== 'function') {
            throw new Error(`vpndetection: ${name} must be a function, got ${typeof value}`);
        }
    }

    const client = options.client ?? new VPNDetection({
        apiKey: options.apiKey,
        baseUrl: options.baseUrl,
        cache: options.cache,
    });
    const selector = options.ipSelector ?? defaultIpSelector;
    // Checked here, where they are set: a value no lookup can run failed every
    // request open as a bad_request, so a condition refused nobody.
    const lookupOptions = {
        timeoutMs: checkTimeout(options.timeoutMs ?? undefined) ?? 2500,
        retries: checkRetries(options.retries) ?? 0,
    };
    const warnSink = options.onWarn ?? ((message: string) => console.warn(message));
    const errorSink = options.onError ?? ((message: string) => console.error(message));
    const warn = onceEach(warnSink);
    // A clock each, so a failure of one sort never hides another.
    const spent = oncePerMinute(errorSink);
    const refused = oncePerMinute(errorSink);
    const passing = oncePerMinute(warnSink);
    const agents = allowBots ? crawlerAgents() : undefined;
    // An unset environment variable reads as no key, and nothing else would say so.
    if (!options.client && String(options.apiKey ?? '').trim() === '') {
        warn('no API key is set, so a block condition may never match. Set apiKey to your key from '
            + 'https://app.vpndetection.io, or pass a client of your own.');
    }

    return {
        evaluate: async (request: Req): Promise<Lookup | undefined> => {
            // An `async` one answers a promise, which is never `true` and whose rejection nobody would handle,
            // so a promise is waited for; the type says boolean, but plain JavaScript can answer anything.
            // Nothing else is, so the request is still read in the caller's own turn, as some servers require.
            let claimed: unknown = options.skip?.(request);
            if (typeof (claimed as PromiseLike<unknown> | null | undefined)?.then === 'function') {
                claimed = await claimed;
            }
            if (claimed === true) {
                return undefined;
            }
            const answered = selector(request)?.trim();
            if (answered === undefined || answered === '') {
                warn('could not resolve a client address from this request; '
                    + 'pass an ipSelector that knows where yours comes from');
                return {
                    error: new VPNDetectionError('bad_request', 'no client address on the request'),
                    blocked: options.failClosed === true,
                };
            }
            const ip = withoutPort(answered);
            if (isBogon(ip)) {
                // Expected in local development. Anywhere else it means a proxy
                // sits in front and its own address is what reached us. Once for the
                // kind, not the address: a header a visitor writes names a new one at will.
                warn(`resolved the client address as ${logged(ip)}, which is not a public address. `
                    + 'If this application runs behind a proxy or load balancer, configure its '
                    + 'trusted-proxy setting or pass an ipSelector that reads your edge\'s header.',
                'non-public client address');
            }

            // Only for a public address: no other is sent an agent that could earn a verdict.
            const address = publicAddress(ip);
            const found = address === undefined ? undefined : agents?.claim(address, userAgent!(request));
            const claim = found === 'cut-off' ? undefined : found;
            const agent = claim?.agent;
            const withheld = found !== undefined && agent === undefined ? { agentWithheld: true } : undefined;
            let result: Result;
            try {
                result = await client.lookup(ip, agent === undefined ? lookupOptions : { ...lookupOptions, userAgent: agent });
            } catch (err) {
                const error = err instanceof VPNDetectionError ? err : new VPNDetectionError('network', String(err));
                const fate = options.failClosed === true ? 'refused' : 'let through';
                // A failed lookup lets its request through, so each sort that leaves a site unchecked is said.
                // No line holds a word of the answer or of the request. A `bad_request` is said nowhere,
                // since a visitor can cause one, but for a 404.
                switch (error.kind) {
                    case 'quota_exceeded':
                        spent(`quota_exceeded: the lookup of this visitor was treated as failed and the request ${fate}`
                            + ', with nothing attached, until the quota resets or the plan changes');
                        break;
                    case 'unauthorized':
                    case 'forbidden':
                        refused(`a lookup raised ${error.kind}: the API refused this API key, so requests are not `
                            + `being checked. This one was ${fate}, with nothing attached. Set a key that works `
                            + '(logged at most once a minute).');
                        break;
                    case 'bad_request':
                        // The API answers no address with a 404, so the base URL is wrong and nobody is checked.
                        // A zone is sent with its address and is any text a visitor writes, so it says nothing.
                        if (error.status === 404 && !ip.includes('%')) {
                            refused('a lookup raised bad_request with status 404, which the API answers no '
                                + `address with, so requests are not being checked. This one was ${fate}, with `
                                + 'nothing attached. Check the base URL (logged at most once a minute).');
                        }
                        break;
                    case 'network':
                    case 'server_error':
                    case 'rate_limited':
                        passing(`a lookup raised ${error.kind}, so this request was ${fate} without being checked `
                            + '(logged at most once a minute).');
                        break;
                }
                return { ip: ip, error: error, blocked: options.failClosed === true, ...withheld };
            }
            if (condition !== undefined) {
                // A request that sent no agent has no verdict to lack, whatever the plan serves.
                reportMissing(condition, result, options.onMissingField ?? 'warn', warn,
                    allowBots && agent === undefined ? ['userAgent'] : []);
            }
            // A bogon is answered locally, so it was sent nothing and has no verdict to lack.
            if (agent !== undefined && !result.isBogon && result.userAgent === undefined) {
                report(options.onMissingField ?? 'warn', warn, 'allowBots sent the request\'s User-Agent, but '
                    + 'the answer carries no userAgent verdict, so no crawler is let through: a verdict needs '
                    + 'an answer from a plan that includes it.');
            }
            const verified = claim !== undefined && (claim.agent === undefined
                ? result.bot?.verified === true
                : result.userAgent?.verdict === 'verified');
            return {
                ip: ip,
                result: result,
                blocked: condition !== undefined && !verified && matchesCondition(condition, result),
                ...withheld,
            };
        },
    };
}

/**
 * Warn, once per key of `options` that names no option, of a key that would otherwise do nothing: a
 * misspelled `blockCondition` blocks nobody. A key naming an option in another spelling (`block_condition`,
 * `BlockCondition`) says which; `timeout` names `timeoutMs`. Any other key gets the list of options. The
 * warning goes to `options.onWarn` when that is a function, and to `console.warn` otherwise.
 *
 * An adapter calls this at build, before {@link createCore}, naming its own keys in `adapterOptions` so they
 * count as options. `createCore` alone does not call it, so a core built by hand is never warned.
 */
export function warnUnknownOptions(options: object, adapterOptions: readonly string[] = []): void {
    if (typeof options !== 'object' || options === null) {
        return;
    }
    const names = [...new Set([...Object.keys(OPTIONS), ...adapterOptions])].sort();
    const onWarn = (options as { onWarn?: unknown }).onWarn;
    const warn = typeof onWarn === 'function'
        ? onWarn as (message: string) => void
        : (message: string) => console.warn(message);
    for (const key of Object.keys(options)) {
        if (!names.includes(key)) {
            // Through say: an onWarn that throws here would stop the app from starting.
            say(warn, `vpndetection: unknown option ${JSON.stringify(key)}, which does nothing. `
                + optionHint(key, names));
        }
    }
}

// Typed over the interface, so `tsc` fails once it gains an option this list lacks.
const OPTIONS: Record<keyof MiddlewareOptions<unknown>, true> = {
    client: true,
    apiKey: true,
    baseUrl: true,
    cache: true,
    timeoutMs: true,
    retries: true,
    ipSelector: true,
    blockCondition: true,
    failClosed: true,
    allowBots: true,
    onMissingField: true,
    skip: true,
    onWarn: true,
    onError: true,
};

function optionHint(key: string, names: readonly string[]): string {
    const spelled = spelling(key);
    const same = names.find((name) => spelling(name) === spelled);
    if (same !== undefined) {
        return `Did you mean ${JSON.stringify(same)}?`;
    }
    // Not another spelling of timeoutMs, so named on its own, and with the unit it takes.
    if (spelled === 'timeout') {
        return 'Did you mean "timeoutMs", which takes milliseconds?';
    }
    return `The options are ${names.join(', ')}.`;
}

function spelling(name: string): string {
    return name.replace(/[_-]/g, '').toLowerCase();
}

// Longer than an IPv6 address with a zone, its brackets and a port. Longer text is not searched for a port,
// since a visitor can fill a header with megabytes.
const MAX_PORTED_LENGTH = 128;

// `192.0.2.1:443`, `[2001:db8::1]:443` or `[2001:db8::1]`. A bare IPv6 address has colons of its own.
const PORTED = /^(?:(\d{1,3}(?:\.\d{1,3}){3}):\d+|\[([^\]]+)\](?::\d+)?)$/;

/**
 * An address as a proxy wrote it, less the port some add after it, and the brackets around it. With its
 * port it was no address, so it was never looked up. Any other text is as given. The core reads every
 * selector's answer through this; it is here for an adapter that reads a header before that.
 */
export function withoutPort(text: string): string {
    const found = text.length <= MAX_PORTED_LENGTH ? PORTED.exec(text) : null;
    if (found === null) {
        return text;
    }
    const [, v4, bracketed] = found;
    if (v4 !== undefined) {
        return v4;
    }
    // An IPv4-mapped one is handed on as the IPv4 address it carries, as it is looked up.
    return isWritten(unzoned(bracketed!)) ? unmapped(bracketed!) : text;
}

interface CrawlerClaim {
    /** The agent the lookup sends, absent past the address's bound. */
    agent?: string;
}

/**
 * The crawler agents each public address was looked up with, keyed on the text the client sends and caches
 * it as, so every spelling of one address shares one bound. Only a crawler's agent is sent, and an
 * address claiming more than {@link MAX_AGENTS_PER_ADDRESS} of them in an hour sends none past
 * those, so a visitor inventing an agent per request spends at most that many lookups.
 */
function crawlerAgents() {
    const seen = new LRUCache<string, string[]>({
        max: 10_000,
        ttl: AGENTS_TTL_MS,
        // As the client's cache: a clock held for a timer that never runs would keep the hour from ending.
        ttlResolution: 0,
        maxSize: 4_000_000,
        sizeCalculation: (list) => list.reduce((n, a) => n + a.length, 0) || 1,
    });
    return {
        /**
         * What this request's agent comes to, or `undefined` when it names no crawler. `cut-off` is one
         * whose crawler's name the cut lost: nothing is claimed, as for an agent naming none.
         */
        claim: (ip: string, raw: string | undefined): CrawlerClaim | 'cut-off' | undefined => {
            if (typeof raw !== 'string') {
                return undefined;
            }
            // Cut before it is sent or kept: a long one made the lookup's URL too long, and the request
            // passed a condition that should have refused it.
            const header = cutAgent(raw);
            if (!namesCrawler(header)) {
                // The whole agent is read only where the cut dropped some of it.
                return header.length < raw.length && namesCrawler(raw) ? 'cut-off' : undefined;
            }
            const known = seen.get(ip) ?? [];
            if (known.includes(header)) {
                return { agent: header };
            }
            if (known.length >= MAX_AGENTS_PER_ADDRESS) {
                return {};
            }
            seen.set(ip, [...known, header], { noUpdateTTL: true });
            return { agent: header };
        },
    };
}

/** An agent's first {@link AGENT_BYTES} bytes of UTF-8, cut between two characters. */
function cutAgent(agent: string): string {
    let bytes = 0;
    let end = 0;
    for (const char of agent) {
        const code = char.codePointAt(0)!;
        bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
        if (bytes > AGENT_BYTES) {
            return agent.slice(0, end);
        }
        end += char.length;
    }
    return agent;
}

/**
 * Selectors bound to one framework's request type.
 *
 * An adapter calls this once with a function that exposes its own request, and
 * gets the shared implementations back under its own signature - so a caller
 * writing a custom selector still works with the request object they know.
 */
export function bindSelectors<Req>(view: (request: Req) => RequestView) {
    return {
        /**
         * The framework's own client-address accessor. What that resolves to
         * depends on the framework and on how you configured it.
         */
        defaultIpSelector: (request: Req) => view(request).frameworkIp(),

        /**
         * An address from `X-Forwarded-For`.
         *
         * **The left-most entry is whatever the caller sent.** Proxies append,
         * so a visitor who sets the header themselves appears first in the list
         * and this returns their forgery. It is only trustworthy when an edge
         * you control overwrites the header rather than appending to it. When
         * you know how many proxies sit in front, count from the right with
         * `depth` instead: `depth: 1` is the address your nearest proxy saw.
         */
        xffIpSelector: (options: { depth?: number } = {}) => (request: Req) => {
            const v = view(request);
            const chain = (v.header('x-forwarded-for') ?? '')
                .split(',').map((e) => e.trim()).filter((e) => e !== '');
            if (chain.length === 0) {
                return v.frameworkIp();
            }
            const depth = options.depth ?? 0;
            return depth <= 0 ? chain[0] : chain[chain.length - depth];
        },

        /**
         * An address from a single-value header, by name - for an edge that
         * writes one. `headerIpSelector('CF-Connecting-IP')` behind Cloudflare,
         * `headerIpSelector('True-Client-IP')` behind Akamai, and so on.
         *
         * Falls back to the framework's accessor when the header is absent.
         */
        headerIpSelector: (name: string) => (request: Req) => {
            const v = view(request);
            return v.header(name)?.trim() || v.frameworkIp();
        },

        /** The request's own `User-Agent`, which `allowBots` sends. */
        userAgentSelector: (request: Req) => view(request).header('user-agent'),
    };
}

function reportMissing(
    condition: BlockCondition | BlockCondition[], result: Result,
    action: MissingFieldAction, warn: (message: string) => void, unsent: string[],
) {
    if (action === 'ignore') {
        return;
    }
    const missing = missingMembers(condition, result).filter((member) => !unsent.includes(member));
    if (missing.length === 0) {
        return;
    }
    report(action, warn, `blockCondition names ${missing.join(', ')}, which your plan does not `
        + 'include, so those terms can never match. An absent member means "not in your plan", '
        + 'not "checked, and no".');
}

function report(action: MissingFieldAction, warn: (message: string) => void, message: string) {
    if (action === 'ignore') {
        return;
    }
    if (action === 'throw') {
        throw new Error(`vpndetection: ${message}`);
    }
    warn(message);
}

// A visitor can write the header the address came from, so a log line takes no zone, which is any text
// These lines are written while a request is being let through, so a sink that throws, such as a logger's
// method handed over without its logger, sends the line to the console rather than failing the request.
// at all, and no spelling but a usual one.
function logged(ip: string): string {
    const address = unzoned(ip);
    return isWritten(address) ? address : 'one written in no usual form';
}

// A line is written while a request is being let through, so a sink that fails, such as a logger's
// method handed over without its logger, sends the line to the console rather than failing the request.
// An `async` sink fails by rejecting, and a rejection nobody handles ends a Node.js process.
function say(sink: (message: string) => unknown, message: string): void {
    const failed = (err: unknown) => console.error(message, err);
    try {
        Promise.resolve(sink(message)).catch(failed);
    } catch (err) {
        failed(err);
    }
}

// A misconfiguration is the same on every request, so saying so once is a
// warning and saying so a million times is an outage of its own. A message
// holding anything a visitor writes is passed a `key` naming its kind.
function onceEach(sink: (message: string) => void): (message: string, key?: string) => void {
    const seen = new Set<string>();
    return (message, key = message) => {
        if (seen.has(key)) {
            return;
        }
        seen.add(key);
        say(sink, `[vpndetection] ${message}`);
    };
}

// A key that is refused or past its quota fails every request, so one line a minute is the loud signal,
// and one per request would be an outage of its own.
function oncePerMinute(sink: (message: string) => void): (message: string) => void {
    let last = -Infinity;
    return (message) => {
        const now = Date.now();
        if (now - last < LOG_INTERVAL_MS) {
            return;
        }
        last = now;
        say(sink, `[vpndetection] ${message}`);
    };
}

const LOG_INTERVAL_MS = 60_000;
