// Compiled by types.test.mjs, never run: each of these must typecheck, and the last must not.

import type { ProxyDetail } from '../../dist/index.js';
import type { BlockCondition } from '../../dist/middleware/index.js';

// A proxy detail still builds by hand without `match`, which reads as the spec spells it.
const byHand: ProxyDetail = { provider: '', hits: 1 };
export const match: 'address' | 'block' | undefined = byHand.match;

export const accepted: BlockCondition[] = [
    { pubproxy: { protocols: 'socks5' } },
    { pubproxy: { protocols: ['socks5', 'http'] } },
    { web: { port: 443 } },
    { web: { port: [80, 443] } },
    { web: [{ port: 80 }, { port: 443 }] },
    { bot: { categories: 'ai_training' } },
    { bot: { categories: ['ai_training'] } },
    { resproxy: { match: 'block' } },
];

// @ts-expect-error a port is a number
export const refused: BlockCondition = { web: { port: 'https' } };
