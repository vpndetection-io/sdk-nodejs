// A numeric bound no answer can be compared with is refused when the middleware is built: through
// 6.2.0 a NaN, text, null, list or object limit, or a bound with no limit at all, built and then
// matched every answer holding that member, so a condition meant for heavy abusers blocked everyone.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createCore } from '../dist/middleware/index.js';

const build = (condition) => createCore({ blockCondition: condition }, () => '1.1.1.1');

test('a bound whose limit is no number is refused at construction', () => {
    for (const limit of [NaN, 'abc', '5', null, [1], {}, true]) {
        for (const name of ['gte', 'gt', 'lte', 'lt']) {
            assert.throws(
                () => build({ resproxy: { hits: { [name]: limit } } }),
                /resproxy\.hits\.\w+ must be a number/,
                `${name}: ${String(limit)}`,
            );
        }
    }
});

test('a bound with a bad limit is refused inside a list of conditions, and beside a good limit', () => {
    assert.throws(() => build([{ isTor: true }, { resproxy: { hits: { gte: NaN } } }]), /must be a number/);
    assert.throws(() => build({ resproxy: { hits: { gte: 5, lt: 'x' } } }), /resproxy\.hits\.lt must be a number/);
    assert.throws(() => build({ resproxy: { hits: [3, { gte: NaN }] } }), /must be a number/);
});

test('a bound with no limit at all is refused, as a condition that constrains nothing is', () => {
    for (const bound of [{ gte: undefined }, { gte: undefined, lt: undefined }]) {
        assert.throws(() => build({ resproxy: { hits: bound } }), /no limit/);
    }
});

test('a bound with a number for each limit it names is still built', () => {
    for (const bound of [
        { gte: 5 }, { gt: 0, lte: 10 }, { gte: 5, lt: undefined }, { lt: Infinity }, { gte: -1 },
    ]) {
        assert.doesNotThrow(() => build({ resproxy: { hits: bound } }), JSON.stringify(bound));
    }
    assert.doesNotThrow(() => build({ isVpn: true, resproxy: { hits: [3, { gte: 7 }] } }));
});
