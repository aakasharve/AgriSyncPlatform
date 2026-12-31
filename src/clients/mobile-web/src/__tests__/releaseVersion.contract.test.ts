/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * ONE RELEASE, ONE VERSION NUMBER (founder, 31 Dec 2026: every download of a new version must be tracked properly).
 *
 * The phone tells the server its version from `buildInfo.APP_VERSION`; Android and the Play Store read the gradle file; the
 * release check reads `expected-release.env`. If they drift apart, the control room counts farmers on a version that was
 * never released, or cannot tell an updated phone from an old one. Three hand-edited places, so a test holds them together.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from '../buildInfo';

const MOBILE = resolve(__dirname, '../..');
const gradle = readFileSync(resolve(MOBILE, 'android/app/build.gradle'), 'utf8');
const expected = Object.fromEntries(
    readFileSync(resolve(MOBILE, '../../../ops/release/expected-release.env'), 'utf8')
        .split(/\r?\n/)
        .filter((line) => /^[A-Z_0-9]+=/.test(line))
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1).trim()]),
);

const gradleName = /versionName\s+"([^"]+)"/.exec(gradle)?.[1];
const gradleCode = Number(/versionCode\s+(\d+)/.exec(gradle)?.[1]);

/** Compares 1.0.9 and 1.0.18 as numbers, part by part. */
const compare = (a: string, b: string): number => {
    const [x, y] = [a, b].map((v) => v.split('.').map(Number));
    for (let i = 0; i < Math.max(x.length, y.length); i += 1) {
        const diff = (x[i] ?? 0) - (y[i] ?? 0);
        if (diff !== 0) return diff;
    }
    return 0;
};

describe('the version a phone reports is the version that is released', () => {
    it('is one number in the app, the Android build and the release check', () => {
        expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
        expect(gradleName).toBe(APP_VERSION);
        expect(expected.VERSION_NAME).toBe(APP_VERSION);
        expect(Number(expected.VERSION_CODE)).toBe(gradleCode);
    });

    it('is higher than the release before it, in name and in code', () => {
        expect(compare(APP_VERSION, expected.PREVIOUS_VERSION_NAME)).toBeGreaterThan(0);
        expect(gradleCode).toBeGreaterThan(Number(expected.PREVIOUS_VERSION_CODE));
    });

    it('is not the number the releases up to 1.0.17 reported', () => {
        expect(APP_VERSION).not.toBe('0.9.0');
    });
});
