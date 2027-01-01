// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (founder R18: a reason is SAID first, typing is the fallback) - the reason boxes of the money fixes
 * (रक्कम दुरुस्त करा, the money lens's दुरुस्ती, the rate's बदला) and of the approval fix (शंका): ONE big mic button first,
 * "कारण बोलून सांगा"; what he says goes INTO the box, where he may change it; "किंवा लिहा" and the box under it. The reason is still
 * required where it was; the words saved are the words in the box. No internet / no mic: one line, typing works.
 */
import 'fake-indexeddb/auto';
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const voice = vi.hoisted(() => ({
    can: true,
    heard: { kind: 'words', text: 'रक्कम चुकीची लिहिली होती' } as { kind: 'words'; text: string } | { kind: 'failed' },
    start: vi.fn(),
    stop: vi.fn(),
    send: vi.fn(),
}));
vi.mock('../../logs/services/answerVoice', () => ({
    ANSWER_MAX_MS: 11_500,
    canRecordAnswer: () => voice.can,
    startAnswerRecording: (onLimit: () => void) => voice.start(onLimit),
    sendAnswerWords: (wav: Blob, farmId: string) => voice.send(wav, farmId),
}));
const adjust = vi.hoisted(() => vi.fn());
vi.mock('../../finance/financeCommandService', () => ({ financeCommandService: { applyAdjustment: (...a: unknown[]) => adjust(...a) } }));

import { SpokenReasonBox } from '../SpokenReasonBox';
import CostCorrectionSheet from '../../finance/components/CostCorrectionSheet';
import { DisputeReasonPanel } from '../../labour/components/ReviewCardParts';
import { approvalWords } from '../approvalWords';
import { CORRECTION_REASON_NEEDED } from '../../finance/correctionWords';
import { FarmContext } from '../../../core/session/FarmContext';

const setOnline = (on: boolean) => Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => on });

beforeEach(() => {
    voice.can = true;
    voice.heard = { kind: 'words', text: 'रक्कम चुकीची लिहिली होती' };
    voice.stop.mockResolvedValue(new Blob(['wav']));
    voice.start.mockImplementation(async () => ({ stop: voice.stop }));
    voice.send.mockImplementation(async () => voice.heard);
    adjust.mockReset();
    setOnline(true);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const Box: React.FC<{ farmId?: string | null }> = ({ farmId = 'farm-1' }) => {
    const [v, setV] = React.useState('');
    return <SpokenReasonBox value={v} onChange={setV} testId="why" farmId={farmId} />;
};

const speakOnce = async (mic: HTMLElement) => {
    await act(async () => { fireEvent.click(mic); });
    expect(mic).toHaveAttribute('data-phase', 'listening');
    await act(async () => { fireEvent.click(mic); });
};

describe('the spoken reason box', () => {
    it('the mic comes FIRST, "कारण बोलून सांगा"; then "किंवा लिहा" and the box', () => {
        render(<Box />);
        const mic = screen.getByTestId('why-mic');
        expect(mic).toHaveTextContent(/^कारण बोलून सांगा$/);
        expect(mic.querySelector('svg')).not.toBeNull(); // the drawn mic, no emoji
        expect(screen.getByTestId('why-or-write')).toHaveTextContent(/^किंवा लिहा$/);
        const box = screen.getByTestId('why');
        expect(mic.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });

    it('what he says goes INTO the box, for his farm, and he may change it there', async () => {
        render(<Box />);
        await speakOnce(screen.getByTestId('why-mic'));
        await waitFor(() => expect(screen.getByTestId('why')).toHaveValue('रक्कम चुकीची लिहिली होती'));
        expect(voice.send).toHaveBeenCalledWith(expect.any(Blob), 'farm-1');
        fireEvent.change(screen.getByTestId('why'), { target: { value: 'रक्कम चुकीची लिहिली होती, ४०० नव्हे ३५०' } });
        expect(screen.getByTestId('why')).toHaveValue('रक्कम चुकीची लिहिली होती, ४०० नव्हे ३५०');
        expect(screen.getByTestId('why-mic')).toHaveTextContent('कारण बोलून सांगा'); // ready again
    });

    it('said again: the new words are added after what is already in the box, nothing is lost', async () => {
        render(<Box />);
        fireEvent.change(screen.getByTestId('why'), { target: { value: 'चूक झाली' } });
        await speakOnce(screen.getByTestId('why-mic'));
        await waitFor(() => expect(screen.getByTestId('why')).toHaveValue('चूक झाली रक्कम चुकीची लिहिली होती'));
    });

    it('heard nothing: one line, the box as it was, the mic may be tried again', async () => {
        voice.heard = { kind: 'failed' };
        render(<Box />);
        fireEvent.change(screen.getByTestId('why'), { target: { value: 'चूक' } });
        await speakOnce(screen.getByTestId('why-mic'));
        await waitFor(() => expect(screen.getByTestId('why-voice-line')).toHaveTextContent('बोलणं ऐकता आलं नाही — लिहून सांगा'));
        expect(screen.getByTestId('why')).toHaveValue('चूक');
        expect(screen.getByTestId('why-mic')).toBeEnabled();
    });

    it('no internet: no mic, ONE line, and the box still types', () => {
        setOnline(false);
        render(<Box />);
        expect(screen.queryByTestId('why-mic')).toBeNull();
        expect(screen.getByTestId('why-voice-line')).toHaveTextContent(/^इंटरनेट नाही — कारण खाली लिहा$/);
        fireEvent.change(screen.getByTestId('why'), { target: { value: 'लिहिलं' } });
        expect(screen.getByTestId('why')).toHaveValue('लिहिलं');
    });

    it('a phone that cannot record here (or no farm): no mic, ONE line, the box still types', () => {
        voice.can = false;
        const { unmount } = render(<Box />);
        expect(screen.queryByTestId('why-mic')).toBeNull();
        expect(screen.getByTestId('why-voice-line')).toHaveTextContent(/^इथे बोलून सांगता येत नाही — कारण खाली लिहा$/);
        unmount();
        voice.can = true;
        render(<Box farmId={null} />);
        expect(screen.queryByTestId('why-mic')).toBeNull();
        expect(screen.getAllByTestId('why-voice-line')).toHaveLength(1);
    });

    it('the microphone is let go when the box goes away mid-recording', async () => {
        const { unmount } = render(<Box />);
        await act(async () => { fireEvent.click(screen.getByTestId('why-mic')); });
        unmount();
        expect(voice.stop).toHaveBeenCalled();
        expect(voice.send).not.toHaveBeenCalled();
    });
});

describe('रक्कम दुरुस्त करा - the reason is said first, and still required', () => {
    // The sheet names no farm: the words are heard for the farm this phone is on.
    const onFarm = { currentFarmId: 'farm-1', currentFarm: null } as unknown as React.ContextType<typeof FarmContext>;
    const sheet = () => render(
        <FarmContext.Provider value={onFarm}>
            <CostCorrectionSheet costEntryId="c1" originalAmount={450} category="Labour" onClose={vi.fn()} onCorrected={vi.fn()} />
        </FarmContext.Provider>,
    );
    const save = () => screen.getByRole('button', { name: 'दुरुस्ती जतन करा' });

    it('the mic is there first; the heard words fill the reason; the saved reason is the words in the box', async () => {
        sheet();
        fireEvent.change(screen.getByDisplayValue('450'), { target: { value: '400' } });
        expect(save()).toBeDisabled(); // no reason yet
        expect(screen.getByText(CORRECTION_REASON_NEEDED)).toBeInTheDocument();
        await speakOnce(screen.getByTestId('cost-reason-mic'));
        await waitFor(() => expect(screen.getByTestId('cost-reason')).toHaveValue('रक्कम चुकीची लिहिली होती'));
        fireEvent.change(screen.getByTestId('cost-reason'), { target: { value: 'रक्कम चुकीची लिहिली होती, ४०० होते' } });
        expect(save()).toBeEnabled();
        fireEvent.click(save());
        expect(voice.send).toHaveBeenCalledWith(expect.any(Blob), 'farm-1');
        expect(adjust).toHaveBeenCalledWith(expect.objectContaining({ reason: 'रक्कम चुकीची लिहिली होती, ४०० होते', correctedFields: { amount: 400 } }));
    });

    it('typing alone still works, and an empty box is still refused', () => {
        setOnline(false);
        sheet();
        fireEvent.change(screen.getByDisplayValue('450'), { target: { value: '400' } });
        expect(screen.getByTestId('cost-reason-voice-line')).toHaveTextContent('इंटरनेट नाही');
        fireEvent.change(screen.getByTestId('cost-reason'), { target: { value: '   ' } });
        expect(save()).toBeDisabled();
        fireEvent.change(screen.getByTestId('cost-reason'), { target: { value: 'पावती वेगळी' } });
        expect(save()).toBeEnabled();
    });
});

describe('शंका - the doubt is said first', () => {
    const words = approvalWords('mr');
    it('the heard words fill the doubt box; "शंका नोंदवा" sends the words in the box; an empty box cannot be sent', async () => {
        const onSend = vi.fn();
        render(<DisputeReasonPanel itemId="n1" words={words} language="mr" farmId="farm-1" onSend={onSend} onCancel={vi.fn()} />);
        expect(screen.getByTestId('review-reason-send-n1')).toBeDisabled();
        const mic = screen.getByTestId('review-reason-n1-mic');
        expect(mic).toHaveTextContent('कारण बोलून सांगा');
        await speakOnce(mic);
        await waitFor(() => expect(screen.getByTestId('review-reason-n1')).toHaveValue('रक्कम चुकीची लिहिली होती'));
        fireEvent.click(screen.getByTestId('review-reason-send-n1'));
        expect(onSend).toHaveBeenCalledWith('रक्कम चुकीची लिहिली होती');
    });
});
