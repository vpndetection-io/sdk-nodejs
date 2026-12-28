# [<img src="https://s3.vpndetection.io/vpndetection-public/brand/mark.svg" alt="VPNDetection" height="28"/>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) VPNDetection Node.js Client Library

[![npm](https://img.shields.io/npm/v/vpndetection.svg)](https://www.npmjs.com/package/vpndetection)
[![license](https://img.shields.io/npm/l/vpndetection.svg)](LICENSE)

Find out in one call from Node.js whether an IP address is a VPN, a proxy, Tor, a relay or a server, with types and an hour's cache built in. This is the official client for the [VPNDetection](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) API. To check the visitor on every request of a web app, take the package for [Express](https://docs.vpndetection.io/sdks/express?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs), [Fastify](https://docs.vpndetection.io/sdks/fastify?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) or [Next.js](https://docs.vpndetection.io/sdks/nextjs?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) instead, which is built on this one.

## Getting Started

```bash
npm install vpndetection
```

You need Node.js 22 or newer and a [free API key](https://app.vpndetection.io/auth/signup?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) (no card needed) in `VPNDETECTION_API_KEY`.

Someone signs up, and a queue hands your worker the address they came from. No page is waiting for the worker, so it can take its time and then tell your app what the new account may do. Save this as `judge.mjs`:

```js
import { VPNDetection, VPNDetectionError } from 'vpndetection';

const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY });

export async function judge(ip) {
    let result;
    try {
        result = await client.lookup(ip);
    } catch (err) {
        if (!(err instanceof VPNDetectionError) || err.retryable) throw err; // the queue runs the job again
        console.error(`sign-up not checked, ${err.kind}: ${err.message}`);
        return 'record'; // let them in, and mark the account as unchecked
    }
    if (result.isRelay) return 'allow'; // an iPhone on Private Relay, or an office's gateway
    if (result.isTor) return 'limit';   // no posting until a person has looked
    if (result.isVpn) return 'ask';     // for a code sent by email
    return 'allow';
}

console.log(await judge('84.17.42.116')); // ask
```

`84.17.42.116` is a NordVPN server in Paris. The relay comes first because the people behind one aren't hiding from you: Apple or their employer put it there. And the `catch` splits failures in two, since a timeout is worth another try later and a used-up quota isn't.

Build one client and keep it for the life of the process, since the cache lives inside it. And put the visitor's own address in the job, [not your load balancer's](https://docs.vpndetection.io/get-started/visitor-address?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs), or every sign-up will look alike.

A free key answers VPN, Tor and relay, with the country and the network. Proxies, servers, crawlers, the city and the VPN's name come with [a paid plan that answers them](https://vpndetection.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs).

## `undefined` is a third answer

Every flag but `isBogon` is typed `boolean | undefined`. `false` means we checked and the answer is no. `undefined` means your plan doesn't answer that question, so nobody checked. TypeScript doesn't mind you mixing them up:

```ts
if (result.isResproxy) hold(account);            // on a free key this never runs, and nothing tells you
if (!result.isResproxy) trust(account);          // on a free key this trusts everyone
if (result.isResproxy === false) trust(account); // only those who were checked
```

So write `=== true` and `=== false` wherever a rule reads a field from a paid plan. typescript-eslint's `strict-boolean-expressions` rule finds the places where you forgot. Where a missing field should stop the program instead of slipping past, ask through a function:

```ts
import type { Result } from 'vpndetection';

function flag(result: Result, name: 'isHosting' | 'isResproxy' | 'isDcproxy'): boolean {
    const value = result[name];
    if (value === undefined) throw new Error(`${name} is not in this key's plan`);
    return value;
}
```

Names are spelled two ways as well. The flags are camelCase, and inside an object you get the API's own spelling: `result.vpn?.provider_name`, `result.location?.country_name`. Plain JavaScript won't complain about `providerName`: it reads as `undefined`, like everything else that isn't there. To keep an answer with the account, store `result.raw`, which has the API's names all through.

A residential or mobile proxy also says what matched. `result.resproxy?.match` is `'address'` when the visitor's own address was in the network, and `'block'` when another address in the same IPv6 home or phone was, which is thinner evidence: ask for more before you refuse on it. `result.mobproxy?.match` reads the same way.

Which plan has which field is on [plans and fields](https://docs.vpndetection.io/get-started/plans-and-fields?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs#a-missing-field-is-not-false).

## Errors, by kind

A lookup that fails throws a `VPNDetectionError`, after the client has already tried again where that could help. `err.kind` is one of these:

| `err.kind` | What happened | What helps |
| --- | --- | --- |
| `quota_exceeded` | The quota is used up | The reset, or a bigger plan. Until then, decide without an answer |
| `unauthorized` | The key is wrong, revoked or expired | Another key. No sign-up is being checked, so wake someone |
| `forbidden` | The key may not be used from this server, or lacks the permission | Its settings in the console |
| `bad_request` | That isn't an IP address, or an option can't be right | Your code |
| `rate_limited` | Too many lookups at once | Slowing down. `err.retryAfterSeconds` says for how long |
| `server_error` | Something broke on our side | Trying later |
| `network` | No connection, or no answer in time | Trying later |

`err.retryable` is `true` for the last three. `err.status` is the HTTP status, if the API answered at all. A used-up quota is a `429` as well, but no wait of a few seconds ends it, so [plan for that day](https://docs.vpndetection.io/get-started/sdks?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs#when-your-quota-is-used) before it comes. (The types also know a `CappedAnswerError`, which is a `quota_exceeded` that brings part of an answer. The API sends none today.)

## Check a list in one call

On a paid plan, `lookupBatch` takes any number of addresses and gives back a `Map` in the order you listed them. Where one can't be answered, its value is the error, and the others keep their answers:

```js
const answers = await client.lookupBatch(['84.17.42.116', '172.224.236.25', 'unknown']);

for (const [ip, answer] of answers) {
    if (answer instanceof VPNDetectionError) console.log(ip, 'not checked:', answer.kind);
    else if (answer.isRelay) console.log(ip, 'relay');
    else if (answer.isTor) console.log(ip, 'Tor');
    else if (answer.isVpn) console.log(ip, answer.vpn?.provider_name || 'a VPN with no name');
    else console.log(ip, 'none of these');
}
```

```text
84.17.42.116 NordVPN
172.224.236.25 relay
unknown not checked: bad_request
```

`unknown` is what some proxies write into `X-Forwarded-For`, so it does turn up in logs. An address you listed twice is one entry and one lookup. A free key gets `bad_request` for every address of a list like this, so call `lookup` in a loop there.

## Is it really Googlebot?

Send the visitor's `User-Agent` along, and on a paid plan that answers it you learn whether the crawler's owner vouches for the address:

```js
const agent = 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const real = await client.lookup('66.249.66.1', { userAgent: agent });
const forged = await client.lookup('84.17.42.116', { userAgent: agent });
console.log(real.userAgent?.verdict, forged.userAgent?.verdict); // verified spoofed
```

`unverifiable` is a bot nobody can vouch for, and `not_bot` is a browser. An address costs a lookup for each different agent you send with it, so send only the ones that claim to be a crawler. In a batch, pass `userAgents`, an object keyed by address. What to do with each verdict is in [verify a crawler](https://docs.vpndetection.io/guides/verify-crawlers?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs).

## Defaults, and when to change them

| | By default | Change it with |
| --- | --- | --- |
| An answer is remembered | for an hour, 10,000 addresses at most | `cache: { max: 50_000, ttlMs: 600_000 }`, or `cache: false` |
| A failure worth retrying is retried | twice, after the wait the API asked for, if it did | `retries` |
| One attempt may take | 30 seconds, or as long as it needs for a database file | `timeoutMs` |
| A list is sent | 1,000 addresses and 3 MB to a request, eight requests at a time | `concurrency` |
| Several lookups of one address at once | become one request | |
| A private address, such as `10.0.0.1` | is answered here, with `isBogon: true` and no lookup used | |
| Requests go out | through Node's own `fetch` | `fetch`: a function of yours, for a proxy or a test |
| They go to | `https://api.vpndetection.io` | `baseUrl`, to rehearse a failure against a server of yours |

They suit a worker. When a visitor is waiting, give that one call less: `client.lookup(ip, { timeoutMs: 1500, retries: 0 })`. The [packages for web frameworks](https://docs.vpndetection.io/sdks/frameworks?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) are that short by default. `lookupBatch` takes both options too, and `concurrency` with them. If all you want to know is whether an address is a private one, the package exports `isBogon(ip)`. It answers `false` for text that is no address, `127.0.0.01` included, so don't let it alone decide which host names your server may fetch.

## Your quota, and your server's address

```js
const { plan, usage } = await client.myEntitlement();
console.log(`${plan.name}: ${usage.requests} of ${usage.quota}, until ${usage.window_end}`);

const { ip } = await client.myIp();
console.log(`this server goes out from ${ip}`);
```

`usage.hard_limit` is where lookups stop, and `null` means they don't. In code, compare `plan.key`: a plan's name can change. New plans may appear as well, so give a `switch` a default.

`myIp` looks up whoever is calling, which on a server is the server. Put that address in the key's **Allowed source addresses** in the console, and a stolen key works nowhere else. The answer isn't cached, so each call is a lookup.

## Look up a million addresses in a file

For a long log, or on a machine that can't call out, download a database and ask that instead. [Tor IP](https://docs.vpndetection.io/database/tor-ip?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) is Open, which means your organization already has the license. Save this as `tor.mjs` and run it once a day, since every database is rebuilt daily. It downloads the file only when the build is new:

```js
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { rename } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { VPNDetection } from 'vpndetection';

const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY });

async function sha256(path) {
    const hash = createHash('sha256');
    await pipeline(createReadStream(path), hash);
    return hash.digest('hex');
}

const wanted = await client.database.checksums('tor_ip_v1', 'mmdb');
if (await sha256('tor.mmdb').catch(() => null) !== wanted.sha256) {
    await client.database.download('tor_ip_v1', 'mmdb', 'tor.mmdb.new');
    if (await sha256('tor.mmdb.new') !== wanted.sha256) throw new Error('not the file we asked for, run again');
    await rename('tor.mmdb.new', 'tor.mmdb');
}
```

Any MMDB reader opens it. This one is `mmdb-lib` from npm:

```js
import { readFile } from 'node:fs/promises';
import { Reader } from 'mmdb-lib';

const tor = new Reader(await readFile('tor.mmdb'));
console.log(tor.get('171.25.193.25')); // { confidence: 'high', last_seen: '2026-12-23' }
console.log(tor.get('130.237.28.40')); // null, so not Tor
```

`client.database.list()` names every database with its IDs and formats, and `standing` says which of them your organization is licensed for. [Ask us for a license](https://vpndetection.io/contact?purpose=evaluation&subject=Evaluation+license&utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) to try the others. The key needs the **Download databases** permission.

`download` streams to disk, whatever the size. `downloadBytes` gives you the bytes themselves, and takes as much memory as the file has. `downloadUrl` gives you a link that soon expires, to fetch with a tool of your own. All three take `{ build }`, with the name a [webhook](https://docs.vpndetection.io/integrations/webhooks?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) gave you. A build is kept for 7 days, and after that it's a `bad_request` with status `410`.

The formats are `mmdb` and `csvgz`, and `DATABASE_FORMATS` holds both, for checking an argument. [The Database API](https://docs.vpndetection.io/integrations/database-api?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) has the rest.

## For apps that sign people in

If the key is your own, you're done. This part is for a program other people install, each with a VPNDetection account of their own: they sign in on our console and nobody pastes a key. What each flow hands your program is in [keys and sign-in](https://docs.vpndetection.io/api/auth?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs#oauth-tokens). None of these calls needs a key, so `new VPNDetection()` is enough to start.

### Sign in with OAuth (device flow)

For a terminal, and only for clients we registered, such as our own command line tool. Your program prints a code, and the person enters it on our site from any browser:

```js
const device = await client.oauth.deviceAuthorization('your-client-id', {
    scope: 'account.read apikeys.read apikeys.reveal',
});
console.log(`Open ${device.verification_uri} and enter ${device.user_code}`);

const token = await client.oauth.pollDeviceToken('your-client-id', device);
if (!token.apikey) throw new Error('no key came back: none was picked, or it cannot be shown again');
const theirs = new VPNDetection({ apiKey: token.apikey });
```

If they say no, the wait ends in an `OauthAccessDeniedError`, and if they never answer, in an `OauthExpiredTokenError`. Both are an `OauthError`, whose `errorCode` is OAuth's own word for it. To sign the machine out, call `client.oauth.revoke('your-client-id', token.refresh_token)`.

### Sign in with OAuth (authorization code)

For any app that can open a browser and take the redirect back. The token opens our [MCP server](https://docs.vpndetection.io/integrations/mcp?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs), where lookups run on the key that person chose. Your app never sees the key, so `token.apikey` is `undefined`:

```js
const pkce = client.oauth.createPkce(); // needs Node.js 22.3
const state = crypto.randomUUID();
const url = client.oauth.authorizationUrl(clientId, redirectUri, pkce.challenge, { scope: 'apikeys.use', state });

// Open url. The browser comes back to redirectUri with code and state: go on only if state is the one you sent.
const token = await client.oauth.exchangeAuthorizationCode(clientId, code, pkce.verifier, redirectUri);
```

A `code` works once. The access token lasts `token.expires_in` seconds. After that, `client.oauth.exchangeRefreshToken(clientId, token.refresh_token)` brings a new pair, and the old refresh token is spent, so save the new one. For `clientId`, use the https URL of the client metadata document your app serves, or what `register` returns.

### Register a client

For an app that has nowhere to serve that document:

```js
const { client_id: clientId } = await client.oauth.register(['http://127.0.0.1:8765/callback'], {
    clientName: 'Your App',
});
```

A redirect goes to an https address on a public host, or to http on the person's own machine, where any port will do. We keep nothing until somebody approves the app, so if you lose the ID, register again.

## Deno, edge runtimes and CommonJS

Deno runs it as `npm:vpndetection`, and each release is tested there, on 2.9.9 today. An edge runtime runs everything except `database.download`, `createPkce` and `pkceChallenge`. That includes `vpndetection/middleware`, the part our framework packages share.

The package is an ES module. From Node.js 22.12 a CommonJS file can `require('vpndetection')`, and before that it takes `await import('vpndetection')`.

## Other Libraries

There are official VPNDetection client libraries available for many languages including PHP, Python, Go, Java, Ruby, and many popular frameworks such as Django, Rails, and Laravel. See our GitHub at https://github.com/vpndetection-io for more.

## About VPNDetection

VPN Detection API: Accurate anonymity detection identifying VPNs, residential proxies, hosting servers, Tor nodes, CDNs, relays and more.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.vpndetection.io/vpndetection-public/brand/logo-dark.svg"><img src="https://s3.vpndetection.io/vpndetection-public/brand/logo.svg" alt="VPNDetection" height="40"/></picture>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs)

## License

This project is licensed under the [MIT License](LICENSE).
