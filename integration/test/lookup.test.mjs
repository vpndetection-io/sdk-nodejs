// The published package looking addresses up against the staging API.
//
// Nothing here pins a field COUNT. The tiers are asserted as a RELATION -
// each one serves a superset of the tier below it - so a pricing change stays a
// pricing change instead of arriving as a red SDK build. What a served answer
// must satisfy on every tier: `ip` always, and `is_vpn` unless `cap_reached` is true; a present flag is a real
// boolean; a field a higher tier serves is ABSENT on a lower one rather than
// false; a populated detail object carries its documented keys; an empty one
// means its flag is false.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError, isBogon } from 'vpndetection';

import {
    INSTALLED_VERSION, MEMBERS, PROBE, RAISES_CAPPED, READS_ABSENT_IS_VPN, READS_NETWORK_MEMBERS, RESULT_PROP, STAGING,
    answerFor, assertServedByTier, assertShape, clientFor, detailProp, flagProp, isCapped,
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
        // cap_reached marks an answer to a key, and no other: it is not a field a tier serves.
        const fields = new Set(Object.keys(fixture.result.raw).filter((f) => f !== 'cap_reached'));
        // A free key past its organization's full answers for the day gets the basics, which leave out the
        // `is_vpn` that no key's answer does.
        const basics = fixture.result.raw.cap_reached === true;
        console.log(`${rung.tier}: ${fields.size} fields${basics ? ' (the basics)' : ''}`);
        if (below !== null) {
            for (const field of below.fields) {
                if (basics && field === 'is_vpn') {
                    continue;
                }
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

test("a free-plan key's answer has every field, or raises as the basics, and says which", { skip: skipFor(FREE_RUNG) }, async () => {
    const fixture = await answerFor(FREE_RUNG);
    const raw = fixture.result.raw;

    assert.equal(typeof raw.cap_reached, 'boolean', 'a key\'s answer carries cap_reached');
    // Every field on the organization's first lookups of the UTC day, and the basics after, which a
    // 6.0.0 client raises as quota_exceeded with the answer as `result`: which half a run sees depends on
    // that organization.
    assert.equal('is_hosting' in raw, !raw.cap_reached, 'is_hosting is served exactly while the day\'s full answers last');
    assert.equal('is_vpn' in raw, !raw.cap_reached, 'is_vpn is served exactly while the day\'s full answers last');
    if (RAISES_CAPPED) {
        assert.equal(fixture.capped, raw.cap_reached, 'a capped answer raises, and a full one does not');
    }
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
    if (RAISES_CAPPED && answer instanceof Error && isCapped(answer)) {
        // The organization is past its day: that entry is the raised quota_exceeded, with the basics as its result.
        assert.equal(answer.result.raw.cap_reached, true);
        return;
    }
    assert.ok(!(answer instanceof Error), `${PROBE} failed: ${answer?.message}`);
    assert.equal(answer.raw.cap_reached, false);
});

test('a field a higher tier serves is absent on a lower one, never false', { skip: LADDER }, async () => {
    const fixtures = [];
    for (const rung of observableRungs()) {
        fixtures.push(await answerFor(rung));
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
            // A capped key's basics lack `is_vpn`: absent from 6.0.0, and `false` before, which typed it a boolean.
            if (field === 'is_vpn' && READS_ABSENT_IS_VPN) {
                assert.equal(lower.result.raw.cap_reached, true, `${lower.rung.tier} lacks is_vpn without saying so`);
                assert.equal(lower.result.isVpn, RAISES_CAPPED ? undefined : false, 'a missing is_vpn reads absent');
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
