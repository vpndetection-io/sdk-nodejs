import type {
    AbuseContact, Asn as WireAsn, BitTorrentDetail, BotDetail, CarrierDetail, ClassDetail, Company, Database,
    DatabaseFormat, DnsResolverDetail, Location, LookupResponse as WireLookupResponse, ProxyDetail, PubproxyDetail,
    SatelliteDetail, SmtpDetail, SshDetail, Standing, UserAgentVerdict, VpnDetail, WebDetail,
} from './generated/types.gen.js';

export type {
    AbuseContact, BitTorrentDetail, BotDetail, CarrierDetail, ClassDetail, Company, DnsResolverDetail, Location,
    ProxyDetail, PubproxyDetail, SatelliteDetail, SmtpDetail, SshDetail, UserAgentVerdict, VpnDetail, WebDetail,
};

// Members every answer carries that an `Asn` written out by hand before 5.18.0
// lacks. They stay optional in this type, so such code still compiles; the
// client still refuses an answer without them. `Pick` fails to compile once the
// spec drops either member, and the suite fails once it stops requiring them.

/**
 * The members of an object every plan gets that the free plan's answer lacks, though `Result` keeps their
 * public type until the next major, so an absent one reads as the empty string. `raw` says which the
 * API sent: the middleware reads it, never the empty string.
 */
export const HELD_MEMBERS: Readonly<Record<string, readonly string[]>> = { asn: ['type'] };

/**
 * The top-level members a free key's answer can lack, past its organization's full answers for the day,
 * though `Result` keeps their public type until the next major, so an absent one reads `false`: the
 * wire's name and `Result`'s. `raw` says which the API sent, and the middleware reads that, never the `false`.
 */
export const HELD_FLAGS: Readonly<Record<string, keyof Result>> = { is_vpn: 'isVpn' };

/**
 * The AS announcing an address. Every answer carries `country` and `rpki_status`. The spec makes `type`
 * a paid plan's, so an answer may lack it, and it stays a string in this type until the next major:
 * `''` in `Result`, absent from `raw`.
 */
export type Asn = Omit<WireAsn, 'type' | 'country' | 'rpki_status'> & Required<Pick<WireAsn, 'type'>>
    & Partial<Pick<WireAsn, 'country' | 'rpki_status'>>;

/**
 * A lookup's answer as it came off the wire. `asn.type` is a paid plan's, so the free plan's answer lacks
 * it, and `is_vpn` is absent from a free key's answer past its organization's full answers for the day.
 */
export type LookupResponse = Omit<WireLookupResponse, 'asn'> & { asn?: Asn };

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
 * inside `location` and `asn`, whose paid members are absent on the free plan (`asn.type` reads `''`).
 *
 * A detail object that is present but empty (`{}`, and `web`'s `[]`) means the
 * flag above it is false. A populated one always carries every one of its keys.
 */
export interface Result {
    /** The address that was looked up, normalized. */
    ip: string;
    /**
     * Whether the address is VPN infrastructure. Absent from a free key's answer past its
     * organization's full answers for the day, when `trialExpired` is true: a `false` then means
     * "not in this answer", never "not a VPN", and `raw` has `is_vpn` only when the API sent it.
     */
    isVpn: boolean;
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
     * does and whether its operator vouches for the address. On a paid plan or a free key's full answers,
     * so it is `undefined` on the free plan's basics.
     */
    isBot?: boolean;
    /**
     * On answers to a key on the free plan only: `false` while its organization's lookups of the UTC
     * day answer every field, `true` once those are used up and the answer has the basics.
     */
    trialExpired?: boolean;
    /**
     * On answers to a key on a paid plan only: `false` while the answer has every field, `true`
     * once its organization's overage cap is reached and the answer has the basics and `is_vpn`. Lookups
     * answered past the cap are not billed.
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
     * Where the address is, on every answer, with or without a key: every key present, empty
     * strings where it is not known. The region, city, postal code, coordinates and the rest
     * after `flag_unicode` come with a paid plan.
     */
    location?: Location;
    /**
     * The AS announcing the address, on every answer, with or without a key: `asn` is 0 where none
     * does. `country` and `rpki_status` are on every plan too. `type`, the kind of network, is a paid
     * plan's or a free key's full answers': the free plan's basics lack it, it reads `''` here, and
     * `raw.asn` has it only when the API sent it.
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
    is_resproxy: 'isResproxy', is_dcproxy: 'isDcproxy', is_mobproxy: 'isMobproxy', is_pubproxy: 'isPubproxy',
    is_anycast: 'isAnycast', is_carrier: 'isCarrier', is_satellite: 'isSatellite', is_ssh: 'isSsh',
    is_smtp: 'isSmtp', is_web: 'isWeb', is_dns_resolver: 'isDnsResolver', is_bittorrent: 'isBittorrent',
    is_bot: 'isBot', trial_expired: 'trialExpired', cap_reached: 'capReached', bot: 'bot', user_agent: 'userAgent',
    vpn: 'vpn', hosting: 'hosting', relay: 'relay', tor: 'tor', cdn: 'cdn', resproxy: 'resproxy', dcproxy: 'dcproxy',
    mobproxy: 'mobproxy', pubproxy: 'pubproxy', carrier: 'carrier', satellite: 'satellite', ssh: 'ssh', smtp: 'smtp',
    web: 'web', dns_resolver: 'dnsResolver', bittorrent: 'bittorrent', location: 'location', asn: 'asn',
    company: 'company', hostname: 'hostname', abuse: 'abuse',
};

export function toResult(body: LookupResponse | WireLookupResponse): Result {
    const out: Record<string, unknown> = {};
    for (const [from, to] of Object.entries<string>(RESULT_NAMES)) {
        if (from in body && body[from as keyof LookupResponse] !== undefined) {
            out[to] = body[from as keyof LookupResponse];
        }
    }
    // Held at its public type: an answer without the AS's `type` reads `''`, and `raw` keeps what was sent.
    const asn = out['asn'];
    if (typeof asn === 'object' && asn !== null) {
        const held = Object.fromEntries((HELD_MEMBERS['asn'] ?? []).filter((m) => !(m in asn)).map((m) => [m, '']));
        out['asn'] = { ...asn, ...held };
    }
    // The same for the top-level flags: an answer without `is_vpn` reads `false`, and `raw` lacks it.
    for (const [from, to] of Object.entries(HELD_FLAGS)) {
        if (!(from in body) || body[from as keyof LookupResponse] === undefined) {
            out[to] = false;
        }
    }
    out['isBogon'] = body.is_bogon === true;
    out['raw'] = body;
    return out as unknown as Result;
}
