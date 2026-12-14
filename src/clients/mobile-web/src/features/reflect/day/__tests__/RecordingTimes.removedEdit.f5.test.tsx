// @vitest-environment jsdom
/**
 * register G60, review fix round 3 (F5) - where a removed edit could not be taken back off the record, the record's own
 * opened view in आढावा says so, in his language; a record without that fact shows no such line.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', async () => {
    const { t } = await import('../../../../i18n/translations');
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => t(k, lang.value) });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../../../attachments', () => ({ AttachmentList: () => null, useAttachmentRetry: () => ({ retryUpload: vi.fn() }) }));
vi.mock('../../overview/useLogAttachmentCount', () => ({ useLogAttachmentCount: () => 0 }));
vi.mock('../../../../infrastructure/voice/logOriginalVoice', () => ({ fetchLogOriginalVoice: vi.fn() }));

import type { DailyLog } from '../../../../types';
import { CROPS, TODAY_KEY, log } from '../../__tests__/reflectFixtures';
import { reflectCopy } from '../../reflectCopy';
import { anyLog, dayRecordings } from '../dayRecordings';
import { RecordingTimes, recId } from '../RecordingTimes';
import type { DayListen } from '../useDayListen';

const listen: DayListen = {
    kindOf: () => 'none', clipOf: () => undefined, playing: () => false, progress: 0, lengthOf: () => 0,
    toggle: vi.fn(), stop: vi.fn(), farmOf: () => 'farm-1',
};

function open(extra: Partial<DailyLog>) {
    const record = log({ id: 'r1', meta: { createdAtISO: '2026-10-25T07:00:00.000Z', createdByOperatorId: 'me', farmId: 'farm-1' }, ...extra });
    const copy = reflectCopy(lang.value);
    const [rec] = dayRecordings([record], TODAY_KEY, anyLog, { youIds: new Set(['me']), nameOf: () => undefined, youLabel: copy.you, unknownLabel: copy.unknownPerson }, CROPS);
    render(<RecordingTimes recordings={[rec]} listen={listen} openKey={rec.key} showWho={false} />);
    return `rf-rec-${recId(rec)}`;
}

afterEach(() => { cleanup(); lang.value = 'mr'; });

describe('F5 - the record says it still shows a change he removed', () => {
    it('Marathi mode', () => {
        const id = open({ discardedEditStillShown: true });
        expect(screen.getByTestId(`${id}-removed-edit`)).toHaveTextContent('तुम्ही काढून टाकलेला बदल या नोंदीत अजून दिसतो. आधीची माहिती परत ठेवता आली नाही, म्हणून या नोंदीची मंजुरी / शंका पाठवली जात नाही.');
    });

    it('English mode', () => {
        lang.value = 'en';
        const id = open({ discardedEditStillShown: true });
        expect(screen.getByTestId(`${id}-removed-edit`)).toHaveTextContent('A change you removed still shows in this entry. The earlier version could not be put back, so approval or doubt of this entry is not sent.');
    });

    it('no such line on any other record', () => {
        const id = open({});
        expect(screen.getByTestId(id)).toBeInTheDocument();
        expect(screen.queryByTestId(`${id}-removed-edit`)).toBeNull();
    });
});
