// The framework-agnostic middleware core, against the shared corpus plus the
// Node-specific parts of it (the deadline, fail-open, the selectors).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { mock, test } from 'node:test';

import { VPNDetection, VPNDetectionError, isBogon } from '../dist/index.js';
import {
    bindSelectors, createCore, matchesCondition, missingMembers, warnUnknownOptions, withoutPort,
} from '../dist/middleware/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

// The corpus speaks the wire's names so every language can read it. Only the
// top-level members are renamed here, exactly as a response is: the detail
// objects keep their wire keys in this SDK too.
const MEMBER = {
    is_vpn: 'isVpn', is_hosting: 'isHosting', is_relay: 'isRelay', is_tor: 'isTor',
    is_cdn: 'isCdn', is_resproxy: 'isResproxy', is_dcproxy: 'isDcproxy', is_mobproxy: 'isMobproxy',
    is_ispproxy: 'isIspproxy', is_pubproxy: 'isPubproxy', is_anycast: 'isAnycast', is_carrier: 'isCarrier',
    is_satellite: 'isSatellite', is_ssh: 'isSsh', is_smtp: 'isSmtp', is_web: 'isWeb', is_dns_resolver: 'isDnsResolver',
    is_bittorrent: 'isBittorrent', is_bot: 'isBot', dns_resolver: 'dnsResolver',
};

function toIdiom(condition) {
    if (Array.isArray(condition)) {
        return condition.map(toIdiom);
    }
    return Object.fromEntries(
        Object.entries(condition).map(([k, v]) => [MEMBER[k] ?? k, v]),
    );
}

function clientServing(body, options = {}) {
    return new VPNDetection({
        cache: false,
        ...options,
        fetch: async () => new Response(JSON.stringify(body), {
            status: 200, headers: { 'content-type': 'application/json' },
        }),
    });
}

async function resultFor(c) {
    if (c.bogon !== undefined) {
        return new VPNDetection().lookup(c.bogon);
    }
    return clientServing(c.body).lookup(c.body.ip);
}

for (const c of data.middleware.conditions) {
    test(`condition: ${c.name}`, async () => {
        const result = await resultFor(c);
        const condition = toIdiom(c.condition);
        assert.equal(matchesCondition(condition, result), c.expect.blocked, c.why);
        assert.deepEqual(
            missingMembers(condition, result).sort(),
            c.expect.missing.map((m) => MEMBER[m] ?? m).sort(),
            c.why,
        );
    });
}

// `is_bot` is a paid plan's: a condition on it blocks a bot's address and lets any other through, and on
// the free plan's answer, which lacks it, it is a plan gap that never matches. A bogon answers it false.
test('an isBot condition blocks a served bot and passes anything else', async () => {
    const bodies = Object.fromEntries(data.lookup.map((c) => [c.name, c.body]));
    const answers = [
        [bodies['paid-verified-bot'], true, []], [bodies['free-bot'], false, ['isBot']],
        [bodies['free-anycast-hostname'], false, ['isBot']], [bodies['paid-satellite'], false, []],
    ];
    for (const [served, blocked, missing] of answers) {
        assert.ok(served !== undefined && !isBogon(served.ip), 'a public address from the corpus');
        const warned = [];
        const core = createCore({
            client: clientServing(served), blockCondition: { isBot: true }, onWarn: (m) => warned.push(m),
        }, defaultIpSelector);
        const out = await core.evaluate(req({}, served.ip));
        assert.equal(out.error, undefined, served.ip);
        assert.equal(out.ip, served.ip);
        assert.equal(out.result.isBot, served.is_bot, served.ip);
        assert.equal(out.blocked, blocked, served.ip);
        assert.deepEqual(missingMembers({ isBot: true }, out.result), missing, served.ip);
        assert.equal(warned.length, missing.length, `${served.ip}: ${warned.join('; ')}`);
    }
    const bogon = await new VPNDetection().lookup('10.0.0.1');
    assert.equal(matchesCondition({ isBot: true }, bogon), false);
    assert.deepEqual(missingMembers({ isBot: true }, bogon), []);
});

// The AS's type is a paid plan's, and the free plan's answer lacks it, so it reads absent: no condition may
// match it, and one naming the member is reported by its path, from the cache as from the wire.
test('a condition on the AS type never matches an answer that lacks it, and is reported by its path', async () => {
    const bodies = Object.fromEntries(data.lookup.map((c) => [c.name, c.body]));
    const keyless = bodies['free-location-asn'];
    assert.ok(!('type' in keyless.asn), 'the corpus answer lacks the AS type');
    const conditions = [
        { asn: { type: 'hosting' } }, { asn: { type: ['isp', 'hosting'] } }, { asn: { type: '' } },
        { asn: { type: ['', 'isp'] } }, [{ isTor: true }, { asn: { type: '' } }],
    ];
    for (const condition of conditions) {
        const label = JSON.stringify(condition);
        for (const cache of [false, undefined]) {
            const client = clientServing(keyless, { cache: cache });
            const result = await client.lookup(keyless.ip);
            assert.equal(result.asn.type, undefined, label);
            assert.equal('type' in result.asn, false, label);
            assert.equal('type' in result.raw.asn, false, label);
            const warned = [];
            const core = createCore({
                client: client, blockCondition: condition, onWarn: (m) => warned.push(m),
            }, defaultIpSelector);
            // Twice, so the second is a cached answer where the client caches.
            for (const round of [1, 2]) {
                const out = await core.evaluate(req({}, keyless.ip));
                assert.equal(out.blocked, false, `${label} round ${round}`);
            }
            assert.deepEqual(missingMembers(condition, result), ['asn.type'], label);
            assert.equal(matchesCondition(condition, result), false, label);
            assert.equal(warned.length, 1, `${label}: ${warned.join('; ')}`);
            assert.match(warned[0], /blockCondition names asn\.type,/, label);
        }
    }
    const strict = createCore({
        client: clientServing(keyless), blockCondition: { asn: { type: 'hosting' } }, onMissingField: 'throw',
    }, defaultIpSelector);
    await assert.rejects(() => strict.evaluate(req({}, keyless.ip)), /blockCondition names asn\.type,/);

    // An answer that carries the type is judged on it, and reports nothing.
    const paid = bodies['flags-without-detail'];
    assert.equal(paid.asn.type, 'hosting');
    for (const [want, blocked] of [['hosting', true], [['isp', 'Hosting'], true], ['isp', false], ['', false]]) {
        const warned = [];
        const core = createCore({
            client: clientServing(paid), blockCondition: { asn: { type: want } }, onWarn: (m) => warned.push(m),
        }, defaultIpSelector);
        const out = await core.evaluate(req({}, paid.ip));
        assert.equal(out.blocked, blocked, JSON.stringify(want));
        assert.deepEqual(warned, [], JSON.stringify(want));
    }
});

// An answer without `is_vpn` reads it absent, and the core never matches a term on it: a plan gap, from the
// cache as from the wire. The API leaves it out of the basics a capped key gets, which raise before they
// reach the core, so this serves the free location answer without it.
test('a condition on is_vpn never matches an answer that lacks it, and is reported as a plan gap', async () => {
    const bodies = Object.fromEntries(data.lookup.map((c) => [c.name, c.body]));
    const { is_vpn: _dropped, ...basics } = bodies['free-location-asn'];
    assert.ok(!('is_vpn' in basics), 'the answer lacks is_vpn');
    const conditions = [{ isVpn: true }, { isVpn: [true] }, [{ isVpn: true }, { isTor: true }]];
    for (const condition of conditions) {
        const label = JSON.stringify(condition);
        for (const cache of [false, undefined]) {
            const client = clientServing(basics, { cache: cache });
            const result = await client.lookup(basics.ip);
            assert.equal(result.isVpn, undefined, label);
            assert.equal('isVpn' in result, false, label);
            assert.equal('is_vpn' in result.raw, false, label);
            const warned = [];
            const core = createCore({
                client: client, blockCondition: condition, onWarn: (m) => warned.push(m),
            }, defaultIpSelector);
            // Twice, so the second is a cached answer where the client caches.
            for (const round of [1, 2]) {
                const out = await core.evaluate(req({}, basics.ip));
                assert.equal(out.blocked, false, `${label} round ${round}`);
                assert.equal(out.result.isVpn, undefined, `${label} round ${round}`);
            }
            assert.deepEqual(missingMembers(condition, result), ['isVpn'], label);
            assert.equal(matchesCondition(condition, result), false, label);
            assert.equal(warned.length, 1, `${label}: ${warned.join('; ')}`);
            assert.match(warned[0], /blockCondition names isVpn,/, label);
        }
    }
    const strict = createCore({
        client: clientServing(basics), blockCondition: { isVpn: true }, onMissingField: 'throw',
    }, defaultIpSelector);
    await assert.rejects(() => strict.evaluate(req({}, basics.ip)), /blockCondition names isVpn,/);

    // Another term still blocks the same answer: only the is_vpn term is a gap.
    const other = createCore({
        client: clientServing(basics), blockCondition: [{ isVpn: true }, { asn: { asn: basics.asn.asn } }], onWarn: () => {},
    }, defaultIpSelector);
    assert.equal((await other.evaluate(req({}, basics.ip))).blocked, true);

    // An answer that carries is_vpn is judged on it.
    const served = bodies['free-key-full-answer'];
    assert.equal(typeof served.is_vpn, 'boolean');
    const warned = [];
    const core = createCore({
        client: clientServing(served), blockCondition: { isVpn: true }, onWarn: (m) => warned.push(m),
    }, defaultIpSelector);
    const out = await core.evaluate(req({}, served.ip));
    assert.equal(out.blocked, served.is_vpn);
    assert.deepEqual(warned, []);
});

// A capped lookup is a failed one: nothing attached but the error, no condition evaluated, `failClosed`
// refuses it, and the error log, naming quota_exceeded, comes at most once a minute per middleware.
test('a capped lookup fails open with nothing attached, fails closed on request, and logs once a minute', async (t) => {
    const c = data.middleware.capped;
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const capped = (options) => createCore({
        client: clientServing(c.body, { apiKey: 'key' }), blockCondition: toIdiom(c.condition), ...options,
    }, defaultIpSelector);

    const logged = [];
    const warned = [];
    const open = capped({ onError: (m) => logged.push(m), onWarn: (m) => warned.push(m) });
    for (let i = 0; i < 5; i++) {
        const out = await open.evaluate(req({}, c.body.ip));
        assert.equal(out.blocked, c.expect.failOpen.passes === false, 'fails open');
        assert.equal(out.result, undefined, 'nothing is attached as an answer');
        assert.equal(out.error.kind, 'quota_exceeded');
    }
    assert.equal(logged.length, 1, `five capped requests, one log: ${logged.join('; ')}`);
    assert.match(logged[0], /quota_exceeded/);
    assert.deepEqual(warned, [], 'no condition was evaluated, so no plan gap is reported');
    t.mock.timers.tick(59_000);
    await open.evaluate(req({}, c.body.ip));
    assert.equal(logged.length, 1, 'still the same minute');
    t.mock.timers.tick(2_000);
    await open.evaluate(req({}, c.body.ip));
    assert.equal(logged.length, 2, 'a minute later it says so again');

    const closedLog = [];
    const closed = capped({ failClosed: true, onError: (m) => closedLog.push(m) });
    const out = await closed.evaluate(req({}, c.body.ip));
    assert.equal(out.blocked, c.expect.failClosed.passes === false, 'failClosed refuses it');
    assert.equal(closedLog.length, 1);

    // Each middleware keeps its own minute, and the default sink is console.error.
    const other = capped({ onError: (m) => logged.push(m) });
    await other.evaluate(req({}, c.body.ip));
    assert.equal(logged.length, 3);
    const seen = [];
    t.mock.method(console, 'error', (m) => seen.push(m));
    await capped({}).evaluate(req({}, c.body.ip));
    assert.equal(seen.length, 1);
    assert.match(seen[0], /quota_exceeded/);

    // An uncapped request logs nothing.
    const quiet = [];
    const full = createCore({
        client: clientServing({ ip: c.body.ip, is_vpn: false, cap_reached: false }, { apiKey: 'key' }),
        blockCondition: toIdiom(c.condition), onError: (m) => quiet.push(m),
    }, defaultIpSelector);
    const ok = await full.evaluate(req({}, c.body.ip));
    assert.equal(ok.result.capReached, false);
    assert.deepEqual(quiet, []);
});

// A spent quota is a 429 `quota_exceeded` with no `Retry-After` and no answer (the corpus's `quotaSpent`),
// served here by a local origin. The core treats it as the capped lookup: nothing attached, fails open,
// `failClosed` refuses, and one error log naming quota_exceeded comes at most once a minute per middleware,
// the capped one's limit shared, so the two never log twice in a minute. A failure that is not a spent quota
// writes none, and does not use up the minute.
test('a spent quota logs once a minute, sharing the capped lookup\'s limit, apart from any other failure', async (t) => {
    const q = data.middleware.quotaSpent;
    const capped = data.middleware.capped;
    const IP = '45.83.91.1';
    t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
    const modes = {
        spent: () => [q.status, q.headers, q.body],
        capped: () => [200, {}, { ...capped.body, ip: IP }],
        rateLimited: () => [429, { 'retry-after': '1' }, { error: 'too many requests' }],
        serverError: () => [500, {}, { error: 'boom' }],
        unauthorized: () => [401, {}, { error: 'bad key' }],
    };
    let mode = 'spent';
    const server = createServer((request, response) => {
        request.resume();
        const [status, headers, body] = modes[mode]();
        response.writeHead(status, { 'content-type': 'application/json', ...headers });
        response.end(JSON.stringify(body));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const baseUrl = `http://127.0.0.1:${server.address().port}`;
        const core = (options) => createCore({
            apiKey: 'key', baseUrl: baseUrl, cache: false, blockCondition: toIdiom(q.condition), ...options,
        }, defaultIpSelector);
        const evaluate = (c) => c.evaluate(req({}, IP));

        const logged = [];
        const warned = [];
        const open = core({ onError: (m) => logged.push(m), onWarn: (m) => warned.push(m) });
        for (let i = 0; i < 5; i++) {
            const out = await evaluate(open);
            assert.equal(out.blocked, q.expect.failOpen.passes === false, 'fails open');
            assert.equal(out.result, undefined, 'nothing is attached as an answer');
            assert.equal(out.error.kind, 'quota_exceeded');
            assert.equal(out.error.status, 429);
        }
        assert.equal(logged.length, 1, `five spent-quota requests, one log: ${logged.join('; ')}`);
        assert.match(logged[0], /quota_exceeded/);
        assert.deepEqual(warned, [], 'no condition was evaluated, so no plan gap is reported');
        t.mock.timers.tick(59_000);
        await evaluate(open);
        assert.equal(logged.length, 1, 'still the same minute');
        t.mock.timers.tick(2_000);
        await evaluate(open);
        assert.equal(logged.length, 2, 'a minute later it says so again');

        const closedLog = [];
        const closed = await evaluate(core({ failClosed: true, onError: (m) => closedLog.push(m) }));
        assert.equal(closed.blocked, q.expect.failClosed.passes === false, 'failClosed refuses it');
        assert.equal(closedLog.length, 1);

        // The capped lookup's limit is the same one, whichever comes first.
        for (const order of [['spent', 'capped'], ['capped', 'spent']]) {
            const shared = [];
            const c = core({ onError: (m) => shared.push(m) });
            for (const next of order) {
                mode = next;
                const out = await evaluate(c);
                assert.equal(out.error.kind, 'quota_exceeded', order.join(' then '));
                assert.equal(out.blocked, false, order.join(' then '));
            }
            assert.equal(shared.length, 1, `${order.join(' then ')} in one minute log once: ${shared.join('; ')}`);
        }

        // Any other failure writes no such line, and leaves the minute unspent. A refused key has a line of its own.
        const quiet = [];
        const fresh = core({ onError: (m) => quiet.push(m), onWarn: () => {} });
        for (const other of ['serverError', 'rateLimited', 'unauthorized']) {
            mode = other;
            const out = await evaluate(fresh);
            assert.notEqual(out.error.kind, 'quota_exceeded', other);
            assert.equal(out.blocked, false, other);
        }
        assert.equal(quiet.length, 1, `the refused key's own line alone: ${quiet.join('; ')}`);
        assert.match(quiet[0], /unauthorized/);
        mode = 'spent';
        await evaluate(fresh);
        assert.equal(quiet.length, 2, 'the first spent quota still logs at once');
        assert.match(quiet[1], /quota_exceeded/);

        // The default sink is console.error.
        const seen = [];
        t.mock.method(console, 'error', (m) => seen.push(m));
        await evaluate(core({}));
        assert.equal(seen.length, 1);
        assert.match(seen[0], /quota_exceeded/);
    } finally {
        server.close();
        server.closeAllConnections();
    }
});

for (const c of data.middleware.invalidConditions) {
    test(`invalid condition refused: ${c.name}`, () => {
        assert.throws(
            () => createCore({ blockCondition: toIdiom(c.condition) }, () => '1.1.1.1'),
            /constrains nothing/,
            c.why,
        );
    });
}

// Through 5.19.0 each was taken, and every request then failed open as a
// bad_request: a condition that should have refused a visitor refused nobody.
test('a timeout or retry count no lookup can run is refused at construction', async () => {
    for (const [option, value] of [
        ['timeoutMs', 0], ['timeoutMs', -1], ['timeoutMs', NaN], ['timeoutMs', Infinity], ['timeoutMs', 2 ** 31],
        ['timeoutMs', 'x'], ['retries', -1], ['retries', 1.5], ['retries', NaN], ['retries', 'x'],
    ]) {
        assert.throws(
            () => createCore({ blockCondition: { isVpn: true }, [option]: value }, () => '45.83.91.1'),
            (err) => err instanceof VPNDetectionError && err.kind === 'bad_request',
            `${option} ${String(value)}`,
        );
    }
    // Unset as `??` reads it, and the bounds the client takes.
    const client = new VPNDetection({
        cache: false, retries: 0, fetch: async () => new Response(JSON.stringify({ ip: '45.83.91.1', is_vpn: true }), {
            status: 200, headers: { 'content-type': 'application/json' },
        }),
    });
    for (const options of [{ timeoutMs: null, retries: null }, { timeoutMs: 2 ** 31 - 1, retries: Infinity }, {}]) {
        const core = createCore({ client: client, blockCondition: { isVpn: true }, ...options }, () => '45.83.91.1');
        assert.equal((await core.evaluate(req())).blocked, true, JSON.stringify(options));
    }
});

// A request shaped like the least a framework can offer, so the core is
// exercised without one.
// An uncached client whose every lookup is answered with `respond`'s status, headers and body.
function clientAnswering(respond) {
    return new VPNDetection({
        retries: 0, cache: false,
        fetch: async () => {
            const [status, headers, body] = respond();
            return new Response(JSON.stringify(body), {
                status: status, headers: { 'content-type': 'application/json', ...headers },
            });
        },
    });
}

const PUBLIC_IP = '45.83.91.1';
const PAID = data.lookup.find((c) => c.name === 'max-full-shape').body;
const FREE = data.lookup.find((c) => c.name === 'free-location-asn').body;

function req(headers = {}, ip = PUBLIC_IP) {
    return { headers: headers, ip: ip };
}

const view = (r) => ({
    header: (name) => r.headers[name.toLowerCase()],
    frameworkIp: () => r.ip,
});
const { defaultIpSelector, xffIpSelector, headerIpSelector, userAgentSelector } = bindSelectors(view);

test('enriches without blocking when no condition is configured', async () => {
    const core = createCore({ client: clientServing({ ip: '45.83.91.1', is_vpn: true }) },
        defaultIpSelector);
    const out = await core.evaluate(req());
    assert.equal(out.blocked, false);
    assert.equal(out.result.isVpn, true);
    assert.equal(out.ip, '45.83.91.1');
});

test('skip claims the request and costs no lookup', async () => {
    let calls = 0;
    const client = new VPNDetection({
        fetch: async () => {
            calls++;
            return new Response('{}', { status: 200 });
        },
    });
    const core = createCore({ client: client, skip: () => true }, defaultIpSelector);
    assert.equal(await core.evaluate(req()), undefined);
    assert.equal(calls, 0);
});

test('fails open on a lookup error, and closed only when asked', async () => {
    const failing = new VPNDetection({
        retries: 0,
        fetch: async () => new Response(JSON.stringify({ error: 'boom' }), { status: 500 }),
    });
    const open = createCore({ client: failing, blockCondition: { isVpn: true } }, defaultIpSelector);
    const a = await open.evaluate(req());
    assert.equal(a.blocked, false);
    assert.equal(a.error.kind, 'server_error');
    assert.equal(a.result, undefined);

    const closed = createCore(
        { client: failing, blockCondition: { isVpn: true }, failClosed: true }, defaultIpSelector,
    );
    assert.equal((await closed.evaluate(req())).blocked, true);
});

test('a quota refusal still fails open', async () => {
    const spent = new VPNDetection({
        retries: 0,
        fetch: async () => new Response(JSON.stringify({ error: 'monthly quota exceeded' }),
            { status: 429 }),
    });
    const core = createCore({ client: spent, blockCondition: { isVpn: true } }, defaultIpSelector);
    const out = await core.evaluate(req());
    assert.equal(out.error.kind, 'quota_exceeded');
    assert.equal(out.blocked, false);
});

test('the deadline bounds the request even when the transport ignores it', async () => {
    const hung = new VPNDetection({
        retries: 0,
        cache: false,
        fetch: () => new Promise(() => {}),
    });
    const core = createCore({ client: hung, timeoutMs: 120 }, defaultIpSelector);
    const started = Date.now();
    const out = await core.evaluate(req());
    const took = Date.now() - started;
    assert.equal(out.error.kind, 'network');
    assert.match(out.error.message, /timed out after 120ms/);
    assert.equal(out.blocked, false);
    assert.ok(took < 2000, `took ${took}ms, so the budget did not hold`);
});

test('a bogon client address warns once and never reaches the network', async () => {
    let calls = 0;
    const client = new VPNDetection({
        fetch: async () => {
            calls++;
            return new Response('{}', { status: 200 });
        },
    });
    const warnings = [];
    const core = createCore(
        { client: client, onWarn: (m) => warnings.push(m) }, defaultIpSelector,
    );
    await core.evaluate(req({}, '10.0.0.7'));
    await core.evaluate(req({}, '10.0.0.7'));
    assert.equal(calls, 0);
    assert.equal(warnings.length, 1, 'a per-request warning is an outage of its own');
    assert.match(warnings[0], /not a public address/);
});

// A header a visitor writes can name a different private address on every request: through 6.2.1 each
// was a warning of its own, logged and remembered for as long as the process ran.
test('a non-public client address warns once, whatever the address', async () => {
    const { ips, warnings: expected, why } = data.middleware.bogonWarning;
    let calls = 0;
    const client = new VPNDetection({
        cache: false,
        fetch: async () => {
            calls++;
            return new Response(JSON.stringify({ ip: '45.83.91.1', is_vpn: true }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const warnings = [];
    const core = createCore(
        { client: client, blockCondition: { isHosting: true }, onWarn: (m) => warnings.push(m) },
        headerIpSelector('x-real-ip'),
    );
    for (const ip of ips) {
        await core.evaluate(req({ 'x-real-ip': ip }));
    }
    assert.equal(warnings.length, expected, why);
    assert.ok(warnings[0].includes(`resolved the client address as ${ips[0]}, which is not a public address`));
    assert.equal(calls, 0);

    await core.evaluate(req({ 'x-real-ip': '45.83.91.2' }));
    assert.equal(calls, 1);
    assert.equal(warnings.length, expected + 1);
    assert.match(warnings[expected], /blockCondition names isHosting/);
});

// A server listening on :: reports an IPv4 visitor as ::ffff:a.b.c.d. Through
// 5.3.1 that form was a bogon, so every IPv4 visitor passed unlooked-up and
// unblocked, with a warning blaming a proxy that was not there.
// The text after a zone's % is whatever the visitor wrote, escape codes included.
test('the warning names a zoned address without its zone', async () => {
    const ip = 'fe80::1%\u001b[2J forged log text';
    const warnings = [];
    const core = createCore(
        { client: new VPNDetection(), onWarn: (m) => warnings.push(m) }, headerIpSelector('x-real-ip'),
    );
    const lookup = await core.evaluate(req({ 'x-real-ip': ip }));
    assert.deepEqual([lookup.ip, lookup.result?.isBogon], [ip, true], 'the request keeps the text');
    assert.equal(warnings.length, 1);
    assert.ok(warnings[0].includes('resolved the client address as fe80::1, which is not a public address'), warnings[0]);
    assert.ok(!warnings[0].includes('forged') && !warnings[0].includes('\u001b'), warnings[0]);
});

// A rule assembled from optional settings can leave an entry with nothing in it, which matched everything.
test('a list entry that names nothing is refused when the middleware is built, by its position', () => {
    const build = (blockCondition) => createCore({ blockCondition: blockCondition, onWarn: () => {} }, () => '1.1.1.1');
    const empties = [{}, { isTor: false }, { isTor: null }, { location: { country: null } }, false, null, undefined];
    for (const empty of empties) {
        const label = String(JSON.stringify(empty));
        assert.throws(() => build([{ isVpn: true }, empty]), /blockCondition\[1\] constrains nothing/, label);
        assert.throws(() => build([empty, { isVpn: true }]), /blockCondition\[0\] constrains nothing/, label);
    }
    // Neither has an entry to name.
    for (const condition of [[], {}, null]) {
        assert.throws(() => build(condition), /blockCondition constrains nothing/, JSON.stringify(condition));
    }
    // A list on a member is any-of, where an unset choice is only ignored.
    build({ web: [{ port: 443 }, { port: null }] });
});

test('matchesCondition alone drops a list entry that names nothing', () => {
    const answer = { isVpn: false, isTor: false, web: [{ port: 8080 }] };
    for (const empty of [{}, { port: null }, { port: false }]) {
        assert.equal(matchesCondition({ web: [{ port: 443 }, empty] }, answer), false, JSON.stringify(empty));
        assert.equal(matchesCondition({ web: [{ port: 8080 }, empty] }, answer), true, JSON.stringify(empty));
    }
    for (const empty of [{}, { isTor: false }, { isTor: null }]) {
        assert.equal(matchesCondition([{ isVpn: true }, empty], answer), false, JSON.stringify(empty));
        assert.equal(matchesCondition([{ isVpn: true }, empty], { ...answer, isVpn: true }), true);
    }
});

test('text that only looks like an address is a failed lookup, not a private address', async () => {
    for (const ip of [':'.repeat(45), '10.\t0.0.1', '010.0.0.1', `10.0.0.${'0'.repeat(8192)}1`]) {
        const warnings = [];
        const core = createCore(
            { client: new VPNDetection(), onWarn: (m) => warnings.push(m) }, headerIpSelector('x-real-ip'),
        );
        const lookup = await core.evaluate(req({ 'x-real-ip': ip }));
        assert.deepEqual([lookup.result, lookup.error?.kind, warnings], [undefined, 'bad_request', []], ip.slice(0, 50));
    }
});

// The pattern that reads a dotted tail cost time quadratic in the text's length: through 6.2.2 a 15,000
// digit header held every other request for most of a second.
test('a client address of thousands of characters is judged at once', async () => {
    const fetch = async () => new Response('{}', { status: 400 });
    const core = createCore(
        { client: new VPNDetection({ cache: false, fetch: fetch }), onWarn: () => {} }, headerIpSelector('x-real-ip'),
    );
    const started = Date.now();
    const ported = [`45.83.91.1:${'1'.repeat(30_000)}`, `[${':'.repeat(30_000)}`, `[2001:db8::1${']'.repeat(30_000)}`];
    for (const ip of [`:${'1'.repeat(30_000)}`, `fe80::1%${'1'.repeat(30_000)}`, ...ported]) {
        await core.evaluate(req({ 'x-real-ip': ip }));
    }
    assert.ok(Date.now() - started < 1000, `${Date.now() - started} ms`);
});

test('an IPv4-mapped visitor is looked up and blocked as the IPv4 address it carries', async () => {
    const paths = [];
    const client = new VPNDetection({
        cache: false,
        fetch: async (input) => {
            paths.push(new URL(typeof input === 'string' ? input : input.url).pathname);
            return new Response(JSON.stringify({ ip: '45.83.91.1', is_vpn: true }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const warnings = [];
    const core = createCore(
        { client: client, blockCondition: { isVpn: true }, onWarn: (m) => warnings.push(m) },
        defaultIpSelector,
    );
    const out = await core.evaluate(req({}, '::ffff:45.83.91.1'));
    assert.equal(out.blocked, true);
    assert.equal(out.result.ip, '45.83.91.1');
    assert.deepEqual(paths, ['/45.83.91.1']);
    assert.deepEqual(warnings, []);
});

test('a missing member is warned about once, or thrown on request', async () => {
    const free = clientServing({ ip: '45.83.91.1', is_vpn: true });
    const warnings = [];
    const warned = createCore({
        client: free, blockCondition: { isHosting: true }, onWarn: (m) => warnings.push(m),
    }, defaultIpSelector);
    assert.equal((await warned.evaluate(req())).blocked, false);
    await warned.evaluate(req({}, '45.83.91.2'));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /isHosting/);

    const strict = createCore({
        client: free, blockCondition: { isHosting: true }, onMissingField: 'throw',
    }, defaultIpSelector);
    await assert.rejects(() => strict.evaluate(req()), /does not include/);

    const quiet = createCore({
        client: free, blockCondition: { isHosting: true }, onMissingField: 'ignore',
        onWarn: () => assert.fail('ignore must not warn'),
    }, defaultIpSelector);
    assert.equal((await quiet.evaluate(req())).blocked, false);
});

test('selectors read what they say they read', () => {
    const r = req({ 'x-forwarded-for': '203.0.113.9, 70.41.3.18, 150.172.238.178' }, '10.0.0.1');
    assert.equal(defaultIpSelector(r), '10.0.0.1');
    assert.equal(xffIpSelector()(r), '203.0.113.9');
    assert.equal(xffIpSelector({ depth: 1 })(r), '150.172.238.178');
    assert.equal(xffIpSelector({ depth: 2 })(r), '70.41.3.18');
    assert.equal(headerIpSelector('CF-Connecting-IP')(r), '10.0.0.1');

    const cf = req({ 'cf-connecting-ip': '198.51.100.4' }, '10.0.0.1');
    assert.equal(headerIpSelector('CF-Connecting-IP')(cf), '198.51.100.4');
    assert.equal(xffIpSelector()(req({}, '10.0.0.1')), '10.0.0.1');
});

test('an unresolvable address warns and does not block', async () => {
    const warnings = [];
    const core = createCore(
        { apiKey: 'test-key', blockCondition: { isVpn: true }, onWarn: (m) => warnings.push(m) },
        () => undefined,
    );
    const out = await core.evaluate(req());
    assert.equal(out.blocked, false);
    assert.equal(out.error.kind, 'bad_request');
    assert.match(warnings[0], /could not resolve a client address/);
});

test('an injected client is used rather than a second one built', async () => {
    let calls = 0;
    const shared = new VPNDetection({
        fetch: async (input) => {
            calls++;
            const ip = decodeURIComponent(new URL(typeof input === 'string' ? input : input.url)
                .pathname.slice(1));
            return new Response(JSON.stringify({ ip: ip, is_vpn: true }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const core = createCore({ client: shared }, defaultIpSelector);
    await core.evaluate(req());
    await core.evaluate(req());
    assert.equal(calls, 1, 'the second request should have hit the shared cache');
    assert.equal((await shared.lookup('45.83.91.1')).isVpn, true);
    assert.equal(calls, 1);
});

test('a timeout is a VPNDetectionError, not a raw AbortError', async () => {
    const hung = new VPNDetection({ retries: 0, fetch: () => new Promise(() => {}) });
    await assert.rejects(
        () => hung.lookup('45.83.91.1', { timeoutMs: 80 }),
        (err) => err instanceof VPNDetectionError && err.kind === 'network' && err.retryable,
    );
});

// Each failed lookup the corpus lists, end to end: let through unless failClosed, and said at the level it
// names at most once a minute per middleware, with nothing of the answer or the request in the line.
for (const c of data.middleware.failedLookups.cases) {
    test(`a failed lookup is said as its sort asks: ${c.name}`, async (t) => {
        const f = data.middleware.failedLookups;
        t.after(() => mock.timers.reset());
        mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
        for (const failClosed of [false, true]) {
            const said = { error: [], warn: [] };
            const core = createCore({
                client: clientAnswering(() => [c.status, c.headers, c.body]), blockCondition: toIdiom(f.condition),
                failClosed: failClosed, onError: (m) => said.error.push(m), onWarn: (m) => said.warn.push(m),
            }, defaultIpSelector);
            const passes = (failClosed ? f.expect.failClosed : f.expect.failOpen).passes;
            const run = async () => {
                const out = await core.evaluate(req());
                assert.equal(out.blocked, !passes);
                assert.equal(out.result, undefined);
            };
            for (let i = 0; i < 5; i++) {
                await run();
            }
            if (c.log === null) {
                assert.deepEqual(said, { error: [], warn: [] }, f.why);
                continue;
            }
            const other = c.log.level === 'error' ? 'warn' : 'error';
            assert.deepEqual([said[c.log.level].length, said[other].length], [1, 0], f.why);
            const [line] = said[c.log.level];
            assert.ok(line.startsWith('[vpndetection] '), line);
            assert.ok(line.includes(`a lookup raised ${c.log.names}`), line);
            assert.ok(line.includes(failClosed ? 'refused' : 'let through'), line);
            for (const text of [c.body.error, c.body.rc, PUBLIC_IP]) {
                assert.ok(text === undefined || !line.includes(text), line);
            }
            mock.timers.tick(c.log.atMostPerSeconds * 1000 - 1);
            await run();
            assert.equal(said[c.log.level].length, 1);
            mock.timers.tick(1);
            await run();
            await run();
            assert.equal(said[c.log.level].length, 2, 'a second line once the minute is out');
            mock.timers.tick(c.log.atMostPerSeconds * 1000);
        }
    });
}

test('the quota, a refused key and a passing failure each have a minute of their own', async () => {
    const q = data.middleware.quotaSpent;
    const answers = [
        [q.status, q.headers, q.body],
        [401, {}, { error: 'unknown API key' }],
        [403, {}, { error: 'this API key may not look up addresses' }],
        [503, {}, { rc: 'UNAVAILABLE' }],
        [429, { 'retry-after': '2' }, { rc: 'RATE_LIMITED' }],
    ];
    let next = 0;
    const errors = [];
    const warnings = [];
    const core = createCore({
        client: clientAnswering(() => answers[next]), onError: (m) => errors.push(m), onWarn: (m) => warnings.push(m),
    }, defaultIpSelector);
    for (; next < answers.length; next++) {
        await core.evaluate(req());
    }
    assert.equal(errors.length, 2, errors.join('; '));
    assert.equal(warnings.length, 1, warnings.join('; '));
});

// The line is written while the request is being let through, so a sink that throws must not fail it.
test('a log function that throws leaves a failed lookup failing open', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    const broken = () => {
        throw new TypeError('no logger');
    };
    const q = data.middleware.quotaSpent;
    for (const answer of [[503, {}, { rc: 'UNAVAILABLE' }], [401, {}, { error: 'bad key' }], [q.status, q.headers, q.body]]) {
        const core = createCore({
            client: clientAnswering(() => answer), onWarn: broken, onError: broken,
        }, defaultIpSelector);
        const out = await core.evaluate(req());
        assert.equal(out.blocked, false, String(answer[0]));
    }
    assert.equal(printed.mock.callCount(), 3);
});

test('a warning function that throws does not fail the request it warns about', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    const core = createCore({
        client: clientServing(FREE), blockCondition: { isHosting: true }, onWarn: () => {
            throw new TypeError('no logger');
        },
    }, defaultIpSelector);
    assert.equal((await core.evaluate(req())).blocked, false);
    assert.equal((await core.evaluate(req({}, '10.0.0.1'))).blocked, false);
    assert.equal(printed.mock.callCount(), 2);
});

// Through 6.4.2 an `async` log function that rejected was an unhandled rejection, which ends a Node.js process.
test('an async log function that rejects ends nothing, and its lines go to console.error', async (t) => {
    const printed = t.mock.method(console, 'error', () => {});
    const unhandled = [];
    const listen = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', listen);
    t.after(() => process.off('unhandledRejection', listen));
    const broken = async () => {
        throw new TypeError('the log store is down');
    };

    warnUnknownOptions({ blockConditon: true, onWarn: broken });
    createCore({ onWarn: broken }, defaultIpSelector);
    const q = data.middleware.quotaSpent;
    for (const answer of [[503, {}, { rc: 'UNAVAILABLE' }], [401, {}, { error: 'bad key' }], [q.status, q.headers, q.body]]) {
        const core = createCore({
            client: clientAnswering(() => answer), onWarn: broken, onError: broken,
        }, defaultIpSelector);
        assert.equal((await core.evaluate(req())).blocked, false, String(answer[0]));
    }
    await new Promise((r) => setImmediate(r));

    assert.deepEqual(unhandled, []);
    // The unknown option, the missing key, and a line for each failed lookup.
    assert.equal(printed.mock.callCount(), 5);
    assert.match(printed.mock.calls[0].arguments[0], /unknown option "blockConditon"/);
    assert.equal(printed.mock.calls[0].arguments[1].message, 'the log store is down');
});

test('a lookup past the deadline is told as a warning', async () => {
    const warnings = [];
    const hung = new VPNDetection({ retries: 0, cache: false, fetch: () => new Promise(() => {}) });
    const core = createCore({ client: hung, timeoutMs: 40, onWarn: (m) => warnings.push(m) }, defaultIpSelector);
    await core.evaluate(req());
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /a lookup raised network, so this request was let through/);
});

test('a middleware with no API key says so once, when it is built', (t) => {
    const { keys, warnings: expected, names } = data.middleware.noKey;
    for (const apiKey of [...keys, undefined]) {
        const warnings = [];
        createCore({ apiKey: apiKey, onWarn: (m) => warnings.push(m) }, defaultIpSelector);
        assert.equal(warnings.length, expected, JSON.stringify(apiKey));
        assert.ok(warnings[0].includes(names), warnings[0]);
    }
    for (const options of [{ apiKey: 'test-key' }, { client: new VPNDetection() }]) {
        const warnings = [];
        createCore({ ...options, onWarn: (m) => warnings.push(m) }, defaultIpSelector);
        assert.deepEqual(warnings, []);
    }
    const warned = t.mock.method(console, 'warn', () => {});
    createCore({}, defaultIpSelector);
    assert.equal(warned.mock.callCount(), 1);
});

// The agent travels in the lookup's URL, so a long one made that URL too long, the lookup failed and the
// request passed. The stub refuses a URL past 8 KiB, as a server does.
function agentStub(seen, ip) {
    return new VPNDetection({
        retries: 0,
        fetch: async (input) => {
            const url = new URL(typeof input === 'string' ? input : input.url);
            seen.push(url.searchParams.get('user_agent'));
            if (url.href.length > 8192) {
                return new Response('', { status: 414 });
            }
            return new Response(JSON.stringify({ ...PAID, ip: ip, is_vpn: true }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
}

test('a long agent is cut to the bytes the API reads, between two characters', async () => {
    const c = data.middleware.longAgent;
    for (const agent of c.agents) {
        const header = agent.prefix + agent.repeat.repeat(agent.times);
        const seen = [];
        const core = createCore({
            client: agentStub(seen, c.ip), blockCondition: toIdiom(c.condition), allowBots: true, onWarn: () => {},
        }, defaultIpSelector, userAgentSelector);
        const out = await core.evaluate(req({ 'user-agent': header }, c.ip));
        assert.equal(out.blocked, c.expect.blocked, c.why);
        assert.equal(seen.length, c.expect.requests, c.why);
        assert.equal(Buffer.byteLength(seen[0]), agent.sentBytes, c.why);
        assert.ok(header.startsWith(seen[0]));
    }
});

test('the cut comes before the crawler check, the record and the lookup', async () => {
    const seen = [];
    const core = createCore({
        client: agentStub(seen, PUBLIC_IP), allowBots: true, onWarn: () => {},
    }, defaultIpSelector, userAgentSelector);
    // Past the cut, no term: the header names no crawler.
    await core.evaluate(req({ 'user-agent': `${'x'.repeat(1024)}Googlebot` }));
    assert.deepEqual(seen, [null]);
    // Six agents that differ only past the cut are one agent to the record and the cache.
    for (let i = 0; i < 6; i++) {
        await core.evaluate(req({ 'user-agent': `Googlebot ${'x'.repeat(1100)}${i}` }));
    }
    assert.equal(seen.length, 2);
    assert.equal(seen[1].length, 1024);
});

test('a skip or an ipSelector that is no function is refused at construction', async () => {
    for (const [option, value] of [['skip', true], ['skip', '/health'], ['ipSelector', 'x-real-ip'], ['ipSelector', {}]]) {
        assert.throws(
            () => createCore({ apiKey: 'test-key', [option]: value }, defaultIpSelector),
            new RegExp(`${option} must be a function`),
            `${option} ${JSON.stringify(value)}`,
        );
    }
    const core = createCore({ client: clientServing(FREE), skip: null, ipSelector: null }, defaultIpSelector);
    assert.equal((await core.evaluate(req())).blocked, false);
});

// A zone is any text a visitor writes and is sent with its address, so a 404 to one says nothing about the base URL.
test('a 404 for a zoned address is not said', async () => {
    const said = [];
    const paths = [];
    const client = new VPNDetection({
        cache: false,
        fetch: async (input) => {
            paths.push(new URL(input.url).pathname);
            return new Response(JSON.stringify({ error: 'not found' }), {
                status: 404, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const core = createCore({ client: client, onError: (m) => said.push(m), onWarn: (m) => said.push(m) },
        () => '2606:4700:4700::1111%a/b');
    const out = await core.evaluate(req());
    assert.equal(out.error.status, 404);
    assert.match(paths[0], /%25a%2Fb$/, 'the zone reaches the URL');
    assert.deepEqual(said.filter((m) => m.includes('a lookup raised')), []);
});

// Some proxies write a visitor's address with its port. As written it was no address, so its lookup failed as a
// `bad_request` nothing logs, and a visitor the condition should have refused passed.
test('an address written with its port is looked up without it, whatever answered it', async () => {
    const { cases, expect, why } = data.middleware.forwardedPort;
    const condition = toIdiom(data.middleware.forwardedPort.condition);
    const selected = {
        header: [headerIpSelector('x-real-ip'), (a) => req({ 'x-real-ip': a })],
        framework: [defaultIpSelector, (a) => req({}, a)],
        xff: [xffIpSelector(), (a) => req({ 'x-forwarded-for': `${a}, 9.9.9.9` })],
        own: [(r) => r.headers['x-own'], (a) => req({ 'x-own': a })],
    };
    for (const c of cases) {
        for (const [from, [ipSelector, request]] of Object.entries(selected)) {
            const paths = [];
            const client = new VPNDetection({
                cache: false,
                fetch: async (input) => {
                    paths.push(decodeURIComponent(new URL(input.url).pathname.slice(1)));
                    return new Response(JSON.stringify({ ...FREE, ip: c.asked, is_vpn: true }), {
                        status: 200, headers: { 'content-type': 'application/json' },
                    });
                },
            });
            const core = createCore({ client: client, blockCondition: condition, ipSelector: ipSelector }, ipSelector);
            const out = await core.evaluate(request(c.address));
            assert.deepEqual([out.ip, out.blocked, paths.length, paths[0]], [c.asked, expect.blocked, expect.requests, c.asked],
                `${c.name} from ${from}: ${why}`);
        }
    }
    // Only the middleware reads a port off: the client's own lookup refuses the address as it stands.
    for (const c of cases.filter((one) => one.address !== one.asked)) {
        const fetch = async () => assert.fail('sent');
        await assert.rejects(new VPNDetection({ fetch: fetch }).lookup(c.address), { kind: 'bad_request' }, c.name);
    }
});

// The shapes an adapter's own header reading took before the core read them, all still read.
test('withoutPort reads an address out of brackets and off a port, and leaves any other text', () => {
    for (const [text, read] of [
        ['45.83.91.1:999999', '45.83.91.1'], ['[45.83.91.1]', '45.83.91.1'], ['[45.83.91.1]:443', '45.83.91.1'],
        ['[fe80::1%eth0]:443', 'fe80::1%eth0'], ['[example.com]:443', '[example.com]:443'],
        ['example.com:443', 'example.com:443'], ['[2001:db8::1', '[2001:db8::1'], ['45.83.91.1:', '45.83.91.1:'],
    ]) {
        assert.equal(withoutPort(text), read, text);
    }
});

test('a private address written with its port is answered as the private address it is', async () => {
    const local = data.middleware.forwardedPort.private;
    const warnings = [];
    let sent = 0;
    const client = new VPNDetection({ fetch: async () => (sent++, new Response('{}', { status: 500 })) });
    const core = createCore(
        { client: client, blockCondition: { isVpn: true }, onWarn: (m) => warnings.push(m) },
        headerIpSelector('x-real-ip'),
    );
    const out = await core.evaluate(req({ 'x-real-ip': local.address }));
    assert.deepEqual([out.ip, out.result?.isBogon, out.blocked], [local.names, true, false]);
    assert.deepEqual([sent, warnings.length], [local.requests, local.warnings]);
    assert.ok(warnings[0].includes(`as ${local.names},`), warnings[0]);
});

test('unless skip answers a promise, the request is read in the caller\'s own turn', async () => {
    for (const skip of [undefined, () => false]) {
        let read = false;
        const core = createCore({ client: clientServing(FREE), skip: skip }, () => {
            read = true;
            return PUBLIC_IP;
        });
        const pending = core.evaluate(req());
        assert.equal(read, true, String(skip));
        await pending;
    }
});

test('an async skip is awaited and obeyed, and one that rejects fails the call', async () => {
    let sent = 0;
    const client = new VPNDetection({
        cache: false,
        fetch: async () => {
            sent++;
            return new Response(JSON.stringify({ ...FREE, ip: PUBLIC_IP, is_vpn: true }), {
                status: 200, headers: { 'content-type': 'application/json' },
            });
        },
    });
    const build = (skip) => createCore({ client: client, skip: skip, blockCondition: { isVpn: true } }, defaultIpSelector);
    assert.equal(await build(async () => true).evaluate(req()), undefined);
    assert.equal(sent, 0);
    assert.equal((await build(async () => false).evaluate(req())).blocked, true);
    const down = build(async () => {
        throw new Error('no session store');
    });
    await assert.rejects(down.evaluate(req()), /no session store/);
});
