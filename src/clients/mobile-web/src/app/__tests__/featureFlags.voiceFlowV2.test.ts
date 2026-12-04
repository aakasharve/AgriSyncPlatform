/**
 * spec: voice-flow-v2-2026-11-23 — the v2 flag is OFF unless the build says VITE_VOICE_FLOW_V2=1: ON in the TEST copy
 * (`.env.fieldtest.example`), OFF in the production example, and ON in the release workflows for the pilot (S12).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FEATURE_FLAGS } from '../featureFlags';

const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf-8');
const valueIn = (file: string): string | undefined => read(file).match(/^VITE_VOICE_FLOW_V2=(.*)$/m)?.[1]?.trim();

describe('FEATURE_FLAGS.voiceFlowV2', () => {
    it('reads VITE_VOICE_FLOW_V2', () => {
        expect(read('src/app/featureFlags.ts')).toMatch(/voiceFlowV2:\s*isEnabled\('VITE_VOICE_FLOW_V2'\)/);
    });
    it('is off in the test run (no .env sets it)', () => {
        expect(FEATURE_FLAGS.voiceFlowV2).toBe(false);
    });
    it('is ON in the TEST copy and OFF in production', () => {
        expect(valueIn('.env.fieldtest.example')).toBe('1');
        expect(valueIn('.env.production.example')).toBe('0');
    });
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (register S12) — the pilot release carries the new voice flow.
    it('is turned on by both release workflows', () => {
        expect(read('../../../.github/workflows/release.yml')).toMatch(/VITE_VOICE_FLOW_V2: "1"/);
        expect(read('../../../.github/workflows/release-build.yml')).toMatch(/VITE_VOICE_FLOW_V2: "1"/);
    });
});
