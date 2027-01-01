// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (F7) - the log page's "आजची हजेरी" card joins his people (the हजेरी screen's own list) with
 * today's REAL marks: the server's are "हजेरी झाली", one still on this phone is in the grey "लक्षात ठेवलं" look, the rest are
 * "बाकी" with "बाकीची हजेरी घ्या"; all marked says "सगळ्यांची हजेरी झाली" with no button. Only a seat that may take हजेरी gets it.
 */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LocalAttendanceMark } from '../../../../labour/data/attendanceLocal';
import type { FieldOperator } from '../../../../labour/data/fieldOperatorClient';

const fetchFieldOperators = vi.fn<(farmId: string) => Promise<FieldOperator[]>>();
const getLocalAttendanceMarks = vi.fn<(farmId: string) => Promise<LocalAttendanceMark[]>>();
vi.mock('../../../../labour/data/fieldOperatorClient', () => ({ fetchFieldOperators: (farmId: string) => fetchFieldOperators(farmId) }));
vi.mock('../../../../labour/data/attendanceLocal', () => ({ getLocalAttendanceMarks: (farmId: string) => getLocalAttendanceMarks(farmId) }));
vi.mock('../../../../labour/data/fieldOperatorRosterCache', () => ({ readCachedRoster: () => null, writeCachedRoster: vi.fn() }));
vi.mock('../../../../appUpdate/AppUpdateCard', () => ({ AppUpdateCard: () => null }));
vi.mock('../../../../../core/domain/services/DateKeyService', () => ({ getDateKey: () => TODAY }));

import { teamAttendanceOf } from '../teamAttendance';
import { TeamAttendanceCard } from '../TeamAttendanceCard';
import { WorkHome } from '../WorkHome';

const TODAY = '2027-01-02';
const person = (id: string, displayName: string, isActive = true): FieldOperator => ({ id, displayName, isActive });
const ROSTER = [person('ganesh', 'गणेश'), person('raju', 'राजू'), person('sita', 'सीता'), person('old', 'जुना', false)];
const mark = (fieldOperatorId: string, source: 'server' | 'queue', over: Partial<LocalAttendanceMark> = {}): LocalAttendanceMark =>
    ({ fieldOperatorId, workDate: TODAY, dayMark: 'Full', source, ...over });

beforeEach(() => {
    fetchFieldOperators.mockReset();
    getLocalAttendanceMarks.mockReset();
});
afterEach(cleanup);

describe('who is marked, who remains (the model)', () => {
    it('joins his active people with today\'s real marks: server, on this phone, remaining', () => {
        const team = teamAttendanceOf(ROSTER, [mark('raju', 'server'), mark('ganesh', 'queue'), mark('old', 'server')], TODAY, 'mr')!;
        expect(team.total).toBe(3);
        expect(team.markedCount).toBe(2);
        expect(team.marked.map(p => [p.name, p.state])).toEqual([['गणेश', 'queued'], ['राजू', 'marked']]);
        expect(team.remaining.map(p => p.name)).toEqual(['सीता']);
    });

    it('counts only today\'s marks that state something; a server mark wins over one still on this phone', () => {
        const team = teamAttendanceOf(ROSTER, [
            mark('raju', 'server', { workDate: '2027-01-01' }),
            mark('sita', 'server', { dayMark: undefined }),
            mark('ganesh', 'queue'), mark('ganesh', 'server'),
            mark('stranger', 'server'),
        ], TODAY, 'mr')!;
        expect(team.markedCount).toBe(1);
        expect(team.marked).toEqual([{ fieldOperatorId: 'ganesh', name: 'गणेश', state: 'marked' }]);
        expect(team.remaining.map(p => p.fieldOperatorId)).toEqual(['raju', 'sita']);
    });

    it('no list of his people on this phone: no card (no list is invented)', () => {
        expect(teamAttendanceOf(null, [mark('raju', 'server')], TODAY, 'mr')).toBeNull();
        expect(teamAttendanceOf([person('old', 'जुना', false)], [], TODAY, 'mr')).toBeNull();
    });

    it('two people with the same name are two people', () => {
        const team = teamAttendanceOf([person('b1', 'बाळू'), person('b2', 'बाळू')], [mark('b1', 'server')], TODAY, 'mr')!;
        expect(team.marked.map(p => p.fieldOperatorId)).toEqual(['b1']);
        expect(team.remaining.map(p => p.fieldOperatorId)).toEqual(['b2']);
    });
});

describe('the card', () => {
    it('says "<n> पैकी <m> जणांची हजेरी झाली" in Marathi digits, the marked (queued in grey), the remaining and the button', () => {
        const onTakeRest = vi.fn();
        render(<TeamAttendanceCard team={teamAttendanceOf(ROSTER, [mark('raju', 'server'), mark('ganesh', 'queue')], TODAY, 'mr')!} onTakeRest={onTakeRest} />);
        expect(screen.getByTestId('team-attendance-title')).toHaveTextContent('आजची हजेरी');
        expect(screen.getByTestId('team-attendance-count')).toHaveTextContent('३ पैकी २ जणांची हजेरी झाली');
        expect(screen.getByTestId('team-attendance-bar')).toHaveStyle({ width: '67%' });
        const marked = screen.getByTestId('team-attendance-marked');
        expect(within(marked).getByText('हजेरी झाली')).toBeInTheDocument();
        expect(within(marked).getByTestId('team-attendance-done')).toHaveTextContent('राजू');
        expect(within(marked).getByTestId('team-attendance-queued')).toHaveTextContent('गणेश · लक्षात ठेवलं');
        const remaining = screen.getByTestId('team-attendance-remaining');
        expect(within(remaining).getByText('बाकी')).toBeInTheDocument();
        expect(within(remaining).getByTestId('team-attendance-left')).toHaveTextContent('सीता');
        fireEvent.click(screen.getByTestId('team-attendance-take'));
        expect(screen.getByTestId('team-attendance-take')).toHaveTextContent('बाकीची हजेरी घ्या');
        expect(onTakeRest).toHaveBeenCalledTimes(1);
        expect(screen.queryByTestId('team-attendance-all-done')).toBeNull();
    });

    it('everyone marked: "सगळ्यांची हजेरी झाली" and no button', () => {
        render(<TeamAttendanceCard team={teamAttendanceOf(ROSTER, ['ganesh', 'raju', 'sita'].map(id => mark(id, 'server')), TODAY, 'mr')!} onTakeRest={vi.fn()} />);
        expect(screen.getByTestId('team-attendance-count')).toHaveTextContent('३ पैकी ३ जणांची हजेरी झाली');
        expect(screen.getByTestId('team-attendance-all-done')).toHaveTextContent('सगळ्यांची हजेरी झाली');
        expect(screen.queryByTestId('team-attendance-take')).toBeNull();
        expect(screen.queryByTestId('team-attendance-remaining')).toBeNull();
    });

    it('nobody marked yet: all are remaining, nothing under "हजेरी झाली"', () => {
        render(<TeamAttendanceCard team={teamAttendanceOf(ROSTER, [], TODAY, 'mr')!} onTakeRest={vi.fn()} />);
        expect(screen.getByTestId('team-attendance-count')).toHaveTextContent('३ पैकी ० जणांची हजेरी झाली');
        expect(screen.queryByTestId('team-attendance-marked')).toBeNull();
        expect(screen.getAllByTestId('team-attendance-left')).toHaveLength(3);
    });
});

describe('on the Home', () => {
    const rest = { work: null, headcount: null, provisional: false };

    it('a seat that may take हजेरी sees his people\'s card; "बाकीची हजेरी घ्या" opens the हजेरी place', async () => {
        fetchFieldOperators.mockResolvedValue(ROSTER);
        getLocalAttendanceMarks.mockResolvedValue([mark('raju', 'server')]);
        const onAttendance = vi.fn();
        render(<WorkHome onTell={vi.fn()} onAttendance={onAttendance} attendance={rest} onAttendanceNames={vi.fn()} attendanceFarmId="farm-1" />);
        expect(await screen.findByText('३ पैकी १ जणांची हजेरी झाली')).toBeInTheDocument();
        expect(fetchFieldOperators).toHaveBeenCalledWith('farm-1');
        fireEvent.click(screen.getByTestId('team-attendance-take'));
        expect(onAttendance).toHaveBeenCalledTimes(1);
    });

    it('with today\'s work and head count told, the button opens the names', async () => {
        fetchFieldOperators.mockResolvedValue(ROSTER);
        getLocalAttendanceMarks.mockResolvedValue([]);
        const onNames = vi.fn();
        const ready = { work: { names: ['छाटणी'], parts: [], place: null }, headcount: 3, provisional: false };
        render(<WorkHome onTell={vi.fn()} onAttendance={vi.fn()} attendance={ready} onAttendanceNames={onNames} attendanceFarmId="farm-1" />);
        fireEvent.click(await screen.findByTestId('team-attendance-take'));
        expect(onNames).toHaveBeenCalledTimes(1);
    });

    it('a seat without हजेरी gets no card and asks for no list', async () => {
        fetchFieldOperators.mockResolvedValue(ROSTER);
        getLocalAttendanceMarks.mockResolvedValue([]);
        render(<WorkHome onTell={vi.fn()} attendanceFarmId="farm-1" />);
        await new Promise(resolve => setTimeout(resolve, 0));
        expect(screen.queryByTestId('team-attendance')).toBeNull();
        expect(fetchFieldOperators).not.toHaveBeenCalled();
    });
});
