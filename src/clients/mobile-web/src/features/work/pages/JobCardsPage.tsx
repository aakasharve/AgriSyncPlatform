/**
 * JobCardsPage — 6 banded sections by status.
 * CEI Phase 4 §4.8 Work Trust Ledger
 *
 * Sections:
 *   Draft         — stone, collapsible
 *   Assigned      — amber, expanded (default)
 *   InProgress    — amber, expanded
 *   Completed     — stone + "awaiting verification"
 *   VerifiedForPayout — emerald, prominent "Settle now"
 *   PaidOut (30d) — emerald muted, collapsed
 *   Cancelled     — rose, collapsed
 *
 * Filter chips: Draft / Assigned / In progress / Completed / Verified / Paid / All
 * Default active: All
 *
 * TASK 8b — was "Assigned". A farm whose cards are all Draft (or all
 * Completed, etc.) then showed zero rows under that filter and fell through
 * to "कोणते काम कार्ड नाही" over a load that had fully succeeded. The founder
 * ruled that sentence stays as-is (no new Marathi) — the only honest fix is
 * making the empty state reachable only when it is genuinely true, which
 * means opening unfiltered. The filter chips themselves are unchanged; only
 * which one starts selected.
 */

import React, { useState, useCallback } from 'react';
import { useFarmContext } from '../../../core/session/FarmContext';
import { useJobCards } from '../hooks/useJobCards';
import JobCardRow from '../components/JobCardRow';
import CreateJobCardSheet from '../components/CreateJobCardSheet';
import AssignWorkerSheet from '../components/AssignWorkerSheet';
import PayoutConfirmationSheet from '../components/PayoutConfirmationSheet';
import type { JobCard, JobCardStatus } from '../../../domain/work/JobCard';
// TASK 8 — the honest load-failure banner, reused as-is. It already carries
// approved Marathi ("माहिती आणता आली नाही" / "पुन्हा प्रयत्न करा") and is
// already shared beyond its own screen (`FieldOperatorPicker.tsx:314`). NO NEW
// COPY is written for this fix: the change is subtractive — stop asserting a
// sentence that is false, show the affordance that already exists.
import { LoadErrorBanner } from '../../labour/components/LabourUiKit';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { mayCheckPayout, payoutRefusalText } from '../payoutCheckWords';
import { seeMoneyDoor, useStoredAccessScopes } from '../../../core/session/storedFarmScope';
import { mayShowFarmMoney } from '../../labour/homeAttendanceDoor';

type FilterChip = 'Draft' | 'Assigned' | 'InProgress' | 'Completed' | 'VerifiedForPayout' | 'PaidOut' | 'All';

const FILTER_LABELS: Record<FilterChip, { en: string; mr: string }> = {
    Draft: { en: 'Draft', mr: 'मसुदा' },
    Assigned: { en: 'Assigned', mr: 'नेमणूक' },
    InProgress: { en: 'In progress', mr: 'सुरू' },
    Completed: { en: 'Completed', mr: 'पूर्ण' },
    VerifiedForPayout: { en: 'Verified', mr: 'तपासले' },
    PaidOut: { en: 'Paid', mr: 'पैसे दिले' },
    All: { en: 'All', mr: 'सर्व' },
};

interface BandConfig {
    statuses: JobCardStatus[];
    labelEn: string;
    labelMr: string;
    colorClass: string;
    defaultExpanded: boolean;
    subLabel?: string;
}

const BANDS: BandConfig[] = [
    { statuses: ['Draft'], labelEn: 'Draft', labelMr: 'मसुदा', colorClass: 'bg-stone-50 border-stone-200', defaultExpanded: false },
    { statuses: ['Assigned', 'InProgress'], labelEn: 'Active', labelMr: 'सक्रिय', colorClass: 'bg-amber-50 border-amber-200', defaultExpanded: true },
    { statuses: ['Completed'], labelEn: 'Completed', labelMr: 'पूर्ण', colorClass: 'bg-stone-50 border-stone-200', defaultExpanded: true, subLabel: 'awaiting verification' },
    { statuses: ['VerifiedForPayout'], labelEn: 'Verified — ready for payout', labelMr: 'तपासले — पेआउट तयार', colorClass: 'bg-emerald-50 border-emerald-300', defaultExpanded: true },
    { statuses: ['PaidOut'], labelEn: 'Paid out (30 days)', labelMr: 'पैसे दिले (३० दिवस)', colorClass: 'bg-emerald-50/50 border-emerald-100', defaultExpanded: false },
    { statuses: ['Cancelled'], labelEn: 'Cancelled', labelMr: 'रद्द', colorClass: 'bg-rose-50 border-rose-200', defaultExpanded: false },
];

interface JobCardsPageProps {
    onNavigateToDetail?: (jobCardId: string) => void;
}

const JobCardsPage: React.FC<JobCardsPageProps> = ({ onNavigateToDetail }) => {
    const { currentFarmId, currentFarm } = useFarmContext();
    const language = useOptionalLanguage()?.language === 'en' ? 'en' : 'mr';
    // `cancelJobCard` is deliberately NOT destructured: nothing on this screen
    // cancels a card (`handleAction` covers assign/start/verify/settle only), and the
    // repo's pre-commit lint runs at zero warnings on staged files.
    const {
        jobCards, isLoading, loadFailed, assignJobCard, startJobCard, verifyJobCardForPayout, settleJobCard, refresh,
    } = useJobCards({ farmId: currentFarmId });
    // lane L4b fix round 1 (H-1 / CTO D-89) — the payout check is offered only to a seat the server lets pass.
    const seatMayCheckPayout = mayCheckPayout(currentFarm);
    // R18 (founder 31 Dec: "money must not appear anywhere on a phone unless the owner allowed it") - the seat's see-money answer, the
    // one rule every money screen reads: without it no card shows its amount, and no card is settled (that states and sends one).
    const storedScopes = useStoredAccessScopes();
    const maySeeMoney = mayShowFarmMoney(currentFarm?.role, seeMoneyDoor(storedScopes, currentFarmId, currentFarm));
    const [refusal, setRefusal] = useState<string | null>(null);

    const [activeFilter, setActiveFilter] = useState<FilterChip>('All');
    const [expandedBands, setExpandedBands] = useState<Record<string, boolean>>(
        Object.fromEntries(BANDS.map(b => [b.labelEn, b.defaultExpanded]))
    );

    const [showCreate, setShowCreate] = useState(false);
    const [assignTarget, setAssignTarget] = useState<JobCard | null>(null);
    const [settleTarget, setSettleTarget] = useState<JobCard | null>(null);

    const filteredCards = activeFilter === 'All'
        ? jobCards
        : jobCards.filter(c => {
            if (activeFilter === 'InProgress') return c.status === 'InProgress';
            return c.status === activeFilter;
        });

    // Apply 30-day cutoff to PaidOut
    const cutoff30d = new Date();
    cutoff30d.setDate(cutoff30d.getDate() - 30);
    const visibleCards = filteredCards.filter(c => {
        if (c.status === 'PaidOut') {
            return new Date(c.modifiedAtUtc) > cutoff30d;
        }
        return true;
    });

    const handleAction = useCallback((card: JobCard, action: string) => {
        if (action === 'assign') {
            setAssignTarget(card);
        } else if (action === 'start') {
            startJobCard(card.id).then(refresh);
        } else if (action === 'verify') {
            // lane L4b fix round 1 (H-1 / CTO D-89) — "पेआउट तपासा" is the server's verify-for-payout, then the list is
            // read again; a refusal is said by its code in his language.
            setRefusal(null);
            verifyJobCardForPayout(card.id)
                .then(refresh)
                .catch((err: unknown) => setRefusal(payoutRefusalText(err, language)));
        } else if (action === 'settle') {
            setSettleTarget(card);
        }
    }, [startJobCard, verifyJobCardForPayout, refresh, language]);

    const toggleBand = (labelEn: string) => {
        setExpandedBands(prev => ({ ...prev, [labelEn]: !prev[labelEn] }));
    };

    const cardsForBand = (band: BandConfig) => {
        return visibleCards.filter(c => band.statuses.includes(c.status));
    };

    return (
        <div className="flex flex-col min-h-screen bg-stone-50 pb-24">
            {/* Header */}
            <div className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-stone-100 px-4 pt-safe-area">
                <div className="flex items-center justify-between py-3">
                    <div>
                        <h1
                            style={{ fontFamily: "'Noto Sans Devanagari', sans-serif" }}
                            className="text-base font-bold text-stone-900"
                        >
                            काम कार्डे
                        </h1>
                        <p
                            style={{ fontFamily: "'DM Sans', sans-serif" }}
                            className="text-xs text-stone-500"
                        >
                            Job Cards
                        </p>
                    </div>
                    <button
                        onClick={() => setShowCreate(true)}
                        className="rounded-xl bg-stone-900 text-white text-xs font-bold px-3 py-2"
                        style={{ fontFamily: "'DM Sans', sans-serif" }}
                    >
                        + New
                    </button>
                </div>

                {/* Filter chips */}
                <div className="flex gap-2 pb-3 overflow-x-auto no-scrollbar">
                    {(Object.keys(FILTER_LABELS) as FilterChip[]).map(f => (
                        <button
                            key={f}
                            onClick={() => setActiveFilter(f)}
                            className={`flex-shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition-colors ${activeFilter === f
                                ? 'bg-stone-800 text-white'
                                : 'bg-stone-100 text-stone-600'
                                }`}
                            style={{ fontFamily: "'DM Sans', sans-serif" }}
                        >
                            {FILTER_LABELS[f].en}
                        </button>
                    ))}
                </div>
            </div>

            {/* Body */}
            <div className="flex-1 px-4 py-4 flex flex-col gap-4">
                {isLoading && (
                    <div className="flex items-center justify-center py-12">
                        <div className="w-6 h-6 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
                    </div>
                )}

                {loadFailed && <LoadErrorBanner onRetry={refresh} compact />}

                {refusal && (
                    <p
                        data-testid="jobcard-refusal"
                        role="alert"
                        className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-sm font-semibold text-rose-800"
                    >
                        {refusal}
                    </p>
                )}

                {/*
                 * TASK 8 (spec: 2026-08-28-labour-v2-release-1, P4/P5, Ruling
                 * R8) — this used to read `!isLoading && visibleCards.length
                 * === 0`, so a 401/403/500 (which `jobCardsClient` handed up
                 * as an empty list) made the screen STATE, as fact, that the
                 * farmer has no job cards. The gate is now the FETCH HAVING
                 * FAILED, never "the list looks empty": when the server
                 * genuinely answers 200 with no cards, `loadFailed` is false
                 * and this same sentence is TRUE and must still render —
                 * which is exactly what the added clause preserves.
                 */}
                {!isLoading && !loadFailed && visibleCards.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                        <p
                            style={{ fontFamily: "'Noto Sans Devanagari', sans-serif" }}
                            className="text-base font-semibold text-stone-700"
                        >
                            कोणते काम कार्ड नाही
                        </p>
                        <p
                            style={{ fontFamily: "'DM Sans', sans-serif" }}
                            className="text-sm text-stone-400 mt-1"
                        >
                            No job cards — tap + New to create one
                        </p>
                    </div>
                )}

                {BANDS.map(band => {
                    const cards = cardsForBand(band);
                    if (cards.length === 0) return null;
                    const isExpanded = expandedBands[band.labelEn] ?? band.defaultExpanded;

                    return (
                        <div key={band.labelEn} className={`rounded-2xl border ${band.colorClass} overflow-hidden`}>
                            <button
                                onClick={() => toggleBand(band.labelEn)}
                                className="w-full flex items-center justify-between px-4 py-3"
                            >
                                <div className="flex items-center gap-2">
                                    <span
                                        style={{ fontFamily: "'Noto Sans Devanagari', sans-serif" }}
                                        className="text-sm font-bold text-stone-800"
                                    >
                                        {band.labelMr}
                                    </span>
                                    <span
                                        style={{ fontFamily: "'DM Sans', sans-serif" }}
                                        className="text-xs text-stone-500"
                                    >
                                        {band.subLabel ? `${band.labelEn} · ${band.subLabel}` : band.labelEn}
                                    </span>
                                    <span className="text-xs font-bold text-stone-600 bg-white/70 rounded-full px-1.5 py-0.5">
                                        {cards.length}
                                    </span>
                                </div>
                                <svg
                                    width="16" height="16" viewBox="0 0 24 24" fill="none"
                                    stroke="currentColor" strokeWidth="2"
                                    className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                                >
                                    <path d="M6 9l6 6 6-6" />
                                </svg>
                            </button>

                            {isExpanded && (
                                <div className="px-3 pb-3 flex flex-col gap-3">
                                    {cards.map(card => (
                                        <JobCardRow
                                            key={card.id}
                                            card={card}
                                            onAction={handleAction}
                                            onPress={c => onNavigateToDetail?.(c.id)}
                                            mayCheckPayout={seatMayCheckPayout}
                                            maySeeMoney={maySeeMoney}
                                        />
                                    ))}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            {/* Sheets */}
            {showCreate && (
                <CreateJobCardSheet
                    farmId={currentFarmId ?? ''}
                    onClose={() => setShowCreate(false)}
                    onCreated={refresh}
                />
            )}

            {assignTarget && (
                <AssignWorkerSheet
                    card={assignTarget}
                    farmId={currentFarmId ?? ''}
                    onClose={() => setAssignTarget(null)}
                    onAssigned={async (req) => {
                        await assignJobCard(assignTarget.id, req);
                        setAssignTarget(null);
                        refresh();
                    }}
                />
            )}

            {settleTarget && maySeeMoney && (
                <PayoutConfirmationSheet
                    card={settleTarget}
                    onClose={() => setSettleTarget(null)}
                    onSettled={async (req) => {
                        await settleJobCard(settleTarget.id, req);
                        setSettleTarget(null);
                        refresh();
                    }}
                    onViewLedger={() => { /* parent can wire this */ }}
                />
            )}
        </div>
    );
};

export default JobCardsPage;
