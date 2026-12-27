// A Cloudflare Worker drops a timer still pending when its request ends. Both caches must go on expiring
// where no timer ever runs, so here none does and only the clock moves.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { VPNDetection } from '../dist/index.js';
import { bindSelectors, createCore, MAX_AGENTS_PER_ADDRESS } from '../dist/middleware/index.js';

const HOUR = 60 * 60 * 1000;
const PEER = '66.249.66.1';

// No timer runs from here on, and the clock a cache reads is this one.
function frozenTimers(t) {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const clock = { now: 1000 };
    t.mock.method(performance, 'now', () => clock.now);
    return clock;
}

function origin() {
    const agents = [];
    const fetch = async (input) => {
        const url = new URL(input.url);
        agents.push(url.searchParams.get('user_agent'));
        return Response.json({ ip: url.pathname.split('/').pop(), is_vpn: false });
    };
    return { agents: agents, fetch: fetch };
}

test('a cached answer past its TTL is asked for again where no timer runs', async (t) => {
    const clock = frozenTimers(t);
    const server = origin();
    const client = new VPNDetection({ fetch: server.fetch, cache: { ttlMs: 5000 } });

    await client.lookup(PEER);
    // A cached read, which is what reads the clock.
    await client.lookup(PEER);
    assert.equal(server.agents.length, 1);
    clock.now += 5001;
    await client.lookup(PEER);
    assert.equal(server.agents.length, 2);
});

test('an address\'s crawler agents end after the hour where no timer runs', async (t) => {
    const clock = frozenTimers(t);
    const server = origin();
    const { defaultIpSelector, userAgentSelector } = bindSelectors(
        (req) => ({ header: (name) => req.headers[name], frameworkIp: () => PEER }),
    );
    const core = createCore(
        { client: new VPNDetection({ fetch: server.fetch, cache: false }), allowBots: true, onWarn: () => {} },
        defaultIpSelector, userAgentSelector,
    );
    const sent = async (n) => {
        await core.evaluate({ headers: { 'user-agent': `Mozilla/5.0 (compatible; Examplebot/${n}.0)` } });
        return server.agents.at(-1) !== null;
    };

    for (let n = 0; n < MAX_AGENTS_PER_ADDRESS; n++) {
        assert.equal(await sent(n), true, `agent ${n}`);
    }
    assert.equal(await sent('past'), false);
    clock.now += HOUR + 1;
    assert.equal(await sent('later'), true);
});
