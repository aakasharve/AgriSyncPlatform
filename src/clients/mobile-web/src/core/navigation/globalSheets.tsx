// Sub-plan 04 Task 8 — extracted from AppRouter.tsx
// Always-mounted overlays (sheets + the QuickLog FAB) that previously lived at
// the bottom of AppRouter's JSX tree. Lifted verbatim here so the orchestrator
// stays small.

import React from 'react';
import type { BucketIssueType } from '../../types';
import { TaskCreationSheet, QuickLogSheet } from './lazyComponents';
import { ApprovalReviewHost } from '../../features/approval/ApprovalReviewHost';
import { AppRouterContext } from './routeContext';
import { ConflictBadge } from '../../features/sync/conflict/ConflictBadge';
import { NoWorkReasonSheet } from '../../features/logs/components/NoWorkReasonSheet';
import { buildNoWorkDayPayload } from './noWorkDay';
import { t } from '../../i18n/translations';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import { useNoteBottom } from '../../shared/components/ui/BackStrip';
import { ownNameOf } from '../../shared/utils/ownName';

/**
 * spec I18 — the "+" button's spoken name, in his language: the sheet's own approved question ("आज काय काम झालं?" /
 * "What work happened today?"), never the English "Quick Log" in Marathi mode.
 */
export const quickLogLabel = (language: string | null | undefined): string => t('dfes.whatWorkToday', language === 'en' ? 'en' : 'mr');

/** DFES: the "+" that opens QuickLogSheet, named in his language (spec I18). */
export const QuickLogFab: React.FC<{ onOpen: () => void; 'data-testid'?: string }> = ({ onOpen, 'data-testid': testId = 'add-log-fab' }) => {
    const noteBottom = useNoteBottom();
    const label = quickLogLabel(useOptionalLanguage()?.language);
    return (
        <button
            onClick={onOpen}
            data-testid={testId}
            className="fixed z-40 w-14 h-14 bg-white text-emerald-600 rounded-full shadow-lg shadow-emerald-900/10 border border-emerald-100 flex items-center justify-center active:scale-95 transition-transform"
            style={{
                // lane FX-1 (FOOT-1) — above the bar's whole room; R18 phone test — above मागे while it rides on the tabs.
                bottom: noteBottom,
                left: 'max(1rem, var(--safe-area-inset-left, env(safe-area-inset-left, 0px)))'
            }}
            aria-label={label}
        >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
        </button>
    );
};

export const renderGlobalSheets = (ctx: AppRouterContext): React.ReactNode => {
    const {
        showTaskCreationSheet, setShowTaskCreationSheet, handleSaveTask,
        crops, farmerProfile,
        showReviewInbox, setShowReviewInbox, history,
        showQuickLog, setShowQuickLog,
        setMode, setStatus,
        currentRoute, setCurrentRoute, mainView, status, recordingSegment, hasActiveLogContext, logIntent,
        showNoWorkReason, setShowNoWorkReason, handleManualSubmit, todayDateKey
    } = ctx;

    /**
     * FOUNDER DECISION 8 (2026-08-16), wave-3.10 — the NON-SPEECH fallback.
     *
     * A farmer who cannot or will not speak declares his day with one tap. This writes a
     * real `DailyLog` carrying `dayOutcome: 'NO_WORK_PLANNED'` and NO buckets, with a
     * genuine `source: 'manual'` provenance claim — the declaration came from a blank
     * state and nothing was typed or inferred, so the claim is honest and the sync layer
     * (which ships the draft only on that positive assertion) will carry it.
     *
     * `cause` is undefined when he skipped the chips, and doctrine P9 is the whole point:
     * the day saves regardless. Only when he gave one is a `disturbance` attached, and it
     * carries HIS chip as the reason — never an invented sentence.
     */
    const declareNoWorkDay = (cause?: BucketIssueType) => {
        setShowNoWorkReason(false);
        void handleManualSubmit(buildNoWorkDayPayload(todayDateKey, cause));
    };

    return (
        <>
            <div
                className="fixed right-4 z-50"
                style={{ top: 'max(1rem, var(--safe-area-inset-top, env(safe-area-inset-top, 0px)))' }}
            >
                <ConflictBadge onClick={() => setCurrentRoute('offline-conflicts')} />
            </div>

            {/* GLOBAL SHEETS */}
            {/* spec: plr-d10 (I14, T2; verifier I14-V3-07c) — UNREACHABLE today, kept mounted on purpose and
                reported to the founder: its only opener was the to-do list, which now adds a to-do in place
                ("आठवण जोडा", `TodoAddForm.tsx`); `SchedulerPage` declares `onOpenTaskCreator` but never calls it.
                The sheet is English and its "Assign to" chips write an `assigneeId` nothing reads (P5). Delete it
                with its state (`useAppData`, `routeContext`, `simpleRoutes`, the preview ctx) once the founder
                confirms nothing else should open it. */}
            <TaskCreationSheet
                isOpen={showTaskCreationSheet}
                onClose={() => setShowTaskCreationSheet(false)}
                onSave={handleSaveTask}
                crops={crops}
                selectedCropId={crops[0]?.id}
                people={farmerProfile.operators.map(op => ({ ...op, isActive: op.isActive ?? true }))}
            />

            {/* spec: plr-d10 (I28, lane L4b; founder D-3 / D-40) — THE ONE REVIEW SHEET, for the selected farm. Every
                door (the strip, the waiting drawer, आढावा, हजेरी's तपासा, the dashboard, a job card) opens it
                through `openApprovalReview` -> OPEN_REVIEW_INBOX_EVENT -> `showReviewInbox`. It replaces the read-only
                `ReviewInboxSheet` (unscoped, phone-local, approved nothing). */}
            <ApprovalReviewHost
                open={showReviewInbox}
                onClose={() => setShowReviewInbox(false)}
                history={history}
                ownName={ownNameOf(farmerProfile.name)}
            />

            {/* DFES: QuickLogSheet (INT-3 Voice Integration) */}
            <QuickLogSheet
                isOpen={showQuickLog}
                onClose={() => setShowQuickLog(false)}
                onVoiceStart={() => {
                    setMode('voice');
                    setStatus('idle');
                }}
                onTypeSelect={(type) => {
                    // wave-3.10 — "आज काम नाही" leads to a real declaration. Lane E1: it is the sheet's only
                    // choice now; the hand-filled chips that opened the old form are gone.
                    if (type === 'no_work') {
                        setShowQuickLog(false);
                        setShowNoWorkReason(true);
                    }
                }}
            />

            {/* wave-3.10, founder decision 8: the optional reason chips. Skipping saves the day. */}
            <NoWorkReasonSheet
                isOpen={showNoWorkReason}
                onDeclare={declareNoWorkDay}
                onClose={() => setShowNoWorkReason(false)}
            />

            {/* DFES: FAB to open QuickLogSheet (visible on main log view when idle).
                NOT on the labour (हजेरी) door: there it floated over the बरोबर button
                and took its taps (APK 1.0.14 founder report), and QuickLog writes the
                other buckets, which that door must not (founder ruling 2026-08-31). */}
            {
                currentRoute === 'main' && mainView === 'log' && status === 'idle' && !recordingSegment && hasActiveLogContext && logIntent !== 'labour' && (
                    <QuickLogFab data-testid="add-log-fab" onOpen={() => setShowQuickLog(true)} />
                )
            }
        </>
    );
};
