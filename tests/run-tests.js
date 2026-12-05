import System from 'system';

import {runKeybindingConflictTests} from './keybindingConflicts.test.js';
import {runMetadataAndSchemaTests} from './metadata-and-schema.test.js';
import {runTilerTests} from './tiler.test.js';
import {runWindowFilterTests} from './windowFilter.test.js';

/**
 * Assert a condition and throw an Error with context on failure.
 *
 * @param {boolean} condition Condition expected to be truthy.
 * @param {string} message Failure description.
 */
export function assert(condition, message) {
    if (!condition)
        throw new Error(`Assertion failed: ${message}`);
}

/**
 * Assert strict equality between actual and expected values.
 *
 * @template T
 * @param {T} actual Actual value.
 * @param {T} expected Expected value.
 * @param {string} message Failure description.
 */
export function assertEqual(actual, expected, message) {
    if (actual !== expected)
        throw new Error(`${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

const suites = [
    ['tiler.test.js', runTilerTests],
    ['windowFilter.test.js', runWindowFilterTests],
    ['keybindingConflicts.test.js', runKeybindingConflictTests],
    ['metadata-and-schema.test.js', runMetadataAndSchemaTests],
];

let passed = 0;
let failed = 0;

for (const [name, runSuite] of suites) {
    try {
        const count = runSuite({assert, assertEqual});
        passed += count;
        print(`PASS ${name} (${count} cases)`);
    } catch (error) {
        failed += 1;
        printerr(`FAIL ${name}: ${error.message}`);
        if (error.stack)
            printerr(error.stack);
    }
}

print(`\nSummary: ${passed} cases passed, ${failed} suite(s) failed.`);

if (failed > 0)
    System.exit(1);
