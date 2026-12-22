// A capped answer ends once the quota resets or the plan changes, so it is cached for a minute at most
// rather than for the client's TTL.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection, VPNDetectionError } from '../dist/index.js';

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

const FLAGS = {
    '45.83.91.1': {},
    '45.83.91.2': { cap_reached: false },
    '45.83.91.3': { cap_reached: true },
};

// Answers a lookup and a batch with each address's flags, counting requests.
function api() {
    const state = { requests: 0 };
    const answer = (ip) => ({ ip: ip, is_vpn: false, ...FLAGS[ip] });
    const fetch = async (input) => {
        state.requests += 1;
        const path = new URL(input.url).pathname;
        if (path === '/batch') {
            const ips = JSON.parse(await input.text()).ips;
            return Response.json({ results: Object.fromEntries(ips.map((ip) => [ip, answer(ip)])), errors: {} });
        }
        return Response.json(answer(decodeURIComponent(path.slice(1))));
    };
    return { fetch: fetch, state: state };
}

const CASES = [
    ['45.83.91.1', HOUR, HOUR],
    ['45.83.91.2', HOUR, HOUR],
    ['45.83.91.3', HOUR, MINUTE],
    ['45.83.91.3', 5000, 5000],
    ['45.83.91.1', 5000, 5000],
];

for (const how of ['lookup', 'lookupBatch']) {
    test(`${how}: each answer is cached as long as its flags allow`, async () => {
        for (const [ip, ttlMs, want] of CASES) {
            const client = new VPNDetection({ fetch: api().fetch, cache: { ttlMs: ttlMs } });

            // A capped answer is held all the same, though the call raises with it.
            if (how === 'lookup') {
                await client.lookup(ip).catch((err) => assert.equal(err.kind, 'quota_exceeded'));
            } else {
                await client.lookupBatch([ip, '45.83.91.1']);
            }

            const left = client.cache.getRemainingTTL(ip);
            assert.ok(left <= want && left > want - 1000, `${ip} under ${ttlMs} ms held ${left} ms`);
        }
    });
}

test('a capped answer is still cached, so a repeat sends nothing and raises again', async () => {
    const server = api();
    const client = new VPNDetection({ fetch: server.fetch });

    for (const call of [1, 2]) {
        await assert.rejects(() => client.lookup('45.83.91.3'), (err) => {
            assert.equal(err.kind, 'quota_exceeded', `call ${call}`);
            assert.equal(err.result.capReached, true, `call ${call}`);
            return true;
        });
    }

    assert.equal(server.state.requests, 1);
});

// lru-cache reads a zero or NaN TTL as none, so a reduced answer would stay for good,
// and a zero size as no bound.
test('a cache TTL or size that is not a whole number from 1 is refused where it is set', () => {
    const refused = [
        ['ttlMs', 0], ['ttlMs', NaN], ['ttlMs', -1], ['ttlMs', 1.5], ['ttlMs', Infinity], ['ttlMs', '1000'],
        ['max', 0], ['max', NaN], ['max', -1], ['max', 1.5], ['max', Infinity], ['max', '10'],
    ];
    for (const [name, value] of refused) {
        assert.throws(() => new VPNDetection({ fetch: api().fetch, cache: { [name]: value } }), (err) => {
            assert.ok(err instanceof VPNDetectionError, `${name} ${String(value)}: wrong error type`);
            assert.equal(err.kind, 'bad_request', `${name} ${String(value)}`);
            assert.match(err.message, new RegExp(`cache\\.${name}`), `${name} ${String(value)}`);
            return true;
        });
    }
    for (const cache of [{ ttlMs: null, max: null }, { ttlMs: 1, max: 1 }, false]) {
        assert.doesNotThrow(() => new VPNDetection({ fetch: api().fetch, cache: cache }));
    }
});

// The cache is allocated for its size when it is built: through 6.2.1 a max of 2^32 threw a bare
// RangeError, and one of 100 million ran the process out of memory.
test('a cache size past 2^24 is refused where it is set, and 2^24 is not', () => {
    for (const max of [2 ** 24 + 1, 2 ** 32, Number.MAX_SAFE_INTEGER]) {
        assert.throws(() => new VPNDetection({ fetch: api().fetch, cache: { max: max } }), (err) => {
            assert.ok(err instanceof VPNDetectionError, `max ${max}: wrong error type`);
            assert.deepEqual([err.kind, err.message], ['bad_request', 'cache.max must be at most 16777216']);
            return true;
        });
    }
    // Allowed, and held to what a full cache can evict from: past 2^23 a set threw a bare RangeError.
    assert.equal(new VPNDetection({ fetch: api().fetch, cache: { max: 2 ** 24 } }).cache.max, 2 ** 23);
});

test('a null cache TTL or size reads as the default', async () => {
    const client = new VPNDetection({ fetch: api().fetch, cache: { ttlMs: null, max: null } });

    await client.lookup('45.83.91.1');

    assert.equal(client.cache.max, 10_000);
    const left = client.cache.getRemainingTTL('45.83.91.1');
    assert.ok(left <= HOUR && left > HOUR - 1000, `held ${left} ms`);
});
