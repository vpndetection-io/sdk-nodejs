// The framework-agnostic middleware core, against the shared corpus plus the
// Node-specific parts of it (the deadline, fail-open, the selectors).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError, isBogon } from '../dist/index.js';
import {
    bindSelectors, createCore, matchesCondition, missingMembers,
} from '../dist/middleware/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));

// The corpus speaks the wire's names so every language can read it. Only the
// top-level members are renamed here, exactly as a response is: the detail
// objects keep their wire keys in this SDK too.
const MEMBER = {
    is_vpn: 'isVpn', is_hosting: 'isHosting', is_relay: 'isRelay', is_tor: 'isTor',
    is_cdn: 'isCdn', is_resproxy: 'isResproxy', is_dcproxy: 'isDcproxy', is_mobproxy: 'isMobproxy',
    is_pubproxy: 'isPubproxy', is_anycast: 'isAnycast', is_carrier: 'isCarrier', is_satellite: 'isSatellite',
    is_ssh: 'isSsh', is_smtp: 'isSmtp', is_web: 'isWeb', is_dns_resolver: 'isDnsResolver',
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

// The AS's type is a paid plan's, and the free plan's answer lacks it. `Result` keeps it a string, so it reads
// '' there, and the core must go by what the API sent: '' is no value, so no condition may match it, and one
// naming the member is reported by its path, from the cache as from the wire.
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
            assert.equal(result.asn.type, '', label);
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

// `is_vpn` is absent from a free key's answer past its organization's full answers for the day. `Result` reads
// it `false`, so the core goes by what the API sent: the term can never match, and is a plan gap, from the
// cache as from the wire. A paid key past its overage cap still carries it.
test('a condition on is_vpn never matches an answer that lacks it, and is reported as a plan gap', async () => {
    const bodies = Object.fromEntries(data.lookup.map((c) => [c.name, c.body]));
    const basics = bodies['free-key-basics'];
    assert.ok(!('is_vpn' in basics), 'the corpus answer lacks is_vpn');
    const conditions = [{ isVpn: true }, { isVpn: [true] }, [{ isVpn: true }, { isTor: true }]];
    for (const condition of conditions) {
        const label = JSON.stringify(condition);
        for (const cache of [false, undefined]) {
            const client = clientServing(basics, { cache: cache });
            const result = await client.lookup(basics.ip);
            assert.equal(result.isVpn, false, label);
            assert.equal('is_vpn' in result.raw, false, label);
            const warned = [];
            const core = createCore({
                client: client, blockCondition: condition, onWarn: (m) => warned.push(m),
            }, defaultIpSelector);
            // Twice, so the second is a cached answer where the client caches.
            for (const round of [1, 2]) {
                const out = await core.evaluate(req({}, basics.ip));
                assert.equal(out.blocked, false, `${label} round ${round}`);
                assert.equal(out.result.isVpn, false, `${label} round ${round}`);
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
        client: clientServing(basics), blockCondition: [{ isVpn: true }, { isRelay: false }], onWarn: () => {},
    }, defaultIpSelector);
    assert.equal((await other.evaluate(req({}, basics.ip))).blocked, true);

    // An answer that carries is_vpn is judged on it, a paid key's past its overage cap included.
    for (const name of ['cap-reached-answer', 'free-key-full-answer']) {
        const served = bodies[name];
        assert.equal(typeof served.is_vpn, 'boolean', name);
        const warned = [];
        const core = createCore({
            client: clientServing(served), blockCondition: { isVpn: true }, onWarn: (m) => warned.push(m),
        }, defaultIpSelector);
        const out = await core.evaluate(req({}, served.ip));
        assert.equal(out.blocked, served.is_vpn, name);
        assert.deepEqual(warned, [], name);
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
function req(headers = {}, ip = '45.83.91.1') {
    return { headers: headers, ip: ip };
}

const view = (r) => ({
    header: (name) => r.headers[name.toLowerCase()],
    frameworkIp: () => r.ip,
});
const { defaultIpSelector, xffIpSelector, headerIpSelector } = bindSelectors(view);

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

// A server listening on :: reports an IPv4 visitor as ::ffff:a.b.c.d. Through
// 5.3.1 that form was a bogon, so every IPv4 visitor passed unlooked-up and
// unblocked, with a warning blaming a proxy that was not there.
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
        { blockCondition: { isVpn: true }, onWarn: (m) => warnings.push(m) },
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
