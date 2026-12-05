// ISP Proxy IP, a paid plan's `is_ispproxy` and its `ispproxy` detail: absent where the plan
// lacks it, `{}` while the flag is false, every key otherwise, and a level it was not built
// with handed back as served.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { VPNDetection } from '../dist/index.js';
import { createCore } from '../dist/middleware/index.js';

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
const FULL = data.lookup.find((c) => c.name === 'max-full-shape').body;
const IP = FULL.ip;

const serving = (body) => new VPNDetection({
    apiKey: 'key', cache: false, retries: 0,
    fetch: async () => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } }),
});

test('a populated ispproxy carries every key, beside mobproxy in the answer', async () => {
    assert.equal(FULL.is_ispproxy, true);
    const r = await serving(FULL).lookup(IP);
    assert.equal(r.isIspproxy, true);
    assert.deepEqual(r.ispproxy, FULL.ispproxy);
    assert.deepEqual(Object.keys(r.ispproxy).sort(), ['confidence', 'first_seen', 'last_seen', 'provider', 'provider_name']);
    assert.equal('hits' in r.ispproxy, false, 'its own shape, with no hits');
    assert.equal(r.raw.ispproxy.provider, FULL.ispproxy.provider);
    assert.equal(r.raw.is_ispproxy, true);
});

test('a false flag carries an empty ispproxy, and an answer without either reads them absent', async () => {
    const no = await serving({ ip: IP, is_vpn: false, is_ispproxy: false, ispproxy: {} }).lookup(IP);
    assert.equal(no.isIspproxy, false);
    assert.deepEqual(no.ispproxy, {});
    const free = await serving({ ip: IP, is_vpn: false }).lookup(IP);
    assert.equal(free.isIspproxy, undefined);
    assert.equal(free.ispproxy, undefined);
    assert.equal('isIspproxy' in free, false);
    assert.equal('ispproxy' in free, false);
});

test('an unattributed ispproxy keeps its empty provider, and a level it was not built with comes back as served', async () => {
    const served = { provider: '', provider_name: '', first_seen: '2026-12-03', last_seen: '2026-12-03', confidence: 'certain' };
    const r = await serving({ ip: IP, is_vpn: false, is_ispproxy: true, ispproxy: served }).lookup(IP);
    assert.equal(r.ispproxy.provider, '');
    assert.equal(r.ispproxy.confidence, 'certain');
    assert.deepEqual(r.ispproxy, served);
    for (const confidence of ['high', 'medium', 'low']) {
        const level = await serving({ ip: IP, is_vpn: false, is_ispproxy: true, ispproxy: { ...served, confidence: confidence } }).lookup(IP);
        assert.equal(level.ispproxy.confidence, confidence);
    }
});

test('a bogon is answered locally with the flag false and the detail empty', async () => {
    const r = await new VPNDetection().lookup('10.0.0.1');
    assert.equal(r.isIspproxy, false);
    assert.deepEqual(r.ispproxy, {});
    assert.equal(r.raw.is_ispproxy, false);
    assert.deepEqual(r.raw.ispproxy, {});
});

// A condition names a member the core matches as served: isIspproxy blocks an ISP proxy's address
// and an ispproxy term reads its detail, from a public peer, with no plan gap reported.
test('a condition on isIspproxy or ispproxy matches from a public peer', async () => {
    const view = { header: () => undefined, frameworkIp: () => IP };
    const decide = async (blockCondition, body) => {
        const warned = [];
        const core = createCore({ client: serving(body), blockCondition: blockCondition, onWarn: (m) => warned.push(m) }, () => IP);
        const out = await core.evaluate(view);
        assert.deepEqual(warned, [], 'the plan serves the member');
        return out.blocked;
    };
    assert.equal(await decide({ isIspproxy: true }, FULL), true);
    assert.equal(await decide({ isIspproxy: true }, { ...FULL, is_ispproxy: false, ispproxy: {} }), false);
    assert.equal(await decide({ ispproxy: { confidence: ['high', 'medium'] } }, FULL), true);
    assert.equal(await decide({ ispproxy: { confidence: 'high' } }, FULL), false);
    assert.equal(await decide({ ispproxy: { provider: 'brightdata' } }, FULL), true);

    const warned = [];
    const free = createCore({
        client: serving({ ip: IP, is_vpn: false }), blockCondition: { isIspproxy: true }, onWarn: (m) => warned.push(m),
    }, () => IP);
    const out = await free.evaluate(view);
    assert.equal(out.blocked, false);
    assert.match(warned.join(), /isIspproxy/, 'a free key lacks the member, a plan gap');
});
