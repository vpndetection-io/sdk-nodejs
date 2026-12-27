// The published package looking addresses up against the staging API.
//
// Nothing here pins a field COUNT. The tiers are asserted as a RELATION -
// each one serves a superset of the tier below it - so a pricing change stays a
// pricing change instead of arriving as a red SDK build. What a served answer
// must satisfy on every tier: `ip` and `is_vpn` always; a present flag is a real
// boolean; a field a higher tier serves is ABSENT on a lower one rather than
// false; a populated detail object carries its documented keys; an empty one
// means its flag is false.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError, isBogon } from 'vpndetection';

import {
    INSTALLED_VERSION, MEMBERS, PROBE, READS_NETWORK_MEMBERS, RESULT_PROP, STAGING,
    answerFor, assertServedByTier, assertShape, clientFor, detailProp, flagProp, isSpent,
} from '../lib/staging.mjs';
import { RUNGS, UNAUTH_RUNG, observableRungs, skipFor } from '../lib/tiers.mjs';

// The ladder needs two rungs to say anything. The unauthenticated one is always
// there, so this only fires when no tier secret at all is configured.
const LADDER = observableRungs().length > 1
    ? false
    : 'no tier secret is set, so there is no ladder to compare';

test('a lookup without a key answers ip and is_vpn at the least', async () => {
    const fixture = await answerFor(UNAUTH_RUNG);

    assert.equal(fixture.result.raw.ip, PROBE);
    assert.equal(typeof fixture.result.raw.is_vpn, 'boolean');
    assert.equal(typeof fixture.result.isVpn, 'boolean');
    assertServedByTier(fixture);
    console.log(`testing vpndetection@${INSTALLED_VERSION} against ${STAGING}`);
});

for (const rung of RUNGS.filter((r) => r.secret !== null)) {
    test(`a ${rung.tier} key reaches the wire and its answer keeps the shape`,
        { skip: skipFor(rung) }, async () => {
            assertServedByTier(await answerFor(rung));
        });
}

test('each tier serves a superset of the tier below', { skip: LADDER }, async () => {
    let below = null;
    for (const rung of observableRungs()) {
        const fixture = await answerFor(rung);
        if (fixture.spent) {
            console.log(`${rung.tier}: its organization's quota is spent, so there is no answer to compare`);
            continue;
        }
        // cap_reached, which an answer to a key may carry, is not a field a tier serves.
        const fields = new Set(Object.keys(fixture.result.raw).filter((f) => f !== 'cap_reached'));
        console.log(`${rung.tier}: ${fields.size} fields`);
        if (below !== null) {
            for (const field of below.fields) {
                assert.ok(fields.has(field), `${rung.tier} drops ${field}, which ${below.tier} serves`);
            }
            // Without this a suite in which every key resolved to the same plan
            // would pass: identical sets satisfy containment in both directions.
            if (rung.widens) {
                assert.ok(
                    fields.size > below.fields.size,
                    `${rung.tier} answers no more fields than ${below.tier}`,
                );
            }
        }
        if (rung.tier !== 'free') {
            below = { tier: rung.tier, fields: fields };
        }
    }
});

const FREE_RUNG = RUNGS.find((rung) => rung.tier === 'free');

// The free plan answers the core answer on its organization's quota, no paid field ever, and a 429 past it.
const PAID_FIELDS = [
    'is_hosting', 'is_cdn', 'is_bot', 'is_resproxy', 'is_dcproxy', 'is_mobproxy', 'is_ispproxy', 'is_pubproxy',
    'ispproxy', 'company', 'abuse',
];

test("a free-plan key's answer is the core answer with no paid field, or its quota is spent", { skip: skipFor(FREE_RUNG) }, async () => {
    const fixture = await answerFor(FREE_RUNG);
    if (fixture.spent) {
        // The organization's quota is spent: a 429 without Retry-After, never retried, until the quota resets.
        assert.ok(fixture.carriedKey, 'the key never reached the wire');
        return;
    }
    const raw = fixture.result.raw;

    assert.notEqual(raw.cap_reached, true, 'a free key\'s answer is never a capped one');
    assert.equal(fixture.capped, false, 'nothing raises while the quota lasts');
    assert.equal(typeof raw.is_vpn, 'boolean', 'the core answer carries is_vpn');
    for (const field of PAID_FIELDS) {
        assert.ok(!(field in raw), `${field} is a paid field, so a free key is never served it`);
    }
    assert.ok(!('type' in raw.asn), 'the AS\'s type is a paid field');
    assert.ok(!('city' in raw.location), 'the city is a paid field');
});

test("a free-plan key's batch of two is refused as a bad request, once", { skip: skipFor(FREE_RUNG) }, async () => {
    const sent = [];
    const free = clientFor(FREE_RUNG, (fact) => sent.push(fact));

    const got = await free.lookupBatch([PROBE, '8.8.8.8']);

    for (const ip of [PROBE, '8.8.8.8']) {
        const refused = got.get(ip);
        assert.ok(refused instanceof VPNDetectionError, `${ip}: a free-plan key's batch of two must fail`);
        assert.equal(refused.kind, 'bad_request');
        assert.equal(refused.status, 402);
        assert.equal(refused.retryable, false);
    }
    assert.deepEqual(sent.map((fact) => fact.path), ['/batch'], 'one request, never retried');
});

test("a free-plan key's batch of one is answered", { skip: skipFor(FREE_RUNG) }, async () => {
    const got = await clientFor(FREE_RUNG).lookupBatch([PROBE]);

    const answer = got.get(PROBE);
    if (answer instanceof Error && isSpent(answer)) {
        // The organization's quota is spent: that entry is its own quota_exceeded, and the batch still returned.
        return;
    }
    assert.ok(!(answer instanceof Error), `${PROBE} failed: ${answer?.message}`);
    assert.equal(answer.raw.ip, PROBE);
    assert.notEqual(answer.raw.cap_reached, true, 'the batch\'s answer is never a capped one');
});

test('a field a higher tier serves is absent on a lower one, never false', { skip: LADDER }, async () => {
    const fixtures = [];
    for (const rung of observableRungs()) {
        const fixture = await answerFor(rung);
        if (!fixture.spent) {
            fixtures.push(fixture);
        }
    }

    for (const { rung, result } of fixtures) {
        // The mapper copies on key PRESENCE, not on truthiness, so a plan that
        // includes a flag and answers `false` must keep it.
        for (const field of Object.keys(result.raw)) {
            const prop = RESULT_PROP[field];
            if (prop !== undefined) {
                assert.ok(prop in result, `${rung.tier} serves ${field} and the client dropped it`);
            }
        }
    }

    for (let i = 0; i < fixtures.length - 1; i++) {
        const lower = fixtures[i];
        const higher = new Set(fixtures.slice(i + 1).flatMap((f) => Object.keys(f.result.raw)));
        for (const field of higher) {
            const prop = RESULT_PROP[field];
            if (field in lower.result.raw || prop === undefined) {
                continue;
            }
            assert.ok(
                !(prop in lower.result),
                `${field} is not in the ${lower.rung.tier} plan, so ${prop} must not exist on the result`,
            );
            assert.equal(
                lower.result[prop], undefined,
                `${field} is not in the ${lower.rung.tier} plan, so ${prop} must not read as anything`,
            );
        }
    }
});

test('a bogon is answered without touching the network', async () => {
    const offline = new VPNDetection({
        baseUrl: STAGING,
        fetch: () => {
            throw new Error('the bogon path reached the network');
        },
    });

    const r = await offline.lookup('10.0.0.1');

    assert.equal(r.isBogon, true);
    assert.equal(r.isVpn, false);
    assert.equal(isBogon('10.0.0.1'), true, 'the standalone export must agree');
    for (const name of Object.keys(MEMBERS)) {
        assert.equal(r[flagProp(name)], false, `${flagProp(name)} must be present and false on a bogon`);
        assert.deepEqual(r[detailProp(name)], {}, `${name} must be present and empty on a bogon`);
    }
    if (READS_NETWORK_MEMBERS) {
        assert.equal(r.isAnycast, false, 'isAnycast must be present and false on a bogon');
        assert.equal(r.isWeb, false, 'isWeb must be present and false on a bogon');
        assert.deepEqual(r.web, [], 'web must be present and an empty list on a bogon');
        assert.equal(r.hostname, '', 'hostname must be present and empty on a bogon');
    }
});

test('a batch without a key is refused as unauthorized, once, and its bogon still answered', async () => {
    const sent = [];
    const keyless = clientFor(UNAUTH_RUNG, (fact) => sent.push(fact));

    // Two addresses on the wire: a keyless batch of one is answered as its lookup.
    const got = await keyless.lookupBatch([PROBE, '8.8.8.8', '10.0.0.1']);

    assert.equal(got.get('10.0.0.1').isBogon, true);
    const refused = got.get(PROBE);
    assert.ok(refused instanceof VPNDetectionError, 'a batch without a key must fail');
    assert.equal(refused.kind, 'unauthorized');
    assert.equal(refused.status, 401);
    assert.equal(refused.retryable, false);
    assert.deepEqual(sent.map((fact) => fact.path), ['/batch'], 'one request, never retried');
});

const PAID_RUNG = RUNGS.find((rung) => rung.tier === 'starter');

test('a batch collapses duplicates and keeps bogons off the wire', { skip: skipFor(PAID_RUNG) }, async () => {
    // A batch needs a paid plan, and starter is the cheapest. Asserted per request
    // rather than on a count, so a retry against a wobbling staging cannot read as
    // a failure to deduplicate.
    const sent = [];
    const counting = clientFor(PAID_RUNG, (fact) => sent.push(fact));

    const got = await counting.lookupBatch([PROBE, '8.8.8.8', PROBE, '10.0.0.1', '8.8.8.8']);

    assert.deepEqual([...got.keys()], [PROBE, '8.8.8.8', '10.0.0.1']);
    assert.ok(sent.length > 0, 'the batch reached nothing');
    for (const fact of sent) {
        assert.ok(fact.carriedKey, 'the paid key reached the wire');
        assert.equal(fact.path, '/batch', 'one POST /batch per chunk, never a lookup per address');
        assert.deepEqual([...fact.ips].sort(), [PROBE, '8.8.8.8'].sort(), 'what the chunk carried');
    }
    assert.equal(got.get('10.0.0.1').isBogon, true);
    for (const ip of [PROBE, '8.8.8.8']) {
        assert.ok(!(got.get(ip) instanceof Error), `${ip} failed`);
        assertShape(got.get(ip));
    }
});
