// The Node-specific API surface, as distinct from the shared conformance
// corpus in conformance.test.mjs.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { test } from 'node:test';
import { inspect } from 'node:util';

import { VPNDetection, VPNDetectionError, isBogon } from '../dist/index.js';
import { createCore } from '../dist/middleware/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

// Answers slowly enough that concurrent calls overlap, and records the peak
// number in flight. Asserting the PEAK is the only way to tell a real limit
// from an option that was accepted and ignored. A batch arrives as one POST per
// chunk, so it is answered from the addresses in the body.
function concurrencyTrackingFetch(delayMs = 20) {
    const state = { inFlight: 0, peak: 0, calls: 0 };
    const fn = async (input, init) => {
        const body = typeof input === 'string' ? (init?.body ?? '') : await input.text();
        state.calls++;
        state.inFlight++;
        state.peak = Math.max(state.peak, state.inFlight);
        await new Promise((r) => setTimeout(r, delayMs));
        state.inFlight--;
        const results = {};
        for (const ip of JSON.parse(body || '{}').ips ?? []) {
            results[ip] = { ip: ip, is_vpn: false };
        }
        return new Response(JSON.stringify({ results: results, errors: {} }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    return { fetch: fn, state: state };
}

// Enough addresses for seven chunks of the batch endpoint's 1000, so a
// concurrency bound has something to bound: one request per chunk, and only the
// chunks overlap.
const addrs = Array.from(
    { length: 6001 },
    (_, i) => `9.${1 + Math.floor(i / 65536)}.${Math.floor(i / 256) % 256}.${i % 256}`,
);

test('isBogon is on the client and agrees with the standalone export', () => {
    const client = new VPNDetection();
    for (const c of data.isBogon) {
        assert.equal(client.isBogon(c.ip), c.expect, `${c.ip} (${c.why})`);
        assert.equal(client.isBogon(c.ip), isBogon(c.ip), `${c.ip}: client and export disagree`);
    }
});

// Through 6.2.1 a non-string address threw a bare TypeError, and a batch given one string looked up each
// of its characters.
test('an address that is not a string is refused before any request', async () => {
    const calls = [];
    const client = new VPNDetection({
        fetch: async (input) => {
            calls.push(typeof input === 'string' ? input : input.url);
            return Response.json({ results: {}, errors: {} });
        },
    });
    for (const ip of [null, undefined, 5, {}, ['8.8.8.8']]) {
        assert.equal(client.isBogon(ip), false, String(ip));
        assert.equal(isBogon(ip), false, String(ip));
        await assert.rejects(client.lookup(ip), { kind: 'bad_request', message: 'ip must be a string' });
    }
    const refused = { kind: 'bad_request', message: 'ips must be an array of address strings' };
    for (const ips of ['8.8.8.8', null, undefined, 5, {}, ['8.8.8.8', 5], [null]]) {
        await assert.rejects(client.lookupBatch(ips), refused, String(ips));
    }
    assert.deepEqual(calls, []);
    // Any other iterable of strings is taken.
    const batch = await client.lookupBatch(new Set(['10.0.0.1']));
    assert.deepEqual([...batch.keys()], ['10.0.0.1']);
});

// Through 6.3.0 each was read as decimal and answered as a private address, where other systems read a
// leading zero as octal or refuse it.
test('an octet with a leading zero is no address', async () => {
    let sent = 0;
    const client = new VPNDetection({
        fetch: async () => {
            sent++;
            return new Response('{}', { status: 500 });
        },
    });
    for (const ip of ['010.0.0.1', '10.0.0.01', '127.0.0.001', '8.8.8.08', '00.0.0.0', '::ffff:010.0.0.1']) {
        assert.equal(isBogon(ip), false, ip);
        await assert.rejects(client.lookup(ip), { kind: 'bad_request', message: 'not a valid IP address' }, ip);
    }
    assert.equal(sent, 0);
    for (const ip of ['10.0.0.1', '0.0.0.0', '10.100.200.205', '::ffff:10.0.0.1']) {
        assert.equal(isBogon(ip), true, ip);
    }
});

// A lone surrogate has no percent-encoding, so through 6.2.2 a lookup failed as a network error after two
// retries with nothing sent, and a batch sent one on.
test('an address holding a lone surrogate is refused before any request', async () => {
    const sent = [];
    const client = new VPNDetection({
        cache: false,
        fetch: async (input) => {
            sent.push(input.method === 'POST' ? (await input.json()).ips : new URL(input.url).pathname);
            return new Response(JSON.stringify({ error: 'not a valid IP address' }), {
                status: 400, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const refused = { kind: 'bad_request', message: 'ip must be well-formed Unicode, with no lone surrogate' };
    for (const lone of [0xd800, 0xdfff]) {
        const bad = String.fromCharCode(lone);
        for (const ip of [`8.8.8.8${bad}`, `2606:4700:4700::1111%${bad}`, `fe80::1%${bad}`]) {
            await assert.rejects(client.lookup(ip), refused);
            // In a batch it is that entry's error alone: the others are answered.
            const out = await client.lookupBatch(['10.0.0.1', ip]);
            assert.deepEqual([...out.keys()], ['10.0.0.1', ip]);
            assert.equal(out.get('10.0.0.1').isBogon, true);
            const { kind, message } = out.get(ip);
            assert.deepEqual({ kind: kind, message: message }, refused);
        }
    }
    assert.deepEqual(sent, []);
    // A surrogate pair is one character: the API is asked about a zoned address whose zone holds one.
    const paired = `2606:4700:4700::1111%${String.fromCodePoint(0x1f916)}`;
    await assert.rejects(client.lookup(paired), { kind: 'bad_request', status: 400 });
    assert.equal(decodeURIComponent(sent[0]), `/${paired}`);
});

// A peer on a local interface arrives with its zone (`fe80::1%eth0`), which is no part of the address:
// through 6.2.1 each was sent to the API, which refuses it.
test('a zoned bogon is answered with no request, under the text passed', async () => {
    const calls = [];
    const client = new VPNDetection({
        fetch: async (input) => {
            calls.push(typeof input === 'string' ? input : input.url);
            return new Response(JSON.stringify({ error: 'not a valid IP address' }), {
                status: 400, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const zoned = ['fe80::1%eth0', '::1%lo', 'fe80::1%12', '::ffff:10.0.0.1%eth0'];
    for (const ip of zoned) {
        const r = await client.lookup(ip);
        assert.deepEqual([r.isBogon, r.ip, r.raw.ip], [true, ip, ip]);
    }
    const batch = await client.lookupBatch(zoned);
    assert.deepEqual([...batch.keys()], zoned);
    for (const [ip, r] of batch) {
        assert.deepEqual([r.isBogon, r.ip], [true, ip]);
    }
    assert.deepEqual(calls, []);
});

test('batch concurrency is configurable per call', async () => {
    const t = concurrencyTrackingFetch();
    const client = new VPNDetection({ fetch: t.fetch, cache: false });

    await client.lookupBatch(addrs, { concurrency: 3 });

    assert.equal(t.state.calls, 7, 'one request per chunk of 1000');
    assert.ok(t.state.peak <= 3, `peak in flight was ${t.state.peak}, expected at most 3`);
    assert.ok(t.state.peak > 1, 'requests should still overlap');
});

test('a per-call concurrency overrides the client default', async () => {
    const t = concurrencyTrackingFetch();
    // Instance default of 2, raised to 6 for this one batch.
    const client = new VPNDetection({ fetch: t.fetch, cache: false, concurrency: 2 });

    await client.lookupBatch(addrs, { concurrency: 6 });

    assert.ok(t.state.peak > 2, `override ignored: peak was ${t.state.peak}, expected above 2`);
    assert.ok(t.state.peak <= 6, `peak in flight was ${t.state.peak}, expected at most 6`);
});

test('without an override the client concurrency still applies', async () => {
    const t = concurrencyTrackingFetch();
    const client = new VPNDetection({ fetch: t.fetch, cache: false, concurrency: 2 });

    await client.lookupBatch(addrs);

    assert.ok(t.state.peak <= 2, `peak in flight was ${t.state.peak}, expected at most 2`);
});

// p-limit would throw a bare TypeError for these; they are the caller's mistake.
test('a per-call concurrency below 1 is refused before any request', async () => {
    let calls = 0;
    const client = new VPNDetection({
        fetch: async () => {
            calls++;
            throw new Error('the network must not be reached');
        },
    });
    for (const concurrency of [0, -1, 0.5, 1.5, NaN]) {
        const call = () => client.lookupBatch(['45.83.91.1', '10.0.0.1'], { concurrency: concurrency });
        await assert.rejects(call, (err) => {
            assert.ok(err instanceof VPNDetectionError, `${concurrency}: wrong error type`);
            assert.equal(err.kind, 'bad_request', `${concurrency}`);
            assert.equal(err.retryable, false, `${concurrency}`);
            assert.match(err.message, /concurrency/, `${concurrency}`);
            return true;
        });
    }
    assert.equal(calls, 0);
});

// Through 5.10.3 the constructor handed any value to p-limit, which threw its own
// bare TypeError for each of these (measured 2026-11-07).
test('a client concurrency that is not a whole number from 1 is refused where it is set', () => {
    for (const concurrency of [0, -1, 0.5, 1.5, NaN, 'x', '', '2', {}, [2]]) {
        assert.throws(() => new VPNDetection({ concurrency: concurrency }), (err) => {
            assert.ok(err instanceof VPNDetectionError, `${String(concurrency)}: wrong error type`);
            assert.equal(err.kind, 'bad_request', `${String(concurrency)}`);
            assert.match(err.message, /concurrency/, `${String(concurrency)}`);
            return true;
        });
    }
});

test('a null concurrency reads as unset, on the client and per call', async () => {
    const t = concurrencyTrackingFetch();
    const client = new VPNDetection({ fetch: t.fetch, cache: false, concurrency: null });
    await client.lookupBatch(addrs, { concurrency: null });
    // Seven chunks, all in flight under the default of 8.
    assert.equal(t.state.calls, 7);
    assert.equal(t.state.peak, 7);
});

test('retries are configurable per call', async () => {
    let calls = 0;
    const fetchFn = async () => {
        calls++;
        return new Response(JSON.stringify({ error: 'lookup failed' }), {
            status: 500, headers: { 'content-type': 'application/json' },
        });
    };
    const client = new VPNDetection({ fetch: fetchFn, cache: false, retries: 0 });

    await assert.rejects(() => client.lookup('9.9.9.9', { retries: 2 }));
    // 1 initial attempt plus 2 retries, rather than the instance's 0.
    assert.equal(calls, 3);
});

// Two ways a response stalls: nothing arrives, or the headers do and the body
// never finishes. The deadline has to bound the whole call, not just the first.
const STALLS = {
    'no response': () => new Promise(() => {}),
    'a body that never ends': async () => new Response(new ReadableStream({ start() {} }), {
        status: 200, headers: { 'content-type': 'application/json' },
    }),
};

// Answers POST /batch as the API does: a body past 3 MB is refused whole, and text that is no address
// gets its own 400.
const BODY_MAX = 3 * 1024 * 1024;

function limitedBatchFetch() {
    const sizes = [];
    const fetch = async (input) => {
        const body = await input.text();
        sizes.push(Buffer.byteLength(body));
        if (Buffer.byteLength(body) > BODY_MAX) {
            return Response.json({ error: 'request body too large' }, { status: 413 });
        }
        const results = {};
        const errors = {};
        for (const ip of JSON.parse(body).ips) {
            if (isIP(ip)) {
                results[ip] = { ...data.lookup[0].body, ip: ip };
            } else {
                errors[ip] = { status: 400, error: 'not a valid IP address' };
            }
        }
        return Response.json({ results: results, errors: errors });
    };
    return { fetch: fetch, sizes: sizes };
}

const PUBLIC = Array.from({ length: 600 }, (_, i) => `8.8.${i >> 8}.${i & 255}`);

test('over-long lines in a batch cost only their own entries', async () => {
    // Two bytes a character, so a limit counted in characters would not split these.
    const junk = Array.from({ length: 400 }, (_, i) => `${String(i).padStart(4, '0')}${'é'.repeat(4498)}`);
    assert.equal(Buffer.byteLength(junk[0]), 9000);
    const t = limitedBatchFetch();
    const client = new VPNDetection({ apiKey: 'k', fetch: t.fetch, retries: 0 });

    const answers = await client.lookupBatch([...PUBLIC.slice(0, 300), ...junk, ...PUBLIC.slice(300)]);

    assert.equal(answers.size, 1000);
    assert.deepEqual(PUBLIC.filter((ip) => answers.get(ip).ip !== ip), []);
    assert.deepEqual(junk.map((line) => answers.get(line).status), junk.map(() => 400));
    assert.ok(t.sizes.length > 1 && t.sizes.every((size) => size <= BODY_MAX), `sent ${t.sizes}`);
});

test('an entry too long for any request is sent alone and costs only itself', async () => {
    const huge = 'x'.repeat(3_200_000);
    const t = limitedBatchFetch();
    const client = new VPNDetection({ apiKey: 'k', fetch: t.fetch, retries: 0 });

    const answers = await client.lookupBatch([huge, '8.8.8.8']);

    assert.deepEqual([...answers.keys()], [huge, '8.8.8.8']);
    assert.equal(answers.get(huge).status, 413);
    assert.equal(answers.get('8.8.8.8').ip, '8.8.8.8');
    assert.equal(t.sizes.length, 2);
});

// Quotes take two bytes each once serialized, so counting an agent's own length would send too much.
test('a batch counts its user agents and their JSON escaping', async () => {
    const ips = PUBLIC.slice(0, 500);
    const t = limitedBatchFetch();
    const client = new VPNDetection({ apiKey: 'k', fetch: t.fetch, retries: 0 });

    const answers = await client.lookupBatch(ips, {
        userAgents: Object.fromEntries(ips.map((ip) => [ip, '"'.repeat(3500)])),
    });

    assert.deepEqual(ips.filter((ip) => answers.get(ip).ip !== ip), []);
    assert.ok(t.sizes.length > 1 && t.sizes.every((size) => size <= BODY_MAX), `sent ${t.sizes}`);
});

// Every call that takes per-call options, each surfacing its failure as a
// rejection. A batch reports a failed chunk as every address's value instead of
// throwing, so that one rethrows what it was given.
const PER_CALL = {
    'lookup': (c, o) => c.lookup('45.83.91.1', o),
    'myIp': (c, o) => c.myIp(o),
    'myEntitlement': (c, o) => c.myEntitlement(o),
    'lookupBatch': async (c, o) => {
        const answers = [...(await c.lookupBatch(['45.83.91.1', '9.9.9.9'], o)).values()];
        assert.ok(answers.every((a) => a instanceof VPNDetectionError), 'the chunk should fail as a whole');
        throw answers[0];
    },
    'database.downloads': (c, o) => c.database.downloads({ limit: 5, ...o }),
    'oauth.metadata': (c, o) => c.oauth.metadata(o),
    'oauth.deviceAuthorization': (c, o) => c.oauth.deviceAuthorization('your-client-id', o),
    'oauth.exchangeDeviceCode': (c, o) => c.oauth.exchangeDeviceCode('your-client-id', 'mo_dc_x', o),
    'oauth.exchangeRefreshToken': (c, o) => c.oauth.exchangeRefreshToken('your-client-id', 'mo_rt_x', o),
    'oauth.revoke': (c, o) => c.oauth.revoke('your-client-id', 'mo_rt_x', o),
    // Waits nothing, and parks rather than spinning if the poll never ends.
    'oauth.pollDeviceToken': (c, o) => {
        let waits = 0;
        c.oauth.clock = {
            now: () => 0,
            sleep: () => (++waits > 16 ? new Promise(() => {}) : Promise.resolve()),
        };
        const device = {
            device_code: 'mo_dc_x', user_code: 'x', verification_uri: 'x', expires_in: 900, interval: 5,
        };
        return c.oauth.pollDeviceToken('your-client-id', device, o);
    },
};

// Set BELOW the client's, so the only deadline that can fire in time is the
// per-call one, and its message names which one it was.
test('a per-call timeoutMs bounds every call below the client default', async () => {
    for (const [stallName, stall] of Object.entries(STALLS)) {
        for (const [call, invoke] of Object.entries(PER_CALL)) {
            const client = new VPNDetection({ retries: 0, timeoutMs: 10_000, cache: false, fetch: stall });
            const label = `${call}, ${stallName}`;
            const started = Date.now();
            await assert.rejects(() => invoke(client, { timeoutMs: 80 }), (err) => {
                assert.ok(err instanceof VPNDetectionError, `${label}: wrong error type`);
                assert.equal(err.kind, 'network', label);
                assert.equal(err.retryable, true, label);
                assert.match(err.message, /timed out after 80ms/, label);
                return true;
            });
            assert.ok(Date.now() - started < 2000, `${label}: the per-call deadline did not hold`);
        }
    }
});

// Per ATTEMPT, like the client-level one: a retried call gets a fresh budget.
test('a per-call timeoutMs applies to each attempt', async () => {
    let calls = 0;
    const client = new VPNDetection({
        retries: 0,
        timeoutMs: 10_000,
        cache: false,
        fetch: () => {
            calls++;
            return new Promise(() => {});
        },
    });
    await assert.rejects(
        () => client.lookup('45.83.91.1', { retries: 1, timeoutMs: 80 }),
        (err) => err instanceof VPNDetectionError && /timed out after 80ms/.test(err.message),
    );
    assert.equal(calls, 2, 'one attempt plus one retry, each abandoned at its own deadline');
});

// The database responses nest their payload, and a hand-written unwrap shape is
// a claim the compiler cannot check. `checksums` shipped broken in 1.0.x for
// exactly that reason: it read a top-level `sha256` that is not there, and
// returned undefined against a perfectly healthy API.
const DATABASE = {
    base: 'vpn_ip_extended', name: 'n', summary: 's', license_type: null, starts: null, expires: null,
    renews_at: null, notice_due_at: null, in_term: false, standing: 'available', open: false,
    versions: [{ id: 'vpn_ip_extended_v1', version: 1, formats: [{ format: 'mmdb', bytes: null }] }],
};
const DOWNLOAD = {
    dataset_id: 'vpn_ip_extended_v1', format: 'mmdb', outcome: 'ok', sample: false, open: false, bytes: null,
    http_status: null, apikey_id: null, client_ip: null, user_agent: null, created: '2026-09-04T10:00:00Z',
};

test('database responses are unwrapped at the right depth', async () => {
    const routes = {
        '/api/v1/database/checksum': {
            id: 'vpn_ip_extended_v1',
            format: 'mmdb',
            checksums: { md5: 'm', sha1: 's1', sha256: 's256', sha512: 's512' },
        },
        '/api/v1/database/list': { databases: [DATABASE] },
        '/api/v1/database/downloads': { downloads: [DOWNLOAD] },
        '/api/v1/database/metadata': { id: 'vpn_ip_extended_v1', updated: '2026-09-04', entries: 1, schema: {} },
    };
    const fetchFn = async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        return new Response(JSON.stringify(routes[url.pathname]), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    const client = new VPNDetection({ fetch: fetchFn, apiKey: 'k' });

    const sums = await client.database.checksums('vpn_ip_extended_v1', 'mmdb');
    assert.deepEqual(sums, { md5: 'm', sha1: 's1', sha256: 's256', sha512: 's512' });
    assert.equal(sums.sha256, 's256', 'the digest a caller actually wants must not be undefined');

    assert.deepEqual(await client.database.list(), [DATABASE]);
    assert.deepEqual(await client.database.downloads(), [DOWNLOAD]);
    assert.equal((await client.database.metadata('vpn_ip_extended_v1')).id, 'vpn_ip_extended_v1');
});

// The spec documents three credential forms because the API accepts three, and
// the generator will happily apply all of them - putting the key in the query
// string of every request. A query string is the one place a secret must not
// be: access logs, proxy logs and browser history all keep it, and none of
// those are ours. Asserted on what leaves the client, because the request still
// succeeds either way.
test('the key is sent in the Authorization header and nowhere else', async () => {
    let seen = null;
    const fetchFn = async (input, init) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        const headers = new Headers(input?.headers ?? init?.headers ?? {});
        seen = {
            query: url.searchParams.get('apikey'),
            authorization: headers.get('authorization'),
            xApiKey: headers.get('x-api-key'),
        };
        return new Response(JSON.stringify({ databases: [] }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    await new VPNDetection({ fetch: fetchFn, apiKey: 'SECRET' }).database.list();

    assert.equal(seen.authorization, 'Bearer SECRET');
    assert.equal(seen.query, null, 'the key must never reach a URL');
    assert.equal(seen.xApiKey, null, 'one credential form, not three');
});

// Node.js's `Request` takes no URL with a login, so this one stands in for a runtime's that does, as Deno's,
// which sends the login as Basic auth beside the request's own headers: through 6.4.2 every call sent both.
test('a base URL with a login sends the API key alone, and the login only without one', async (t) => {
    const NativeRequest = globalThis.Request;
    t.after(() => {
        globalThis.Request = NativeRequest;
    });
    globalThis.Request = class extends NativeRequest {
        constructor(input, init) {
            const login = typeof input === 'string' ? /^(https?:\/\/)([^/?#]*)@/.exec(input) : null;
            super(login === null ? input : input.replace(login[0], login[1]), init);
            if (login !== null) {
                this.headers.append('authorization', `Basic ${btoa(login[2])}`);
            }
        }
    };
    const sent = [];
    const fetch = async (input) => {
        const path = new URL(input.url).pathname;
        sent.push([path, input.headers.get('authorization')]);
        if (path === '/api/v1/database/download') {
            return new Response(null, { status: 302, headers: { location: 'https://s3.invalid/f' } });
        }
        if (path === '/batch') {
            return Response.json({ results: {}, errors: {} });
        }
        if (path === '/oauth/revoke') {
            return new Response(null);
        }
        return Response.json(path === '/api/v1/database/list' ? { databases: [] } : { ...data.lookup[0].body });
    };
    const paths = ['/8.8.8.8', '/batch', '/api/v1/database/list', '/api/v1/database/download'];
    const basic = (login) => `Basic ${btoa(login)}`;

    for (const [apiKey, login, keyed] of [
        ['SECRET', 'user:pass', 'Bearer SECRET'],
        ['SECRET', 's3cret', 'Bearer SECRET'],
        [undefined, 'user:pass', basic('user:pass')],
    ]) {
        const client = new VPNDetection({ apiKey: apiKey, baseUrl: `https://${login}@api.example.test`, fetch: fetch });
        sent.length = 0;
        await client.lookup('8.8.8.8');
        await client.lookupBatch(['9.9.9.9', '1.1.1.1']);
        await client.database.list();
        await client.database.downloadUrl('bogon_ip_v1', 'mmdb');
        assert.deepEqual(sent, paths.map((path) => [path, keyed]), `${apiKey} ${login}`);
        sent.length = 0;
        await client.oauth.revoke('c', 't');
        assert.deepEqual(sent, [['/oauth/revoke', basic(login)]], `${apiKey} ${login}`);
    }
});

// The API bounds the history at 200 and defaults to 50. An option that is
// accepted and silently dropped passes any test that only reads the result, so
// this asserts the query string that actually left.
test('the downloads limit reaches the wire, and is omitted when not given', async () => {
    const seen = [];
    const fetchFn = async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        seen.push(url.searchParams.get('limit'));
        return new Response(JSON.stringify({ downloads: [] }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    const client = new VPNDetection({ fetch: fetchFn, apiKey: 'k' });

    await client.database.downloads();
    await client.database.downloads({ limit: 200 });

    assert.equal(seen[0], null, 'no limit means no query parameter, so the API default applies');
    assert.equal(seen[1], '200');
});

test('a per-call timeoutMs never reaches the wire', async () => {
    const seen = [];
    const fetchFn = async (input) => {
        seen.push([...new URL(typeof input === 'string' ? input : input.url).searchParams.keys()]);
        return new Response(JSON.stringify({ downloads: [] }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    const client = new VPNDetection({ fetch: fetchFn, apiKey: 'k' });

    await client.database.downloads({ limit: 5, timeoutMs: 5000 });

    assert.deepEqual(seen[0], ['limit']);
});

// A fetch that answers one fixed body and counts calls, for the two endpoints
// that take no argument.
function countingFetch(body) {
    const state = { calls: 0, urls: [] };
    const fn = async (input) => {
        const url = typeof input === 'string' ? input : input.url;
        state.calls++;
        state.urls.push(new URL(url).pathname);
        return new Response(JSON.stringify(body), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    return { fetch: fn, state: state };
}

test('myIp asks the server which address you are', async () => {
    const t = countingFetch({ ip: '203.0.113.9', is_vpn: true });
    const client = new VPNDetection({ fetch: t.fetch });
    const result = await client.myIp();
    assert.equal(result.ip, '203.0.113.9');
    assert.equal(result.isVpn, true);
    assert.equal(t.state.urls[0], '/myip');
});

// The cache is keyed by address, and which address this is IS the question, so
// a second call has to ask again.
test('myIp is not cached', async () => {
    const t = countingFetch({ ip: '203.0.113.9', is_vpn: false });
    const client = new VPNDetection({ fetch: t.fetch });
    await client.myIp();
    await client.myIp();
    await client.myIp();
    assert.equal(t.state.calls, 3);
});

test('myEntitlement reports the plan and the usage', async () => {
    const t = countingFetch({
        org_id: '85bb51e4-2eb6-4a31-8e4d-02ba8b98fe61',
        apikey: { id: '0ab424cc-7619-4dad-b027-afacdc2cedb0', expires: null, allowed_cidrs: [] },
        plan: { key: 'max', name: 'Max', tier: 'max' },
        usage: {
            requests: 580, quota: 5000000, hard_limit: null,
            window_start: '2026-09-04T07:00:00Z', window_end: '2026-10-04T07:00:00Z',
        },
    });
    const client = new VPNDetection({ fetch: t.fetch, apiKey: 'k' });
    const ent = await client.myEntitlement();
    assert.equal(ent.plan.key, 'max');
    assert.equal(ent.plan.name, 'Max');
    assert.equal(ent.usage.requests, 580);
    // An uncapped plan reports null, which is not zero: zero would read as
    // "stop serving immediately".
    assert.equal(ent.usage.hard_limit, null);
    assert.equal(t.state.urls[0], '/api/v1/entitlement');
});

// Usage is the whole point, so a cached answer is a wrong one within seconds.
test('myEntitlement is not cached', async () => {
    const t = countingFetch({
        org_id: 'f32191d0-ef02-450e-a505-eb5814c35cab',
        apikey: { id: '10c2b437-3aa2-4a63-bd17-8e7c8c7f0def', expires: null, allowed_cidrs: [] },
        plan: { key: 'free', name: 'Free', tier: 'free' },
        usage: {
            requests: 1, quota: 2, hard_limit: 2,
            window_start: '2026-09-01T00:00:00Z', window_end: '2026-10-01T00:00:00Z',
        },
    });
    const client = new VPNDetection({ fetch: t.fetch, apiKey: 'k' });
    await client.myEntitlement();
    await client.myEntitlement();
    assert.equal(t.state.calls, 2);
});

// Answers after a delay and counts what it was asked, a batch by the addresses in
// its body, so a request shared or sent twice shows in the count.
function sharingFetch(delayMs, refuse = new Set()) {
    const state = { paths: [], batched: [] };
    const fn = async (input, init) => {
        const request = typeof input === 'string' ? new Request(input, init) : input;
        const path = new URL(request.url).pathname;
        state.paths.push(path);
        await new Promise((r) => setTimeout(r, delayMs));
        if (path === '/batch') {
            const ips = JSON.parse(await request.text()).ips;
            state.batched.push(ips);
            const results = {};
            const errors = {};
            for (const ip of ips) {
                if (refuse.has(ip)) {
                    errors[ip] = { status: 403, error: 'forbidden' };
                } else {
                    results[ip] = { ip: ip, is_vpn: false };
                }
            }
            return Response.json({ results: results, errors: errors });
        }
        const ip = decodeURIComponent(path.slice(1));
        if (refuse.has(ip)) {
            return Response.json({ error: 'forbidden' }, { status: 403 });
        }
        return Response.json({ ip: ip, is_vpn: false });
    };
    return { fetch: fn, state: state };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Long enough that a call started a quarter of it later is still concurrent.
const STAGGER = 400;

test('concurrent misses for one address share one request', async () => {
    const t = sharingFetch(200);
    const client = new VPNDetection({ fetch: t.fetch });

    const answers = await Promise.all(Array.from({ length: 20 }, () => client.lookup('45.83.91.1')));

    assert.deepEqual(t.state.paths, ['/45.83.91.1'], `20 callers sent ${t.state.paths.length} requests`);
    for (const answer of answers) {
        assert.equal(answer.ip, '45.83.91.1');
    }
});

test('a shared failure reaches every waiter and is not cached', async () => {
    const refuse = new Set(['45.83.91.1']);
    const t = sharingFetch(200, refuse);
    const client = new VPNDetection({ fetch: t.fetch, retries: 0 });

    const settled = await Promise.allSettled(Array.from({ length: 5 }, () => client.lookup('45.83.91.1')));

    assert.equal(t.state.paths.length, 1);
    for (const s of settled) {
        assert.equal(s.status, 'rejected');
        assert.equal(s.reason.kind, 'forbidden');
    }
    refuse.clear();
    assert.equal((await client.lookup('45.83.91.1')).ip, '45.83.91.1');
    assert.equal(t.state.paths.length, 2, 'the failure was cached');
});

test('a batch awaits a lookup in flight', async () => {
    const t = sharingFetch(STAGGER);
    const client = new VPNDetection({ fetch: t.fetch });

    const single = client.lookup('45.83.91.1');
    await sleep(STAGGER / 4);
    const batch = await client.lookupBatch(['45.83.91.1', '45.83.91.2']);
    await single;

    assert.equal(batch.get('45.83.91.1').ip, '45.83.91.1');
    assert.equal(batch.get('45.83.91.2').ip, '45.83.91.2');
    assert.deepEqual(t.state.batched, [['45.83.91.2']], 'the batch sent the address in flight again');
    assert.equal(t.state.paths.length, 2);
});

test('a lookup awaits a batch in flight', async () => {
    const t = sharingFetch(STAGGER);
    const client = new VPNDetection({ fetch: t.fetch });

    const batch = client.lookupBatch(['45.83.91.1', '45.83.91.2']);
    await sleep(STAGGER / 4);
    const single = await client.lookup('45.83.91.2');
    await batch;

    assert.equal(single.ip, '45.83.91.2');
    assert.deepEqual(t.state.paths, ['/batch']);
});

test('a lookup takes the failure of the batch it joined', async () => {
    const t = sharingFetch(STAGGER, new Set(['45.83.91.2']));
    const client = new VPNDetection({ fetch: t.fetch });

    const batch = client.lookupBatch(['45.83.91.1', '45.83.91.2']);
    await sleep(STAGGER / 4);
    await assert.rejects(client.lookup('45.83.91.2'), (err) => err.kind === 'forbidden');
    const answers = await batch;

    assert.equal(answers.get('45.83.91.2').kind, 'forbidden');
    assert.deepEqual(t.state.paths, ['/batch']);
});

test('a client without a cache shares nothing', async () => {
    const t = sharingFetch(100);
    const client = new VPNDetection({ fetch: t.fetch, cache: false });

    await Promise.all([
        ...Array.from({ length: 3 }, () => client.lookup('45.83.91.1')),
        client.lookupBatch(['45.83.91.1']),
        client.lookupBatch(['45.83.91.1']),
    ]);

    assert.equal(t.state.paths.length, 5);
});

// Answers every call the way its path expects and records the paths, so a
// doubled slash shows up as a path rather than as whatever a server makes of it.
function pathRecordingFetch() {
    const paths = [];
    const fn = async (input, init) => {
        const request = input instanceof Request ? input : new Request(input, init);
        const path = new URL(request.url).pathname;
        paths.push(path);
        const body = path.endsWith('batch')
            ? { results: { '9.9.9.9': { ip: '9.9.9.9', is_vpn: false } }, errors: {} }
            : path.endsWith('oauth-authorization-server')
                ? { issuer: 'x', authorization_endpoint: 'x', token_endpoint: 'x' }
                : path.endsWith('list') ? { databases: [] } : { ip: '8.8.8.8', is_vpn: false };
        return new Response(JSON.stringify(body), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    return { fetch: fn, paths: paths };
}

// Every path the client appends starts with a slash. One trailing slash on the
// base URL was dropped, but through 5.3.0 a second doubled into every path
// (//8.8.8.8, //batch), which the API answers with a redirect.
test('every trailing slash on the base URL is dropped', async (t) => {
    for (const suffix of ['/', '//', '///']) {
        await t.test(JSON.stringify(suffix), async () => {
            const stub = pathRecordingFetch();
            const client = new VPNDetection({
                baseUrl: `https://api.example.test${suffix}`, apiKey: 'k', fetch: stub.fetch, retries: 0,
            });
            await client.lookup('8.8.8.8');
            await client.lookupBatch(['9.9.9.9']);
            await client.myIp();
            await client.database.list();
            await client.oauth.metadata();
            assert.deepEqual(stub.paths, [
                '/8.8.8.8', '/batch', '/myip', '/api/v1/database/list', '/.well-known/oauth-authorization-server',
            ]);
        });
    }
});

// setTimeout runs 0, a negative, NaN, Infinity and anything past 2^31 - 1 ms as
// 1 ms, so through 5.3.0 each failed every call as a timeout 1 ms in. Refused
// where set instead, per call before a bogon or a cached address can answer.
const IMPOSSIBLE_TIMEOUTS = [0, -1, NaN, Infinity, 2 ** 31, '5000'];

test('a timeout no attempt can meet is refused on the client', () => {
    for (const timeoutMs of IMPOSSIBLE_TIMEOUTS) {
        assert.throws(() => new VPNDetection({ timeoutMs: timeoutMs }),
            (err) => err instanceof VPNDetectionError && err.kind === 'bad_request', String(timeoutMs));
    }
    for (const timeoutMs of [1, 2 ** 31 - 1]) {
        assert.doesNotThrow(() => new VPNDetection({ timeoutMs: timeoutMs }), String(timeoutMs));
    }
});

test('a timeout no attempt can meet is refused per call, before anything answers', async () => {
    const stub = pathRecordingFetch();
    const client = new VPNDetection({ apiKey: 'k', fetch: stub.fetch, retries: 0 });
    await client.lookup('8.8.8.8');
    const asked = stub.paths.length;
    const calls = {
        'a bogon': (o) => client.lookup('10.0.0.1', o),
        'a cached address': (o) => client.lookup('8.8.8.8', o),
        'a batch': (o) => client.lookupBatch(['10.0.0.1', '8.8.8.8'], o),
        'myIp': (o) => client.myIp(o),
        'myEntitlement': (o) => client.myEntitlement(o),
        'downloads': (o) => client.database.downloads(o),
        'metadata': (o) => client.oauth.metadata(o),
        'revoke': (o) => client.oauth.revoke('vpndetection-cli', 'mo_rt_x', o),
        'pollDeviceToken': (o) => client.oauth.pollDeviceToken('vpndetection-cli', {
            device_code: 'mo_dc_x', user_code: 'x', verification_uri: 'x', expires_in: 900, interval: 2,
        }, o),
    };
    // Before its first wait, not after sitting out the interval.
    const started = performance.now();
    await assert.rejects(calls.pollDeviceToken({ timeoutMs: 0 }), VPNDetectionError);
    assert.ok(performance.now() - started < 1000, 'the poll waited before refusing');
    for (const timeoutMs of IMPOSSIBLE_TIMEOUTS) {
        for (const [name, call] of Object.entries(calls)) {
            await assert.rejects(call({ timeoutMs: timeoutMs }),
                (err) => err instanceof VPNDetectionError && err.kind === 'bad_request', `${name}: ${timeoutMs}`);
        }
    }
    assert.equal(stub.paths.length, asked, 'a refused timeout sent a request');
});

// setTimeout runs a delay past 2^31 - 1 ms as 1 ms and prints a
// TimeoutOverflowWarning, which through 5.3.1 is how a Retry-After of 2147484 s
// or more was waited: on the caller's stderr, once per retry, from the API and
// object storage alike. The backoff alone waits it now, still a throttle.
test('a Retry-After past what setTimeout holds waits the backoff, with no warning', async (t) => {
    const warnings = timeoutWarnings(t);
    const paths = [];
    const fetch = async (input) => {
        const url = new URL(typeof input === 'string' ? input : input.url);
        paths.push(url.pathname);
        if (url.pathname === '/api/v1/database/download') {
            return new Response(null, { status: 302, headers: { location: 'https://storage.invalid/blob' } });
        }
        if (paths.filter((p) => p === url.pathname).length === 1) {
            return new Response(JSON.stringify({ error: 'rate limit exceeded' }), {
                status: 429, headers: { 'content-type': 'application/json', 'retry-after': '2147484' },
            });
        }
        if (url.pathname === '/blob') {
            return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
        }
        return new Response(JSON.stringify({ ip: '9.9.9.9', is_vpn: false }), {
            status: 200, headers: { 'content-type': 'application/json' },
        });
    };
    const client = new VPNDetection({ fetch: fetch, retries: 1, cache: false });

    assert.equal((await client.lookup('9.9.9.9')).ip, '9.9.9.9');
    assert.deepEqual(await client.database.downloadBytes('cdn_ip_v1', 'csvgz'), new Uint8Array([1, 2, 3]));
    assert.deepEqual(paths, ['/9.9.9.9', '/9.9.9.9', '/api/v1/database/download', '/blob', '/blob']);
    assert.deepEqual(warnings, []);
});

// p-retry calls onFailedAttempt before it checks retriesLeft, so through 5.4.0
// a 429's Retry-After was waited out even after the last attempt, and only
// then did the call fail.
test('a Retry-After is not waited out when no retry follows', async () => {
    const fetch = async () => new Response(JSON.stringify({ error: 'rate limit exceeded' }), {
        status: 429, headers: { 'content-type': 'application/json', 'retry-after': '3' },
    });
    // One retry waits the header once, then p-retry's own 1 s backoff.
    for (const [retries, least, most] of [[0, 0, 1000], [1, 3000, 6000]]) {
        const client = new VPNDetection({ fetch: fetch, cache: false, retries: retries });
        const started = Date.now();
        await assert.rejects(client.lookup('9.9.9.9'), (err) => err.kind === 'rate_limited');
        const elapsed = Date.now() - started;
        assert.ok(elapsed >= least && elapsed < most,
            `retries ${retries} failed after ${elapsed} ms, want ${least} to ${most} ms`);
    }
});

// A lone surrogate has no percent-encoding, so through 6.2.3 a database ID or a build holding one failed
// as a retried network error with nothing sent.
test('a database ID or build holding a lone surrogate is refused before any request', async () => {
    let calls = 0;
    const client = new VPNDetection({
        apiKey: 'k', retries: 0,
        fetch: async () => {
            calls++;
            return new Response(JSON.stringify({ rc: 'UNAUTHORIZED' }), { status: 401 });
        },
    });
    const db = client.database;
    const bad = String.fromCharCode(0xd800);
    for (const [name, call] of [
        ['id', () => db.metadata(bad)],
        ['id', () => db.checksums(bad, 'mmdb')],
        ['id', () => db.downloadUrl(bad, 'mmdb')],
        ['id', () => db.download(bad, 'mmdb', 'never-written.mmdb')],
        ['id', () => db.downloadBytes(bad, 'mmdb')],
        ['build', () => db.downloadUrl('bogon_ip_v1', 'mmdb', { build: bad })],
    ]) {
        await assert.rejects(call, { kind: 'bad_request', message: `${name} must be well-formed Unicode, with no lone surrogate` });
    }
    assert.equal(calls, 0);
});

// Fires each of p-retry's waits once everything else has settled, so a retried call takes no seconds.
async function withoutBackoff(t, fn) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    let done = false;
    const run = fn().finally(() => {
        done = true;
    });
    while (!done) {
        await new Promise((resolve) => setImmediate(resolve));
        t.mock.timers.runAll();
    }
    await run;
    t.mock.timers.reset();
}

// Through 6.2.3 an empty Location came back as the link, and none at all was a bad_request sent once.
test('a redirect with no Location, or an empty one, is a retried server_error', async (t) => {
    for (const headers of [{}, { location: '' }]) {
        let calls = 0;
        const client = new VPNDetection({
            apiKey: 'k', retries: 2,
            fetch: async () => {
                calls++;
                return new Response(null, { status: 302, headers: headers });
            },
        });
        await withoutBackoff(t, () => assert.rejects(client.database.downloadUrl('bogon_ip_v1', 'mmdb'), (err) => {
            assert.ok(err instanceof VPNDetectionError);
            assert.deepEqual([err.kind, err.status, err.retryable], ['server_error', 302, true]);
            return true;
        }));
        assert.equal(calls, 3, JSON.stringify(headers));
    }
});

// Through 6.4.2 each of these came back as the link, naming no host a transfer could start at.
test('a redirect to anything but a whole http or https URL is a retried server_error without the link', async (t) => {
    const signed = 'X-Amz-Signature=5f1d';
    for (const location of [
        `/dl/x?${signed}`, `//s3.invalid/x?${signed}`, `x?${signed}`, `https:s3.invalid/x?${signed}`,
        `ftp://s3.invalid/x?${signed}`, `http:///x?${signed}`, `http://[bad/x?${signed}`,
        `http://s3.invalid:99999/x?${signed}`,
    ]) {
        let calls = 0;
        const client = new VPNDetection({
            apiKey: 'k', retries: 2,
            fetch: async () => {
                calls++;
                return new Response(null, { status: 302, headers: { location: location } });
            },
        });
        await withoutBackoff(t, () => assert.rejects(client.database.downloadUrl('bogon_ip_v1', 'mmdb'), (err) => {
            assert.ok(err instanceof VPNDetectionError);
            assert.deepEqual([err.kind, err.status, err.retryable], ['server_error', 302, true], location);
            assert.equal(inspect(err, { depth: 10, showHidden: true }).includes(signed), false, location);
            return true;
        }));
        assert.equal(calls, 3, location);
    }
});

test('a whole download link is handed back as it came', async () => {
    for (const location of ['https://s3.invalid/f?sig=1', 'HTTP://127.0.0.1:9000/f', 'https://[::1]:9000/f']) {
        const client = new VPNDetection({
            apiKey: 'k', fetch: async () => new Response(null, { status: 302, headers: { location: location } }),
        });
        assert.equal(await client.database.downloadUrl('bogon_ip_v1', 'mmdb'), location);
    }
});

function timeoutWarnings(t) {
    const seen = [];
    const listener = (warning) => {
        if (warning.name === 'TimeoutOverflowWarning') {
            seen.push(warning.message);
        }
    };
    process.on('warning', listener);
    t.after(() => process.off('warning', listener));
    return seen;
}

// Each a user or password in a base URL, as the URL parser reads it or as whoever wrote it meant it.
const LOGINS = [
    'http://user:s3cret@127.0.0.1:1', 'https://s3cret@api.example.com', 'http://:s3cret@127.0.0.1:1',
    'http:user:s3cret@127.0.0.1:1', 'http:\\\\user:s3cret@127.0.0.1:1', ' HTTP://user:s3cret@127.0.0.1:1',
    'http://user:s3\ncret@127.0.0.1:1', 'http://user:s3cret@127.0.0.1:99999', '//user:s3cret@127.0.0.1:1/',
    // A password with a `/`, `?` or `#` left unescaped ends the host early, and the URL does not parse.
    'https://user:s3/cret@api.example.com', 'http://user:s3?cret@127.0.0.1:1', 'http://user:s3#cret@127.0.0.1:1',
];

// Node.js's `Request` takes no URL with a login, nor does a browser's, so through 6.4.1 every call of such a
// client failed as a `network` error, and `authorizationUrl` wrote the password into the link it hands a
// visitor's browser. Deno's takes one and sends it as basic auth, so there the client keeps it.
test('a base URL with a login is refused where it cannot be sent, and never reaches a link', async () => {
    for (const baseUrl of LOGINS) {
        let sends = true;
        try {
            new Request(baseUrl);
        } catch {
            sends = false;
        }
        if (sends) {
            const url = new VPNDetection({ baseUrl: baseUrl }).oauth.authorizationUrl('c', 'http://127.0.0.1/cb', 'x');
            assert.ok(!/s3|cret|@/.test(url.split('?')[0]), `${baseUrl}: ${url}`);
            continue;
        }
        for (const build of [() => new VPNDetection({ baseUrl: baseUrl }), () => createCore({ baseUrl: baseUrl }, () => '8.8.8.8')]) {
            assert.throws(build, (err) => {
                assert.ok(err instanceof VPNDetectionError, `${baseUrl}: ${err}`);
                assert.deepEqual([err.kind, err.message],
                    ['bad_request', 'baseUrl must not hold a user or password, which fetch cannot send']);
                return true;
            }, baseUrl);
        }
    }
    // An empty login names nobody, and a relative URL has no host to be cut short.
    for (const baseUrl of ['http://@127.0.0.1:1', '/relative@b']) {
        const url = new VPNDetection({ baseUrl: baseUrl }).oauth.authorizationUrl('c', 'http://127.0.0.1/cb', 'x');
        assert.ok(url.startsWith(`${baseUrl}/oauth/authorize?`), `${baseUrl}: ${url}`);
    }
});

// A password with a raw `/`, `?` or `#` names another host, `alice` here, so the key went there.
test('a base URL with an @ past its host is refused when the client is built, and nothing is sent', () => {
    const { refused, accepted, why } = data.baseUrlLogin;
    const more = [
        'https://alice:123\\456@api.vpndetection.io', 'https://alice.b:12/34@api.vpndetection.io',
        'https://alice:12/34\u2028@api.vpndetection.io', 'http:alice:123/456@127.0.0.1:1',
        'https://api.vpndetection.io/v1/@edge', 'https://api.vpndetection.io?to=a@b', 'http://127.0.0.1:1/#a@b',
    ];
    let sent = 0;
    const fetch = async () => {
        sent++;
        throw new Error('sent');
    };
    for (const baseUrl of [...refused, ...more]) {
        for (const build of [
            () => new VPNDetection({ apiKey: 'k', baseUrl: baseUrl, fetch: fetch }),
            () => createCore({ apiKey: 'k', baseUrl: baseUrl }, () => '8.8.8.8'),
        ]) {
            assert.throws(build, (err) => {
                assert.ok(err instanceof VPNDetectionError, `${baseUrl}: ${err}`);
                assert.equal(err.kind, 'bad_request', baseUrl);
                assert.match(err.message, /%2F, %3F and %23; elsewhere, write the @ as %40$/, baseUrl);
                assert.doesNotMatch(err.message, /alice|123|456|vpndetection\.io|127\.0|edge|v1/, baseUrl);
                return true;
            }, `${baseUrl}: ${why}`);
        }
    }
    assert.equal(sent, 0);
    for (const baseUrl of accepted) {
        const url = new VPNDetection({ baseUrl: baseUrl }).oauth.authorizationUrl('c', 'http://127.0.0.1/cb', 'x');
        assert.ok(url.startsWith(`${baseUrl}/oauth/authorize?`), `${baseUrl}: ${url}`);
    }
});
