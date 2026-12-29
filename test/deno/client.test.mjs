// The built package under Deno, whose Request refuses what Node's lets pass, so every request is made to a
// real local origin. Run by `deno test`; Node's suite does not take this folder.

/* global Deno */

import assert from 'node:assert/strict';

import { VPNDetection } from '../../dist/index.js';
import { bindSelectors, createCore } from '../../dist/middleware/index.js';

Deno.test('a lookup is sent, with the key', () => withOrigin(async (client, seen) => {
    const result = await client.lookup('8.8.8.8');
    assert.equal(result.isVpn, true);
    assert.deepEqual(seen, [{ request: 'GET /8.8.8.8', key: 'Bearer k' }]);
}));

Deno.test('a batch is sent', () => withOrigin(async (client, seen) => {
    const out = await client.lookupBatch(['1.1.1.1', '1.0.0.1']);
    assert.deepEqual([...out.values()].map((answer) => answer.isVpn), [true, true]);
    assert.deepEqual(seen, [{ request: 'POST /batch', key: 'Bearer k' }]);
}));

Deno.test('OAuth discovery is fetched, without the key', () => withOrigin(async (client, seen, base) => {
    assert.equal((await client.oauth.metadata()).issuer, base);
    assert.deepEqual(seen, [{ request: 'GET /.well-known/oauth-authorization-server', key: null }]);
}));

// The download loads Node's builtins where it runs, not at import.
Deno.test('a dataset is downloaded to a file', () => withOrigin(async (client) => {
    const dir = await Deno.makeTempDir();
    try {
        assert.equal(await client.database.download('cdn_ip_v1', 'csvgz', `${dir}/file`), 4);
        assert.equal(await Deno.readTextFile(`${dir}/file`), 'data');
    } finally {
        await Deno.remove(dir, { recursive: true });
    }
}));

Deno.test('the middleware looks a visitor up', () => withOrigin(async (client) => {
    const selectors = bindSelectors((req) => ({ header: () => undefined, frameworkIp: () => req.ip }));
    const core = createCore({ client: client, blockCondition: { isVpn: true } }, selectors.defaultIpSelector);
    const lookup = await core.evaluate({ ip: '8.8.4.4' });
    assert.deepEqual([lookup.error?.message, lookup.blocked], [undefined, true]);
}));

Deno.test('a base URL with an @ past its host is refused, and a login before it is kept', () => {
    for (const baseUrl of ['https://alice:123/456@api.vpndetection.io', 'https://user:pass@127.0.0.1/v1/@edge']) {
        assert.throws(() => new VPNDetection({ apiKey: 'k', baseUrl: baseUrl }), { kind: 'bad_request' }, baseUrl);
    }
    new VPNDetection({ apiKey: 'k', baseUrl: 'https://user:pass@127.0.0.1/v1' });
});

async function withOrigin(run) {
    const seen = [];
    let base = '';
    const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen: () => {} }, async (req) => {
        const path = new URL(req.url).pathname;
        if (path === '/file') {
            return new Response('data');
        }
        seen.push({ request: `${req.method} ${path}`, key: req.headers.get('authorization') });
        if (path === '/api/v1/database/download') {
            return new Response(null, { status: 302, headers: { location: `${base}/file` } });
        }
        if (path === '/.well-known/oauth-authorization-server') {
            const endpoints = { authorization_endpoint: `${base}/a`, token_endpoint: `${base}/t` };
            return Response.json({ issuer: base, ...endpoints });
        }
        if (path === '/batch') {
            const { ips } = await req.json();
            const results = Object.fromEntries(ips.map((ip) => [ip, { ip: ip, is_vpn: true }]));
            return Response.json({ results: results, errors: {} });
        }
        return Response.json({ ip: path.slice(1), is_vpn: true });
    });
    base = `http://127.0.0.1:${server.addr.port}`;
    try {
        await run(new VPNDetection({ apiKey: 'k', baseUrl: base, cache: false, retries: 0 }), seen, base);
    } finally {
        await server.shutdown();
    }
}
