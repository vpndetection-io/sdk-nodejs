// Asserts the shared conformance corpus that every VPNDetection SDK asserts.
//
// The corpus is generated into testdata/ and is identical across languages, so
// a behavior that drifts here fails here rather than surfacing as two client
// libraries quietly disagreeing about the same address.
//
// Runs against dist/, which is what actually ships.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { test } from 'node:test';

import {
    DATABASE_FORMATS, LICENSE_TYPES, STANDINGS, VPNDetection, VPNDetectionError, isBogon,
} from '../dist/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

// A fetch stand-in that answers from a table and counts what it was asked for,
// so "never touched the network" is asserted rather than assumed.
function stubFetch(routes) {
    const calls = [];
    const fn = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url;
        calls.push(url);
        if (new URL(url).pathname === '/batch') {
            return batchResponse(routes, await bodyOf(input, init));
        }
        const ip = decodeURIComponent(new URL(url).pathname.slice(1));
        const r = routes[ip];
        if (r === undefined) {
            return new Response(JSON.stringify({ error: 'not a valid IP address' }), {
                status: 400, headers: { 'content-type': 'application/json' },
            });
        }
        return new Response(JSON.stringify(r.body), {
            status: r.status ?? 200,
            headers: { 'content-type': 'application/json', ...(r.headers ?? {}) },
        });
    };
    return { fetch: fn, calls: calls };
}

// The request body, whichever way the client handed it to fetch: as a Request
// object, or as an init alongside a URL string.
async function bodyOf(input, init) {
    if (typeof input !== 'string' && typeof input.text === 'function') {
        return input.text();
    }
    return typeof init?.body === 'string' ? init.body : '';
}

// A POST /batch is answered the way the API answers one: every address the
// table knows is a result if its route is a 200 and an entry error otherwise,
// and an unknown address is the 400 the API gives a string that is not one.
function batchResponse(routes, body) {
    const results = {};
    const errors = {};
    for (const ip of JSON.parse(body || '{}').ips ?? []) {
        const r = routes[ip];
        if (r === undefined) {
            errors[ip] = { status: 400, error: 'not a valid IP address' };
        } else if ((r.status ?? 200) === 200) {
            results[ip] = r.body;
        } else {
            errors[ip] = { status: r.status, error: r.body.error };
        }
    }
    return new Response(JSON.stringify({ results: results, errors: errors }), {
        status: 200, headers: { 'content-type': 'application/json' },
    });
}

test('isBogon matches the canonical ranges', () => {
    for (const c of data.isBogon) {
        assert.equal(isBogon(c.ip), c.expect, `${c.ip} (${c.why})`);
    }
});

// A server listening on :: sees every IPv4 visitor as ::ffff:a.b.c.d, which read
// whole is inside ::ffff:0:0/96: through 5.3.1 each was answered as a bogon with
// no request made, so a middleware there flagged no IPv4 visitor at all.
test('an IPv4-mapped address is judged, sent and cached as the IPv4 address it carries', async () => {
    for (const c of data.ipv4Mapped) {
        assert.equal(isBogon(c.ip), c.expect, `${c.ip} (${c.why})`);
        const routes = { [c.carries]: { body: { ip: c.carries, is_vpn: true } } };

        const stub = stubFetch(routes);
        const client = new VPNDetection({ fetch: stub.fetch });
        const r = await client.lookup(c.ip);
        assert.equal(r.isBogon, c.expect, c.ip);
        assert.equal(r.ip, c.carries, c.ip);
        await client.lookup(c.carries);
        assert.deepEqual(stub.calls.map((u) => new URL(u).pathname), c.expect ? [] : [`/${c.carries}`], c.ip);

        const sent = [];
        const batchStub = stubFetch(routes);
        const recording = async (input, init) => {
            const url = typeof input === 'string' ? input : input.url;
            if (new URL(url).pathname === '/batch') {
                sent.push(...JSON.parse(await bodyOf(typeof input === 'string' ? input : input.clone(), init)).ips);
            }
            return batchStub.fetch(input, init);
        };
        const uncached = new VPNDetection({ fetch: recording, cache: false });
        const asked = [...new Set([c.ip, c.carries])];
        const batch = await uncached.lookupBatch(asked);
        assert.deepEqual([...batch.keys()], asked, c.ip);
        assert.equal(batch.get(c.ip).ip, c.carries, c.ip);
        assert.deepEqual(sent, c.expect ? [] : [c.carries], c.ip);
    }
});

// Through 5.19.1 a bogon's `raw` was an empty object, so anything forwarding the
// answer as served (a proxy's header) forwarded nothing.
test('a bogon\'s raw is the same answer in the wire\'s names', async () => {
    const stub = stubFetch({});
    const c = new VPNDetection({ fetch: stub.fetch });
    const r = await c.lookup('10.0.0.1');

    assert.equal(r.raw.is_bogon, true);
    assert.equal(r.raw.ip, '10.0.0.1');
    for (const f of data.bogonResponse.flagsFalse) {
        assert.equal(r.raw[f], false, `raw.${f} must be present and false`);
    }
    assert.deepEqual(r.raw.dns_resolver, {});
    assert.equal(r.raw.asn.asn, 0);
    assert.equal(r.raw.location.country, '');
    assert.equal(stub.calls.length, 0);
});

test('a bogon is answered locally in the full max shape', async () => {
    const stub = stubFetch({});
    const c = new VPNDetection({ fetch: stub.fetch });
    const r = await c.lookup('10.0.0.1');

    assert.equal(r.isBogon, true);
    assert.equal(r.ip, '10.0.0.1');
    for (const f of data.bogonResponse.flagsFalse) {
        assert.equal(r[camel(f)], false, `${f} must be present and false`);
    }
    for (const o of data.bogonResponse.emptyObjects) {
        assert.deepEqual(r[camel(o)], {}, `${o} must be present and empty`);
    }
    assert.deepEqual(r.location, data.bogonResponse.location, 'location must carry every key, empty');
    assert.deepEqual(r.asn, data.bogonResponse.asn, 'asn must carry every key, empty');
    assert.deepEqual(r.web, data.bogonResponse.web, 'web must be present and an empty list');
    assert.equal(r.hostname, data.bogonResponse.hostname, 'hostname must be present and empty');
    assert.deepEqual(r.company, data.bogonResponse.company, 'company must carry every key, empty');
    assert.deepEqual(r.abuse, data.bogonResponse.abuse, 'abuse must carry every key, empty');
    assert.equal(stub.calls.length, 0, 'a bogon must not reach the network');
});

// Every member a case's `expect` can name. A key outside this list fails the
// case rather than passing it unread, so a member the corpus adds is asserted
// here before it can pass vacuously.
const DETAIL_KEYS = [
    'vpn', 'hosting', 'resproxy', 'dcproxy', 'mobproxy', 'ispproxy', 'pubproxy', 'carrier', 'satellite', 'ssh', 'smtp', 'web', 'dns_resolver',
    'bittorrent', 'bot', 'location', 'asn', 'company', 'abuse', 'hostname',
];
const EXPECT_KEYS = ['ip', 'isBogon', 'present', 'absent', 'emptyPresent', 'raises', 'heldAbsent', ...DETAIL_KEYS];

const CAPPED_MESSAGE = 'the organization\'s quota is used up; this answer has the basics';

// What a capped answer raises, read against the corpus's `raises` and the exact message: the one SDK's own
// `quota_exceeded`, status 200, never retryable, with the answer as `result`.
function assertCapped(err, expected, label) {
    assert.ok(err instanceof VPNDetectionError, `${label}: wrong error type`);
    assert.equal(err.kind, expected.kind, `${label}: kind`);
    assert.equal(err.retryable, expected.retryable, `${label}: retryable`);
    assert.equal(err.status, expected.status, `${label}: status`);
    assert.equal(err.message, CAPPED_MESSAGE, `${label}: message`);
    assert.equal(err.result?.capReached, true, `${label}: the answer rides on the error`);
    assert.equal(err.result?.raw?.cap_reached, true, `${label}: raw is the answer that was sent`);
}

// The answer a case's lookup gives: the result, or for a case that `raises` the error's `result`.
async function answerOf(c, client) {
    if (c.expect.raises === undefined) {
        return client.lookup(c.body.ip);
    }
    let caught;
    await assert.rejects(() => client.lookup(c.body.ip), (err) => {
        caught = err;
        return true;
    });
    assertCapped(caught, c.expect.raises, c.name);
    return caught.result;
}

test('lookup preserves absent-versus-false across every plan shape', async () => {
    for (const c of data.lookup) {
        assert.deepEqual(Object.keys(c.expect).filter((k) => !EXPECT_KEYS.includes(k)), [], `${c.name}: unread expect keys`);
        const stub = stubFetch({ [c.body.ip]: { status: c.status, body: c.body } });
        const client = new VPNDetection({ fetch: stub.fetch });
        const r = await answerOf(c, client);

        assert.equal(r.ip, c.expect.ip, c.name);
        assert.equal(r.isBogon, c.expect.isBogon, c.name);

        for (const [k, v] of Object.entries(c.expect.present ?? {})) {
            assert.equal(r[camel(k)], v, `${c.name}: ${k} should be ${v}`);
        }
        for (const k of c.expect.absent ?? []) {
            assert.equal(r[camel(k)], undefined, `${c.name}: ${k} must be ABSENT, not false`);
            assert.equal(k in r.raw, false, `${c.name}: ${k} is among the members the wire left out`);
        }
        for (const k of c.expect.emptyPresent ?? []) {
            assert.deepEqual(r[camel(k)], {}, `${c.name}: ${k} must be present and empty`);
        }
        for (const obj of DETAIL_KEYS) {
            if (c.expect[obj] !== undefined) {
                assert.deepEqual(r[camel(obj)], c.expect[obj], `${c.name}: ${obj}`);
                assert.deepEqual(r.raw[obj], c.expect[obj], `${c.name}: raw ${obj} is what was sent`);
            }
        }
    }
});

// Every answer carrying `cap_reached: true` raises and no other does, so a case that does not say so
// cannot pass vacuously, and the raising ones are the capped bodies.
test('a capped answer raises quota_exceeded with its answer as result, and nothing else does', async () => {
    const capped = data.lookup.filter((c) => c.body.cap_reached === true);
    assert.deepEqual(capped.map((c) => c.name).sort(), ['cap-reached-answer', 'free-key-basics']);
    for (const c of data.lookup) {
        assert.equal(c.expect.raises !== undefined, c.body.cap_reached === true, `${c.name}: raises only when capped`);
    }
    for (const c of capped) {
        // Never retried: one request at the default of two retries, and the same through myIp.
        const stub = stubFetch({ [c.body.ip]: { body: c.body } });
        const client = new VPNDetection({ fetch: stub.fetch, retries: 3, cache: false });
        await assert.rejects(() => client.lookup(c.body.ip), (err) => {
            assertCapped(err, c.expect.raises, c.name);
            assert.equal(err.result.ip, c.body.ip, c.name);
            return true;
        });
        assert.equal(stub.calls.length, 1, `${c.name}: sent once, not retried`);

        const mine = new VPNDetection({
            retries: 3, apiKey: 'key',
            fetch: async () => Response.json(c.body),
        });
        await assert.rejects(() => mine.myIp(), (err) => {
            assertCapped(err, c.expect.raises, `${c.name} myIp`);
            return true;
        });
    }
});

// `heldAbsent` names the members a basics answer leaves out: the language's absence, never `false` or `''`.
test('a basics answer reads is_vpn and asn.type as absent, never false or an empty string', async () => {
    const held = data.lookup.filter((c) => c.expect.heldAbsent !== undefined);
    assert.deepEqual(held.map((c) => c.name).sort(), ['cap-reached-answer', 'free-key-basics']);
    for (const c of held) {
        const stub = stubFetch({ [c.body.ip]: { body: c.body } });
        const client = new VPNDetection({ fetch: stub.fetch });
        const r = await answerOf(c, client);
        for (const path of c.expect.heldAbsent) {
            const [first, second] = path.split('.');
            const read = second === undefined ? r[camel(first)] : r[camel(first)]?.[second];
            assert.equal(read, undefined, `${c.name}: ${path} must read absent`);
            assert.equal(second === undefined ? camel(first) in r : second in r[camel(first)], false, `${c.name}: ${path}`);
        }
    }
});

test('a 429 is classified by Retry-After, not by its status', async () => {
    for (const c of data.errors) {
        const stub = stubFetch({
            '1.1.1.1': { status: c.status, body: c.body, headers: c.headers },
        });
        // No retries, so a retryable error still surfaces rather than looping.
        const client = new VPNDetection({ fetch: stub.fetch, retries: 0 });
        await assert.rejects(
            () => client.lookup('1.1.1.1'),
            (err) => {
                assert.ok(err instanceof VPNDetectionError, `${c.name}: wrong error type`);
                assert.equal(err.kind, c.expect.kind, c.name);
                assert.equal(err.retryable, c.expect.retryable, `${c.name}: retryable`);
                if (c.expect.message !== undefined) {
                    assert.equal(err.message, c.expect.message, `${c.name}: message`);
                }
                if (c.expect.retryAfterSeconds !== undefined) {
                    assert.equal(err.retryAfterSeconds, c.expect.retryAfterSeconds, c.name);
                }
                return true;
            },
        );
    }
});

test('batch dedupes, short-circuits bogons and keys by address', async () => {
    const c = data.batch.find((b) => b.name === 'dedup-bogon-and-order-free-keying');
    const stub = stubFetch({
        '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } },
        '8.8.8.8': { body: { ip: '8.8.8.8', is_vpn: false } },
    });
    const client = new VPNDetection({ fetch: stub.fetch });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    assert.equal(stub.calls.length, c.expect.httpRequests);
    for (const k of c.expect.bogonKeys) {
        assert.equal(got.get(k).isBogon, true, `${k} should be a local answer`);
    }
});

test('one bad address does not lose the rest of the batch', async () => {
    const c = data.batch.find((b) => b.name === 'partial-failure-does-not-fail-the-batch');
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const client = new VPNDetection({ fetch: stub.fetch, retries: 0 });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    for (const k of c.expect.errorKeys) {
        assert.ok(got.get(k) instanceof VPNDetectionError, `${k} should carry its error`);
        assert.equal(got.get(k).kind, c.expect.errorKinds[k], `${k} should be ${c.expect.errorKinds[k]}`);
    }
    assert.equal(got.get('1.1.1.1').isVpn, false, 'the good address still answered');
});

// An entry answered with `cap_reached` true is that entry's error, as a failing address's value is its error,
// carrying the entry's answer as `result`; the others are answered and the batch itself returns.
test('a capped entry is that entry\'s error and the batch returns', async () => {
    const c = data.batch.find((b) => b.name === 'a-capped-entry-is-that-entrys-error');
    const stub = stubFetch(Object.fromEntries(Object.entries(c.served).map(([ip, body]) => [ip, { body: body }])));
    const client = new VPNDetection({ fetch: stub.fetch });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    assert.equal(stub.calls.length, c.expect.httpRequests, 'one batch request, nothing retried');
    for (const ip of c.expect.keys) {
        const entry = got.get(ip);
        if (!c.expect.errorKeys.includes(ip)) {
            assert.ok(!(entry instanceof VPNDetectionError), `${ip} is answered`);
            assert.equal(entry.ip, ip);
            continue;
        }
        assert.ok(entry instanceof VPNDetectionError, `${ip} should carry its error`);
        assert.equal(entry.kind, c.expect.errorKinds[ip], `${ip}: kind`);
        assert.equal(entry.retryable, c.expect.errorRetryable[ip], `${ip}: retryable`);
        assert.equal(entry.status, c.expect.errorStatus[ip], `${ip}: status`);
        assert.equal(entry.message, CAPPED_MESSAGE, `${ip}: message`);
        assert.equal(entry.result?.ip, c.expect.errorResultIp[ip], `${ip}: the entry's answer is its result`);
        assert.equal(entry.result.capReached, true, ip);
    }
});

// The cache holds the capped answer for a minute at most, and every hit raises again, a batch's too.
test('a capped answer raises again from the cache', async () => {
    const c = data.batch.find((b) => b.name === 'a-capped-answer-raises-again-from-cache');
    const [ip] = c.input;
    const stub = stubFetch({ [ip]: { body: c.served[ip] } });
    const client = new VPNDetection({ fetch: stub.fetch });

    for (let i = 0; i < c.repeat; i++) {
        await assert.rejects(() => client.lookup(ip), (err) => {
            assert.equal(err.kind, c.expect.errorKinds[ip], `call ${i + 1}`);
            assert.equal(err.result?.ip, ip, `call ${i + 1}: the cached answer is the result`);
            return true;
        });
    }
    const got = await client.lookupBatch(c.input);
    assert.equal(got.get(ip).kind, c.expect.errorKinds[ip], 'a batch entry from the cache raises too');
    assert.equal(got.get(ip).result?.ip, ip);
    assert.equal(stub.calls.length, c.expect.httpRequests, 'the cache answered every repeat');

    const left = client.cache.getRemainingTTL(ip);
    assert.ok(left <= c.expect.maxTtlSeconds * 1000 && left > 0, `held ${left} ms`);
    assert.ok(c.expect.everyCallRaises);
});

test('a cache hit issues no second request', async () => {
    const c = data.batch.find((b) => b.name === 'cache-hit-issues-no-second-request');
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const client = new VPNDetection({ fetch: stub.fetch });

    for (let i = 0; i < c.repeat; i++) {
        await client.lookupBatch(c.input);
    }
    assert.equal(stub.calls.length, c.expect.httpRequests);
});

// One POST /batch per chunk of 1000, and no cap on what a caller passes.
test('a large batch is sent in chunks of a thousand, whatever its size', async (t) => {
    for (const name of ['chunks-of-one-thousand', 'uncapped-input-is-chunked']) {
        await t.test(name, async () => {
            const c = data.batch.find((b) => b.name === name);
            const posts = [];
            const fetchFn = async (input) => {
                const sent = JSON.parse(await input.text()).ips;
                posts.push({ method: input.method, path: new URL(input.url).pathname, ips: sent });
                const results = Object.fromEntries(sent.map((ip) => [ip, { ip: ip, is_vpn: false }]));
                return new Response(JSON.stringify({ results: results, errors: {} }), {
                    status: 200, headers: { 'content-type': 'application/json' },
                });
            };
            const client = new VPNDetection({ fetch: fetchFn, cache: false });
            const got = await client.lookupBatch(c.input);

            assert.equal(posts.length, c.expect.httpRequests, 'one request per chunk');
            for (const post of posts) {
                assert.equal(`${post.method} ${post.path}`, 'POST /batch');
                assert.ok(post.ips.length <= 1000, `a chunk carried ${post.ips.length} addresses`);
            }
            const sent = posts.flatMap((p) => p.ips);
            assert.deepEqual(sent.sort(), [...c.input].sort(), 'each address sent once');
            assert.equal(got.size, c.expect.keyCount);
            for (const ip of c.input) {
                assert.equal(got.get(ip).ip, ip, `${ip} should be answered for itself`);
            }
        });
    }
});

// A per-entry failure carries no headers, so its 429 can only be a spent
// quota, and a 500 is the server's; neither is retried per entry, because
// retries belong to the call and the call succeeded.
test('an entry error is classified by its status', async () => {
    const c = data.batch.find((b) => b.name === 'an-entry-error-is-classified-by-its-status');
    const stub = stubFetch({
        '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } },
        '8.8.8.8': { status: 429, body: { error: 'overage cap reached; raise or remove it in Billing' } },
        '9.9.9.9': { status: 500, body: { error: 'lookup failed' } },
    });
    const client = new VPNDetection({ fetch: stub.fetch, retries: 3 });
    const got = await client.lookupBatch(c.input);

    assert.deepEqual([...got.keys()], c.expect.keys);
    for (const [ip, kind] of Object.entries(c.expect.errorKinds)) {
        assert.ok(got.get(ip) instanceof VPNDetectionError, `${ip} should carry its error`);
        assert.equal(got.get(ip).kind, kind, `${ip} should be ${kind}`);
    }
    assert.equal(stub.calls.length, c.expect.httpRequests);
});

test('two clients never share a cached answer', async () => {
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const a = new VPNDetection({ fetch: stub.fetch, apiKey: 'key-a' });
    const b = new VPNDetection({ fetch: stub.fetch, apiKey: 'key-b' });

    await a.lookup('1.1.1.1');
    await b.lookup('1.1.1.1');
    // Two keys can be on different plans and so entitled to different fields;
    // a shared cache would serve one of them the other's shape.
    assert.equal(stub.calls.length, 2);
});

test('caching can be turned off', async () => {
    const stub = stubFetch({ '1.1.1.1': { body: { ip: '1.1.1.1', is_vpn: false } } });
    const client = new VPNDetection({ fetch: stub.fetch, cache: false });
    await client.lookup('1.1.1.1');
    await client.lookup('1.1.1.1');
    assert.equal(stub.calls.length, 2);
});

// The runtime vocabularies are hand-written, and the generated union only stops
// a WRONG value - a subset type-checks perfectly happily, so a format added to
// the spec would leave these silently short. Read back from the generated types,
// which come from the pinned spec, so widening the spec fails here.
//
// Text rather than a YAML parse on purpose: the generated file is committed and
// regenerated by `pnpm run build`, so it is as authoritative as the spec and
// costs no dependency to read.
const GENERATED = readFileSync(new URL('../src/generated/types.gen.ts', import.meta.url), 'utf8');

function unionMembers(pattern) {
    const line = GENERATED.match(pattern);
    assert.ok(line, `types.gen.ts no longer matches ${pattern}`);
    return [...line[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
}

test('the closed vocabularies match the pinned spec exactly', () => {
    assert.deepEqual(
        [...DATABASE_FORMATS].sort(),
        unionMembers(/export type DatabaseFormat = ([^;]+);/),
    );
    assert.deepEqual(
        [...STANDINGS].sort(),
        unionMembers(/export type Standing = ([^;]+);/),
    );
    // `license_type` is deliberately INLINE in the spec (naming a nullable enum
    // makes openapi-python-client emit three unioned copies), so it is read off
    // the property rather than a named type. `null` is not a license type.
    assert.deepEqual(
        [...LICENSE_TYPES].sort(),
        unionMembers(/\n    license_type: ([^;]+);/),
    );
});

// A format the API does not publish must not cost a round trip: the generated
// union guards a TypeScript caller and nobody else.
test('an unpublished format is rejected without touching the network', async () => {
    const client = new VPNDetection({
        apiKey: 'k',
        fetch: async () => {
            throw new Error('the network must not be reached for an invalid format');
        },
    });
    for (const method of ['checksums', 'downloadUrl']) {
        await assert.rejects(
            () => client.database[method]('cdn_ip_v1', 'zip'),
            (err) => {
                assert.equal(err.name, 'VPNDetectionError', method);
                assert.equal(err.kind, 'bad_request', method);
                assert.equal(err.retryable, false, method);
                assert.match(err.message, /csvgz/, `${method} must name what is allowed`);
                return true;
            },
        );
    }
});

// list and downloads unwrap their envelope, so the answer is wrapped back under
// its wire name for the corpus's paths, which are wire names throughout: the
// entitlement and database answers are the wire objects.
const VOCABULARY_CALLS = {
    // A lookup's path is the address it names, the case's `target`.
    lookup: [null, (c, target) => c.lookup(target)],
    myEntitlement: ['/api/v1/entitlement', (c) => c.myEntitlement()],
    listDatabases: ['/api/v1/database/list', async (c) => ({ databases: await c.database.list() })],
    listDownloads: ['/api/v1/database/downloads', async (c) => ({ downloads: await c.database.downloads() })],
};

test('a closed vocabulary hands back a value it was not built with', async () => {
    const cases = data.vocabulary.cases;
    assert.ok(cases.length >= 6);
    for (const c of cases) {
        const [path, call] = VOCABULARY_CALLS[c.call];
        const client = new VPNDetection({
            apiKey: 'k',
            retries: 0,
            fetch: async (input) => {
                const url = typeof input === 'string' ? input : input.url;
                assert.equal(decodeURIComponent(new URL(url).pathname), path ?? `/${c.target}`, c.name);
                return new Response(JSON.stringify(c.answer), { headers: { 'content-type': 'application/json' } });
            },
        });
        const answer = await call(client, c.target);
        for (const [member, value] of Object.entries(c.expect)) {
            const got = member.split('.').reduce((v, step) => v[step], answer);
            assert.deepEqual(got, value, `${c.name}: ${member}`);
        }
    }
});

// The address is a path of its own on the API, so through 6.3.0 `lookup('myip')` answered for the
// caller's own address.
test('lookup refuses text that is no IP address, with nothing sent', async () => {
    const want = data.notAddresses.expect;
    const stub = stubFetch({});
    const c = new VPNDetection({ fetch: stub.fetch });
    for (const text of data.notAddresses.texts) {
        const err = await c.lookup(text).then(() => undefined, (e) => e);
        assert.ok(err instanceof VPNDetectionError, `${JSON.stringify(text)} was answered`);
        assert.deepEqual([err.kind, err.retryable, err.status], [want.kind, want.retryable, undefined], text);
        // The whole message, so none of the caller's text is in it.
        assert.equal(err.message, want.message, JSON.stringify(text));
    }
    assert.equal(stub.calls.length, want.requests);
});

// A batch has no address in its path, so such an entry is sent and comes back with the API's error.
test('a batch still sends an entry that is no address, and keys its error under it', async () => {
    const stub = stubFetch({});
    const out = await new VPNDetection({ fetch: stub.fetch }).lookupBatch(['myip', 'example.com']);
    assert.deepEqual([...out.keys()], ['myip', 'example.com']);
    assert.deepEqual([...out.values()].map((e) => [e.kind, e.status]), [['bad_request', 400], ['bad_request', 400]]);
    assert.equal(stub.calls.length, 1);
});

test('a zoned public address is still sent as passed', async () => {
    const zoned = '2606:4700:4700::1111%eth0';
    const stub = stubFetch({ [zoned]: { body: { ip: zoned } } });
    assert.equal((await new VPNDetection({ fetch: stub.fetch }).lookup(zoned)).ip, zoned);
    assert.equal(stub.calls.length, 1);
});

// A local origin answering every request alike, so each answer below is a real response.
async function origin(t, status, headers, body) {
    const o = { sent: 0, baseUrl: '' };
    const server = createServer((req, res) => {
        o.sent++;
        res.writeHead(status, headers).end(body);
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    t.after(() => {
        server.close();
        server.closeAllConnections();
    });
    o.baseUrl = `http://127.0.0.1:${server.address().port}`;
    return o;
}

// `wait` and `backoff` are retried, each after the client's own second of backoff, and `quota` is not.
test('each Retry-After value of the corpus is waited, backed off or read as a spent quota', async (t) => {
    const { status, body, cases } = data.retryAfter;
    await Promise.all(cases.map(async ({ value, expect }) => {
        const o = await origin(t, status, { 'retry-after': value }, JSON.stringify(body));
        const client = new VPNDetection({ baseUrl: o.baseUrl, retries: 1, cache: false });
        const started = Date.now();
        const err = await client.lookup('8.8.8.8').then(() => undefined, (e) => e);
        const took = Date.now() - started;
        const want = expect === 'quota' ? ['quota_exceeded', 1] : ['rate_limited', 2];
        assert.deepEqual([err?.kind, o.sent], want, `retryAfter/${value}: want ${expect}`);
        assert.ok(took < 10_000, `retryAfter/${value}: took ${took} ms`);
    }));
});

test('each unreadable 200 of the corpus is a retryable server_error, and each control is an answer', async (t) => {
    const { status, expect, controls, cases } = data.unreadable;
    const answer = async (text) => {
        const o = await origin(t, status, { 'content-type': 'application/json' }, text);
        const client = new VPNDetection({ baseUrl: o.baseUrl, retries: 0, cache: false });
        return client.lookup('8.8.8.8').then((result) => ({ result: result }), (error) => ({ error: error }));
    };
    for (const c of controls) {
        const { result, error } = await answer(c.text);
        assert.equal(result?.ip, '8.8.8.8', `unreadable/${c.name}: ${error}`);
    }
    const wrong = [];
    for (const c of cases) {
        const { error } = await answer(c.text);
        if (error?.kind !== expect.kind || error.retryable !== expect.retryable || error.status !== status) {
            wrong.push(`unreadable/${c.name}: ${error === undefined ? 'answered' : error.kind}, want ${expect.kind}`);
        }
    }
    assert.deepEqual(wrong, []);
});
