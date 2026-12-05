// The staging fixtures the test files share: one client per tier, one lookup
// per tier, and the shape rules that hold whatever the plan.

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import { VPNDetection } from 'vpndetection';

import { keyFor } from './tiers.mjs';

export const STAGING = 'https://api-staging.vpndetection.io';
export const STAGING_ORIGIN = new URL(STAGING).origin;

// A stable VPN address, and the one the README teaches.
export const PROBE = '45.83.91.1';

const require = createRequire(import.meta.url);
export const INSTALLED_VERSION = require('vpndetection/package.json').version;

// One entry per dataset the API answers about. `required` is what a POPULATED
// detail object carries on every tier; `optional` is the max-only remainder,
// which is absent rather than empty on a lower plan.
const CLASS_KEYS = ['provider', 'provider_name', 'confidence', 'last_seen'];
const PROXY_KEYS = [
    'provider', 'provider_name', 'first_seen', 'last_seen', 'hits', 'hits_days_pct', 'providers_num',
];
export const MEMBERS = {
    vpn: { required: ['provider', 'provider_name', 'last_seen'], optional: ['confidence'] },
    hosting: { required: CLASS_KEYS, optional: [] },
    relay: { required: CLASS_KEYS, optional: [] },
    tor: { required: CLASS_KEYS, optional: [] },
    cdn: { required: CLASS_KEYS, optional: [] },
    resproxy: { required: PROXY_KEYS, optional: [] },
    dcproxy: { required: PROXY_KEYS, optional: [] },
    mobproxy: { required: PROXY_KEYS, optional: [] },
    pubproxy: {
        required: ['entry', 'exit', 'protocols', 'num_ports', 'num_proxies', 'last_seen', 'last_usable'],
        optional: [],
    },
};

// The network and service members, read by the client from 5.17.0: an older
// install drops them, so they join the lists only once it reads them.
export const READS_NETWORK_MEMBERS = needsVersion('5.17.0', 'the network and service members') === false;
// An answer without the AS's type is read from 5.23.0; before it, one is refused as unreadable.
export const READS_ABSENT_AS_TYPE = needsVersion('5.23.0', 'an answer without the AS type') === false;
// An answer without `is_vpn` is read from 5.24.0; before it, one is refused as unreadable.
export const READS_ABSENT_IS_VPN = needsVersion('5.24.0', 'an answer without is_vpn') === false;
// From 6.0.0 an answer with `cap_reached` true raises `quota_exceeded` with the answer as `result`, and `is_vpn`
// and `asn.type` read absent where the API sent none, where 5.x returned the answer and read `false` and ''.
export const RAISES_CAPPED = needsVersion('6.0.0', 'a capped answer raises') === false;
const WEB_KEYS = [
    'port', 'tls_ok', 'session_ok', 'status_code', 'server', 'location', 'title', 'cert_subject_cn',
    'cert_subject_o', 'cert_issuer_dn', 'cert_browser_trusted', 'tls_version', 'first_seen', 'last_seen',
];
if (READS_NETWORK_MEMBERS) {
    Object.assign(MEMBERS, {
        carrier: { required: ['name', 'mcc', 'mnc', 'country', 'confidence'], optional: [] },
        satellite: {
            required: ['provider', 'provider_name', 'orbit', 'segment', 'country', 'asn', 'confidence'], optional: [],
        },
        ssh: { required: ['port', 'banner', 'host_key_fp', 'session_ok', 'first_seen', 'last_seen'], optional: [] },
        smtp: { required: ['port', 'banner', 'session_ok', 'first_seen', 'last_seen'], optional: [] },
        dns_resolver: {
            required: ['port', 'recursion_available', 'rcode', 'answer_correct', 'first_seen', 'last_seen'],
            optional: [],
        },
        bittorrent: {
            required: [
                'verified', 'id_matches_ip', 'first_seen', 'last_seen', 'last_reachable', 'days_seen', 'num_ports',
                'peak_num_ports', 'indexer', 'clients',
            ],
            optional: [],
        },
    });
}

// is_bot and bot, read by the client from 5.18.0. A populated bot carries its ten
// documented keys; both are a paid plan's, so the free plan's answer may lack either.
if (needsVersion('5.18.0', 'is_bot and bot') === false) {
    MEMBERS.bot = {
        required: [
            'provider', 'provider_name', 'agents', 'categories', 'verified', 'identity', 'verified_by', 'confidence',
            'first_seen', 'last_seen',
        ],
        optional: [],
    };
}

// is_ispproxy and ispproxy, read by the client from 6.1.0: a populated one carries its five documented keys, and
// the object is empty while the flag is false. A paid plan's, so a lower plan's answer lacks both.
if (needsVersion('6.1.0', 'is_ispproxy and ispproxy') === false) {
    MEMBERS.ispproxy = {
        required: ['provider', 'provider_name', 'first_seen', 'last_seen', 'confidence'],
        optional: [],
    };
}

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

// Wire name to the property the client maps it onto, which is what lets a test
// say "this field is absent" about both halves at once.
export const RESULT_PROP = { ip: 'ip' };
for (const name of Object.keys(MEMBERS)) {
    RESULT_PROP[`is_${name}`] = flagProp(name);
    RESULT_PROP[name] = detailProp(name);
}
if (READS_NETWORK_MEMBERS) {
    for (const name of ['is_anycast', 'is_web', 'web', 'company', 'hostname', 'abuse']) {
        RESULT_PROP[name] = camel(name);
    }
}

export function flagProp(name) {
    const c = camel(name);
    return `is${c[0].toUpperCase()}${c.slice(1)}`;
}

export function detailProp(name) {
    return camel(name);
}

// The suite runs against whatever the REGISTRY offers, which lags the working
// tree between releases. A method added since the last publish is not a
// failure, so its tests name the version they need and skip until it lands.
export function needsVersion(min, what) {
    const have = triple(INSTALLED_VERSION);
    const want = triple(min);
    for (let i = 0; i < 3; i++) {
        if (have[i] === want[i]) {
            continue;
        }
        if (have[i] > want[i]) {
            return false;
        }
        return `${what} landed in ${min}, and the registry currently offers ${INSTALLED_VERSION}`;
    }
    return false;
}

function triple(version) {
    const parts = version.split(/[-+]/)[0].split('.');
    return [0, 1, 2].map((i) => Number(parts[i]) || 0);
}

export function clientFor(rung, onRequest = () => {}) {
    const key = keyFor(rung);
    return new VPNDetection({
        baseUrl: STAGING,
        ...(key === '' ? {} : { apiKey: key }),
        fetch: async (...args) => {
            onRequest({ ...requestFacts(args, key), ips: await batchAddresses(args) });
            return fetch(...args);
        },
    });
}

// The addresses a POST carried, read off a CLONE so the request still sends its
// body; undefined for anything else. Addresses are the one part of a body worth
// remembering, and they are not a secret.
async function batchAddresses(args) {
    const input = args[0];
    if (typeof input === 'string' || input.method !== 'POST') {
        return undefined;
    }
    return JSON.parse(await input.clone().text()).ips;
}

/**
 * What a test is allowed to remember about a request it made.
 *
 * Only derived facts leave here. An assertion that fails prints its operands,
 * so holding on to the Request itself is how a key ends up in a public CI log:
 * whether the key was carried is a boolean, and the caller never sees the key.
 */
export function requestFacts(args, key) {
    const input = args[0];
    const url = typeof input === 'string' ? input : (input.url ?? String(input));
    const headers = input?.headers ?? new Headers(args[1]?.headers ?? {});
    const carriedKey = key !== ''
        && (url.includes(key) || [...headers.values()].some((v) => v.includes(key)));
    const parsed = new URL(url);
    return { origin: parsed.origin, path: parsed.pathname, carriedKey: carriedKey };
}

// One lookup per tier for the whole file. The client caches, so a second reader
// of the same tier costs no request at all.
const answers = new Map();

export function answerFor(rung) {
    let pending = answers.get(rung.tier);
    if (pending === undefined) {
        pending = lookupOnce(rung);
        answers.set(rung.tier, pending);
    }
    return pending;
}

async function lookupOnce(rung) {
    const facts = [];
    const client = clientFor(rung, (fact) => facts.push(fact));
    let result;
    let capped = false;
    let spent = false;
    try {
        result = await client.lookup(PROBE);
    } catch (err) {
        // A key past its organization's quota (staging's free key may be) is a 429 without Retry-After, raised
        // as quota_exceeded with no answer until the quota resets: a state of the plan, so there is nothing to
        // read. Any other failure is one.
        if (rung.secret !== null && isSpent(err)) {
            spent = true;
        } else if (isCapped(err)) {
            result = err.result;
            capped = true;
        } else {
            throw err;
        }
    }
    return {
        rung: rung,
        result: result,
        capped: capped,
        spent: spent,
        carriedKey: facts.some((fact) => fact.carriedKey),
    };
}

/** Whether an error is a spent quota's: `quota_exceeded`, status 429, never retried, with no answer. */
export function isSpent(err) {
    return err instanceof Error && err.kind === 'quota_exceeded' && err.status === 429
        && err.retryable === false && err.result === undefined;
}

/** Whether an error is a capped answer's: `quota_exceeded`, status 200, with the answer as `result`. */
export function isCapped(err) {
    return err instanceof Error && err.kind === 'quota_exceeded' && err.status === 200
        && err.retryable === false && err.result?.capReached === true && err.result.raw.cap_reached === true;
}

export function assertServedByTier(fixture) {
    if (fixture.rung.secret !== null) {
        // Without this the tier is indistinguishable from an unauthenticated
        // one, and every comparison the ladder makes against it is vacuous.
        assert.ok(fixture.carriedKey, 'the key never reached the wire');
    }
    if (fixture.spent) {
        return;
    }
    assert.equal(fixture.result.ip, PROBE);
    assert.equal(fixture.result.isBogon, false, 'a served answer is not a local one');
    assertShape(fixture.result);
}

// Holds on every plan: presence is the plan, the value is the answer.
export function assertShape(r) {
    assert.equal(typeof r.ip, 'string');
    if (!RAISES_CAPPED) {
        assert.equal(typeof r.isVpn, 'boolean', 'isVpn is a boolean on every answer');
    }
    if (READS_ABSENT_IS_VPN) {
        assertIsVpn(r);
    }

    for (const name of Object.keys(MEMBERS)) {
        const flag = flagProp(name);
        if (flag in r) {
            assert.equal(typeof r[flag], 'boolean', `${flag} is present, so it must be a real boolean`);
        }
        if (!(detailProp(name) in r)) {
            continue;
        }
        // A detail object without its flag would leave a caller reading the
        // object to find out whether the address is flagged at all.
        assert.ok(flag in r, `${name} is served without ${flag}`);
        assertDetail(r, name, MEMBERS[name]);
    }
    if (READS_NETWORK_MEMBERS) {
        assertWeb(r);
    }
    if (READS_ABSENT_AS_TYPE && r.asn !== undefined) {
        assertAsType(r);
    }
}

// `is_vpn` is on every answer; one that said `cap_reached` true would lack it. From 6.0.0 `isVpn` reads as
// served, `undefined` where the API sent none; before it, `false`.
function assertIsVpn(r) {
    const sent = r.raw.is_vpn;
    if (r.raw.cap_reached === true) {
        assert.equal(sent, undefined, 'a capped key is served no is_vpn');
    } else {
        assert.equal(typeof sent, 'boolean', 'is_vpn is served unless cap_reached is true');
    }
    assert.equal(r.isVpn, RAISES_CAPPED ? sent : sent ?? false, 'isVpn reads as served');
}

// The AS's type is a paid plan's, so an answer may or may not carry it. From 6.0.0 it reads as served,
// `undefined` where the API sent none; from 5.23.0, ''.
function assertAsType(r) {
    const sent = r.raw.asn.type;
    assert.ok(sent === undefined || typeof sent === 'string', 'asn.type is a string when the API sends it');
    assert.equal(r.asn.type, RAISES_CAPPED ? sent : sent ?? '', 'asn.type reads as served');
}

// A row per port that answered, and an empty list when no web server did.
function assertWeb(r) {
    if ('isWeb' in r) {
        assert.equal(typeof r.isWeb, 'boolean', 'isWeb is present, so it must be a real boolean');
    }
    if (!('web' in r)) {
        return;
    }
    assert.ok('isWeb' in r, 'web is served without isWeb');
    assert.ok(Array.isArray(r.web), 'web must be a list when present');
    assert.equal(r.web.length > 0, r.isWeb, 'web has a row exactly when isWeb is true');
    for (const row of r.web) {
        assert.deepEqual(Object.keys(row).sort(), [...WEB_KEYS].sort(), 'a web row carries exactly its documented keys');
    }
}

function assertDetail(r, name, spec) {
    const detail = r[detailProp(name)];
    assert.equal(typeof detail, 'object', `${name} must be an object when present`);
    const keys = Object.keys(detail);
    if (keys.length === 0) {
        assert.equal(r[flagProp(name)], false, `${name} is empty, so ${flagProp(name)} must be false`);
        return;
    }
    for (const key of spec.required) {
        assert.ok(key in detail, `${name} is populated but carries no ${key}`);
    }
    for (const key of keys) {
        const known = spec.required.includes(key) || spec.optional.includes(key);
        assert.ok(known, `${name}.${key} is not a documented key of this detail object`);
    }
}
