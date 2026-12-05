// @vitest-environment jsdom
// register G47 - a recording in which nothing was heard reads "नोंदले" (recorded) on the phone that made it
// (`markClipNotHeard`). The server's list of kept recordings carries no processing state, so on another phone the same
// recording must not be told as processed: a state nobody sent is not claimed.

import '@testing-library/jest-dom/vitest';
import React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, afterEach } from 'vitest';

vi.mock('../../../infrastructure/voice/retainedClipReader', () => ({ openRetainedClip: vi.fn() }));
vi.mock('../../../infrastructure/voice/VoiceClipRetention', () => ({ readVoiceClipPlaintext: vi.fn(async () => null) }));

import ClipPlayerCard, { type UnifiedClip } from '../components/ClipPlayerCard';

const ID = '651c5b30-eb70-5078-91ed-953079004700';
const AT = '2026-12-04T06:00:00Z';
const fromTheServer: UnifiedClip = { id: ID, recordedAtUtc: AT, durationMs: 6000, source: 'cloud', cloudState: 'acknowledged' };
const onItsOwnPhone = (status: UnifiedClip['status']): UnifiedClip => ({ id: ID, recordedAtUtc: AT, durationMs: 6000, source: 'local', status });
const card = () => screen.getByTestId(`voice-diary-clip-card-${ID}`);

describe('G47 - the state a recording is told in', () => {
    afterEach(() => cleanup());

    it.each([
        ['mr-IN', 'नोंदले', 'प्रक्रिया झाली'],
        ['en-IN', 'recorded', 'processed'],
    ] as const)('%s: a recording seen only from the server reads as on the phone that heard nothing in it', (locale, recorded, processed) => {
        render(<ClipPlayerCard locale={locale} clip={onItsOwnPhone('recorded')} playbackAllowed />);
        expect(card()).toHaveTextContent(recorded);
        cleanup();

        render(<ClipPlayerCard locale={locale} clip={fromTheServer} playbackAllowed />);

        expect(card()).toHaveTextContent(recorded);
        expect(card()).not.toHaveTextContent(processed);
    });

    it('a recording this phone knows was processed still says so, wherever its audio comes from', () => {
        render(<ClipPlayerCard locale="mr-IN" clip={{ ...fromTheServer, status: 'parsed' }} playbackAllowed />);

        expect(card()).toHaveTextContent('प्रक्रिया झाली');
        expect(card()).toHaveTextContent('जतन झाले');
    });
});
