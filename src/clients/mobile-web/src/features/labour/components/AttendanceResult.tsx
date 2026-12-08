/**
 * Labour V2 R1 Task 3.4b — the Labour-owned parse result (founder D1–D3,
 * locked as drawn; mockup 01 frame 3 / 05).
 *
 * OWNERSHIP, NOT REBUILDING: the mic shell, the segment re-record path and
 * the ShramSathi processing screen stay shared (mainView renders them); this
 * screen owns only the MEANING of a labour parse and its confirm. बरोबर is
 * the ONLY save event in this flow (trust rule 5; pre-save honesty line is
 * founder copy).
 *
 * Lane OF (founder D-57 + rule TAP-1, 2026-10-31) — बदल करा no longer opens the old hand-filled form. Voice first: "बोलून
 * बदला" (the same हजेरी mic); then, by tapping, each name he said that the farm's list knows becomes a button — हजर →
 * अर्धा → नाही — and बरोबर (still the ONLY save) marks each person as he left it. The names stay as he said them, and
 * the count stays what he said (P7: naming or un-marking people never changes the reported number).
 *
 * Money never appears here (state A "must not": no ₹, no rate, no wage).
 */
import React from 'react';
import { Check, Pencil, Plus } from 'lucide-react';
import { Mic } from '../../../shared/components/ui/MicIcon';
import type { AgriLogResponse } from '../../../types';
import type { LabourAnchor } from '../labourAnchor';
import { NAME_STATE_COPY, THROUGH_COPY, attendanceCardCopy } from '../attendanceCopy';
import { selectLadderRung } from '../attendanceLadder';
import { findDayContradictions, type DayContradiction, type DayShift } from '../attendanceContradiction';
import { selectConfirmSurface } from '../attendanceDisagreement';
import { resolveLabourHeadcount } from '../../../domain/logs/labourHeadcount';
import { MarkAttendanceCommand } from '../../../application/usecases/sync/MarkAttendanceCommand';
import { createFieldOperator, fetchFieldOperators, type FieldOperator } from '../data/fieldOperatorClient';
import { getDateKey } from '../../../core/domain/services/DateKeyService';
import HeadcountDisagreementCard from './HeadcountDisagreementCard';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { buildPickerRows } from './FieldOperatorPicker';
import { NameOnlyBadge } from './LabourUiKit';

export interface AttendanceResultProps {
    /** Attendance-only draft (labour.length > 0) — toAttendanceOnlyDraft output. */
    draft: AgriLogResponse;
    anchor: LabourAnchor;
    /** meta.farmId of the anchor log / context farm — undefined ⇒ marks are skipped, statement still saves. */
    farmId: string | undefined;
    /** The day the marks are for: the day the record is filed under (attendanceCaptureDay). Default today. */
    workDate?: string;
    /** THE only save. Wired to useLogCommands.handleManualSubmit. */
    onConfirm: (draft: AgriLogResponse) => void;
    /** Rungs 2/3 "speak" → setRecordingSegment('labour'); setMode('voice'). */
    onSpeakMore: () => void;
}


/** Lane OF — a person's day as he taps it on बदल करा (the working phones' words). */
export type TapMark = 'Full' | 'Half' | 'Absent';
const NEXT_MARK: Record<TapMark, TapMark> = { Full: 'Half', Half: 'Absent', Absent: 'Full' };
const TAP_WORDS = {
    // PROPOSED (Marathi) — the working phones (1A).
    mr: { Full: 'हजर', Half: 'अर्धा', Absent: 'नाही', hint: 'नावावर दाबा: हजर → अर्धा → नाही', speak: 'बोलून बदला', none: 'ही नावं आत्ता हजेरीच्या यादीत जुळली नाहीत — पुन्हा बोलून सांगा.', offline: 'इंटरनेट नसल्याने नावांची यादी आणता आली नाही — पुन्हा बोलून सांगा, किंवा इंटरनेट आल्यावर बदला.' },
    // PROPOSED (English)
    en: { Full: 'Present', Half: 'Half', Absent: 'Absent', hint: 'Tap a name: Present → Half → Absent', speak: 'Change by speaking', none: 'These names do not match the attendance list right now — say it again.', offline: 'The list of names could not load without internet — say it again, or change it when online.' },
} as const;

/** Repair FIX-1 item 6 — where a spoken name stands: 'unknown' while the farm's list is not here (no state is claimed). */
type NameState = 'unknown' | 'onList' | 'notOnList' | 'shared';

/** Repair FIX-1 item 8 — the two "कोणामार्फत?" answers that are not a person (shown, never sent). */
const NOBODY = '__nobody__';
const NOT_KNOWN = '__not_known__';

const AttendanceResult: React.FC<AttendanceResultProps> = ({
    draft, anchor, farmId, workDate, onConfirm, onSpeakMore,
}) => {
    const language = useOptionalLanguage()?.language;
    const tapWords = language === 'en' ? TAP_WORDS.en : TAP_WORDS.mr;
    const nameWords = language === 'en' ? NAME_STATE_COPY.en : NAME_STATE_COPY.mr;
    // FIX-1 round 1 (Bug 5): the card's own words in the app's language (Marathi = the founder's, unchanged).
    const COPY = attendanceCardCopy(language);
    const shiftWord = (shift: DayShift): string => COPY.markWord[shift];
    const [editing, setEditing] = React.useState(false);
    // Repair FIX-1 item 6 — a spoken name the farmer resolved himself (spoken name → field operator id): picked from the
    // list ("यादीतून निवडा", "सारखं नाव — कोण?") or just added ("नवीन नाव जोडा"). Never set by the app.
    const [picked, setPicked] = React.useState<Record<string, string>>({});
    const [choosing, setChoosing] = React.useState<{ name: string; mode: 'list' | 'shared' | 'add' } | null>(null);
    const [newName, setNewName] = React.useState('');
    const [newFullName, setNewFullName] = React.useState('');
    const [adding, setAdding] = React.useState(false);
    const [addFailed, setAddFailed] = React.useState(false);
    // Repair FIX-1 item 8 — "कोणामार्फत?" per labour line (by the line's id): a field operator id, or his answer that
    // nobody / he does not know. Only a person ever reaches the record; nothing chosen = nothing sent.
    const throughWords = language === 'en' ? THROUGH_COPY.en : THROUGH_COPY.mr;
    const [through, setThrough] = React.useState<Record<string, string>>({});
    const [throughOpen, setThroughOpen] = React.useState<string | null>(null);
    // A record already saved (an edit) cannot carry it yet: the server has no door for a saved entry.
    const asksThrough = !draft.originalLogId;
    // Lane OF — each person's day as he tapped it (absent = as said: an unqualified "आले" is हजर).
    const [tapMarks, setTapMarks] = React.useState<Record<string, TapMark>>({});
    // Task 3.5c — the farm's FieldOperator roster, fetched for name→identity
    // resolution at confirm. Offline / unfetchable ⇒ stays null ⇒ NO marks are
    // written and no false "marked" claim is rendered — the statement save
    // below still records every spoken name on the engagement (workerNames),
    // so nothing is lost.
    const [roster, setRoster] = React.useState<FieldOperator[] | null>(null);
    // Lane OF fix 1 (L6): the list could not be fetched (no internet) — said as that, never as "the names did not match".
    const [rosterFailed, setRosterFailed] = React.useState(false);
    React.useEffect(() => {
        if (!farmId) return;
        let live = true;
        fetchFieldOperators(farmId)
            .then((r) => { if (live) setRoster(r); })
            .catch((error: unknown) => {
                // offline: no marks, the statement still saves — and the screen says why the names cannot be tapped
                console.warn(JSON.stringify({ component: 'AttendanceResult', action: 'roster_fetch_failed', reason: error instanceof Error ? error.message : String(error) }));
                if (live) setRosterFailed(true);
            });
        return () => { live = false; };
    }, [farmId]);
    // State D answers, keyed by name. Recorded beside the statements, never in
    // place of them (mockup 04 "never silently overwrite").
    const [rulings, setRulings] = React.useState<Record<string, DayShift>>({});

    const spokenCounts = draft.labour
        .map((e) => resolveLabourHeadcount(e))
        .filter((n): n is number => n != null);
    const spokenCount = spokenCounts.length > 0 ? spokenCounts.reduce((a, b) => a + b, 0) : undefined;
    const anchorHeadcount = anchor.state === 'anchored' ? anchor.headcount : undefined;
    // B002 (3.3 review, carried): the name pipe is untrimmed — 'गणेश ' and
    // 'गणेश' must not become two chips, two ladder names or a missed roster
    // match. Trimmed ONCE here so display, ladder and the mark enqueue all
    // agree; identity resolution stays exact-match (rule 10), never fuzzy.
    const workerNames = draft.labour
        .flatMap((e) => e.workerNames ?? [])
        .map((n) => n.trim())
        .filter((n) => n.length > 0);
    // Carried 3.3-review MINOR: dedup names for DISPLAY the way
    // attendanceDisagreement dedups for detection — a duplicated parse name
    // must not render as two chips. Exact-string only; identity resolution
    // stays at resolution (rule 10), never here.
    const displayNames = [...new Set(workerNames)];
    const rung = selectLadderRung({ anchorHeadcount, spokenCount, workerNames });
    const knownCount = spokenCount ?? anchorHeadcount;
    // ── B001 (3.3 review, controller ruling) ─────────────────────────────
    // Disagreement detection is NOT computed inline. The ruled gate is
    // selectConfirmSurface (attendanceDisagreement.ts): it covers BOTH axes —
    // spoken-vs-anchor (12-vs-10) AND count-vs-composition (0-with-names,
    // superset, duplicate-masked) — and makes the plain 'confirm' kind
    // structurally underivable while any conflict stands. Bypassing it here
    // re-opens the exact one-tap-confirm-of-a-contradiction hole Task 3.3
    // closed. Its module header carries the render contract this component
    // must honour.
    const surface = selectConfirmSurface({
        anchor,
        events: draft.labour,
    });
    const disagreement = surface.kind === 'confirm-with-disagreement' ? surface.disagreement : null;
    const contradictions: DayContradiction[] = findDayContradictions(draft.labour)
        .filter((c) => rulings[c.name] == null);

    // The farm people who carry this exact name (rule 10: exact match only, never fuzzy).
    const sameNamed = (name: string): FieldOperator[] => (roster ?? []).filter((o) => o.isActive && o.displayName.trim() === name);
    // The one farm person each said name resolves to: the one HE picked for it (FIX-1 item 6), else exactly one match, else
    // nobody — never merged (rule 10).
    const personOf = (name: string): FieldOperator | undefined => {
        if (!roster) return undefined;
        const chosen = picked[name];
        if (chosen) return roster.find((o) => o.id === chosen && o.isActive);
        const matches = sameNamed(name);
        return matches.length === 1 ? matches[0] : undefined;
    };
    const stateOf = (name: string): NameState => {
        if (!roster) return 'unknown';
        if (personOf(name)) return 'onList';
        return sameNamed(name).length >= 2 ? 'shared' : 'notOnList';
    };
    const tappable = displayNames.filter((n) => personOf(n) !== undefined);
    // Nothing silent (FIX-1 item 6): how many said names "बरोबर" will write NO mark for. With no list (offline, no farm) that is
    // every name; while the list is still coming, nothing is claimed yet.
    const unmarkedCount = roster
        ? displayNames.filter((n) => personOf(n) === undefined).length
        : (rosterFailed || !farmId) ? displayNames.length : 0;

    const openChooser = (name: string, mode: 'list' | 'shared' | 'add') => {
        setAddFailed(false);
        if (mode === 'add') { setNewName(name); setNewFullName(''); }
        setChoosing({ name, mode });
    };
    const pickFor = (name: string, operatorId: string) => {
        setPicked((p) => ({ ...p, [name]: operatorId }));
        setChoosing(null);
    };
    // The existing add (createFieldOperator, as AttendanceRoster's "नाव जोडा"): makes the person, and the spoken name is his.
    const addFor = async (name: string) => {
        const displayName = newName.trim();
        if (!farmId || !roster || !displayName || adding) return;
        setAdding(true);
        setAddFailed(false);
        try {
            const created = await createFieldOperator(farmId, displayName, newFullName.trim() || undefined);
            setRoster((r) => [...(r ?? []), created]);
            pickFor(name, created.id);
        } catch {
            setAddFailed(true);
        } finally {
            setAdding(false);
        }
    };
    const throughLabel = (lineId: string): string | null => {
        const answer = through[lineId];
        if (!answer) return null;
        if (answer === NOBODY) return throughWords.nobody;
        if (answer === NOT_KNOWN) return throughWords.notKnown;
        return roster?.find((o) => o.id === answer)?.displayName ?? null;
    };
    const chooseThrough = (lineId: string, answer: string) => {
        setThrough((t) => ({ ...t, [lineId]: answer }));
        setThroughOpen(null);
    };
    /** The draft "बरोबर" saves: unchanged unless he chose a person for a line, which then rides that line only. */
    const withThrough = (d: AgriLogResponse): AgriLogResponse => {
        const people = Object.entries(through).filter(([, answer]) => answer !== NOBODY && answer !== NOT_KNOWN);
        if (!asksThrough || people.length === 0) return d;
        const byLine = new Map(people);
        return {
            ...d,
            labour: d.labour.map((e) => (byLine.has(e.id) ? { ...e, engagedThroughFieldOperatorId: byLine.get(e.id) } : e)),
        };
    };

    // The people "यादीतून निवडा" offers: the farm's list, without anyone already on this card (never one person twice);
    // "सारखं नाव — कोण?" offers only the people who carry that name, told apart (buildPickerRows, B2).
    const chooserRows = (name: string, mode: 'list' | 'shared') => {
        const taken = new Set(displayNames.filter((n) => n !== name).map((n) => personOf(n)?.id).filter((id): id is string => !!id));
        const pool = (roster ?? []).filter((o) => o.isActive && (mode === 'shared' ? o.displayName.trim() === name : !taken.has(o.id)));
        return buildPickerRows(pool);
    };

    const question = rung === 2 && knownCount != null ? COPY.rungWho(knownCount)
        : rung === 3 ? COPY.rungRemainder
        : rung === 4 ? COPY.rungConfirm
        : null;

    // pb-6: the page's bottom padding clears the bottom bar but not its raised
    // centre button (24px higher), which covered the lower edge of बरोबर at the
    // end of the scroll (APK 1.0.14 founder report). The extra 24px lifts the
    // buttons clear of it.
    return (
        <div className="flex flex-col gap-2.5 pb-6" style={{ fontFamily: "'Noto Sans Devanagari', sans-serif" }}>
            {/* ShramSafalला समजलं — what memory already holds + what was heard */}
            <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-[0_6px_20px_-10px_rgba(20,40,30,0.28)] backdrop-blur-md">
                <div className="text-[13px] font-extrabold text-slate-800">{COPY.understoodHeading}</div>
                {knownCount != null && (
                    <div className="mt-2 flex items-center gap-2">
                        <b className="text-[24px] font-black text-emerald-700 [font-variant-numeric:tabular-nums]" style={{ fontFamily: "'DM Sans', sans-serif" }}>{knownCount}</b>
                        <span className="text-[15px] font-bold text-slate-700">{COPY.people}</span>
                        {/* 3.4b review finding 9 (P7): the chip must attribute the
                            count to its ACTUAL source. knownCount is
                            spokenCount ?? anchorHeadcount — when it came from the
                            anchor (the log), सांगितलेलं would credit the
                            farmer with a statement he never made this session;
                            the anchor's figure carries the स्पष्ट माहिती chip
                            instead (both chips are the approved D9.5 harvest). */}
                        {/* D-46: a count the mic opened on before the owner confirmed it is
                            PROVISIONAL — "खात्री बाकी" in amber, never the accepted-fact chip. */}
                        {spokenCount == null && anchor.state === 'anchored' && anchor.provisional ? (
                            <span data-testid="attendance-count-provisional" className="ml-auto rounded-lg bg-amber-50 px-2 py-1 text-[11px] font-bold text-amber-800">
                                {COPY.provisionalChip}
                            </span>
                        ) : (
                            <span className="ml-auto rounded-lg bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700">
                                {spokenCount != null ? COPY.youSaidChip : COPY.explicitChip}
                            </span>
                        )}
                    </div>
                )}
                {displayNames.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5" data-testid="attendance-names">
                        {displayNames.map((name) => {
                            const mark = tapMarks[name] ?? 'Full';
                            const state = stateOf(name);
                            const tapSuffix = tapMarks[name] ? ` · ${tapWords[tapMarks[name]]}` : '';
                            if (editing && personOf(name)) {
                                return (
                                    <button key={name} type="button" data-testid={`attendance-tap-${name}`} data-mark={mark}
                                        onClick={() => setTapMarks((m) => ({ ...m, [name]: NEXT_MARK[m[name] ?? 'Full'] }))}
                                        className={`min-h-[44px] rounded-lg border-2 px-2.5 py-1 text-[14px] font-extrabold ${mark === 'Full' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : mark === 'Half' ? 'border-amber-400 bg-amber-50 text-amber-800' : 'border-slate-300 bg-slate-100 text-slate-500 line-through'}`}>
                                        {name} · {tapWords[mark]}
                                    </button>
                                );
                            }
                            // FIX-1 item 6 — each name's state, before बरोबर. No list (offline): the plain chip, no claim.
                            if (state === 'unknown') {
                                return <span key={name} data-testid={`attendance-name-${name}`} className="rounded-lg bg-slate-100 px-2.5 py-1 text-[13px] font-bold text-slate-800">{name}{tapSuffix}</span>;
                            }
                            if (state === 'onList') {
                                return (
                                    <span key={name} data-testid={`attendance-name-${name}`} className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[13px] font-bold text-emerald-800">
                                        <Check size={13} strokeWidth={3} aria-hidden="true" />{name} · {nameWords.onList}{tapSuffix}
                                    </span>
                                );
                            }
                            // FIX-1 round 1 (Bug 4): the name and its state keep their own full-width line; the taps sit in
                            // their own block below and wrap when they do not fit (at 320 px the name was squeezed beside them).
                            return (
                                <div key={name} data-testid={`attendance-name-${name}`} className="basis-full space-y-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[13px] font-bold text-amber-900">
                                    <span className="block w-full [overflow-wrap:anywhere]" data-testid={`attendance-name-label-${name}`}>{name}{state === 'notOnList' ? ` · ${nameWords.notOnList}` : ''}</span>
                                    <div className="flex flex-wrap gap-1.5" data-testid={`attendance-name-actions-${name}`}>
                                        {state === 'shared' ? (
                                            <button type="button" onClick={() => openChooser(name, 'shared')}
                                                className="min-h-[44px] rounded-lg bg-white px-2.5 text-[13.5px] font-extrabold text-amber-900 ring-1 ring-amber-300">{nameWords.sharedWho}</button>
                                        ) : (
                                            <>
                                                <button type="button" onClick={() => openChooser(name, 'list')}
                                                    className="min-h-[44px] rounded-lg bg-white px-2.5 text-[13.5px] font-extrabold text-amber-900 ring-1 ring-amber-300">{nameWords.pickFromList}</button>
                                                <button type="button" onClick={() => openChooser(name, 'add')}
                                                    className="min-h-[44px] rounded-lg bg-white px-2.5 text-[13.5px] font-extrabold text-amber-900 ring-1 ring-amber-300">{nameWords.addNew}</button>
                                            </>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
                {choosing && roster && (choosing.mode === 'add' ? (
                    <div className="mt-2 flex flex-col gap-2 rounded-xl border border-slate-100 bg-slate-50 p-2.5" data-testid="attendance-add-form">
                        <input type="text" value={newName} maxLength={200} onChange={(e) => setNewName(e.target.value)} disabled={adding}
                            aria-label={nameWords.namePlaceholder} placeholder={nameWords.namePlaceholder} data-testid="attendance-add-name"
                            className="min-h-[48px] w-full rounded-xl border border-slate-200 bg-white px-3 text-[16px] font-bold text-slate-800 focus:border-emerald-500 focus:outline-none" />
                        <input type="text" value={newFullName} maxLength={200} onChange={(e) => setNewFullName(e.target.value)} disabled={adding}
                            aria-label={nameWords.fullNamePlaceholder} placeholder={nameWords.fullNamePlaceholder} data-testid="attendance-add-full-name"
                            className="min-h-[48px] w-full rounded-xl border border-slate-200 bg-white px-3 text-[15px] font-semibold text-slate-700 focus:border-emerald-500 focus:outline-none" />
                        {addFailed && <p className="m-0 text-[13px] font-bold text-rose-700" data-testid="attendance-add-failed">{nameWords.addFailed}</p>}
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setChoosing(null)}
                                className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white text-[14px] font-bold text-slate-600">{nameWords.close}</button>
                            <button type="button" data-testid="attendance-add-submit" disabled={!newName.trim() || adding} onClick={() => void addFor(choosing.name)}
                                className="flex min-h-[44px] flex-[2] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 text-[15px] font-extrabold text-white disabled:opacity-50">
                                <Plus size={16} strokeWidth={2.6} aria-hidden="true" />{nameWords.add}
                            </button>
                        </div>
                    </div>
                ) : (
                    <div className="mt-2 flex flex-col gap-1.5 rounded-xl border border-slate-100 bg-slate-50 p-2.5" data-testid="attendance-pick-list">
                        {chooserRows(choosing.name, choosing.mode).map((row) => (
                            <button key={row.operator.id} type="button" data-testid={`attendance-pick-${row.operator.id}`} onClick={() => pickFor(choosing.name, row.operator.id)}
                                className="flex min-h-[48px] w-full flex-col items-start justify-center rounded-xl border border-slate-100 bg-white px-3 py-1.5 text-left">
                                <span className="flex flex-wrap items-center gap-2 text-[15px] font-bold text-slate-800">
                                    {row.operator.displayName}
                                    {row.tag && <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[13px] font-bold text-slate-500">#{row.tag}</span>}
                                    {row.ambiguous && !row.fullName && <NameOnlyBadge />}
                                </span>
                                {row.fullName && <span className="block text-[13px] text-slate-500">{row.fullName}</span>}
                                {row.ambiguous && <span className="block text-[13px] text-slate-500">{nameWords.sameNameNote}</span>}
                            </button>
                        ))}
                        <button type="button" onClick={() => setChoosing(null)}
                            className="min-h-[44px] rounded-xl border border-slate-200 bg-white text-[14px] font-bold text-slate-600">{nameWords.close}</button>
                    </div>
                ))}
                {editing && (
                    <div className="mt-2.5 space-y-2 border-t border-slate-100 pt-2.5" data-testid="attendance-edit">
                        <button type="button" onClick={onSpeakMore} data-testid="attendance-edit-speak"
                            className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-emerald-600 p-3 text-[15px] font-extrabold text-white active:scale-[0.98]">
                            <Mic size={18} /> {tapWords.speak}
                        </button>
                        <p className="m-0 text-[13px] font-bold text-slate-600" data-testid="attendance-edit-hint">{tappable.length > 0 ? tapWords.hint : (rosterFailed || !farmId) ? tapWords.offline : tapWords.none}</p>
                    </div>
                )}
                {/* Repair FIX-1 item 8 — "कोणामार्फत?" on each labour line of this NEW entry: the farm's people, or "कोणी नाही" /
                    "माहीत नाही". Optional, never blocks बरोबर (P9); never a count (P7). */}
                {asksThrough && draft.labour.length > 0 && (
                    <div className="mt-2 space-y-1.5 border-t border-slate-100 pt-2" data-testid="attendance-through">
                        {draft.labour.map((e) => {
                            const chosen = throughLabel(e.id);
                            const count = resolveLabourHeadcount(e);
                            const prefix = draft.labour.length > 1 && count != null ? `${throughWords.crew(count)} · ` : '';
                            const open = throughOpen === e.id;
                            return (
                                <div key={e.id}>
                                    <button type="button" data-testid={`attendance-through-${e.id}`} aria-expanded={open}
                                        onClick={() => setThroughOpen(open ? null : e.id)}
                                        className={`flex min-h-[44px] w-full items-center rounded-xl border px-3 text-left text-[14px] font-extrabold ${chosen ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-slate-200 bg-white text-slate-700'}`}>
                                        {prefix}{chosen ? throughWords.chosen(chosen) : throughWords.ask}
                                    </button>
                                    {open && (
                                        <div className="mt-1.5 flex flex-col gap-1.5 rounded-xl border border-slate-100 bg-slate-50 p-2" data-testid={`attendance-through-list-${e.id}`}>
                                            {buildPickerRows((roster ?? []).filter((o) => o.isActive)).map((row) => (
                                                <button key={row.operator.id} type="button" data-testid={`attendance-through-pick-${row.operator.id}`}
                                                    onClick={() => chooseThrough(e.id, row.operator.id)}
                                                    className="flex min-h-[44px] w-full flex-col items-start justify-center rounded-xl border border-slate-100 bg-white px-3 py-1 text-left">
                                                    <span className="flex flex-wrap items-center gap-2 text-[15px] font-bold text-slate-800">
                                                        {row.operator.displayName}
                                                        {row.tag && <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-[13px] font-bold text-slate-500">#{row.tag}</span>}
                                                    </span>
                                                    {row.fullName && <span className="block text-[13px] text-slate-500">{row.fullName}</span>}
                                                </button>
                                            ))}
                                            <div className="flex gap-1.5">
                                                <button type="button" onClick={() => chooseThrough(e.id, NOBODY)}
                                                    className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white text-[14px] font-bold text-slate-700">{throughWords.nobody}</button>
                                                <button type="button" onClick={() => chooseThrough(e.id, NOT_KNOWN)}
                                                    className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white text-[14px] font-bold text-slate-700">{throughWords.notKnown}</button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
                {/* D9.5 — sourceText first, then the reading taken. Settled by
                    बरोबर / बदल करा below; NEVER raised as a separate question.
                    "Shankarसोबत 8" stays ONE fact under Shankar's own line —
                    never folded into his cell, never 8 invented names. */}
                {draft.labour.filter((e) => e.sourceText).map((e) => (
                    <div key={e.id} className="mt-2 border-t border-slate-100 pt-2">
                        <span className="block text-[12.5px] text-slate-600">{COPY.youSaidChip}: “{e.sourceText}”</span>
                        {e.systemInterpretation && (
                            <span className="mt-0.5 block text-[12px] font-bold text-violet-700">{e.systemInterpretation}</span>
                        )}
                    </div>
                ))}
            </div>

            {/* Headcount disagreement — both statements visible, neither overwritten
                (rule 1). Rendered from the ruled gate's own preserved fields, never
                re-derived: spoken.count is null when only names were spoken (B001's
                0-with-names), and printing a fabricated number here would be the
                exact silent overwrite this card exists to prevent. */}
            {disagreement && <HeadcountDisagreementCard disagreement={disagreement} />}

            {/* State D — the one question, answered by the two facts themselves. */}
            {contradictions.map((c) => {
                const distinct = [...new Set(c.facts.map((f) => f.shift))];
                return (
                    <div key={c.name} className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-[0_6px_20px_-10px_rgba(20,40,30,0.28)] backdrop-blur-md">
                        <div className="text-[15px] font-extrabold text-emerald-700">{COPY.contradictionTitle}</div>
                        <p className="mt-1.5 text-[15px] font-bold leading-snug text-slate-800">
                            {COPY.contradictionBody(c.name, shiftWord(distinct[0]), shiftWord(distinct[1] ?? distinct[0]))}
                        </p>
                        <div className="mt-2.5 flex gap-2">
                            {distinct.map((s) => (
                                <button key={s} type="button"
                                    onClick={() => setRulings((r) => ({ ...r, [c.name]: s }))}
                                    className={`flex-1 rounded-[14px] py-3 text-[16px] font-extrabold ${s === 'full'
                                        ? 'bg-emerald-600 text-white'
                                        : 'border border-amber-200 bg-white text-amber-700'}`}>
                                    {shiftWord(s)}
                                </button>
                            ))}
                        </div>
                        <p className="mt-2 text-[12px] text-slate-500">{COPY.contradictionReassurance}</p>
                    </div>
                );
            })}

            {/* The rung's one question + the shared mic as the way to answer it. */}
            {question && (
                <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-[0_6px_20px_-10px_rgba(20,40,30,0.28)] backdrop-blur-md">
                    <p className="text-[19px] font-bold leading-snug text-stone-800">{question}</p>
                    {(rung === 2 || rung === 3) && (
                        <button type="button" onClick={onSpeakMore}
                            className="mt-3 flex w-full items-center justify-center gap-2 rounded-[14px] border-[1.5px] border-dashed border-emerald-200 bg-emerald-50 p-3 text-[14px] font-extrabold text-emerald-700 active:scale-[0.98]">
                            <Mic size={16} /> {COPY.speak}
                        </button>
                    )}
                </div>
            )}

            {/* FIX-1 item 6 — nothing silent: the names बरोबर will write no mark for, counted, right above it. It never blocks (P9). */}
            {unmarkedCount > 0 && (
                <p className="px-1 text-[13.5px] font-extrabold text-amber-800" data-testid="attendance-unmarked-line">{nameWords.unmarkedLine(unmarkedCount)}</p>
            )}
            {/* Pre-save honesty + the ONLY save. Disabled while a contradiction is unanswered. */}
            <p className="px-1 text-[12.5px] font-bold text-slate-500">{COPY.preSaveHonesty}</p>
            <div className="flex gap-2">
                <button type="button" disabled={contradictions.length > 0}
                    onClick={() => {
                        // Marks for uniquely-resolved names only (rule 10: duplicates resolve to
                        // NOBODY — never auto-merged), and for a name HE resolved on this card
                        // (FIX-1 item 6: picked from the list, or just added). Offline/unfetchable
                        // roster ⇒ no marks; the statement save below still records every spoken
                        // name on the engagement. `personOf` trims (B002) exactly as before.
                        if (farmId && roster) {
                            const markDate = workDate ?? getDateKey();
                            void Promise.all(workerNames.flatMap((name) => {
                                const person = personOf(name);
                                if (!person) return [];
                                const ruling = rulings[name];
                                const tapped = tapMarks[name];
                                // An unqualified "आले" writes dayMark:'Full' — the register's own
                                // approved vocabulary (हिरवा = आला = ✓ पूर्ण, state A frame 4 /
                                // D-H3); the voice pipeline cannot state Half today (C4), so
                                // nothing invented can leak. Lane OF: what he TAPPED on बदल करा
                                // is what he stated, and wins.
                                return [MarkAttendanceCommand.enqueue({
                                    attendanceMarkId: crypto.randomUUID(),
                                    farmId, fieldOperatorId: person.id, workDate: markDate,
                                    ...(tapped ? { dayMark: tapped }
                                        : ruling === 'half' ? { dayMark: 'Half' as const }
                                        : ruling === 'night' ? { nightMark: 'Worked' as const }
                                        : { dayMark: 'Full' as const }),
                                })];
                            })).catch((error: unknown) => {
                                // Named landing place: a mark that failed to queue is a mark
                                // NOT made — the statement below still carries the name, so
                                // the fact is recorded, unmarked, and Phase 4 renders it that
                                // way instead of this component pretending otherwise.
                                console.error(JSON.stringify({
                                    component: 'AttendanceResult',
                                    action: 'attendance_mark_enqueue_failed',
                                    reason: error instanceof Error ? error.message : String(error),
                                }));
                            });
                        }
                        // FIX-1 item 8: the draft as it was, plus the person he chose under "कोणामार्फत?" (nothing else changes).
                        onConfirm(withThrough(draft));
                    }}
                    className={`flex flex-[2] items-center justify-center gap-2 rounded-[14px] py-3.5 text-[16px] font-extrabold text-white transition-transform active:scale-[0.98] ${contradictions.length > 0 ? 'bg-slate-300' : 'bg-emerald-600'}`}>
                    <Check size={18} /> {COPY.confirmButton}
                </button>
                {!editing && (
                    <button type="button" onClick={() => setEditing(true)} data-testid="attendance-edit-open"
                        className="flex flex-1 items-center justify-center gap-2 rounded-[14px] border border-slate-200 bg-white py-3.5 text-[15px] font-extrabold text-slate-700 active:scale-[0.98]">
                        <Pencil size={16} /> {COPY.editButton}
                    </button>
                )}
            </div>
        </div>
    );
};

export default AttendanceResult;
