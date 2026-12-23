# [<img src="https://s3.vpndetection.io/vpndetection-public/brand/mark.svg" alt="VPNDetection" height="28"/>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) VPNDetection Node.js Client Library

[![npm](https://img.shields.io/npm/v/vpndetection.svg)](https://www.npmjs.com/package/vpndetection)
[![license](https://img.shields.io/npm/l/vpndetection.svg)](LICENSE)

The official Node.js client library for the [VPNDetection](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) API.

It tells you whether an IP address is a VPN, residential proxy, Tor node, relay or hosting server.

## Getting Started

```bash
npm install vpndetection
```

Requires Node.js 22 or newer. It also runs in Deno, where every call was tried on version 2.9.9. TypeScript types are included.

## Usage

**Start with a free API key**, no card needed: create one in the [console](https://app.vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs) and pass it in. A free key returns the core fields on its organization's quota: `ip`, `is_vpn`, Tor and relay detection, `is_anycast`, `hostname` (the reverse DNS name), country-level `location` and `asn` with the AS's country and RPKI status. Past the quota, each lookup raises `quota_exceeded` until the quota resets ([below](#errors)). A paid plan answers more fields, at the volume you need ([pricing](https://vpndetection.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs)).

```js
import { VPNDetection, VPNDetectionError } from 'vpndetection';

const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY });

try {
    const result = await client.lookup('45.83.91.1');
    console.log(result.isVpn);              // true
    console.log(result.location?.country);  // the ISO 3166 country code
    console.log(result.asn?.name);          // who runs the announcing network
} catch (err) {
    if (!(err instanceof VPNDetectionError) || err.kind !== 'quota_exceeded') {
        throw err;
    }
    // The organization's quota is spent: it lasts until the quota resets, so do not retry.
    console.error(err.message);
}
```

Past its quota a key's lookup raises `quota_exceeded` instead of returning an answer, and the library never retries it, since it lasts until the quota resets. Catching it is the way to carry on. [A capped answer raises](#a-capped-answer-raises) covers an answer that ever carries `capReached: true`.

### On a paid plan

A paid plan answers more fields, each plan its own set ([pricing](https://vpndetection.io/pricing?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs)): `is_hosting`, `is_cdn`, the five proxy flags (`is_resproxy`, `is_dcproxy`, `is_mobproxy`, `is_ispproxy` with its `ispproxy` detail for ISP proxies, and `is_pubproxy`) and `is_bot` as well, the carrier and satellite flags, the five service flags (SSH, SMTP, web, DNS resolver and BitTorrent), `bot` (whose bot it is and whether its operator vouches for the address), city-level `location`, the AS's `type`, the `company` and the `abuse` contact, the provider (its ID and its name), confidence and last-seen detail behind each flag, and `user_agent` for a lookup that sends one. A lookup raises `quota_exceeded` once a paid key's organization has spent its quota with overage off, or reached its overage cap. A field your plan does not answer is absent from the answer.

```js
const result = await client.lookup('45.83.91.1');
console.log(result.isVpn);              // true
console.log(result.isHosting);          // on a plan that answers it
console.log(result.vpn?.provider);      // on a plan that answers it
```

### Your own address

```js
const result = await client.myIp();
console.log(result.ip);   // the address we saw this call come from
```

### The visitor's user agent

Pass the `User-Agent` of the request you are deciding on, and on a plan that answers it, the answer's `userAgent` names the client it claims to be and whether this address bears that out: `verified` (its operator vouches for this address), `spoofed`, `unverifiable` or `not_bot`. A crawler claiming to be Googlebot from an address Google does not vouch for reads `spoofed`:

```js
const result = await client.lookup('66.249.66.1', { userAgent: req.headers['user-agent'] });
if (result.userAgent?.verdict === 'verified') {
    // a crawler its operator vouches for
}

await client.myIp({ userAgent: 'my-app/1.0' });
await client.lookupBatch(['66.249.66.1', '45.83.91.1'], { userAgents: { '66.249.66.1': 'Googlebot/2.1' } });
```

The empty string sends none, and `userAgent` is absent on an answer to a lookup that sent none, on a free key's answers and on a private address, which is answered locally. A batch's `userAgents` is keyed by each address as you list it. The cache keeps an address's answer apart for each agent, so the same address with another agent is another request.

### Your plan and usage

```js
const ent = await client.myEntitlement();
console.log(ent.plan.name);         // the plan's name, what to show
console.log(ent.plan.key);          // the plan's key, what to compare against
console.log(ent.usage.requests);    // 580
console.log(ent.usage.window_end);  // when the quota resets
```

Usage counts against your organization's quota, from `window_start` to `window_end`: the same number a lookup is gated on. `hard_limit` is where answers stop (on the free plan, the quota); null means never, the normal state of a paid plan with no overage cap, which is not the same as zero.

Show `plan.name` and compare against `plan.key`: a plan's name can change, and its key never does. A value the API adds later to a plan's `tier`, a database's `standing` or `license_type`, a format or a download's `outcome` comes back as the string it served, so check for the values you know rather than assuming the list is complete.

### Batch lookup

Look up as many addresses as you like in one call. Bogons and cached answers are handled locally, and the rest go to the batch endpoint in chunks of up to 1000, in parallel. The batch endpoint needs a paid plan:

```js
const results = await client.lookupBatch(['45.83.91.1', '8.8.8.8', '1.1.1.1']);

for (const [ip, result] of results) {
    if (result instanceof Error) {
        console.log(`${ip}: ${result.message}`);
        continue;
    }
    console.log(`${ip}: ${result.isVpn}`);
}
```

Results are keyed by address, in the order you first listed each one, so duplicates in your list collapse into a single entry and one address failing never loses the rest: it carries its error as its value, with the status the API would have given that address on its own. An address the API answers with a `429` carries its own `quota_exceeded`, and the rest of the batch is answered. An answer whose `capReached` is true (none is today) is that address's `CappedAnswerError`, with the answer as its `result`.

How many chunks are in flight at once, how many times a failed chunk is retried, and how long each request may take are configurable per call:

```js
const results = await client.lookupBatch(manyIps, { concurrency: 4, retries: 4, timeoutMs: 10_000 });
```

### Caching

Answers are cached by default, so repeat lookups of the same address are free:

```js
const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY });

const result = await client.lookup('45.83.91.1');
console.log(result.isVpn);   // true, API request

const result2 = await client.lookup('45.83.91.1');
console.log(result2.isVpn);  // true, no API request, result was cached
```

You can change the default cache variables (max size, TTL, etc) on initialization, or even disable it. Each is a whole number from 1, and `max` at most 16,777,216 (no more than 8,388,608 addresses are held, past which a full cache cannot reliably evict):

```js
const client = new VPNDetection({
    apiKey: process.env.VPNDETECTION_API_KEY,
    cache: { max: 50_000, ttlMs: 6 * 60 * 60 * 1000 },
});
const clientNoCache = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY, cache: false });
```

An answer whose `capReached` is true (none is today) is cached for a minute at most, and each call it answers raises `quota_exceeded` again, from the cache too, so a busy address costs one request a minute, never one per call.

### Private and reserved addresses

Private, loopback, link-local, documentation and multicast addresses (and their IPv6 equivalents, including the 6to4 and Teredo ranges) can never be VPN or proxy infrastructure. The library answers them locally, so they cost no request and no quota:

```js
const result = await client.lookup('192.168.1.1');
result.isBogon;   // true, this answer was computed rather than served
result.isVpn;     // false
```

An IPv6 address with a zone, such as `fe80::1%eth0` from a peer on a local interface, is judged without it. A private one is answered locally, and its answer names the address as you passed it.

The check is available on the client, which is handy when your inputs are addresses anyway:

```js
client.isBogon('10.0.0.1');    // true
client.isBogon('8.8.8.8');     // false
```

It is also importable on its own, if you want it without a client:

```js
import { isBogon } from 'vpndetection';

isBogon('10.0.0.1');    // true
```

### Errors

Failures throw a `VPNDetectionError` carrying a `kind` and a `retryable` flag:

```js
import { VPNDetectionError } from 'vpndetection';

try {
    await client.lookup('1.1.1.1');
} catch (err) {
    if (err instanceof VPNDetectionError) {
        console.error(err.kind, err.retryable);
    }
}
```

`kind` is one of `bad_request`, `unauthorized`, `forbidden`, `rate_limited`, `quota_exceeded`, `server_error` or `network`.

Note that `rate_limited` and `quota_exceeded` both arrive as HTTP 429 and are not the same thing. `rate_limited` carries `Retry-After`: the API faces a burst of traffic, so retrying later works, and the library retries it for you. `quota_exceeded` is a 429 without `Retry-After`: the organization's quota is spent (or a paid key's overage cap is reached), and it lasts until the quota resets, so the library never retries it.

### A capped answer raises

The API answers a spent quota with a `429`, raised as `quota_exceeded`. An answer whose `capReached` is true (none is today) raises a `CappedAnswerError`, a `VPNDetectionError` of kind `quota_exceeded` with `retryable` false and `status` 200, never retried, whose `result` is the answer typed as a `Result`, so an integration never runs on without the fields it was built on. No option turns it off; catch it to carry on:

```js
import { CappedAnswerError } from 'vpndetection';

try {
    await client.lookup('45.83.91.1');
} catch (err) {
    if (err instanceof CappedAnswerError) {
        err.result.capReached;       // true
        err.result.location?.country;
        err.result.isVpn;            // undefined where the answer leaves it out, never false
    }
}
```

`lookup`, `myIp` and each address in a `lookupBatch` raise it, from the cache as from the wire: a batch entry's value is that error, as a failing address's is, and the batch returns. A `quota_exceeded` 429 is no `CappedAnswerError` and carries no `result`. A private address never raises either. In `vpndetection/middleware` a capped lookup is a failed one: it fails open with nothing attached, `failClosed` refuses it, and it logs at error level, naming `quota_exceeded`, at most once a minute.

### Timeouts

A request that hasn't finished after 30 seconds is abandoned and surfaces as a retryable `network` error. The limit applies to each attempt, so a call that gets retried can take longer in total. Set it for the client, or for a single lookup:

```js
const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY, timeoutMs: 10_000 });

const result = await client.lookup('45.83.91.1', { timeoutMs: 2000 });
```

A database transfer is exempt, because a large one takes minutes.

### Database downloads

If your key carries the `db.download` scope, the licensed databases are available through `client.database`. `download` fetches one to a path, streaming it straight to disk so that nothing bigger than a chunk is ever held in memory:

```js
const databases = await client.database.list();

const written = await client.database.download('vpn_ip_extended_v1', 'mmdb', './vpn_ip_extended_v1.mmdb');
console.log(`${written} bytes`);
```

Or take the time-limited link and run the transfer yourself, or take a small database as bytes:

```js
const url = await client.database.downloadUrl('vpn_ip_extended_v1', 'mmdb');
const bytes = await client.database.downloadBytes('cdn_ip_v1', 'csvgz');
```

`downloadBytes` holds the whole file in memory, and the catalog runs from `cdn_ip_v1` at 10 KB to `resproxy_ip_90d_v1` at 1.79 GB, so use `download` for anything you have not measured.

Each of the three takes the build a `database.updated` webhook names, so the file is the one whose `sha256` the webhook carries rather than whatever is live by the time you ask. Without it you get the live build. A build is kept 7 days, and one pruned since is a `bad_request` with status 410:

```js
const { dataset, build } = event.data;  // a database.updated webhook's
await client.database.download(dataset, 'mmdb', `./${dataset}.mmdb`, { build: build });
```

The formats are `csvgz` and `mmdb`, exported as `DATABASE_FORMATS` for a caller that needs to validate or enumerate rather than switch. `STANDINGS` and `LICENSE_TYPES` are exported the same way. Anything else is refused before the request leaves, as a `bad_request` naming what is allowed, because the TypeScript union only guards a TypeScript caller:

```js
import { DATABASE_FORMATS } from 'vpndetection';

DATABASE_FORMATS.includes(fromTheCommandLine);  // ['csvgz', 'mmdb']
```

### Sign in with OAuth (device flow)

A program running on the person's own machine can let them sign in with a browser and pick one of their API keys, instead of asking them to paste it:

```js
const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY });

const device = await client.oauth.deviceAuthorization('your-client-id', {
    scope: 'account.read apikeys.read apikeys.reveal',
});
console.log(`Open ${device.verification_uri} and enter ${device.user_code}`);

const token = await client.oauth.pollDeviceToken('your-client-id', device);
if (token.apikey === undefined) {
    throw new Error("no API key came back: none was picked, or it can't be shown again");
}
const keyed = new VPNDetection({ apiKey: token.apikey });
```

A denied sign-in rejects with `OauthAccessDeniedError` and a code that ran out with `OauthExpiredTokenError`. `client.oauth.revoke('your-client-id', token.refresh_token)` signs the machine out again. Only a client we registered, such as our CLI, can use the device flow: an app of your own signs people in with the authorization code flow below.

### Sign in with OAuth (authorization code)

An app that can take a browser redirect signs the person in there instead, with a PKCE pair made for that one sign-in:

```js
const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY });
const redirectUri = 'http://127.0.0.1:8765/callback';
const pkce = client.oauth.createPkce();

const url = client.oauth.authorizationUrl('your-client-id', redirectUri, pkce.challenge, {
    scope: 'apikeys.use', state: 'your-state',
});
// Open url in the browser. Its redirect to redirectUri carries code and state.
const token = await client.oauth.exchangeAuthorizationCode('your-client-id', code, pkce.verifier, redirectUri);
```

Check that `state` came back as you sent it before you exchange `code`, which works once. The client ID can also be the https URL of a client metadata document your app serves, and such an app is never handed a key, so `token.apikey` stays absent.

### Register a client

An app with no client ID, and no client metadata document to use as one, registers itself, then signs in with the `client_id` it gets back as the client ID for `authorizationUrl` and `exchangeAuthorizationCode`:

```js
const client = new VPNDetection({ apiKey: process.env.VPNDETECTION_API_KEY });
const registration = await client.oauth.register(['http://127.0.0.1:8765/callback'], {
    clientName: 'Your App',
});
```

Each redirect URI must be https on a public host name, or http on a loopback address, which then matches any port. Nothing is kept until a person approves the client, so an app with no client ID saved can simply register again.

`createPkce` and `pkceChallenge` hash with `node:crypto`, so they need Node.js 22.3 or newer. They and `database.download` are the only calls that need Node.js: the rest of the client, and `vpndetection/middleware`, run on an Edge runtime too.

### Absent is not false

A free key's answers leave out `isHosting`, `isCdn`, the five proxy flags (`isIspproxy` among them), the carrier, satellite and service flags, `isBot`, `bot`, `userAgent`, `company` and `abuse`, the paid members of `location` such as `location.city`, and the AS's `type`, and of the detail behind each flag, `ispproxy` included, they carry only Tor's and relay's. Every answer carries `capReached`, `false` today. A field your plan does not include is `undefined`, which means "not in your plan" rather than "checked, and no".

`isVpn` and the AS's `type` are `boolean | undefined` and `string | undefined` in the types, so an answer that leaves one out reads it `undefined`, never `false` or `''`: the AS's `type` on a free key's answers, and `isVpn` on any answer that ever lacked it, such as a capped one. `result.raw` has them only when the API sent them, and a middleware `blockCondition` on `isVpn` reports an answer without it as missing it instead of reading it as false.

```js
result.isHosting ?? false        // when you only want the flag
result.isHosting === undefined   // on a free key's answers: not in your plan
result.isVpn === undefined       // an answer that leaves it out: not in this answer
result.capReached === true       // only on err.result: the answer a capped lookup raised with
```

## Other Libraries

There are official VPNDetection client libraries available for many languages including PHP, Python, Go, Java, Ruby, and many popular frameworks such as Django, Rails, and Laravel. See our GitHub at https://github.com/vpndetection-io for more.

## About VPNDetection

VPN Detection API: Accurate anonymity detection identifying VPNs, residential proxies, hosting servers, Tor nodes, CDNs, relays and more.

[<picture><source media="(prefers-color-scheme: dark)" srcset="https://s3.vpndetection.io/vpndetection-public/brand/logo-dark.svg"><img src="https://s3.vpndetection.io/vpndetection-public/brand/logo.svg" alt="VPNDetection" height="40"/></picture>](https://vpndetection.io/?utm_source=readme&utm_medium=referral&utm_campaign=sdk-nodejs)

## License

This project is licensed under the [MIT License](LICENSE).
