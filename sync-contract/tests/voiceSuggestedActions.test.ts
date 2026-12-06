// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S6, audit 29 Nov finding D13) - ONE suggestedAction vocabulary.
//
// What the voice parse tells the phone to do next is a single list of words, in ONE file (schemas/voice-suggested-actions.json), so the
// server and the phone stop each declaring their own. The server sends exactly these four (ShramSafal.Domain.AI.VoiceSuggestedActions);
// the phone, which used to declare three plus a dead `ask_clarification`, reads this list. The server's own pin is
// VoiceSuggestedActionsContractTests in ShramSafal.Domain.Tests (it reads this same JSON from the repo root).
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import actions from '../schemas/voice-suggested-actions.json';

const here = dirname(fileURLToPath(import.meta.url));
const SERVER_PATH = resolve(here, '../..', 'src/apps/ShramSafal/ShramSafal.Domain/AI/VoiceSuggestedActions.cs');
const serverSource = readFileSync(SERVER_PATH, 'utf8');

function serverWord(name: string): string {
    const matches = [...serverSource.matchAll(new RegExp(`public\\s+const\\s+string\\s+${name}\\s*=\\s*"([a-z_]+)"\\s*;`, 'g'))];
    expect(matches, `expected exactly one 'public const string ${name}' in ${SERVER_PATH}`).toHaveLength(1);
    return matches[0][1];
}

describe('voice-suggested-actions.json', () => {
    it('is version 1 with exactly the version and actions keys', () => {
        expect(Object.keys(actions).sort()).toEqual(['actions', 'version']);
        expect(actions.version).toBe(1);
    });

    it('lists the four words the server sends, in this order', () => {
        expect(actions.actions).toEqual(['auto_confirm', 'review_flagged', 'manual_review', 'save_as_draft']);
    });

    it('has no word twice, and no dead word the server never sends', () => {
        expect(new Set(actions.actions).size).toBe(actions.actions.length);
        expect(actions.actions).not.toContain('ask_clarification');
    });

    it('is the same four words as the server constants in VoiceSuggestedActions.cs', () => {
        const fromServer = [
            serverWord('AutoConfirm'),
            serverWord('ReviewFlagged'),
            serverWord('ManualReview'),
            serverWord('SaveAsDraft'),
        ];
        expect(fromServer).toEqual(actions.actions);
    });
});
