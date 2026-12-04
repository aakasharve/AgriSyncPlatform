// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P6) - D-209a: one experiment per idea. The match card says "this is your running experiment".
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MatchCard } from '../MatchCard';

afterEach(cleanup);

const EXP = '33333333-3333-4333-8333-333333333333';
const EXP2 = '66666666-6666-4666-8666-666666666666';

describe('MatchCard', () => {
    it('online: the title, Sathi\'s reason tagged साथीने मांडलं, join and new', () => {
        const onJoin = vi.fn();
        const onNew = vi.fn();
        render(<MatchCard matches={[{ experimentId: EXP, title: 'आंबवलेल्या सोयाबीनचा परिणाम' }]} reason="तोच बदल त्याच प्लॉटवर" onJoin={onJoin} onNew={onNew} />);
        expect(screen.getByText('हा तुमचा चालू प्रयोग आहे')).toBeInTheDocument();
        expect(screen.getByText('आंबवलेल्या सोयाबीनचा परिणाम')).toBeInTheDocument();
        expect(screen.getByText('तोच बदल त्याच प्लॉटवर')).toBeInTheDocument();
        expect(screen.getByText('साथीने मांडलं')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'हो, त्यातच जोडा' }));
        expect(onJoin).toHaveBeenCalledWith(EXP);
        fireEvent.click(screen.getByRole('button', { name: 'नवीन प्रयोग' }));
        expect(onNew).toHaveBeenCalledTimes(1);
    });

    it('offline: lists every running title, with no Sathi line', () => {
        const onJoin = vi.fn();
        render(<MatchCard matches={[{ experimentId: EXP, title: 'पहिला' }, { experimentId: EXP2, title: 'दुसरा' }]} reason={null} onJoin={onJoin} onNew={vi.fn()} />);
        expect(screen.getByText('पहिला')).toBeInTheDocument();
        expect(screen.getByText('दुसरा')).toBeInTheDocument();
        expect(screen.queryByText('साथीने मांडलं')).toBeNull();
        fireEvent.click(screen.getByTestId(`match-join-${EXP2}`));
        expect(onJoin).toHaveBeenCalledWith(EXP2);
        expect(document.body.textContent ?? '').not.toMatch(/\bAI\b/i);
    });
});
