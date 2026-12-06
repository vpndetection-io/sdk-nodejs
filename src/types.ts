import type {
    AbuseContact, Asn as WireAsn, BitTorrentDetail, BotDetail, CarrierDetail, ClassDetail, Company, Database,
    DatabaseFormat, DnsResolverDetail, IspproxyDetail, Location, LookupResponse as WireLookupResponse, ProxyDetail,
    PubproxyDetail, SatelliteDetail, SmtpDetail, SshDetail, Standing, UserAgentVerdict, VpnDetail as WireVpnDetail,
    WebDetail,
} from './generated/types.gen.js';

export type {
    AbuseContact, BitTorrentDetail, BotDetail, CarrierDetail, ClassDetail, Company, DnsResolverDetail, IspproxyDetail,
    Location, ProxyDetail, PubproxyDetail, SatelliteDetail, SmtpDetail, SshDetail, UserAgentVerdict, WebDetail,
};

/** The VPN attribution behind `isVpn`. The API no longer returns `method`, and this type no longer names it. */
export type VpnDetail = Omit<WireVpnDetail, 'method'>;

// Members every answer carries that an `Asn` written out by hand before 5.18.0
// lacks. They stay optional in this type, so such code still compiles; the
// client still refuses an answer without them. `Pick` fails to compile once the
// spec drops either member, and the suite fails once it stops requiring them.

/**
 * The members of an object that an answer can leave out, by the object's name, which a condition on one
 * is reported by its path (`asn.type`) when the answer lacks it. An absent one is `undefined`, never `''`.
 */
export const HELD_MEMBERS: Readonly<Record<string, readonly string[]>> = { asn: ['type'] };

/**
 * The AS announcing an address. Every answer carries `country` and `rpki_status`. `type`, the kind of
 * network, is a paid plan's: a free key's answer lacks it, and it is `undefined` here and absent from
 * `raw.asn`, never `''`.
 */
export type Asn = Omit<WireAsn, 'country' | 'rpki_status'> & Partial<Pick<WireAsn, 'country' | 'rpki_status'>>;

/**
 * A lookup's answer as it came off the wire. `asn.type` is a paid plan's, so a free key's answer lacks
 * it, and an answer that ever lacked `is_vpn` would read it `undefined`, never `false`.
 */
export type LookupResponse = Omit<WireLookupResponse, 'asn' | 'vpn'> & { asn?: Asn; vpn?: VpnDetail };

// The runtime halves of the three closed vocabularies the API publishes, for a
// caller that wants to validate or enumerate rather than switch. The generated
// names are TYPES and are erased at compile time, so a JS caller - or anything
// taking one of these from a CLI flag, a form field or a model - has nothing to
// check against without them.
//
// Each is TYPED by the generated union, so a value the spec does not define
// will not compile; that a value is MISSING is what `conformance.test.mjs` pins
// against the pinned spec, since a subset would type-check happily.
export const DATABASE_FORMATS: readonly DatabaseFormat[] = ['csvgz', 'mmdb'];

export const STANDINGS: readonly Standing[] = ['expired', 'licensed', 'unlicensed'];

export const LICENSE_TYPES: readonly NonNullable<Database['license_type']>[] = [
    'evaluation', 'standard', 'redistribute',
];

/**
 * What a lookup answers.
 *
 * An **optional** member is one your plan does not include. It never means "we
 * could not check", so `undefined` and `false` are genuinely different answers:
 * `undefined` is "not in your plan", `false` is "checked, and no". Use
 * `?? false` when you only care whether the address is flagged. The same holds
 * inside `location` and `asn`, whose paid members are absent on a free key.
 *
 * A detail object that is present but empty (`{}`, and `web`'s `[]`) means the
 * flag above it is false. A populated one always carries every one of its keys.
 */
export interface Result {
    /** The address that was looked up, normalized. */
    ip: string;
    /**
     * Whether the address is VPN infrastructure, on every plan. `undefined` in an answer that leaves it
     * out (a capped one, `capReached` true, which the call raises as `quota_exceeded` carrying it, would):
     * never `false` for "not in this answer".
     */
    isVpn?: boolean;
    /**
     * Whether the address is reserved space (private, loopback, documentation and the like), which
     * this package answers locally without a request. A served answer carries the API's own `is_bogon`.
     */
    isBogon: boolean;

    isHosting?: boolean;
    isRelay?: boolean;
    isTor?: boolean;
    isCdn?: boolean;
    isResproxy?: boolean;
    isDcproxy?: boolean;
    isMobproxy?: boolean;
    /**
     * Whether the address is one an ISP proxy service sells or runs on: a proxy server in a datacenter, on
     * address space an internet service provider registers or announces, listed in the last 90 days. On a paid
     * plan, so it is `undefined` on a free key's answers.
     */
    isIspproxy?: boolean;
    isPubproxy?: boolean;
    /** Whether the address is announced from many places at once. Every plan includes this. */
    isAnycast?: boolean;
    isCarrier?: boolean;
    isSatellite?: boolean;
    isSsh?: boolean;
    isSmtp?: boolean;
    isWeb?: boolean;
    isDnsResolver?: boolean;
    isBittorrent?: boolean;
    /**
     * Whether an automated client uses the address, such as a search engine's or an AI company's
     * crawler, an uptime monitor, an internet scanner or a webhook sender. `bot` says whose, what it
     * does and whether its operator vouches for the address. On a paid plan, so it is `undefined` on a
     * free key's answers.
     */
    isBot?: boolean;
    /**
     * On every answer to a key, `false`: a key past its organization's quota, or a paid key's overage cap,
     * is refused with a 429 rather than answered, and the member stays for the clients that read it. A `true`
     * answer would raise `quota_exceeded` (a `CappedAnswerError`) and carry it as `result`.
     */
    capReached?: boolean;

    vpn?: VpnDetail;
    hosting?: ClassDetail;
    relay?: ClassDetail;
    tor?: ClassDetail;
    cdn?: ClassDetail;
    resproxy?: ProxyDetail;
    dcproxy?: ProxyDetail;
    mobproxy?: ProxyDetail;
    /** Detail for `isIspproxy`: `{}` when false, otherwise every key present. On a paid plan. */
    ispproxy?: IspproxyDetail;
    pubproxy?: PubproxyDetail;
    carrier?: CarrierDetail;
    satellite?: SatelliteDetail;
    ssh?: SshDetail;
    smtp?: SmtpDetail;
    /** A row per port that answered, lowest first. */
    web?: WebDetail[];
    dnsResolver?: DnsResolverDetail;
    bittorrent?: BitTorrentDetail;
    /**
     * Whose bot uses the address, what it does and whether its operator vouches for the address.
     * On a paid plan. `agents` and `categories` keep the API's order.
     */
    bot?: BotDetail;
    /**
     * The agent the lookup's `userAgent` names, and whether this address bears it out: `verified`,
     * `spoofed`, `unverifiable` or `not_bot`. Only when the lookup sent a user agent, with every
     * field; never on a bogon, which is answered locally.
     */
    userAgent?: UserAgentVerdict;

    /**
     * Where the address is, on every answer: every key present, empty
     * strings where it is not known. The region, city, postal code, coordinates and the rest
     * after `flag_unicode` come with a paid plan.
     */
    location?: Location;
    /**
     * The AS announcing the address, on every answer: `asn` is 0 where none
     * does. `country` and `rpki_status` are on every plan too. `type`, the kind of network, is a paid
     * plan's: a free key's answer lacks it, so it is `undefined` here, never `''`.
     */
    asn?: Asn;
    /** The organization the address is assigned to. */
    company?: Company;
    /**
     * The name the address's reverse DNS (PTR) record points to, empty when it has none. Every
     * plan includes this.
     */
    hostname?: string;
    /** Where to report abuse from the address. */
    abuse?: AbuseContact;

    /** The response exactly as it came off the wire, with its original names. */
    raw: LookupResponse;
}

// The one place the wire's snake_case becomes idiomatic camelCase. Every member
// is copied when its key is PRESENT rather than truthy, so a plan that includes a
// field and answers `false` keeps it, and a plan that does not include it stays
// undefined. A member the spec adds fails to compile here until it is named.
const RESULT_NAMES: Record<Exclude<keyof LookupResponse, 'is_bogon'>, Exclude<keyof Result, 'raw' | 'isBogon'>> = {
    ip: 'ip', is_vpn: 'isVpn', is_hosting: 'isHosting', is_relay: 'isRelay', is_tor: 'isTor', is_cdn: 'isCdn',
    is_resproxy: 'isResproxy', is_dcproxy: 'isDcproxy', is_mobproxy: 'isMobproxy', is_ispproxy: 'isIspproxy',
    is_pubproxy: 'isPubproxy',
    is_anycast: 'isAnycast', is_carrier: 'isCarrier', is_satellite: 'isSatellite', is_ssh: 'isSsh',
    is_smtp: 'isSmtp', is_web: 'isWeb', is_dns_resolver: 'isDnsResolver', is_bittorrent: 'isBittorrent',
    is_bot: 'isBot', cap_reached: 'capReached', bot: 'bot', user_agent: 'userAgent',
    vpn: 'vpn', hosting: 'hosting', relay: 'relay', tor: 'tor', cdn: 'cdn', resproxy: 'resproxy', dcproxy: 'dcproxy',
    mobproxy: 'mobproxy', ispproxy: 'ispproxy', pubproxy: 'pubproxy', carrier: 'carrier', satellite: 'satellite',
    ssh: 'ssh', smtp: 'smtp', web: 'web', dns_resolver: 'dnsResolver', bittorrent: 'bittorrent', location: 'location', asn: 'asn',
    company: 'company', hostname: 'hostname', abuse: 'abuse',
};

export function toResult(body: LookupResponse | WireLookupResponse): Result {
    const out: Record<string, unknown> = {};
    for (const [from, to] of Object.entries<string>(RESULT_NAMES)) {
        if (from in body && body[from as keyof LookupResponse] !== undefined) {
            out[to] = body[from as keyof LookupResponse];
        }
    }
    out['isBogon'] = body.is_bogon === true;
    out['raw'] = body;
    return out as unknown as Result;
}
