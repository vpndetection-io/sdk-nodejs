// What a capped answer raises, as a class a catch can name: `CappedAnswerError` is a
// `VPNDetectionError` of kind `quota_exceeded`, and no client option turns the raise off.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import * as sdk from '../dist/index.js';

const { CappedAnswerError, VPNDetection, VPNDetectionError } = sdk;

const data = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8'));
const CAPPED = data.lookup.find((c) => c.name === 'free-key-basics').body;
const IP = CAPPED.ip;

const serving = (body, options = {}) => new VPNDetection({
    apiKey: 'key', fetch: async () => Response.json(body), ...options,
});

test('a capped lookup raises a CappedAnswerError a catch can name, with the basics as its result', async () => {
    let caught;
    try {
        await serving(CAPPED).lookup(IP);
    } catch (err) {
        caught = err;
    }
    assert.ok(caught instanceof VPNDetectionError);
    assert.ok(CappedAnswerError !== undefined && caught instanceof CappedAnswerError, 'CappedAnswerError is exported');
    assert.equal(caught.kind, 'quota_exceeded');
    assert.equal(caught.retryable, false);
    assert.equal(caught.status, 200);
    assert.equal(caught.result.ip, IP);
    assert.equal(caught.result.isTor, false);
    assert.equal(caught.result.asn.name, CAPPED.asn.name);
    assert.equal(caught.result.isVpn, undefined);
    assert.equal(caught.result.asn.type, undefined);
    assert.equal('trialExpired' in caught.result, false);
});

test('no option turns the raise off, and a full answer or a keyless one never raises', async () => {
    for (const options of [{ cache: false }, { retries: 0 }, { cache: { ttlMs: 1000 } }]) {
        await assert.rejects(() => serving(CAPPED, options).lookup(IP), (err) => err.kind === 'quota_exceeded');
    }
    const full = await serving({ ip: IP, is_vpn: true, cap_reached: false }).lookup(IP);
    assert.equal(full.capReached, false);
    assert.equal(full.isVpn, true);
    const keyless = await new VPNDetection({ fetch: async () => Response.json({ ip: IP, is_vpn: false }) }).lookup(IP);
    assert.equal(keyless.capReached, undefined);
    const bogon = await new VPNDetection().lookup('10.0.0.1');
    assert.equal(bogon.capReached, undefined);
});

test('a 429 quota_exceeded carries no result, and the capped one is the same kind', async () => {
    const spent = new VPNDetection({
        retries: 0, fetch: async () => new Response(JSON.stringify({ error: 'quota' }), { status: 429 }),
    });
    await assert.rejects(() => spent.lookup(IP), (err) => {
        assert.equal(err.kind, 'quota_exceeded');
        assert.equal(err.status, 429);
        assert.equal(err.result, undefined);
        assert.equal(err instanceof VPNDetectionError, true);
        return true;
    });
});
