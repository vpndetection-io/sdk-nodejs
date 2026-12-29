# Changelog

What each release changed for you, newest first. Each line is a commit's summary, linked to its full description and diff. Releases before 5.2.2 are described by their release commits.

## 6.5.1 - 2026-12-29

### Features

- Middleware: export the reading of an address written with its port ([`16a1d3d`](https://github.com/vpndetection-io/sdk-nodejs/commit/16a1d3d804852ae3ab3218bd2e91bd63a0c9513b))

### Fixes

- Middleware: look up a visitor's address written with its port ([`4234925`](https://github.com/vpndetection-io/sdk-nodejs/commit/4234925e0a7f8774320ddd9587949fcca9145d6a))
- Middleware: obey an async skip ([`7281bb1`](https://github.com/vpndetection-io/sdk-nodejs/commit/7281bb19ac7292e27903fc6cb11576f7524fccd6))
- Refuse a base URL with an @ past its host ([`b057c26`](https://github.com/vpndetection-io/sdk-nodejs/commit/b057c26df284d1b0d3115d1e47685438ddd273b6))
- Middleware: recognize three more crawlers ([`60cc44a`](https://github.com/vpndetection-io/sdk-nodejs/commit/60cc44a96e11fa4af027d3b963885d04315fff62))

## 6.5.0 - 2026-12-28

### Features

- Answer how a residential or mobile proxy address matched ([`e904c9b`](https://github.com/vpndetection-io/sdk-nodejs/commit/e904c9bc89a18e47477e74cda0fb97c77497ad62))

### Fixes

- Keep over-long batch lines from failing the addresses sent with them ([`d6dc9f3`](https://github.com/vpndetection-io/sdk-nodejs/commit/d6dc9f39b696c26e76c5d27ce02c4f3c2c620a74))
- Hand back no download link that is not a whole URL ([`662ff6e`](https://github.com/vpndetection-io/sdk-nodejs/commit/662ff6ef703a44b91b94974e8afd8316f647b9a3))
- Send the API key alone where the base URL holds a login ([`c9fe797`](https://github.com/vpndetection-io/sdk-nodejs/commit/c9fe79793f0914353709488a334729e718113cdc))
- Middleware: a log function whose promise rejects no longer ends the process ([`afc8ff4`](https://github.com/vpndetection-io/sdk-nodejs/commit/afc8ff4b06ff39cd61a42ca5d5193510f7f7a3b5))
- Middleware: recognize five more crawlers ([`251343b`](https://github.com/vpndetection-io/sdk-nodejs/commit/251343bee886dff61039b0e30d33bb1fa9f0eb91))

## 6.4.2 - 2026-12-27

### Fixes

- Expire cached answers on Cloudflare Workers ([`ec1e6f7`](https://github.com/vpndetection-io/sdk-nodejs/commit/ec1e6f73e3a3a26a522c9039e67547ce9d7fae99))
- Middleware: say at error level when a base URL answers 404 ([`fda96d7`](https://github.com/vpndetection-io/sdk-nodejs/commit/fda96d7197fd49a1a82002f73769d6947e7df742))
- Middleware: recognize 4 more crawlers ([`0f1ad29`](https://github.com/vpndetection-io/sdk-nodejs/commit/0f1ad2988381d1fab9979884e41f8b63053f48b9))
- Refuse a null summary or sample format list in database.list ([`19bf89b`](https://github.com/vpndetection-io/sdk-nodejs/commit/19bf89b72835f73ef7abdd547f177d555a702994))
- Refuse a base URL with a login where it cannot be sent ([`0806d2c`](https://github.com/vpndetection-io/sdk-nodejs/commit/0806d2c556b04c437626c36d5be3bd5655903cbd))

## 6.4.1 - 2026-12-26

### Fixes

- Middleware: recognize 8 more crawlers ([`4019e69`](https://github.com/vpndetection-io/sdk-nodejs/commit/4019e6971ea8433d65c2a90d81c15bd2ffe9a9e4))
- Refuse a userAgents key that cannot be read, not a TypeError ([`602ea16`](https://github.com/vpndetection-io/sdk-nodejs/commit/602ea16966f4f3998b476cf3ee4c306d76433ca7))
- Refuse a null in database metadata ([`603a814`](https://github.com/vpndetection-io/sdk-nodejs/commit/603a814aeb18ec0a29c2702569a4022a23a2b1c5))

## 6.4.0 - 2026-12-25

### Features

- Middleware: say when a crawler's agent was withheld from the lookup ([`73f68ed`](https://github.com/vpndetection-io/sdk-nodejs/commit/73f68ede91a13810ba234e645e7e336af123296f))

### Fixes

- Middleware: refuse a condition entry that names nothing ([`f172ea1`](https://github.com/vpndetection-io/sdk-nodejs/commit/f172ea17cff2f0f5556790ad4f6b27e796f59795))
- Refuse text that is no IP address in lookup, with nothing sent ([`a50b114`](https://github.com/vpndetection-io/sdk-nodejs/commit/a50b114e6dd482471fbacc4a8bd13d306728d0a8))
- Read an octet with a leading zero as no address ([`44e3eba`](https://github.com/vpndetection-io/sdk-nodejs/commit/44e3eba4ced3e17bccb3fbf12b931c3b076b26da))
- Keep the signed download link out of a download's errors ([`260c867`](https://github.com/vpndetection-io/sdk-nodejs/commit/260c867b5d1fb8a2b63e4d9e49dee29275807706))
- Refuse a null detail, list or string in a lookup answer ([`95d7857`](https://github.com/vpndetection-io/sdk-nodejs/commit/95d7857fce02d32664e550532578b9d6984a0641))
- Middleware: an onWarn that throws no longer stops the app on a misspelled option ([`fb94b29`](https://github.com/vpndetection-io/sdk-nodejs/commit/fb94b292f42547bfba21f03492da3010c20bbb16))
- Middleware: recognize seven more crawlers ([`3f6784f`](https://github.com/vpndetection-io/sdk-nodejs/commit/3f6784fbf04fca132bdcfbd500b9579af866ca77))

## 6.3.0 - 2026-12-24

### Features

- Middleware: say when a lookup fails, and when no API key is set ([`69c934a`](https://github.com/vpndetection-io/sdk-nodejs/commit/69c934af189729159efaef8d9bba340d2bd4c38c))

### Fixes

- Middleware: report a condition on a member your plan leaves out of an object ([`6a8d10b`](https://github.com/vpndetection-io/sdk-nodejs/commit/6a8d10b8cf4f179d4d50ce683ca80c0f04513c8c))
- Middleware: cut a long User-Agent to the 1,024 bytes the API reads ([`ded8943`](https://github.com/vpndetection-io/sdk-nodejs/commit/ded8943f0054ae470997064a0ffdca06ec896d99))
- Middleware: report a misspelled bound operator by its path ([`a7bcba9`](https://github.com/vpndetection-io/sdk-nodejs/commit/a7bcba9b14f7dc483ea58b893667f02b9f39ace2))
- BlockCondition takes one value or one object for a list member ([`e998cfa`](https://github.com/vpndetection-io/sdk-nodejs/commit/e998cfae4c57eed842bb664d4f97f22ea5bffde1))
- Find the middleware types under moduleResolution node ([`70fa14a`](https://github.com/vpndetection-io/sdk-nodejs/commit/70fa14aa8954aae90e711ae172b1f5b785cf07d0))
- Read as an address only text that is one ([`50767ea`](https://github.com/vpndetection-io/sdk-nodejs/commit/50767ea2907208508523258628393c36fb55a935))
- Keep the reason when an error answer's error text is empty ([`e97ae70`](https://github.com/vpndetection-io/sdk-nodejs/commit/e97ae70e9fdf82c534ea6c0c363d012a9583bf80))
- Retry a download redirect with no Location, or an empty one, as a server_error ([`580bd39`](https://github.com/vpndetection-io/sdk-nodejs/commit/580bd39ac74516e3fd5332b7080962bee57c3b26))
- Refuse a database ID or build holding a lone surrogate as bad_request ([`f95c377`](https://github.com/vpndetection-io/sdk-nodejs/commit/f95c377899df4742a9689266e03b6da059767290))
- Middleware: a log function that throws no longer fails the request ([`bacf2e2`](https://github.com/vpndetection-io/sdk-nodejs/commit/bacf2e2d7ccc99d4062d31cc30c43a3a397d6b1b))
- Middleware: refuse a skip or ipSelector that is no function when it is built ([`7621f5d`](https://github.com/vpndetection-io/sdk-nodejs/commit/7621f5dffbe9b0826f97e4b3331821ece70adb4f))
- Middleware: allowBots sends the User-Agent of 8 more named crawlers ([`3605d2a`](https://github.com/vpndetection-io/sdk-nodejs/commit/3605d2a12161967efe55fce71a5e8327924fba29))

## 6.2.3 - 2026-12-23

### Fixes

- Fix every request failing under Deno ([`5557952`](https://github.com/vpndetection-io/sdk-nodejs/commit/555795299e4aad144c03b655a769739e5ea257c8))
- Refuse an address holding a lone surrogate as bad_request ([`31d24d0`](https://github.com/vpndetection-io/sdk-nodejs/commit/31d24d0078ce272cf6862b974a35bd3b76e26c10))
- Judge an address of thousands of characters at once ([`1029e66`](https://github.com/vpndetection-io/sdk-nodejs/commit/1029e66e505880bcd5ea2aa497bbeffbf8980bb7))
- Middleware: allowBots remembers only a public client address ([`a5cddb1`](https://github.com/vpndetection-io/sdk-nodejs/commit/a5cddb12fade260a125f5dec912b3a5abf7638bc))
- Middleware: name a non-public client address without its zone ([`125fa7b`](https://github.com/vpndetection-io/sdk-nodejs/commit/125fa7bb775e334c3d63c7cfc283ec6fb9bc4c6c))
- Middleware: allowBots sends the User-Agent of 14 more named crawlers ([`8cf3c3a`](https://github.com/vpndetection-io/sdk-nodejs/commit/8cf3c3a162b08360ba94cd5c1f0e421e3ccc2ffd))
- Spec 2026.12.22.2: a spent quota, in place of an allowance ([`f315826`](https://github.com/vpndetection-io/sdk-nodejs/commit/f315826118748f7fb5d5b9f52386098e15c9cb08))

## 6.2.2 - 2026-12-22

### Fixes

- Cache: hold at most 8,388,608 addresses, so a full one can evict ([`35b1176`](https://github.com/vpndetection-io/sdk-nodejs/commit/35b117670bb084201a351c00d282c4ccfd4a6043))
- Refuse a user agent holding a lone surrogate as bad_request ([`df94aab`](https://github.com/vpndetection-io/sdk-nodejs/commit/df94aabe35e7f201084e0ae8888881f015a186bd))
- Refuse an address that is not a string as bad_request ([`4c5d1d2`](https://github.com/vpndetection-io/sdk-nodejs/commit/4c5d1d2c3a724f95ced7cc53432927e9f7edb492))
- Refuse a cache size past 16,777,216 as bad_request ([`a73480b`](https://github.com/vpndetection-io/sdk-nodejs/commit/a73480b3d7d1504a1b42ecd9c9a95a5299683666))
- Middleware: warn once of a non-public client address, whatever it is ([`bf6f25f`](https://github.com/vpndetection-io/sdk-nodejs/commit/bf6f25f55684d89430c1d4f09a30b5238e2004c3))
- Spec 2026.12.22: the ISP proxy confidence levels reworded ([`4dd36d2`](https://github.com/vpndetection-io/sdk-nodejs/commit/4dd36d2595b2168c3451c0a0d3dad626da05de39))
- Answer a private IPv6 address with a zone locally ([`5febe0e`](https://github.com/vpndetection-io/sdk-nodejs/commit/5febe0e37783f26a030ca6e69bae0fa1841bc70a))
- Crawler terms: six more bots ([`38ddab7`](https://github.com/vpndetection-io/sdk-nodejs/commit/38ddab75c85b50f635961305e20c78a952ff1b8d))
- Crawler terms: six more bots ([`2585074`](https://github.com/vpndetection-io/sdk-nodejs/commit/2585074463a7b64e4cb2fe7b5bce0726ec155f9e))

## 6.2.1 - 2026-12-19

### Fixes

- Middleware: a bound with no number to compare is refused when it is built ([`c3874b2`](https://github.com/vpndetection-io/sdk-nodejs/commit/c3874b20f7dacf088b13dc181f0cb07ce460d000))
- Cache: one entry for every spelling of an IPv6 address ([`c5db3e7`](https://github.com/vpndetection-io/sdk-nodejs/commit/c5db3e7d359fa5e430fa31104290577f13f27d01))
- Capped answer: say the organization's quota is used up ([`51b13dd`](https://github.com/vpndetection-io/sdk-nodejs/commit/51b13dd14c8b8e9eafecf93d66caee572a16e9c8))
- Crawler terms: seven more bots ([`8779a62`](https://github.com/vpndetection-io/sdk-nodejs/commit/8779a6281e1c6a27e4bf5d0483eddda8198ab2df))
- Crawler terms: Adyen and AlertSite ([`05f9bfb`](https://github.com/vpndetection-io/sdk-nodejs/commit/05f9bfb10f23dbae5e1a4cf50329f6299ead6ff0))
- Crawler terms: four more bots ([`c1318b8`](https://github.com/vpndetection-io/sdk-nodejs/commit/c1318b863c15ea4b22d101cc1d030af938ab6aff))
- Crawler terms: nine more bots ([`d3901a3`](https://github.com/vpndetection-io/sdk-nodejs/commit/d3901a36338bfc277079767d9581abe657663b57))
- Crawler terms: daum/ and www.deadlinkchecker.com ([`d4d4bae`](https://github.com/vpndetection-io/sdk-nodejs/commit/d4d4baef1d4401e7cd0cb16bb78b8594352d415f))
- Middleware: allowBots sends the agents of 5 more crawlers ([`5c01e5e`](https://github.com/vpndetection-io/sdk-nodejs/commit/5c01e5ebe7d36337aa9c5ca3ffc90d50d388c638))
- Middleware: allowBots sends the agents of 4 more crawlers ([`5ed6eea`](https://github.com/vpndetection-io/sdk-nodejs/commit/5ed6eea1b91a2fee88f1d02a627d6c666206dc93))
- Middleware: allowBots sends the agents of 7 more crawlers ([`65c2833`](https://github.com/vpndetection-io/sdk-nodejs/commit/65c283381d18162ba1a7e3f8d44afda534c1de29))
- Middleware: allowBots sends the agents of 9 more crawlers ([`106f91d`](https://github.com/vpndetection-io/sdk-nodejs/commit/106f91d71f4fa7b7b4aa763a5cbc989cce373b8b))
- Spec 2026.12.14.3: a paid plan answers its own fields ([`67c8ac8`](https://github.com/vpndetection-io/sdk-nodejs/commit/67c8ac8823d111374703888c78cbf2990a66ff46))
- Spec 2026.12.14: an ISP proxy's medium confidence names no confirmed seller ([`7fb77c1`](https://github.com/vpndetection-io/sdk-nodejs/commit/7fb77c146d084c41872feed9d6f88ff836bbb8fc))

## 6.2.0 - 2026-12-10

### Features

- Middleware: warn at build of an option it does not read ([`b5dcdeb`](https://github.com/vpndetection-io/sdk-nodejs/commit/b5dcdeba2897442a77d95a2756baff623e61bad2))

### Fixes

- Middleware: allow_bots sends the agents of 5 more crawlers ([`e540476`](https://github.com/vpndetection-io/sdk-nodejs/commit/e540476173eb956d598f6382c874ae58cb2cbe7a))
- Middleware: allow_bots sends the agents of 5 more crawlers ([`e5cef15`](https://github.com/vpndetection-io/sdk-nodejs/commit/e5cef15db7a2d63d8046d25a47933d10d45220c2))
- Spec 2026.12.06: a public proxy flag turns false 90 days after the last sighting ([`1b19824`](https://github.com/vpndetection-io/sdk-nodejs/commit/1b198242a59613c12d1e131d6c8e0b80d3333762))
- Middleware: allow_bots sends the agents of 36 more crawlers ([`320ee85`](https://github.com/vpndetection-io/sdk-nodejs/commit/320ee85060e7b162a9e79709055af5b8a5a47f71))
- Spec 2026.12.05.2: a proxy flag turns false 90 days after the last sighting ([`4a51bb8`](https://github.com/vpndetection-io/sdk-nodejs/commit/4a51bb86ebc47f19460ca8f7fdefcf59651f5c82))

## 6.1.0 - 2026-12-05

### Features

- ISP Proxy IP: is_ispproxy and ispproxy on every answer ([`9189f81`](https://github.com/vpndetection-io/sdk-nodejs/commit/9189f81f0b07fe168e71f4b26f5f56588401f3ea))
- Middleware: log a spent quota (429 quota_exceeded) once a minute ([`b6759b3`](https://github.com/vpndetection-io/sdk-nodejs/commit/b6759b336fcc3d7d36ef4d769d7c17cd05e201e2))

## 6.0.0 - 2026-11-29

### Breaking changes

- A capped answer raises quota_exceeded, with the basics as its result ([`360e9d7`](https://github.com/vpndetection-io/sdk-nodejs/commit/360e9d7d1d6bcde6d5101419dd03c44fa5a62c35))
- Drop trialExpired and vpn.method; isVpn and asn.type are absent, not false or empty ([`90911f7`](https://github.com/vpndetection-io/sdk-nodejs/commit/90911f7e59d33622d4c2277cf4af3ae0aebaa2d1))

### Fixes

- README and integration: catch quota_exceeded, and a capped answer's basics ([`3ad14cd`](https://github.com/vpndetection-io/sdk-nodejs/commit/3ad14cd66e9b4bdc29dbc0df5798ecd782b021c6))

## 5.24.0 - 2026-11-29

### Features

- Read a free key's answer without is_vpn, past its organization's full answers for the day ([`717198b`](https://github.com/vpndetection-io/sdk-nodejs/commit/717198bf39a968c6770a9682f88911e12846b8a2))

### Fixes

- README and doc comments: the free plan, and what a free key's answers hold ([`c2aed7f`](https://github.com/vpndetection-io/sdk-nodejs/commit/c2aed7f21fa809f11f022118bd487c92e444e5ac))

## 5.23.1 - 2026-11-28

### Fixes

- Middleware: a bogon's answer reports no missing member ([`7976ae8`](https://github.com/vpndetection-io/sdk-nodejs/commit/7976ae83c774098f181c79141c37e400196f7fe8))
- Re-pin the spec to 2026.11.27: wording only ([`09dc584`](https://github.com/vpndetection-io/sdk-nodejs/commit/09dc584b7f3fa8ed2f3254371f56a2add005a4f0))

## 5.23.0 - 2026-11-27

### Features

- Read a keyless answer without the network's type ([`cde5376`](https://github.com/vpndetection-io/sdk-nodejs/commit/cde5376abdc61440e29b2e5612bd88fee2dbe17a))

## 5.22.1 - 2026-11-26

### Fixes

- Middleware: a condition on the verdict is no plan gap for a request that sent no agent ([`0bb2c9c`](https://github.com/vpndetection-io/sdk-nodejs/commit/0bb2c9cfb117e998b1f68a74ebb1709fe6b6a701))

## 5.22.0 - 2026-11-26

### Features

- Middleware: allowBots sends only a crawler's User-Agent, at most four an address ([`1139c8e`](https://github.com/vpndetection-io/sdk-nodejs/commit/1139c8e53eb36612f2a977e184d44d15f73a2a0b))

## 5.21.1 - 2026-11-25

### Fixes

- README: one paid plan, Data; the entitlement example names it ([`44a30d0`](https://github.com/vpndetection-io/sdk-nodejs/commit/44a30d0b914607cc13a069f66f161217a68be4e5))
- Spec 2026.11.25: doc comments name a paid plan, the entitlement example the Data plan ([`01facf0`](https://github.com/vpndetection-io/sdk-nodejs/commit/01facf00d43dcfded5eb3f4f4a71fbe896a4a6de))
- Doc comments: the bot detail comes on a paid plan ([`586f828`](https://github.com/vpndetection-io/sdk-nodejs/commit/586f8288c8dfbc52bac8ed3c1f5d1363eb4a2d7f))

## 5.21.0 - 2026-11-24

### Fixes

- Match a condition on a list member, such as pubproxy.protocols or a web row's port, against any element ([`b721fe8`](https://github.com/vpndetection-io/sdk-nodejs/commit/b721fe8da58e6391e28dfdff363aa09e9bd6d481))

## 5.20.0 - 2026-11-24

### Features

- Send a user agent with a lookup, myIp and a batch, and read the verdict it brings back ([`baf373d`](https://github.com/vpndetection-io/sdk-nodejs/commit/baf373d505d15b81a813f449c8d1f0e4ade179ba))
- Let a verified crawler through the middleware with allowBots ([`22f57ea`](https://github.com/vpndetection-io/sdk-nodejs/commit/22f57ea10b922f0233a5af59b768e9766a778f97))

### Fixes

- Re-pin the spec to 2026.11.23: twelve first_seen and last_seen members are dates ([`558601d`](https://github.com/vpndetection-io/sdk-nodejs/commit/558601deaed7e29276e0080afa3a2f4077a5c779))
- Refuse a bot, ssh, smtp, web, dns_resolver or bittorrent first_seen or last_seen that is not a date ([`ab60abf`](https://github.com/vpndetection-io/sdk-nodejs/commit/ab60abff39314de1b11365d75c1ddfc74259e949))

## 5.19.2 - 2026-11-23

### Fixes

- Refuse a per-call timeoutMs on download, downloadBytes and downloadUrl rather than ignore it ([`77873ad`](https://github.com/vpndetection-io/sdk-nodejs/commit/77873add30402d7c1cae930855ef3b569bc779d4))
- Give a bogon answer's raw the answer in the wire's names, not an empty object ([`964798a`](https://github.com/vpndetection-io/sdk-nodejs/commit/964798a3dea01a2ef194eb093ba37acbef1eb1bd))

## 5.19.1 - 2026-11-23

### Fixes

- Refuse a middleware timeout or retry count no lookup can run when it is built ([`16b949d`](https://github.com/vpndetection-io/sdk-nodejs/commit/16b949dc398963dfb9146fa412aa948fe019a43a))

## 5.19.0 - 2026-11-23

### Features

- Name the SDK in every request's User-Agent ([`e6487aa`](https://github.com/vpndetection-io/sdk-nodejs/commit/e6487aa72610e9537d51fd852b08e1ac47d63035))

## 5.18.0 - 2026-11-22

### Features

- Read whether a bot uses an address, and whose: isBot and bot ([`70e9c63`](https://github.com/vpndetection-io/sdk-nodejs/commit/70e9c63f50a60e44f03691e021733850fcce6096))

### Fixes

- Refuse an answer whose AS lacks its country or RPKI status ([`dbcc640`](https://github.com/vpndetection-io/sdk-nodejs/commit/dbcc6407504fed2e1e9d4aa398ca9ac379026ab4))

## 5.17.1 - 2026-11-22

### Fixes

- Refuse a cache TTL or size that is not a whole number from 1 ([`9130285`](https://github.com/vpndetection-io/sdk-nodejs/commit/91302856a532279a5ab8d8cdc153b292593f8077))

## 5.17.0 - 2026-11-20

### Features

- Read the network, service, company and abuse members of a lookup ([`d262044`](https://github.com/vpndetection-io/sdk-nodejs/commit/d2620445fa09dd451aa6ed42e936680d729dcee8))
- Re-pin the spec to 2026.11.20 and check each member it adds to a lookup ([`6725283`](https://github.com/vpndetection-io/sdk-nodejs/commit/6725283a0fc4a8f6adf7f896bcd0da6bd61a610c))

## 5.16.2 - 2026-11-19

### Fixes

- Cache a spent trial's or a reached cap's answer for a minute at most ([`71f2b85`](https://github.com/vpndetection-io/sdk-nodejs/commit/71f2b85a6029a96c512ac2d5ec9631569c603889))

## 5.16.1 - 2026-11-19

### Fixes

- Re-pin the spec to 2026.11.18: a key over plain HTTP is refused ([`393087e`](https://github.com/vpndetection-io/sdk-nodejs/commit/393087e9a0f859bf980de352aebf33d2385b5e27))

## 5.16.0 - 2026-11-18

### Features

- Read cap_reached past a paid plan's overage cap, and re-pin the spec ([`6b9e225`](https://github.com/vpndetection-io/sdk-nodejs/commit/6b9e2251427c60bc1c8ed5acbdfb6a33ab077d91))

## 5.15.0 - 2026-11-16

### Features

- Read the plan's name, and pin vocabulary values handed back as served ([`3e1e824`](https://github.com/vpndetection-io/sdk-nodejs/commit/3e1e8244c624cd9d10ee5f5af3ed00ce6b9ba651))

## 5.14.0 - 2026-11-14

### Features

- Re-pin the spec to 2026.11.14: is_bogon on every answer, and provider_name beside each provider ([`c91414f`](https://github.com/vpndetection-io/sdk-nodejs/commit/c91414feb9caf7a8d92eb49a20557c0625a85958))

### Fixes

- Re-pin the spec to 2026.11.12: plainer words on the 401 and the batch rate limit ([`d4bf17e`](https://github.com/vpndetection-io/sdk-nodejs/commit/d4bf17ee4f4c6fc3bbddce2c004b456dae46f50a))
- Say that a batch request of one address is answered as its lookup ([`43a7eef`](https://github.com/vpndetection-io/sdk-nodejs/commit/43a7eef4fdd6eeeaa2ac7cdfb507fc1ba8607c00))

## 5.13.2 - 2026-11-11

### Fixes

- Say Unlimited, the free plan, never the Unlimited tier, and re-pin the spec ([`bd19c0b`](https://github.com/vpndetection-io/sdk-nodejs/commit/bd19c0b8b3e088610fbe9b48ce07c429a1010ede))

## 5.13.1 - 2026-11-11

### Fixes

- Say the free plan's daily trial, never a trial key, and re-pin the spec ([`b6aba91`](https://github.com/vpndetection-io/sdk-nodejs/commit/b6aba911122ab8e6a856775fa9b4123cc034d04c))

## 5.13.0 - 2026-11-11

### Features

- Add trialExpired for a trial key's answers, and re-pin the spec ([`ec8d43c`](https://github.com/vpndetection-io/sdk-nodejs/commit/ec8d43c27232b9c194dfedea52fe3aabff0702ff))

## 5.12.2 - 2026-11-11

### Fixes

- Name the Unlimited tier and its terms, and re-pin the spec ([`4d00bc4`](https://github.com/vpndetection-io/sdk-nodejs/commit/4d00bc40be120a05d387415814caf0aa1e94c615))

## 5.12.1 - 2026-11-11

### Fixes

- Re-pin the spec's 2026.11.11 rebuild: plainer words on lookups without a key ([`289b939`](https://github.com/vpndetection-io/sdk-nodejs/commit/289b9395102f78410383881aa29405e8cefc122f))

## 5.12.0 - 2026-11-11

### Features

- Re-pin the spec to 2026.11.11: a lookup without a key answers more ([`947d970`](https://github.com/vpndetection-io/sdk-nodejs/commit/947d970e8e7069b66360ac06562ac85d6faa05c1))

## 5.11.0 - 2026-11-07

### Features

- Download the build a database.updated webhook names ([`6c05447`](https://github.com/vpndetection-io/sdk-nodejs/commit/6c0544770785b665ab9d41954bde367ec308b0cf))

## 5.10.4 - 2026-11-07

### Fixes

- Refuse a client concurrency that is not a whole number from 1 ([`a23907e`](https://github.com/vpndetection-io/sdk-nodejs/commit/a23907ee346f5c0f4b2586947253c2855366a74a))

## 5.10.3 - 2026-11-04

### Fixes

- Send no poll at the deadline, and none back to back without an expiry ([`ddaeb72`](https://github.com/vpndetection-io/sdk-nodejs/commit/ddaeb7272ea7f98c11036af4e8c795ccb86f14bb))

## 5.10.2 - 2026-10-26

### Fixes

- Re-pin the spec to 2026.10.25: Retry-After on myip's 429 ([`fee63ab`](https://github.com/vpndetection-io/sdk-nodejs/commit/fee63ab77e04c91a6dd984e488dbc5b85b8537f1))
- Refuse a date that is not RFC 3339 ([`960f1b6`](https://github.com/vpndetection-io/sdk-nodejs/commit/960f1b6cca92ec9ae66de400220f8b54f2438c15))

## 5.10.1 - 2026-10-23

### Fixes

- Check every member of every answer by its type, at any depth ([`d7001be`](https://github.com/vpndetection-io/sdk-nodejs/commit/d7001beea4e43e805389cc804b0067353252bc8d))
- Refuse an OAuth integer member that is not a whole number ([`1fc4e93`](https://github.com/vpndetection-io/sdk-nodejs/commit/1fc4e93a3d259e5f477870484a6e593f232aefd7))
- Refuse a key past U+00FF and a bad retry count where they are set ([`847865c`](https://github.com/vpndetection-io/sdk-nodejs/commit/847865c1633da5eb477ea166d62f36353442e586))

## 5.10.0 - 2026-10-20

### Features

- Add location and asn to lookup results, a bogon's included ([`5c2bcea`](https://github.com/vpndetection-io/sdk-nodejs/commit/5c2bcea984dc67360714ed82e07015acce3955f7))
- Read open on databases and downloads, and mark vpn.method deprecated ([`ea03041`](https://github.com/vpndetection-io/sdk-nodejs/commit/ea03041de375025d2f1af0983bad37107f031c76))

## 5.9.0 - 2026-10-20

### Features

- Add oauth.register, for RFC 7591 dynamic client registration ([`9440246`](https://github.com/vpndetection-io/sdk-nodejs/commit/9440246a543d09e20ae70ba4c5da0f27f2af6ec3))

### Fixes

- Report an OAuth answer that is not JSON as a server_error with its status ([`432ddc3`](https://github.com/vpndetection-io/sdk-nodejs/commit/432ddc34c1a80873d47afe03f00c4a1193df7e25))

## 5.8.1 - 2026-10-20

### Fixes

- Read a batch entry by the answer's own keys alone ([`c6bd29c`](https://github.com/vpndetection-io/sdk-nodejs/commit/c6bd29c1de7620aea08ba581426365dceb9ccb28))

## 5.8.0 - 2026-10-19

### Features

- Re-pin the spec to 2026.10.19: num_ports and num_proxies in the pubproxy detail ([`7dc2b7a`](https://github.com/vpndetection-io/sdk-nodejs/commit/7dc2b7afdb89733c9d8e712c6f07e60b56d607a4))

## 5.7.0 - 2026-10-18

### Features

- Re-pin the spec to 2026.10.18: isPubproxy and the pubproxy detail ([`feb59df`](https://github.com/vpndetection-io/sdk-nodejs/commit/feb59df7b279b2440daa1565661b611fa9a9655b))

## 5.6.0 - 2026-10-17

### Features

- Re-pin the spec to 2026.10.16: dynamic client registration ([`6a35c65`](https://github.com/vpndetection-io/sdk-nodejs/commit/6a35c65f9074f9e86d5f43677bc2ac17b26bdcd2))

## 5.5.3 - 2026-10-16

### Fixes

- Re-pin the spec to 2026.10.15: descriptions in US spelling ([`4ea8d08`](https://github.com/vpndetection-io/sdk-nodejs/commit/4ea8d08890dd82460f87e56b897ba909a3e721cc))

## 5.5.2 - 2026-10-12

### Fixes

- Read a Retry-After as seconds or an HTTP date, and nothing else ([`114f095`](https://github.com/vpndetection-io/sdk-nodejs/commit/114f09506ee53c7ab6176d4f10a92aebd53c2c3f))
- Retry a 2xx a call cannot read, as a server_error with its status ([`600ea45`](https://github.com/vpndetection-io/sdk-nodejs/commit/600ea4534c0c70f562572205d1316a6854e0df96))
- Send the API key trimmed, none for blanks, and refuse a control character ([`84b1189`](https://github.com/vpndetection-io/sdk-nodejs/commit/84b118934b49398b83070e615189ac8f3e129742))

## 5.5.1 - 2026-10-10

### Fixes

- Re-pin the spec to 2026.10.09: rotating a key needs apikeys.reveal ([`45b34cf`](https://github.com/vpndetection-io/sdk-nodejs/commit/45b34cff54c9c1be60a0b0f6432845c99fac9223))

## 5.5.0 - 2026-10-10

### Features

- Build for an Edge runtime: import no Node.js builtin ([`3030261`](https://github.com/vpndetection-io/sdk-nodejs/commit/3030261113476be82f208b26a27b3a7ec6a5a557))

### Fixes

- Wait out no Retry-After when no retry follows ([`c89ef62`](https://github.com/vpndetection-io/sdk-nodejs/commit/c89ef622af35f90ad5138db789e820296c698880))

## 5.4.0 - 2026-10-05

### Features

- Add the authorization code sign-in, with PKCE ([`1204380`](https://github.com/vpndetection-io/sdk-nodejs/commit/1204380bd4bb2229a6bb119102315ec6376d99a3))

## 5.3.4 - 2026-10-04

### Fixes

- Re-pin the spec to 2026.10.03: metadata needs no license ([`259f035`](https://github.com/vpndetection-io/sdk-nodejs/commit/259f0359360f2c9c3b82f0bad0f71378cebc2c9a))

## 5.3.3 - 2026-09-29

### Fixes

- Recognize 26 more reserved ranges as bogons, as the API does ([`5e3139a`](https://github.com/vpndetection-io/sdk-nodejs/commit/5e3139a6e6bfca2737f65ff876f412da13ab4a11))

## 5.3.2 - 2026-09-28

### Fixes

- Wait a Retry-After past setTimeout's ceiling on the backoff, with no warning ([`da08790`](https://github.com/vpndetection-io/sdk-nodejs/commit/da08790c0fef5d49c84731e2f22c1f85ba0f6979))
- Judge an IPv4-mapped address as the IPv4 address it carries ([`fd611f3`](https://github.com/vpndetection-io/sdk-nodejs/commit/fd611f3432455ca2346e39352889f3e3908037d3))

## 5.3.1 - 2026-09-27

### Fixes

- Drop every trailing slash, and refuse a timeout no attempt can meet ([`121fa4b`](https://github.com/vpndetection-io/sdk-nodejs/commit/121fa4bb74fc5adab019509ac983ededf183dfb7))
- End the poll's sleep at its deadline, and sleep past setTimeout's ceiling ([`c7690bf`](https://github.com/vpndetection-io/sdk-nodejs/commit/c7690bf1ad8ef32c77fe8d8eb2c4334c80d6635c))

## 5.3.0 - 2026-09-27

### Features

- Re-pin the spec to 2026.09.26, adding client_id_metadata_document_supported ([`7686f88`](https://github.com/vpndetection-io/sdk-nodejs/commit/7686f889ba550e653c69bbbcf9ef4a47f1dda245))

## 5.2.2 - 2026-09-25

### Fixes

- Share one request per address between concurrent misses ([`a467bf1`](https://github.com/vpndetection-io/sdk-nodejs/commit/a467bf1810fb83c9e601ab6f855ebff3bd40cfe9))
