import { BOGON_V4, BOGON_V6 } from './bogons.gen.js';
import { toResult } from './types.js';
import type { LookupResponse, Result } from './types.js';

/**
 * Whether an address is a bogon: private, loopback, link-local, documentation,
 * multicast or otherwise not routable on the public internet, including the
 * IPv6 equivalents and the 6to4 and Teredo ranges that wrap them.
 *
 * These can never be VPN or proxy infrastructure, so the client answers them
 * itself and they never cost a request. An IPv4-mapped address
 * (`::ffff:8.8.8.8`) is judged as the IPv4 address it carries, and an IPv6
 * address with a zone (`fe80::1%eth0`) without it. Anything that is not a string
 * is `false`, and so is a string that is no address. That makes this no guard on a
 * host name: a URL parser reads `0x7f.0.0.1` and `127.0.0.01` as `127.0.0.1`.
 */
export function isBogon(ip: string): boolean {
    if (typeof ip !== 'string') {
        return false;
    }
    const addr = unmapped(unzoned(ip));
    if (addr.includes(':')) {
        const a = v6ToInt(addr);
        return a === null ? false : v6().some((r) => (a & r.mask) === r.net);
    }
    const a = v4ToInt(addr);
    return a === null ? false : v4().some((r) => (a & r.mask) >>> 0 === r.net);
}

/**
 * Whether a string is an address in one of its usual spellings, with no zone: a dotted IPv4 address,
 * or IPv6 as the URL parser takes it.
 */
export function isWritten(ip: string): boolean {
    return ip.includes(':') ? v6Text(ip) !== undefined : DOTTED.test(ip);
}

/**
 * The text a public address is remembered under, or `undefined` for anything else: a bogon, an address
 * with a zone, and text that is no address. A usual spelling is at most 45 characters, so nothing else a
 * header holds is kept.
 */
export function publicAddress(ip: string): string | undefined {
    if (!isWritten(ip)) {
        return undefined;
    }
    const address = wireAddress(ip);
    return isBogon(address) ? undefined : address;
}

const DOTTED = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

/**
 * An IPv6 address without its zone, which names an interface and is no part of the address, and any
 * other string as given. Read off the text alone, so no interface is ever looked up.
 */
export function unzoned(ip: string): string {
    const at = ip.indexOf('%');
    if (at === -1 || at === ip.length - 1 || !ip.slice(0, at).includes(':')) {
        return ip;
    }
    return ip.slice(0, at);
}

/**
 * The IPv4 address an IPv4-mapped IPv6 address carries, dotted, and any other
 * string as given. A server listening on `::` sees every IPv4 visitor in the
 * mapped form, which is inside `::ffff:0:0/96` and so read whole would answer
 * every one of them as a bogon, with no request made.
 */
export function unmapped(ip: string): string {
    if (!ip.includes(':')) {
        return ip;
    }
    const a = v6ToInt(ip);
    if (a === null || a >> 32n !== 0xffffn) {
        return ip;
    }
    const n = Number(a & 0xffffffffn);
    return [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff].join('.');
}

/**
 * The text an address is sent and cached as, so every spelling of one address is one cache entry and
 * one request: {@link unmapped}, and then a valid IPv6 address in its canonical text (RFC 5952:
 * lowercase, no leading zeros, the first longest run of zero groups as `::`). A bogon keeps the text
 * `unmapped` gives it, which is what its answer carries, and a string that is no address is left as
 * given.
 */
export function wireAddress(ip: string): string {
    const addr = unmapped(ip);
    return isBogon(addr) ? addr : canonical(addr);
}

/** A valid IPv6 address in RFC 5952 text, and any other string as given. */
export function canonical(ip: string): string {
    return v6Text(ip) ?? ip;
}

// The URL parser writes the RFC 5952 form, and refuses what is not an IPv6 address, which the lenient
// `v6ToInt` would not.
function v6Text(ip: string): string | undefined {
    if (!ip.includes(':') || !/^[0-9a-fA-F:.]+$/.test(ip)) {
        return undefined;
    }
    try {
        return new URL(`http://[${ip}]`).hostname.slice(1, -1);
    } catch {
        return undefined;
    }
}

/**
 * The answer a bogon gets, in the full shape the API serves at its widest plan:
 * every flag present and false, every detail object present and empty, `web` an
 * empty list, `hostname` an empty string, and `location`, `asn`, `company` and
 * `abuse` with every key empty or zero, as the API answers a bogon.
 *
 * `isBogon` is true, as the API answers reserved space. Note this is deliberately the WIDEST shape regardless of your
 * plan, so do not infer which fields your plan includes from a bogon answer.
 */
export function bogonResult(ip: string): Result {
    return toResult(bogonAnswer(ip));
}

// In the wire's names, so `raw` is the answer as the API would serve it and a
// consumer forwarding `raw` (a proxy's header, a log) carries the bogon answer
// rather than an empty object.
function bogonAnswer(ip: string): LookupResponse {
    return {
        ip: ip,
        is_bogon: true,
        is_vpn: false,
        is_hosting: false,
        is_relay: false,
        is_tor: false,
        is_cdn: false,
        is_resproxy: false,
        is_dcproxy: false,
        is_mobproxy: false,
        is_ispproxy: false,
        is_pubproxy: false,
        is_anycast: false,
        is_carrier: false,
        is_satellite: false,
        is_ssh: false,
        is_smtp: false,
        is_web: false,
        is_dns_resolver: false,
        is_bittorrent: false,
        is_bot: false,
        vpn: {},
        hosting: {},
        relay: {},
        tor: {},
        cdn: {},
        resproxy: {},
        dcproxy: {},
        mobproxy: {},
        ispproxy: {},
        pubproxy: {},
        carrier: {},
        satellite: {},
        ssh: {},
        smtp: {},
        web: [],
        dns_resolver: {},
        bittorrent: {},
        bot: {},
        location: {
            continent: '',
            continent_name: '',
            country: '',
            country_name: '',
            timezone: '',
            currency_code: '',
            currency_name: '',
            currency_symbol: '',
            flag_emoji: '',
            flag_unicode: '',
            region: '',
            region_code: '',
            city: '',
            postal_code: '',
            latitude: 0,
            longitude: 0,
            accuracy_radius: 0,
            geoname_id: '',
            dma_code: '',
            last_changed: '',
        },
        asn: { asn: 0, name: '', domain: '', type: '', prefix: '', country: '', rpki_status: '' },
        company: { name: '', domain: '', type: '', country: '' },
        hostname: '',
        abuse: {
            email: '',
            name: '',
            phone: '',
            address: '',
            country: '',
            network: '',
            validated: false,
            unvalidated_since: '',
        },
    };
}

// Parsed once on first use rather than at import: a consumer that never looks
// up an address should not pay for the table, and module-scope work is what
// makes a library expensive to import.
let v4Cache: { net: number, mask: number }[] | null = null;
let v6Cache: { net: bigint, mask: bigint }[] | null = null;

function v4() {
    if (!v4Cache) {
        v4Cache = BOGON_V4.map((c) => {
            const [net, bits] = c.split('/');
            const mask = bits === '0' ? 0 : (~0 << (32 - Number(bits))) >>> 0;
            return { net: ((v4ToInt(net) as number) & mask) >>> 0, mask: mask };
        });
    }
    return v4Cache;
}

function v6() {
    if (!v6Cache) {
        v6Cache = BOGON_V6.map((c) => {
            const [net, bits] = c.split('/');
            const mask = bits === '0' ? 0n : (~0n << BigInt(128 - Number(bits))) & MAX128;
            return { net: (v6ToInt(net) as bigint) & mask, mask: mask };
        });
    }
    return v6Cache;
}

const MAX128 = (1n << 128n) - 1n;

// Decimal with no leading zero, which some systems read as octal.
const OCTET = /^(?:0|[1-9][0-9]{0,2})$/;

function v4ToInt(ip: string): number | null {
    const p = ip.split('.');
    if (p.length !== 4) {
        return null;
    }
    let n = 0;
    for (const part of p) {
        // By pattern: `Number` also reads `0x0a`, `1e1` and a space or a newline around digits.
        const b = OCTET.test(part) ? Number(part) : 256;
        if (b > 255) {
            return null;
        }
        n = ((n << 8) | b) >>> 0;
    }
    return n;
}

// The longest text an IPv6 address takes: six groups of four and a dotted tail.
const MAX_V6_TEXT = 45;

// Handles the `::` run and a trailing IPv4 literal (::ffff:1.2.3.4), which
// several of the canonical ranges use.
function v6ToInt(ip: string): bigint | null {
    // The tail pattern below costs time quadratic in the length, and a header can hold thousands of characters.
    if (ip.length > MAX_V6_TEXT) {
        return null;
    }
    let a = ip;
    const v4Tail = a.match(/(\d+\.\d+\.\d+\.\d+)$/);
    if (v4Tail) {
        const n = v4ToInt(v4Tail[1]);
        if (n === null) {
            return null;
        }
        const hi = (n >>> 16).toString(16).padStart(4, '0');
        const lo = (n & 0xffff).toString(16).padStart(4, '0');
        a = `${a.slice(0, v4Tail.index)}${hi}:${lo}`;
    }
    const dbl = a.indexOf('::');
    let groups: string[];
    if (dbl === -1) {
        groups = a.split(':');
        if (groups.length !== 8) {
            return null;
        }
    } else {
        // An empty group stands beside `::` alone, so one anywhere else is refused below.
        const before = a.slice(0, dbl);
        const after = a.slice(dbl + 2);
        const head = before === '' ? [] : before.split(':');
        const tail = after === '' ? [] : after.split(':');
        const fill = 8 - head.length - tail.length;
        // `::` stands for one group or more.
        if (fill < 1) {
            return null;
        }
        groups = [...head, ...Array(fill).fill('0'), ...tail];
    }
    let n = 0n;
    for (const g of groups) {
        if (!/^[0-9a-fA-F]{1,4}$/.test(g)) {
            return null;
        }
        n = (n << 16n) | BigInt(parseInt(g, 16));
    }
    return n;
}
