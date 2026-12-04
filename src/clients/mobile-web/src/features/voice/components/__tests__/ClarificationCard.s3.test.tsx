// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S3) - the question the server asks
 * (`clarificationNeeded`) is shown above THE log recorder, in his language only, and he can skip it.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

const lang = vi.hoisted(() => ({ value: 'mr' as 'mr' | 'en' }));
vi.mock('../../../../i18n/LanguageContext', () => {
    const ctx = () => ({ language: lang.value, setLanguage: () => undefined, t: (k: string) => k });
    return { useLanguage: ctx, useOptionalLanguage: ctx };
});
vi.mock('../AudioRecorder', () => ({ default: () => <div data-testid="mic" /> }));
vi.mock('../AudioRecorderStreaming', () => ({ default: () => <div data-testid="mic" /> }));
vi.mock('../LiveCaption', () => ({ default: () => null }));

import { renderLogRecorder } from '../../../../core/navigation/logRecorder';
import type { AppRouterContext } from '../../../../core/navigation/routeContext';
import { CLARIFICATION_WORDS, ClarificationCard } from '../ClarificationCard';

const QUESTION = { id: 'q1', type: 'CONTEXT_CHECK' as const, target: 'CONTEXT' as const, text: 'कोणत्या पिकाला पाणी दिलं?' };

const ctxWith = (over: Partial<AppRouterContext>): AppRouterContext => ({
    isContextReady: true, error: null, liveCaption: '', voiceStreamingPhase: 'idle', handleReset: vi.fn(), crops: [],
    logScope: { selectedCropIds: [], selectedPlotIds: [] }, ...over,
} as unknown as AppRouterContext);

afterEach(() => { cleanup(); lang.value = 'mr'; });

describe('the server\'s question above the recorder', () => {
    it('is shown with the mic below it; skipping it drops the question', () => {
        const ctx = ctxWith({ clarificationNeeded: QUESTION });
        render(<>{renderLogRecorder(ctx)}</>);

        const card = screen.getByTestId('clarification-card');
        expect(screen.getByTestId('clarification-question')).toHaveTextContent(QUESTION.text);
        expect(card).toHaveTextContent(CLARIFICATION_WORDS.mr.how);
        expect(card.compareDocumentPosition(screen.getByTestId('mic')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        fireEvent.click(screen.getByTestId('clarification-skip'));
        expect(ctx.handleReset).toHaveBeenCalledTimes(1);
    });

    it('no question, no card', () => {
        render(<>{renderLogRecorder(ctxWith({ clarificationNeeded: null }))}</>);

        expect(screen.queryByTestId('clarification-card')).toBeNull();
        expect(screen.getByTestId('mic')).toBeInTheDocument();
    });

    it('a question not written in his language is replaced by the app\'s own words', () => {
        render(<ClarificationCard question={{ ...QUESTION, text: 'Which plot did you water?' }} language="mr" onSkip={vi.fn()} />);
        expect(screen.getByTestId('clarification-question')).toHaveTextContent(CLARIFICATION_WORDS.mr.fallback);
        expect(screen.getByTestId('clarification-card').textContent).not.toMatch(/[A-Za-z]/);
        cleanup();

        render(<ClarificationCard question={QUESTION} language="en" onSkip={vi.fn()} />);
        expect(screen.getByTestId('clarification-question')).toHaveTextContent(CLARIFICATION_WORDS.en.fallback);
        expect(screen.getByTestId('clarification-card').textContent).not.toMatch(/[ऀ-ॿ]/);
    });
});
