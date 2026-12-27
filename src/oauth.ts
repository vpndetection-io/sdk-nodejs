import { nodeBuiltin } from './builtin.js';
import type { Client } from './generated/client/index.js';
import {
    oauthDeviceAuthorization, oauthMetadata, oauthRegister, oauthRevoke, oauthToken,
} from './generated/sdk.gen.js';
import type { TokenRequest } from './generated/types.gen.js';

import {
    errorFromResponse, OauthError, oauthErrorFrom, OauthExpiredTokenError, VPNDetectionError,
} from './errors.js';
import {
    checkTimeout, deadline, MAX_TIMEOUT_MS, withoutLogin, withRetry, type Res,
} from './transport.js';

/** Per-call overrides for one OAuth request. Anything omitted falls back to the client's setting. */
export interface OauthOptions {
    /** How long one attempt may take before it is abandoned, in milliseconds. */
    timeoutMs?: number;
}

/** What a device sign-in asks for. A member left out is left out of the request, never sent empty. */
export interface DeviceAuthorizationOptions extends OauthOptions {
    /** Space-delimited scopes, sent as given. The server narrows them to what the client may ask for. */
    scope?: string;
    /** The API the tokens are meant for. */
    resource?: string;
}

/** What an authorization URL asks for beyond what every one carries. A member left out is left out. */
export interface AuthorizationUrlOptions {
    /** Space-delimited scopes, sent as given. The server narrows them to what the client may ask for. */
    scope?: string;
    /** Comes back on the redirect unchanged, so the caller can tell the answer is to its own request. */
    state?: string;
    /** The API the tokens are meant for. */
    resource?: string;
}

/** What a registration asks for beyond its redirect URIs. A member left out is left out of the request. */
export interface RegisterOptions extends OauthOptions {
    /** Shown to the person as your client's own claim, marked unverified, beside where its redirect goes. */
    clientName?: string;
}

/** One sign-in's PKCE pair: `challenge` goes in the authorization URL, `verifier` to the exchange. */
export interface Pkce {
    /** 32 random bytes as 43 characters of unpadded base64url, sent only to the exchange. */
    verifier: string;
    /** The verifier's SHA-256, as unpadded base64url. */
    challenge: string;
    /** `S256`, the only method the server accepts. */
    method: 'S256';
}

export interface PollDeviceTokenOptions {
    /** How long EACH request of the poll may take, in milliseconds. Never bounds the poll as a whole. */
    timeoutMs?: number;
    /** Aborting it stops the wait and any request in flight, and the poll rejects with its reason. */
    signal?: AbortSignal;
}

/** The authorization server's discovery document. No call here needs it: each builds on the base URL. */
export interface OauthMetadata {
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    device_authorization_endpoint?: string;
    revocation_endpoint?: string;
    scopes_supported?: string[];
    response_types_supported?: string[];
    grant_types_supported?: string[];
    code_challenge_methods_supported?: string[];
    token_endpoint_auth_methods_supported?: string[];
    authorization_response_iss_parameter_supported?: boolean;
    client_id_metadata_document_supported?: boolean;
    registration_endpoint?: string;
    service_documentation?: string;
}

/** A started device sign-in. `expires_in` and `interval` are seconds. */
export interface DeviceAuthorization {
    device_code: string;
    /** What the person types in at `verification_uri`. */
    user_code: string;
    verification_uri: string;
    /** `verification_uri` with the code already in it, for a program that can open a browser. */
    verification_uri_complete?: string;
    expires_in: number;
    interval: number;
}

/** A registered client, public and with no secret: it proves each sign-in with PKCE. */
export interface ClientRegistration {
    /** The client ID for `authorizationUrl` and `exchangeAuthorizationCode`. */
    client_id: string;
    /** When it was issued, in Unix seconds. */
    client_id_issued_at: number;
    /** As the person will see it, which is a placeholder when no name was given or none can be shown. */
    client_name: string;
    redirect_uris: string[];
    grant_types?: string[];
    response_types?: string[];
    /** Always `none`. */
    token_endpoint_auth_method: string;
    /** The most this client may be granted. */
    scope?: string;
}

/**
 * What a completed sign-in or a refresh hands back.
 *
 * `apikey_id` is set when the person picked one of their API keys and may still
 * read it back. `apikey`, the key itself, also needs a sign-in rather than a
 * refresh and a key whose secret can be shown again, so `apikey_id` without
 * `apikey` is normal. An empty `scope` is present.
 */
export interface TokenResponse {
    access_token: string;
    token_type: string;
    expires_in: number;
    /** Spent by the refresh that presents it, so keep the one each refresh returns. */
    refresh_token?: string;
    scope?: string;
    apikey_id?: string;
    apikey?: string;
}

/**
 * Signs a person in on their own machine with the OAuth device flow, so a
 * program can be handed one of their API keys instead of asking them to paste
 * it, or through a browser redirect with the authorization code flow. Reached
 * through `client.oauth`.
 *
 * Every call takes a client ID. The device flow takes only a client we registered,
 * such as our CLI; an app of its own signs people in with the authorization code
 * flow, its client ID the https URL of a client metadata document it serves, or
 * the one `register` gave it.
 * None of these requests carries the client's API key, and none needs one.
 */
export class OauthApi {
    // The poll's wait and its deadline, which tests replace together.
    private clock: Clock = { now: () => performance.now(), sleep: sleep };

    constructor(
        private readonly client: Client,
        private readonly retries: number,
        private readonly timeoutMs: number,
    ) {}

    async metadata(options: OauthOptions = {}): Promise<OauthMetadata> {
        checkTimeout(options.timeoutMs);
        return withRetry(this.retries, async () => {
            const res = await deadline(options.timeoutMs ?? this.timeoutMs, (signal) => oauthMetadata({
                client: this.client, signal: signal,
            }));
            return decode(res, METADATA);
        });
    }

    /**
     * Start a device sign-in: show the person `user_code` and `verification_uri`,
     * then hand the answer to `pollDeviceToken`. It consumes nothing, so it is
     * retried like a lookup; a refusal such as `slow_down` is an `OauthError`.
     */
    async deviceAuthorization(
        clientId: string, options: DeviceAuthorizationOptions = {},
    ): Promise<DeviceAuthorization> {
        const body = {
            client_id: clientId,
            scope: options.scope || undefined,
            resource: options.resource || undefined,
        };
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        return withRetry(this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => oauthDeviceAuthorization({
                client: this.client, body: body, signal: signal,
            }));
            return decode(res, DEVICE_AUTHORIZATION);
        });
    }

    /**
     * Ask once whether the person has approved a device sign-in. Until they do,
     * it rejects with an `OauthError` coded `authorization_pending`;
     * `pollDeviceToken` is the loop around it.
     *
     * Never retried: an approved code is spent by the answer carrying the tokens,
     * so a retry after a lost response could only lose them.
     */
    async exchangeDeviceCode(
        clientId: string, deviceCode: string, options: OauthOptions = {},
    ): Promise<TokenResponse> {
        return this.exchange({
            grant_type: DEVICE_CODE_GRANT, device_code: deviceCode, client_id: clientId,
        }, options.timeoutMs);
    }

    /**
     * Trade a refresh token for a new pair. The old one is spent whatever happens
     * next, so this is never retried. A refresh names the key the person picked
     * (`apikey_id`) but never reveals it again (`apikey`).
     */
    async exchangeRefreshToken(
        clientId: string, refreshToken: string, options: OauthOptions = {},
    ): Promise<TokenResponse> {
        return this.exchange({
            grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId,
        }, options.timeoutMs);
    }

    /**
     * Trade the `code` a sign-in's redirect brought back for tokens.
     * `codeVerifier` is the PKCE verifier whose challenge went into the
     * authorization URL, and `redirectUri` that URL's, exactly.
     *
     * Never retried: the server spends the code on first read, before it checks
     * the verifier, so a retry could only be refused.
     */
    async exchangeAuthorizationCode(
        clientId: string, code: string, codeVerifier: string, redirectUri: string,
        options: OauthOptions = {},
    ): Promise<TokenResponse> {
        return this.exchange({
            grant_type: 'authorization_code', code: code, redirect_uri: redirectUri,
            client_id: clientId, code_verifier: codeVerifier,
        }, options.timeoutMs);
    }

    /**
     * The URL to open in the person's browser for the authorization code flow.
     * Makes no request. Once they decide, the server redirects to `redirectUri`
     * with a `code` for `exchangeAuthorizationCode` (and `state`, when one was
     * given), or with an `error`.
     */
    authorizationUrl(
        clientId: string, redirectUri: string, codeChallenge: string,
        options: AuthorizationUrlOptions = {},
    ): string {
        const params: [string, string | undefined][] = [
            ['response_type', 'code'],
            ['client_id', clientId],
            ['redirect_uri', redirectUri],
            ['code_challenge', codeChallenge],
            ['code_challenge_method', 'S256'],
            ['scope', options.scope || undefined],
            ['state', options.state || undefined],
            ['resource', options.resource || undefined],
        ];
        const query = params
            .filter((param): param is [string, string] => param[1] !== undefined)
            .map(([name, value]) => `${name}=${percentEncode(name, value)}`)
            .join('&');
        return `${withoutLogin(this.client.getConfig().baseUrl ?? '')}/oauth/authorize?${query}`;
    }

    /**
     * Register a client for the authorization code flow, for a program that
     * cannot serve a Client ID Metadata Document, and get its `client_id`.
     *
     * Each redirect URI must be https on a public host name, or http on a
     * loopback address, which then matches on any port; the server refuses any
     * other with an `OauthError` coded `invalid_redirect_uri`. Nothing is kept
     * until a person approves the client, so registering again costs nothing,
     * and this is retried like a lookup.
     */
    async register(redirectUris: string[], options: RegisterOptions = {}): Promise<ClientRegistration> {
        if (!Array.isArray(redirectUris) || redirectUris.length === 0) {
            throw new VPNDetectionError('bad_request', 'redirectUris must list at least one URI');
        }
        redirectUris.forEach((uri, i) => checkText(`redirectUris[${i}]`, uri));
        if (options.clientName) {
            checkText('clientName', options.clientName);
        }
        const body = { redirect_uris: [...redirectUris], client_name: options.clientName || undefined };
        const timeoutMs = checkTimeout(options.timeoutMs) ?? this.timeoutMs;
        return withRetry(this.retries, async () => {
            const res = await deadline(timeoutMs, (signal) => oauthRegister({
                client: this.client, body: body, signal: signal,
            }));
            return decode(res, CLIENT_REGISTRATION);
        });
    }

    /** A fresh PKCE pair for one sign-in, from the system's secure random source. */
    createPkce(): Pkce {
        const verifier = nodeCrypto().randomBytes(32).toString('base64url');
        return { verifier: verifier, challenge: challengeFor(verifier), method: 'S256' };
    }

    /** The `S256` challenge for a PKCE verifier: its SHA-256, as unpadded base64url. */
    pkceChallenge(verifier: string): string {
        return challengeFor(verifier);
    }

    /**
     * End a token. A refresh token ends the whole sign-in and every token it
     * issued, which is how a program signs the machine out; an access token ends
     * only itself. The server answers the same for any token, known or not.
     */
    async revoke(clientId: string, token: string, options: OauthOptions = {}): Promise<void> {
        checkTimeout(options.timeoutMs);
        await withRetry(this.retries, async () => {
            const res = await deadline(options.timeoutMs ?? this.timeoutMs, (signal) => oauthRevoke({
                client: this.client,
                body: { token: token, client_id: clientId },
                // The answer says nothing, so it is read as text and dropped rather than parsed.
                parseAs: 'text',
                signal: signal,
            }));
            throwIfFailed(res);
        });
    }

    /**
     * Wait for the person to approve a device sign-in, and return its tokens.
     *
     * Waits `device.interval` seconds (5 when that is below 1) before EVERY
     * request, the first included, and 5 more for the rest of the call each time
     * the server answers `slow_down`. No wait runs past `device.expires_in`: one
     * that would ends at it, with no request after. Ends at the first answer that
     * is neither:
     * a denial rejects with `OauthAccessDeniedError`, a code that ran out with
     * `OauthExpiredTokenError` - as does outliving `device.expires_in`, counted
     * from this call, with no `status` - and any other failure as it came.
     */
    async pollDeviceToken(
        clientId: string, device: DeviceAuthorization, options: PollDeviceTokenOptions = {},
    ): Promise<TokenResponse> {
        // Before the first wait, which an impossible value would otherwise sit out.
        checkTimeout(options.timeoutMs);
        let interval = device.interval >= 1 ? device.interval : 5;
        const expires = this.clock.now() + device.expires_in * 1000;
        for (;;) {
            // Only to the deadline: past it the outcome is the local expiry anyway,
            // and the interval is the server's word, whatever it says. Compared
            // rather than Math.min'd, so an expiry that is not a number leaves the
            // interval in charge instead of a 1 ms sleep.
            const left = Math.max(expires - this.clock.now(), 0);
            const toDeadline = left <= interval * 1000;
            await this.clock.sleep(toDeadline ? left : interval * 1000, options.signal);
            // A wait that ran to the deadline ends the poll without reading the clock
            // again: setTimeout wakes before performance.now() has moved its delay, so
            // through 5.10.2 the poll often asked once more at its deadline (measured
            // 2026-11-04).
            if (toDeadline || this.clock.now() >= expires) {
                throw new OauthExpiredTokenError();
            }
            try {
                return await this.exchange({
                    grant_type: DEVICE_CODE_GRANT, device_code: device.device_code, client_id: clientId,
                }, options.timeoutMs, options.signal);
            } catch (err) {
                if (!(err instanceof OauthError)) {
                    throw err;
                }
                // RFC 8628: slow_down widens the interval for every later request, not just the next.
                if (err.errorCode === 'slow_down') {
                    interval += 5;
                } else if (err.errorCode !== 'authorization_pending') {
                    throw err;
                }
            }
        }
    }

    private async exchange(
        form: TokenRequest, timeoutMs?: number, cancel?: AbortSignal,
    ): Promise<TokenResponse> {
        checkTimeout(timeoutMs);
        const res = await deadline(timeoutMs ?? this.timeoutMs, (signal) => oauthToken({
            client: this.client, body: form, signal: signal,
        }), cancel);
        return decode(res, TOKEN_RESPONSE);
    }
}

const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

function challengeFor(verifier: string): string {
    return nodeCrypto().createHash('sha256').update(verifier).digest('base64url');
}

function nodeCrypto(): typeof import('node:crypto') {
    const crypto = nodeBuiltin<typeof import('node:crypto')>('node:crypto');
    if (crypto === undefined) {
        throw new VPNDetectionError(
            'bad_request', 'PKCE needs node:crypto, which this runtime lacks: use Node.js 22.3 or newer',
        );
    }
    return crypto;
}

// Every byte of the value's UTF-8 as %XX but A-Z a-z 0-9 - . _ ~, so a space is
// %20 and never +. encodeURIComponent alone leaves ! ' ( ) * as they are, and
// throws a URIError on a lone surrogate, which has no UTF-8 at all.
function percentEncode(name: string, value: string): string {
    if (typeof value !== 'string' || value === '') {
        throw new VPNDetectionError('bad_request', `${name} must be a non-empty string`);
    }
    try {
        return encodeURIComponent(value)
            .replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
    } catch {
        throw new VPNDetectionError('bad_request', `${name} is not valid UTF-16, so it has no UTF-8 to send`);
    }
}

// A lone surrogate has no UTF-8, so JSON would carry it only as an escape the server cannot decode.
function checkText(name: string, value: unknown): void {
    if (typeof value !== 'string' || value === '') {
        throw new VPNDetectionError('bad_request', `${name} must be a non-empty string`);
    }
    if (!value.isWellFormed()) {
        throw new VPNDetectionError('bad_request', `${name} is not valid UTF-16, so it has no UTF-8 to send`);
    }
}

interface Clock {
    now(): number;
    sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

interface Member {
    type: 'string' | 'integer' | 'boolean' | 'string[]';
    required?: true;
    /** The name on the wire, where it differs from the one surfaced. */
    wire?: string;
}

const METADATA: Record<keyof OauthMetadata, Member> = {
    issuer: { type: 'string', required: true },
    authorization_endpoint: { type: 'string', required: true },
    token_endpoint: { type: 'string', required: true },
    device_authorization_endpoint: { type: 'string' },
    revocation_endpoint: { type: 'string' },
    scopes_supported: { type: 'string[]' },
    response_types_supported: { type: 'string[]' },
    grant_types_supported: { type: 'string[]' },
    code_challenge_methods_supported: { type: 'string[]' },
    token_endpoint_auth_methods_supported: { type: 'string[]' },
    authorization_response_iss_parameter_supported: { type: 'boolean' },
    client_id_metadata_document_supported: { type: 'boolean' },
    registration_endpoint: { type: 'string' },
    service_documentation: { type: 'string' },
};

const DEVICE_AUTHORIZATION: Record<keyof DeviceAuthorization, Member> = {
    device_code: { type: 'string', required: true },
    user_code: { type: 'string', required: true },
    verification_uri: { type: 'string', required: true },
    verification_uri_complete: { type: 'string' },
    expires_in: { type: 'integer', required: true },
    interval: { type: 'integer', required: true },
};

const TOKEN_RESPONSE: Record<keyof TokenResponse, Member> = {
    access_token: { type: 'string', required: true },
    token_type: { type: 'string', required: true },
    expires_in: { type: 'integer', required: true },
    refresh_token: { type: 'string' },
    scope: { type: 'string' },
    apikey_id: { type: 'string', wire: 'mslm:apikey_id' },
    apikey: { type: 'string', wire: 'mslm:apikey' },
};

const CLIENT_REGISTRATION: Record<keyof ClientRegistration, Member> = {
    client_id: { type: 'string', required: true },
    client_id_issued_at: { type: 'integer', required: true },
    client_name: { type: 'string', required: true },
    redirect_uris: { type: 'string[]', required: true },
    grant_types: { type: 'string[]' },
    response_types: { type: 'string[]' },
    token_endpoint_auth_method: { type: 'string', required: true },
    scope: { type: 'string' },
};

// Only the declared members are copied, on PRESENCE, so an absent one stays
// absent and an empty `scope` stays present. Anything else the server sends is
// dropped rather than surfaced untyped.
function decode<T>(res: Res, members: Record<keyof T, Member>): T {
    const status = throwIfFailed(res).status;
    if (res.error !== undefined) {
        // A 2xx the generated client could not parse, which reports it here: as
        // unreadable as an object missing a member, so the same retried error.
        // Through 5.8.1 it was a network error with no status.
        throw new VPNDetectionError('server_error', 'the answer was not JSON', status);
    }
    const body = res.data;
    if (!isObject(body)) {
        throw new VPNDetectionError('server_error', 'the answer was not a JSON object', status);
    }
    const out: Record<string, unknown> = {};
    for (const [name, member] of Object.entries<Member>(members)) {
        const wire = member.wire ?? name;
        const value = body[wire];
        if (value === undefined || value === null) {
            if (member.required) {
                throw new VPNDetectionError('server_error', `the answer carried no ${wire}`, status);
            }
            continue;
        }
        if (!hasType(value, member.type)) {
            throw new VPNDetectionError(
                'server_error', `the answer's ${wire} is not ${TYPE_NAMES[member.type]}`, status,
            );
        }
        out[name] = value;
    }
    return out as T;
}

// Only a 4xx whose body is a JSON object with a STRING `error` is an OAuth
// refusal. Every 5xx, whatever it says, is the server failing, and is retried
// wherever the operation retries.
function throwIfFailed(res: Res): Response {
    if (res.response === undefined) {
        throw new VPNDetectionError('network', 'no response from the API');
    }
    const { status, ok, headers } = res.response;
    if (ok) {
        return res.response;
    }
    const body = res.error;
    if (status >= 400 && status < 500 && isObject(body) && typeof body.error === 'string') {
        const description = typeof body.error_description === 'string' ? body.error_description : undefined;
        throw oauthErrorFrom(body.error, description, status);
    }
    throw errorFromResponse(status, headers, body);
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const TYPE_NAMES: Record<Member['type'], string> = {
    'string': 'a string', 'integer': 'an integer', 'boolean': 'a boolean', 'string[]': 'a list of strings',
};

// Through 5.10.0 an integer member took any number, so an `expires_in` of 1.5 came
// back as one (measured 2026-10-23), where the database answers refused it.
function hasType(value: unknown, type: Member['type']): boolean {
    if (type === 'string[]') {
        return Array.isArray(value) && value.every((item) => typeof item === 'string');
    }
    if (type === 'integer') {
        return Number.isInteger(value);
    }
    return typeof value === type;
}

// setTimeout runs anything past MAX_TIMEOUT_MS as 1 ms, so a longer wait is
// taken in parts; a poll under a huge interval would otherwise ask back to back.
async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
    let left = ms;
    do {
        const part = Math.min(left, MAX_TIMEOUT_MS);
        await sleepFor(part, signal);
        left -= part;
    } while (left > 0);
}

function sleepFor(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason);
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            reject(signal?.reason);
        };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', onAbort, { once: true });
    });
}
