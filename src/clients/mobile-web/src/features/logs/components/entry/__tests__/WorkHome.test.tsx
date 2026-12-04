// @vitest-environment jsdom
// spec: farmer-experiments-fis-2026-11-30 (Task P5; founder D-150) - the Home keeps its two big doors first; the experiments card is a smaller
// white third card drawn under the plan door, and is absent when the switch VITE_FIS_EXPERIMENTS is off or no farm is open.
import 'fake-indexeddb/auto';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';

vi.mock('../../../../../i18n/LanguageContext', () => ({
    useLanguage: () => ({ language: 'mr', setLanguage: () => {}, t: (k: string) => k }),
    useOptionalLanguage: () => ({ language: 'mr' }),
}));
vi.mock('../../../../../shared/utils/haptics', () => ({ hapticFeedback: { light: vi.fn(), medium: vi.fn(), heavy: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock('../../../../appUpdate/AppUpdateCard', () => ({ AppUpdateCard: () => null }));
vi.mock('../../../../plannedWork/components/PlanDoor', () => ({ PlanDoor: () => <button type="button" data-testid="home-plan">plan</button> }));

import { WorkHome } from '../WorkHome';
import { experimentCardSlot } from '../../../../experiments/components/ExperimentHomeCard';

afterEach(cleanup);

describe('WorkHome - the experiments card (D-150)', () => {
    it('home keeps its two doors first and the experiment card after the plan door', () => {
        render(<WorkHome onTell={() => {}} planDoor={{ kind: 'plan', farmId: 'f', userId: null, onOpen: () => {} }}
            experimentCard={{ farmId: 'f', onOpen: () => {} }} />);
        const order = Array.from(document.querySelectorAll('[data-testid="home-tell"],[data-testid="home-plan"],[data-testid="home-experiments"]'))
            .map(n => n.getAttribute('data-testid'));
        expect(order).toEqual(['home-tell', 'home-plan', 'home-experiments']);
    });

    it('no card when none is handed', () => {
        render(<WorkHome onTell={() => {}} />);
        expect(screen.queryByTestId('home-experiments')).toBeNull();
    });

    it('card absent with the flag off', () => {
        expect(experimentCardSlot(false, 'farm-1', () => {})).toBeUndefined();
        expect(experimentCardSlot(true, null, () => {})).toBeUndefined();
        expect(experimentCardSlot(true, 'farm-1', () => {})).toMatchObject({ farmId: 'farm-1' });
    });
});
