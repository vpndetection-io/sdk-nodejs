// The corpus's `ipv6Spellings` groups each hold ONE address written several ways: one cache entry,
// one request and one bound of crawler agents, whichever way it arrives.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { VPNDetection } from '../dist/index.js';
import { bindSelectors, createCore, MAX_AGENTS_PER_ADDRESS } from '../dist/middleware/index.js';

const GROUPS = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8')).ipv6Spellings;

const PEER = '66.249.66.1';
const crawler = (n) => `Mozilla/5.0 (compatible; Examplebot/${n}.0)`;
const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status: status, headers: { 'content-type': 'application/json' },
});

// An origin that answers any address as itself, `bot.verified` true, and records every request: the
// address a lookup names, the addresses and agents a batch carries, and the agent a lookup sends.
function origin() {
    const seen = [];
    const fetch = async (input) => {
        const url = new URL(input.url);
        if (url.pathname === '/batch') {
            const body = JSON.parse(await input.text());
            seen.push({ ips: body.ips, agents: body.user_agents });
            const results = Object.fromEntries(body.ips.map((ip) => [ip, { ip: ip, is_vpn: false, bot: { verified: true } }]));
            return json({ results: results, errors: {} });
        }
        const ip = decodeURIComponent(url.pathname.slice(1));
        seen.push({ ip: ip, agent: url.searchParams.get('user_agent') });
        return json({ ip: ip, is_vpn: false, bot: { verified: true } });
    };
    return { seen: seen, client: (options = {}) => new VPNDetection({ apiKey: 'k', fetch: fetch, ...options }) };
}

test('the corpus holds spellings of one address, so the tests below have something to prove', () => {
    assert.ok(GROUPS.length > 0);
    for (const g of GROUPS) {
        assert.ok(g.ips.length > 1, g.carries);
    }
});

test('every spelling of an IPv6 address looked up on one client is one request, for the canonical text', async () => {
    for (const g of GROUPS) {
        const o = origin();
        const client = o.client();
        for (const ip of g.ips) {
            assert.equal((await client.lookup(ip)).ip, g.carries, `${ip}: ${g.why}`);
        }
        assert.deepEqual(o.seen.map((r) => r.ip), [g.carries], g.why);
    }
});

test('spellings looked up at once share the request that is in flight', async () => {
    for (const g of GROUPS) {
        const o = origin();
        const client = o.client();
        const answers = await Promise.all(g.ips.map((ip) => client.lookup(ip)));
        assert.deepEqual(answers.map((r) => r.ip), g.ips.map(() => g.carries), g.why);
        assert.deepEqual(o.seen.map((r) => r.ip), [g.carries], g.why);
    }
});

test('with no cache each spelling is still sent as the canonical text', async () => {
    for (const g of GROUPS) {
        const o = origin();
        const client = o.client({ cache: false });
        for (const ip of g.ips) {
            await client.lookup(ip);
        }
        assert.deepEqual(o.seen.map((r) => r.ip), g.ips.map(() => g.carries), g.why);
    }
});

test('a batch of spellings sends the address once and keys the answer by each spelling as passed', async () => {
    for (const g of GROUPS) {
        for (const cache of [undefined, false]) {
            const o = origin();
            const out = await o.client({ cache: cache }).lookupBatch(g.ips);
            assert.deepEqual(o.seen.map((r) => r.ips), [[g.carries]], g.why);
            assert.deepEqual([...out.keys()], g.ips, g.why);
            for (const [ip, answer] of out) {
                assert.equal(answer.ip, g.carries, `${ip}: ${g.why}`);
            }
        }
    }
});

test('a batch and a lookup of other spellings share one entry', async () => {
    for (const g of GROUPS) {
        const o = origin();
        const client = o.client();
        await client.lookupBatch(g.ips.slice(0, 1));
        await client.lookup(g.ips.at(-1));
        const out = await client.lookupBatch(g.ips);
        assert.equal(o.seen.length, 1, g.why);
        assert.deepEqual([...out.keys()], g.ips, g.why);
    }
});

test('a batch\'s user agents are keyed by the canonical text, whichever spelling names the address', async () => {
    for (const g of GROUPS) {
        const o = origin();
        await o.client({ cache: false }).lookupBatch(g.ips, { userAgents: { [g.ips.at(-1)]: crawler(1) } });
        assert.deepEqual(o.seen.map((r) => r.ips), [[g.carries]], g.why);
        assert.deepEqual(o.seen.map((r) => r.agents), [{ [g.carries]: crawler(1) }], g.why);
    }
});

// A bogon is answered locally in whatever spelling it came, and its answer carries that spelling.
test('a bogon is answered locally, naming the address as it came', async () => {
    const o = origin();
    const client = o.client();
    for (const ip of ['0:0:0:0:0:0:0:1', '::1', 'FE80:0:0:0:0:0:0:1', 'fe80::0001']) {
        assert.equal((await client.lookup(ip)).ip, ip);
        assert.equal((await client.lookup(ip)).isBogon, true, ip);
    }
    const out = await client.lookupBatch(['0:0:0:0:0:0:0:1', '::1']);
    assert.deepEqual([...out.keys()], ['0:0:0:0:0:0:0:1', '::1']);
    assert.equal(out.get('0:0:0:0:0:0:0:1').ip, '0:0:0:0:0:0:0:1');
    assert.deepEqual(o.seen, []);
});

// What is no address is never read as one it is not, and never sent. A zoned public address is one, sent
// as passed.
test('a string that is no IPv6 address is refused, and a zoned one is sent as given', async () => {
    const o = origin();
    const client = o.client({ cache: false });
    const odd = ['2606:4700::1::2', '2001:db8::g', '12345::1', '1:2:3:4:5:6:7:8:9', '::1.2.3', ' 2001:db8::1'];
    for (const ip of odd) {
        await assert.rejects(client.lookup(ip), { kind: 'bad_request', message: 'not a valid IP address' }, ip);
    }
    assert.deepEqual(o.seen, []);
    await client.lookup('2606:4700::1A%eth0');
    assert.deepEqual(o.seen.map((r) => r.ip), ['2606:4700::1A%eth0']);
});

test('the spellings of one address share one bound of crawler agents', async () => {
    assert.equal(MAX_AGENTS_PER_ADDRESS, 4);
    const selectors = bindSelectors((req) => ({ header: (name) => req.headers[name.toLowerCase()], frameworkIp: () => req.ip }));
    for (const g of GROUPS) {
        const o = origin();
        const core = createCore({
            client: o.client(), blockCondition: { isBot: true }, allowBots: true, onWarn: () => {},
        }, selectors.headerIpSelector('x-real-ip'), selectors.userAgentSelector);
        let n = 0;
        for (const ip of g.ips) {
            for (let a = 1; a <= 5; a++) {
                const lookup = await core.evaluate({
                    ip: PEER, headers: { 'x-real-ip': ip, 'user-agent': crawler(++n) },
                });
                assert.equal(lookup.blocked, false, `${ip}: the answer is a verified bot's, past the bound or not`);
            }
        }
        const sent = o.seen.filter((r) => r.agent !== null).map((r) => r.agent);
        assert.equal(sent.length, MAX_AGENTS_PER_ADDRESS, `${g.ips.length} spellings sent ${sent.length} agents: ${g.why}`);
    }
});
