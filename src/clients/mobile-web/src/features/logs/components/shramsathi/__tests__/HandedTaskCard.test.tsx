// @vitest-environment jsdom
/**
 * spec: r18-build-plan-2026-12-31 (F9) - the saved screen's "हे काम तुम्हाला दिलं होतं" card is drawn ONLY from the server's answer
 * to the note's save; its one button undoes the close THROUGH the server (plannedwork.reopen), and the card says the work is
 * pending again only once the server answered. The server's "ask" uses the existing "हे काम पूर्ण झालं का?" card; होय closes the
 * work through the server with this note (plannedwork.complete).
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

vi.mock('../../../../../infrastructure/sync/BackgroundSyncWorker', () => ({ backgroundSyncWorker: { triggerNow: vi.fn() } }));

import { getDatabase } from '../../../../../infrastructure/storage/DexieDatabase';
import { SyncMutationName } from '../../../../../infrastructure/sync/SyncMutationCatalog';
import {
    HANDED_TASK_ANSWERS_META_KEY, keepHandedTaskAnswerFromSave, noteHandedTaskReopenAnswer,
} from '../../../../plannedWork/data/handedTaskAnswers';
import { HandedTaskAskSlot, HandedTaskCards, daysAgoOf } from '../HandedTaskCard';

const LOG = '11111111-1111-4111-8111-111111111111';
const FARM = '22222222-2222-4222-8222-222222222222';
const WORK = '33333333-3333-4333-8333-333333333333';
const PLOT = '44444444-4444-4444-8444-444444444444';
const TODAY = '2027-01-02';
const plotNameOf = (id: string) => (id === PLOT ? 'थॉम्पसन १' : undefined);

const answer = (outcome: 'closed' | 'ask', over: Record<string, unknown> = {}) => ({
    id: LOG,
    handedTask: { outcome, tasks: [{ plannedWorkId: WORK, title: 'फवारणी', plotIds: [PLOT], source: 'schedule', dueDate: TODAY, daysLate: 0, status: outcome === 'closed' ? 'Done' : 'Assigned', ...over }] },
});
const serverSaid = (data: unknown) => act(async () => { await keepHandedTaskAnswerFromSave({ dailyLogId: LOG, farmId: FARM }, data); });
const queued = async (type: string) => (await getDatabase().mutationQueue.where('mutationType').equals(type).toArray()).map(r => r.payload as Record<string, unknown>);

beforeEach(async () => {
    const db = getDatabase();
    await db.appMeta.delete(HANDED_TASK_ANSWERS_META_KEY);
    await db.mutationQueue.clear();
});
afterEach(() => cleanup());

describe('the close card (above "यातून काय समजलं")', () => {
    it('shows nothing until the server has answered, then the task, where it came from and when it was due', async () => {
        render(<HandedTaskCards logIds={[LOG]} plotNameOf={plotNameOf} todayKey={TODAY} />);
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByTestId('handed-task-card')).toBeNull();

        await serverSaid(answer('closed'));

        expect(await screen.findByTestId('handed-task-title')).toHaveTextContent('हे काम तुम्हाला दिलं होतं');
        expect(screen.getByTestId('handed-task-sub')).toHaveTextContent('तुम्ही सांगितलेलं काम बाकी कामांमध्ये सापडलं');
        expect(screen.getByTestId('handed-task-line')).toHaveTextContent('फवारणी · थॉम्पसन १');
        expect(screen.getByTestId('handed-task-source')).toHaveTextContent('शेड्यूलमधून');
        expect(screen.getByTestId('handed-task-due')).toHaveTextContent('आजचं काम');
        expect(screen.getByTestId('handed-task-marked')).toHaveTextContent('हे बाकी होतं, म्हणून पूर्ण झालं अशी खूण केली.');
        expect(screen.getByTestId('handed-task-undo')).toHaveTextContent('नाही, हे काम अजून बाकी आहे');
    });

    it('an "ask" answer draws no close card', async () => {
        render(<HandedTaskCards logIds={[LOG]} plotNameOf={plotNameOf} todayKey={TODAY} />);
        await serverSaid(answer('ask'));
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByTestId('handed-task-card')).toBeNull();
    });

    it.each([
        ['schedule', 'शेड्यूलमधून'],
        ['planning', 'नियोजनातून'],
        ['note', 'मागच्या नोंदीतून'],
    ])('names the source %s as "%s"', async (source, words) => {
        render(<HandedTaskCards logIds={[LOG]} plotNameOf={plotNameOf} todayKey={TODAY} />);
        await serverSaid(answer('closed', { source }));
        expect(await screen.findByTestId('handed-task-source')).toHaveTextContent(words);
    });

    it('says when it was due against today, in Marathi digits', async () => {
        expect(daysAgoOf('2027-01-02', TODAY)).toBe(0);
        expect(daysAgoOf('2026-12-30', TODAY)).toBe(3);
        render(<HandedTaskCards logIds={[LOG]} plotNameOf={plotNameOf} todayKey={TODAY} />);
        await serverSaid(answer('closed', { dueDate: '2026-12-30' }));
        expect(await screen.findByTestId('handed-task-due')).toHaveTextContent('३ दिवसांपूर्वीचं काम');
    });

    it('the undo goes to the server; the card says the phone has it, then - once the server answered - that the work is pending again', async () => {
        render(<HandedTaskCards logIds={[LOG]} plotNameOf={plotNameOf} todayKey={TODAY} />);
        await serverSaid(answer('closed'));
        fireEvent.click(await screen.findByTestId('handed-task-undo'));

        await waitFor(() => expect(screen.getByTestId('handed-task-remembered')).toHaveTextContent('लक्षात ठेवलं'));
        expect(screen.queryByTestId('handed-task-undo')).toBeNull();
        expect(screen.queryByTestId('handed-task-pending-again')).toBeNull();
        expect(await queued(SyncMutationName.PlannedworkReopen)).toEqual([{ plannedWorkId: WORK, farmId: FARM, reason: 'नाही, हे काम अजून बाकी आहे' }]);

        await act(async () => { await noteHandedTaskReopenAnswer({ plannedWorkId: WORK, farmId: FARM }, { id: WORK, status: 'Assigned' }); });
        expect(await screen.findByTestId('handed-task-pending-again')).toHaveTextContent('हे काम पुन्हा बाकी आहे.');
        expect(screen.queryByTestId('handed-task-marked')).toBeNull();
    });
});

describe('the server\'s ask ("हे काम पूर्ण झालं का?")', () => {
    it('होय closes the work given to him through the server, with this note, and the question goes', async () => {
        render(<HandedTaskAskSlot logIds={[LOG]} plotNameOf={plotNameOf} />);
        await serverSaid(answer('ask'));
        expect(await screen.findByText('हे काम पूर्ण झालं का?')).toBeInTheDocument();
        expect(screen.getByText('फवारणी · थॉम्पसन १')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'होय' }));

        await waitFor(() => expect(screen.queryByText('हे काम पूर्ण झालं का?')).toBeNull());
        expect(await queued(SyncMutationName.PlannedworkComplete)).toEqual([
            { plannedWorkId: WORK, farmId: FARM, plotIds: [PLOT], dailyLogIds: [LOG], somethingLeft: false },
        ]);
    });

    it('नाही sends nothing and the question goes', async () => {
        render(<HandedTaskAskSlot logIds={[LOG]} plotNameOf={plotNameOf} />);
        await serverSaid(answer('ask'));
        fireEvent.click(await screen.findByRole('button', { name: 'नाही' }));
        await waitFor(() => expect(screen.queryByText('हे काम पूर्ण झालं का?')).toBeNull());
        expect(await queued(SyncMutationName.PlannedworkComplete)).toEqual([]);
    });

    it('a close answer asks nothing', async () => {
        render(<HandedTaskAskSlot logIds={[LOG]} plotNameOf={plotNameOf} />);
        await serverSaid(answer('closed'));
        await act(async () => { await Promise.resolve(); });
        expect(screen.queryByText('हे काम पूर्ण झालं का?')).toBeNull();
    });
});
