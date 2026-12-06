/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-ai-s6 (audit 29 Nov, finding D13) - the phone's list of what the server may suggest for a recording is the
 * contract file's list (`sync-contract/schemas/voice-suggested-actions.json`, which the server reads too), and a word that is
 * not on it is "no opinion", never a guess.
 */
import { describe, expect, it } from 'vitest';
import contract from '../../../../../../../sync-contract/schemas/voice-suggested-actions.json';
import live from './fixtures/liveAnswers.trimmed.json';
import { normalizeSuggestedAction } from '../BackendAiClient.helpers';
import { VOICE_SUGGESTED_ACTIONS, readVoiceSuggestedAction } from '../voiceSuggestedActions';

describe('D13 - the phone constant is the contract file, in its order', () => {
    it('holds exactly the four words of the contract', () => {
        expect(contract.version).toBe(1);
        expect([...VOICE_SUGGESTED_ACTIONS]).toEqual(contract.actions);
        expect(VOICE_SUGGESTED_ACTIONS).toHaveLength(4);
    });

    it('does not carry ask_clarification (no server ever sent it)', () => {
        expect(contract.actions).not.toContain('ask_clarification');
        expect((VOICE_SUGGESTED_ACTIONS as readonly string[]).includes('ask_clarification')).toBe(false);
    });

    it('every suggestion in the kept live answers is a word of the list', () => {
        for (const answer of live) {
            expect(readVoiceSuggestedAction(answer.suggestedAction), answer.name).toBe(answer.suggestedAction);
        }
    });
});

describe('D13 - reading the word the server sent', () => {
    it.each(contract.actions)('reads %s as itself', word => {
        expect(readVoiceSuggestedAction(word)).toBe(word);
    });

    it('tolerates case and padding, as the phone always did', () => {
        expect(readVoiceSuggestedAction('  Save_As_Draft ')).toBe('save_as_draft');
        expect(readVoiceSuggestedAction('REVIEW_FLAGGED')).toBe('review_flagged');
    });

    it.each([
        ['ask_clarification (dead word)', 'ask_clarification'],
        ['a word of another server', 'AutoSave'],
        ['an empty word', ''],
        ['blanks', '   '],
        ['a number (an enum ordinal)', 2],
        ['null', null],
        ['absent', undefined],
        ['an object', { action: 'auto_confirm' }],
    ])('reads %s as "no opinion" (undefined), never as a default', (_label, raw) => {
        expect(readVoiceSuggestedAction(raw)).toBeUndefined();
    });
});

describe('D13 - the three-word reading the port can still carry', () => {
    it('keeps auto_confirm and reads every other word, known or not, as manual_review', () => {
        expect(normalizeSuggestedAction('auto_confirm')).toBe('auto_confirm');
        for (const word of ['review_flagged', 'manual_review', 'save_as_draft', 'AutoSave', '', undefined]) {
            expect(normalizeSuggestedAction(word)).toBe('manual_review');
        }
    });

    it('can no longer say ask_clarification', () => {
        expect(normalizeSuggestedAction('ask_clarification')).toBe('manual_review');
    });
});
