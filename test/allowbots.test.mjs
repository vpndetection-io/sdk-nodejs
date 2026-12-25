// `allowBots`: a crawler's User-Agent sent with its lookup, at most four an address, and a verified
// crawler let through whatever the condition matches. Every request here comes
// from a public peer, since a bogon is answered locally and would pass vacuously,
// but for the one test of the bogon itself.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { LRUCache } from 'lru-cache';

import { VPNDetection } from '../dist/index.js';
import { bindSelectors, createCore, MAX_AGENTS_PER_ADDRESS, missingMembers, namesCrawler } from '../dist/middleware/index.js';

const CORPUS = JSON.parse(readFileSync(new URL('../testdata/testdata.json', import.meta.url), 'utf8')).crawlerAgents;

const PEER = '66.249.66.1';
const GOOGLEBOT = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';

// A request as an adapter sees it: headers by lowercase name and the socket peer.
const view = (req) => ({ header: (name) => req.headers[name.toLowerCase()], frameworkIp: () => req.ip });
const selectors = bindSelectors(view);
const request = (headers = { 'user-agent': GOOGLEBOT }, ip = PEER) => ({ ip: ip, headers: headers });
const crawler = (n) => `Mozilla/5.0 (compatible; Examplebot/${n}.0)`;
const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';

// A bot's address, answering `verdict` for any agent that arrives, and recording what arrived.
function origin(verdict, bot = undefined) {
    const agents = [];
    const fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : new Request(input, init).url);
        const agent = url.searchParams.get('user_agent');
        agents.push(agent);
        const body = {
            ip: url.pathname.split('/').pop(), is_vpn: false, is_bot: true,
            ...(bot === undefined ? {} : { bot: bot }),
            ...(agent === null || verdict === undefined ? {} : { user_agent: { agent: 'Googlebot', kind: 'bot', verdict: verdict } }),
        };
        return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    return { agents: agents, client: new VPNDetection({ apiKey: 'k', fetch: fetch, cache: false }) };
}

function core(o, options = {}) {
    return createCore({ client: o.client, blockCondition: { isBot: true }, onWarn: () => {}, ...options },
        selectors.defaultIpSelector, selectors.userAgentSelector);
}

test('allowBots sends the request\'s own User-Agent, and a verified crawler passes a condition it meets', async () => {
    const o = origin('verified');
    const lookup = await core(o, { allowBots: true }).evaluate(request());
    assert.deepEqual(o.agents, [GOOGLEBOT], 'the agent that reached the origin is the request\'s own');
    assert.equal(lookup.blocked, false);
    assert.equal(lookup.result.isBot, true, 'the answer is still attached');
    assert.equal(lookup.result.userAgent.verdict, 'verified');
});

test('a spoofed, unverifiable or not_bot verdict is refused as the condition says', async () => {
    for (const verdict of ['spoofed', 'unverifiable', 'not_bot']) {
        const o = origin(verdict);
        const lookup = await core(o, { allowBots: true }).evaluate(request());
        assert.deepEqual(o.agents, [GOOGLEBOT], verdict);
        assert.equal(lookup.blocked, true, verdict);
        assert.equal(lookup.result.userAgent.verdict, verdict);
    }
});

test('a condition on the verdict refuses a forged crawler', async () => {
    const o = origin('spoofed');
    const c = core(o, { allowBots: true, blockCondition: { userAgent: { verdict: 'spoofed' } } });
    assert.equal((await c.evaluate(request())).blocked, true);
    const v = origin('not_bot');
    const d = core(v, { allowBots: true, blockCondition: { userAgent: { verdict: 'spoofed' } } });
    assert.equal((await d.evaluate(request())).blocked, false);
});

test('off, no agent is sent and a bot is refused as the condition says', async () => {
    for (const options of [{}, { allowBots: false }]) {
        const o = origin('verified');
        const lookup = await core(o, options).evaluate(request());
        assert.deepEqual(o.agents, [null]);
        assert.equal(lookup.blocked, true);
        assert.equal(lookup.result.userAgent, undefined);
    }
    const on = origin('verified');
    assert.equal((await core(on, { allowBots: true }).evaluate(request())).blocked, false);
    assert.deepEqual(on.agents, [GOOGLEBOT], 'the same request with allowBots on sends it');
});

test('an absent or empty User-Agent sends none', async () => {
    for (const headers of [{}, { 'user-agent': '' }]) {
        const o = origin('verified');
        const lookup = await core(o, { allowBots: true }).evaluate(request(headers));
        assert.deepEqual(o.agents, [null], JSON.stringify(headers));
        assert.equal(lookup.blocked, true);
        await core(o, { allowBots: true }).evaluate(request());
        assert.deepEqual(o.agents, [null, GOOGLEBOT], 'the same core sends a header that is there');
    }
});

test('a served answer with no verdict is reported once under onMissingField', async () => {
    const warnings = [];
    const o = origin(undefined);
    const c = core(o, { allowBots: true, onWarn: (m) => warnings.push(m) });
    assert.equal((await c.evaluate(request())).blocked, true);
    assert.equal((await c.evaluate(request())).blocked, true);
    assert.deepEqual(o.agents, [GOOGLEBOT, GOOGLEBOT]);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /userAgent verdict/);

    const quiet = [];
    await core(origin(undefined), { allowBots: true, onMissingField: 'ignore', onWarn: (m) => quiet.push(m) })
        .evaluate(request());
    assert.deepEqual(quiet, []);
    await assert.rejects(() => core(origin(undefined), { allowBots: true, onMissingField: 'throw' }).evaluate(request()),
        /userAgent verdict/);

    // No agent sent, nothing to lack: the header absent, or allowBots off.
    const none = [];
    await core(origin(undefined), { allowBots: true, onWarn: (m) => none.push(m) }).evaluate(request({}));
    await core(origin(undefined), { onWarn: (m) => none.push(m) }).evaluate(request());
    assert.deepEqual(none, []);
});

test('only an agent naming a crawler is sent, as the corpus says', async () => {
    assert.ok(CORPUS.crawlers.length > 0 && CORPUS.others.length > 0);
    for (const ua of CORPUS.crawlers) {
        assert.equal(namesCrawler(ua), true, ua);
    }
    for (const ua of CORPUS.others) {
        assert.equal(namesCrawler(ua), false, ua);
    }
    for (const term of CORPUS.terms) {
        assert.equal(namesCrawler(`x ${term.toUpperCase()} y`), true, term);
    }
    const o = origin('not_bot');
    const lookup = await core(o, { allowBots: true }).evaluate(request({ 'user-agent': CHROME }));
    assert.deepEqual(o.agents, [null], 'a browser\'s agent stays off the lookup');
    assert.equal(lookup.blocked, true);
});

test('one address is looked up with at most four crawler agents, and none passes past them', async () => {
    assert.equal(MAX_AGENTS_PER_ADDRESS, 4);
    const o = origin('verified');
    const c = core(o, { allowBots: true });
    for (let n = 1; n <= 4; n++) {
        assert.equal((await c.evaluate(request({ 'user-agent': crawler(n) }))).blocked, false, `agent ${n}`);
    }
    const past = await c.evaluate(request({ 'user-agent': crawler(5) }));
    assert.equal(past.blocked, true, 'an agent past the bound is never let through as verified');
    assert.equal(past.result.userAgent, undefined);
    assert.equal((await c.evaluate(request({ 'user-agent': crawler(1) }))).blocked, false, 'a known agent is still sent');
    assert.deepEqual(o.agents, [crawler(1), crawler(2), crawler(3), crawler(4), null, crawler(1)]);

    const other = await c.evaluate(request({ 'user-agent': crawler(5) }, '66.249.66.2'));
    assert.equal(other.blocked, false, 'each address has its own bound');
    assert.equal(o.agents.at(-1), crawler(5));
});

test('past the bound, an address its operator vouches for still passes', async () => {
    const o = origin('verified', { verified: true });
    const c = core(o, { allowBots: true });
    for (let n = 1; n <= 5; n++) {
        assert.equal((await c.evaluate(request({ 'user-agent': crawler(n) }))).blocked, false, `agent ${n}`);
    }
    assert.equal(o.agents.at(-1), null);
    const browser = await c.evaluate(request({ 'user-agent': CHROME }));
    assert.equal(browser.blocked, true, 'a browser on that address is judged as the condition says');
});

test('a condition on the verdict is no plan gap for a request that sent no agent', async () => {
    const forged = { userAgent: { verdict: 'spoofed' } };
    for (const headers of [{ 'user-agent': CHROME }, {}]) {
        const warnings = [];
        const o = origin('spoofed');
        const c = core(o, { allowBots: true, blockCondition: forged, onMissingField: 'throw', onWarn: (m) => warnings.push(m) });
        const lookup = await c.evaluate(request(headers));
        assert.equal(lookup.blocked, false, JSON.stringify(headers));
        assert.deepEqual(o.agents, [null]);
        assert.deepEqual(warnings, []);
    }
    const o = origin('spoofed');
    const c = core(o, { allowBots: true, blockCondition: forged, onMissingField: 'throw' });
    for (let n = 1; n <= 4; n++) {
        await c.evaluate(request({ 'user-agent': crawler(n) }));
    }
    assert.equal((await c.evaluate(request({ 'user-agent': crawler(5) }))).blocked, false, 'past the bound, no gap either');
    const warned = [];
    await core(origin('spoofed'), { blockCondition: forged, onWarn: (m) => warned.push(m) }).evaluate(request());
    assert.equal(warned.length, 1, 'off, a condition on the verdict can never match, and says so');
});

// No header carries a lone surrogate, but a selector can hand one over: the lookup is refused and the
// request passes, as after any failed lookup.
test('an agent holding a lone surrogate fails the lookup and lets the request through', async () => {
    const o = origin('verified');
    const c = createCore({ client: o.client, blockCondition: { isBot: true }, allowBots: true, onWarn: () => {} },
        selectors.defaultIpSelector, () => `Googlebot ${String.fromCharCode(0xd800)}`);
    const lookup = await c.evaluate(request());
    assert.deepEqual([lookup.error?.kind, lookup.blocked, o.agents.length], ['bad_request', false, 0]);
});

// An answer with no userAgent verdict reads the same as a plan that serves none, so the lookup says
// when the request named a crawler and its agent was not sent.
test('the fifth crawler agent of one address is said to be withheld, the first four not', async () => {
    const o = origin('spoofed');
    const c = core(o, { allowBots: true, blockCondition: { userAgent: { verdict: 'spoofed' } } });
    const lookups = [];
    for (let n = 1; n <= MAX_AGENTS_PER_ADDRESS + 1; n++) {
        lookups.push(await c.evaluate(request({ 'user-agent': crawler(n) })));
    }
    assert.deepEqual(lookups.map((l) => l.agentWithheld), [undefined, undefined, undefined, undefined, true]);
    assert.deepEqual(lookups.map((l) => 'agentWithheld' in l), [false, false, false, false, true]);
    assert.equal(lookups[4].result.userAgent, undefined);
    assert.deepEqual(o.agents, [crawler(1), crawler(2), crawler(3), crawler(4), null]);
    assert.deepEqual(lookups.map((l) => l.blocked), [true, true, true, true, false]);

    // An agent already claimed is still sent.
    assert.equal('agentWithheld' in await c.evaluate(request({ 'user-agent': crawler(1) })), false);
});

test('an agent cut before the crawler\'s name is withheld, and judged as one naming none', async () => {
    const late = `${'x'.repeat(1100)} ${GOOGLEBOT}`;
    // A verified bot address, which lets a request past the bound through but never one that named none.
    const o = origin('verified', { verified: true });
    const options = { allowBots: true, blockCondition: { isVpn: true } };
    const lookup = await core(o, options).evaluate(request({ 'user-agent': late }));
    assert.equal(lookup.agentWithheld, true);
    assert.deepEqual(o.agents, [null]);

    // Cut, but the name survives the cut: sent, so not withheld.
    const early = `${GOOGLEBOT} ${'x'.repeat(1100)}`;
    const sent = origin('verified');
    const kept = await core(sent, { allowBots: true }).evaluate(request({ 'user-agent': early }));
    assert.equal('agentWithheld' in kept, false);
    assert.deepEqual(sent.agents, [early.slice(0, 1024)]);
});

test('a failed lookup says an agent was withheld too', async () => {
    const fetch = async () => new Response('{"error":"no"}', { status: 400 });
    const client = new VPNDetection({ apiKey: 'k', fetch: fetch, cache: false });
    const c = createCore({ client: client, allowBots: true }, selectors.defaultIpSelector, selectors.userAgentSelector);
    const lookups = [];
    for (let n = 1; n <= MAX_AGENTS_PER_ADDRESS + 1; n++) {
        lookups.push(await c.evaluate(request({ 'user-agent': crawler(n) })));
    }
    const late = await c.evaluate(request({ 'user-agent': `${'x'.repeat(1100)} ${GOOGLEBOT}` }));
    assert.ok([...lookups, late].every((l) => l.error?.kind === 'bad_request'));
    assert.deepEqual(lookups.map((l) => l.agentWithheld), [undefined, undefined, undefined, undefined, true]);
    assert.equal(late.agentWithheld, true);
});

test('nothing is said to be withheld from a request that named no crawler, a private address or allowBots off', async () => {
    const late = `${'x'.repeat(1100)} ${GOOGLEBOT}`;
    const c = core(origin('verified'), { allowBots: true });
    for (const agent of [CHROME, `${CHROME} ${'x'.repeat(1100)}`, '', undefined]) {
        const lookup = await c.evaluate(request({ 'user-agent': agent }));
        assert.equal('agentWithheld' in lookup, false, String(agent).slice(0, 40));
    }
    for (const agent of [GOOGLEBOT, late]) {
        const local = await core(origin('verified'), { allowBots: true }).evaluate(request({ 'user-agent': agent }, '10.0.0.1'));
        assert.equal('agentWithheld' in local, false);
        const off = await core(origin('verified')).evaluate(request({ 'user-agent': agent }));
        assert.equal('agentWithheld' in off, false);
    }
});

test('allowBots is checked when the middleware is built', () => {
    const o = origin('verified');
    assert.throws(() => createCore({ client: o.client, allowBots: true }, selectors.defaultIpSelector),
        /User-Agent/);
    assert.throws(() => core(o, { allowBots: 'yes' }), /allowBots/);
});

// A bogon peer, local development behind no proxy, is answered locally in the widest shape and carries
// no verdict, and that is no plan gap: onMissingField 'throw' answered a crawler's request there with an
// error, and 'warn' said the plan lacked the member. Every peer and action is judged, so a failure names
// each one it fails for.
test('a bogon peer sending a crawler agent is no plan gap, whether onMissingField throws or warns', async () => {
    const forged = { userAgent: { verdict: 'spoofed' } };
    const problems = [];
    for (const peer of ['127.0.0.1', '10.0.0.1', '::1']) {
        for (const action of ['throw', 'warn']) {
            const label = `${peer}, ${action}`;
            const o = origin('spoofed');
            const warnings = [];
            const c = core(o, {
                allowBots: true, blockCondition: forged, onMissingField: action, onWarn: (m) => warnings.push(m),
            });
            let lookup;
            try {
                lookup = await c.evaluate(request({ 'user-agent': GOOGLEBOT }, peer));
            } catch (err) {
                problems.push(`${label}: reported a plan gap for a bogon: ${err.message}`);
                continue;
            }
            if (lookup.error !== undefined || lookup.blocked || lookup.result?.isBogon !== true) {
                problems.push(`${label}: want an unblocked bogon answer, got ${JSON.stringify(lookup)}`);
            }
            if (o.agents.length !== 0) {
                problems.push(`${label}: a bogon reached the origin: ${JSON.stringify(o.agents)}`);
            }
            for (const message of warnings.filter((m) => !/not a public address/.test(m))) {
                problems.push(`${label}: warned of a plan gap: ${message}`);
            }
            const missing = missingMembers(forged, lookup.result);
            if (missing.length !== 0) {
                problems.push(`${label}: missingMembers named ${missing} for a bogon`);
            }
        }
    }
    assert.deepEqual(problems, []);
});

// Counted at the cache the record is kept in (the client's own is off here). A header a visitor writes
// held each address under its whole text, so 8 KB ones filled it and every new zone or spelling got an
// address four more agents.
test('allowBots keeps a record for a public address alone, under its own text', async (t) => {
    const set = t.mock.method(LRUCache.prototype, 'set');
    const o = origin('verified');
    const c = createCore({ client: o.client, allowBots: true, onWarn: () => {} },
        selectors.headerIpSelector('x-real-ip'), selectors.userAgentSelector);
    const ask = (ip, agent = GOOGLEBOT) => c.evaluate(request({ 'x-real-ip': ip, 'user-agent': agent }));

    const long = 'z'.repeat(8192);
    for (let i = 0; i < 500; i++) {
        for (const ip of [
            `${long}${i}`, `fe80::1%${long}${i}`, `2001:4860:4801:10::1%${long}${i}`,
            `8.8.8.${'0'.repeat(8192)}${(i % 200) + 1}`,
        ]) {
            await ask(ip);
        }
    }
    for (const ip of ['10.0.0.1', '::1', '999.1.1.1', '2001:4860:4801:10::1%a']) {
        await ask(ip);
    }
    assert.equal(set.mock.callCount(), 0);
    assert.ok(o.agents.every((agent) => agent === null), 'no agent goes with an address that earns no record');

    o.agents.length = 0;
    const spellings = [
        '2001:4860:4801:10::1', '2001:4860:4801:0010:0:0:0:0001', '::ffff:66.249.66.1', '66.249.66.1',
    ];
    for (const [i, ip] of spellings.entries()) {
        await ask(ip, crawler(i));
    }
    assert.deepEqual(set.mock.calls.map((call) => call.arguments[0]),
        ['2001:4860:4801:10::1', '2001:4860:4801:10::1', '66.249.66.1', '66.249.66.1']);
});

test('a new zone on an address that spent its four agents earns no more', async () => {
    const o = origin('verified');
    const c = createCore({ client: o.client, allowBots: true, onWarn: () => {} },
        selectors.headerIpSelector('x-real-ip'), selectors.userAgentSelector);
    const sent = async (ip) => {
        o.agents.length = 0;
        for (let i = 0; i <= MAX_AGENTS_PER_ADDRESS; i++) {
            await c.evaluate(request({ 'x-real-ip': ip, 'user-agent': crawler(`${ip}-${i}`) }));
        }
        return o.agents.filter((agent) => agent !== null).length;
    };
    assert.equal(await sent('2001:4860:4801:10::1'), MAX_AGENTS_PER_ADDRESS);
    const again = ['2001:4860:4801:10::1%a', '2001:4860:4801:10::1%b', '2001:4860:4801:0010::0001'];
    for (const ip of again) {
        assert.equal(await sent(ip), 0, ip);
    }
});

test('text that is no address fails its lookup, open or closed as configured, with nothing sent', async () => {
    let sent = 0;
    const fetch = async () => {
        sent++;
        return new Response('{"error":"not a valid IP address"}', {
            status: 400, headers: { 'content-type': 'application/json' },
        });
    };
    for (const failClosed of [false, true]) {
        const client = new VPNDetection({ fetch: fetch, cache: false });
        const c = createCore({ client: client, allowBots: true, failClosed: failClosed, onWarn: () => {} },
            selectors.headerIpSelector('x-real-ip'), selectors.userAgentSelector);
        const { error, blocked } = await c.evaluate(request({ 'x-real-ip': 'z'.repeat(8192) }));
        assert.deepEqual([error?.kind, error?.status, blocked], ['bad_request', undefined, failClosed]);
    }
    assert.equal(sent, 0);
});
