// A key the middleware does not read did nothing: a misspelled `blockCondition` blocked nobody silently.
// An adapter calls `warnUnknownOptions` at build with its own keys; `createCore` alone never does.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';

import { createCore, warnUnknownOptions } from '../dist/middleware/index.js';

const OPTIONS = [
    'allowBots', 'apiKey', 'baseUrl', 'blockCondition', 'cache', 'client', 'failClosed', 'ipSelector',
    'onError', 'onMissingField', 'onWarn', 'retries', 'skip', 'timeoutMs',
];
const LIST = `${OPTIONS.join(', ')}.`;

function collected(options, adapterOptions) {
    const warned = [];
    warnUnknownOptions({ ...options, onWarn: (message) => warned.push(message) }, adapterOptions);
    return warned;
}

test('a misspelled option warns once, naming every option', () => {
    assert.deepEqual(collected({ blockConditon: { isVpn: true } }), [
        `vpndetection: unknown option "blockConditon", which does nothing. The options are ${LIST}`,
    ]);
});

test('a key in another spelling names its option', () => {
    const spellings = [
        ['block_condition', 'blockCondition'], ['allow_bots', 'allowBots'], ['timeout_ms', 'timeoutMs'],
        ['BlockCondition', 'blockCondition'], ['api_key', 'apiKey'], ['on-missing-field', 'onMissingField'],
    ];
    for (const [key, option] of spellings) {
        assert.deepEqual(collected({ [key]: true }), [
            `vpndetection: unknown option "${key}", which does nothing. Did you mean "${option}"?`,
        ]);
    }
});

test('timeout names timeoutMs and its unit', () => {
    assert.deepEqual(collected({ timeout: 100 }), [
        'vpndetection: unknown option "timeout", which does nothing. '
        + 'Did you mean "timeoutMs", which takes milliseconds?',
    ]);
});

test('every option the middleware reads warns nothing', () => {
    const options = Object.fromEntries(OPTIONS.map((name) => [name, undefined]));
    assert.deepEqual(collected(options), []);
});

test('an adapter\'s own key warns nothing, and is named in the list and as a spelling', () => {
    const onBlocked = () => {};
    assert.deepEqual(collected({ onBlocked: onBlocked }, ['onBlocked']), []);
    assert.equal(collected({ onBlocked: onBlocked }).length, 1, 'warns where the adapter names no key');
    assert.deepEqual(collected({ on_blocked: onBlocked }, ['onBlocked']), [
        'vpndetection: unknown option "on_blocked", which does nothing. Did you mean "onBlocked"?',
    ]);
    assert.deepEqual(collected({ blockConditon: true }, ['paths', 'forward']), [
        'vpndetection: unknown option "blockConditon", which does nothing. The options are '
        + 'allowBots, apiKey, baseUrl, blockCondition, cache, client, failClosed, forward, ipSelector, '
        + 'onError, onMissingField, onWarn, paths, retries, skip, timeoutMs.',
    ]);
});

test('a key holding undefined still warns', () => {
    assert.equal(collected({ blockConditon: undefined }).length, 1);
});

test('each unknown key warns once, in key order, and only an own enumerable string key counts', () => {
    const options = Object.create({ inherited: true });
    options.zebra = 1;
    options.apple = 1;
    options.toString = 1;
    Object.defineProperty(options, 'hidden', { value: 1, enumerable: false });
    options[Symbol('symbol')] = 1;
    const warned = [];
    options.onWarn = (message) => warned.push(message);
    warnUnknownOptions(options);
    const keys = warned.map((message) => /option "([^"]*)"/.exec(message)[1]);
    assert.deepEqual(keys, ['zebra', 'apple', 'toString']);
});

test('a non-object or null options warns nothing', () => {
    const warn = mock.method(console, 'warn', () => {});
    try {
        for (const options of [undefined, null, 'blockConditon', 42, true]) {
            warnUnknownOptions(options);
        }
        assert.equal(warn.mock.callCount(), 0);
    } finally {
        warn.mock.restore();
    }
});

test('a warning reaches onWarn when it is a function, and console.warn otherwise', () => {
    const warn = mock.method(console, 'warn', () => {});
    try {
        const warned = collected({ blockConditon: true });
        assert.equal(warned.length, 1);
        assert.equal(warn.mock.callCount(), 0, 'onWarn took it');
        for (const onWarn of [undefined, null, 'log']) {
            warnUnknownOptions({ blockConditon: true, onWarn: onWarn });
        }
        assert.equal(warn.mock.callCount(), 3);
        assert.deepEqual(warn.mock.calls[0].arguments, [warned[0]]);
    } finally {
        warn.mock.restore();
    }
});

test('createCore alone warns of nothing, an adapter\'s key and a typo included', () => {
    const warn = mock.method(console, 'warn', () => {});
    try {
        const warned = [];
        createCore({
            apiKey: 'key',
            onBlocked: () => {},
            blockConditon: { isVpn: true },
            onWarn: (message) => warned.push(message),
        }, () => '45.83.91.1');
        assert.deepEqual(warned, []);
        assert.equal(warn.mock.callCount(), 0);
    } finally {
        warn.mock.restore();
    }
});

// Such as a logger's method handed over without its logger. Through 6.3.0 it threw out of the build.
test('an onWarn that throws does not stop the warning or the build', () => {
    const error = mock.method(console, 'error', () => {});
    try {
        const onWarn = () => {
            throw new TypeError('this is undefined');
        };
        warnUnknownOptions({ blockConditon: true, alow_bots: true, onWarn: onWarn });
        assert.equal(error.mock.callCount(), 2);
        assert.match(error.mock.calls[0].arguments[0], /unknown option "blockConditon"/);
    } finally {
        error.mock.restore();
    }
});
