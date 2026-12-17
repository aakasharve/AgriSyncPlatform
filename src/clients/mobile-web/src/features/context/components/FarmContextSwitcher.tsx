/**
 * FarmContextSwitcher — the "which farm am I working on" pill + bottom sheet.
 *
 * Placement: top-left of AppHeader (replaces static title).
 *
 * Renders three distinct states:
 *   1. Zero farms   → "+ शेती तयार करा / Create farm" dashed-border CTA.
 *                     Tap opens FirstFarmWizard via onCreateFarm.
 *   2. One farm     → pill with farm name + role chip, no chevron (no
 *                     alternatives).
 *   3. Two+ farms   → pill with chevron. Tap opens bottom sheet listing
 *                     all farms with role chips + last-active. Currently
 *                     selected row has emerald border. Footer has two
 *                     CTAs: Create farm / Join via QR.
 *
 * Data source: the caller passes the farms array, current index, and the
 * three action callbacks. This component doesn't fetch — keeps it
 * trivially testable and reusable on ProfilePage + AppHeader.
 *
 * R17 lane L1 (the founder's farm switch "E", 17 Dec 2026): the sheet the
 * header and the setup hub open (`FarmSwitcherSheet`, below) is now a full
 * screen of his farms grouped by his role there. See its own comment.
 */

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronRight, Sprout, Plus, QrCode, X } from 'lucide-react';
import type { MyFarmDto } from '../../onboarding/qr/inviteApi';
import { JOIN_DOOR_LABEL } from '../../onboarding/qr/farmCodeEntry';
import { getRoleLabel } from '../../../shared/roles/roleLabels';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import { relationshipCopy, toRelationshipLanguage } from '../../relationships/relationshipCopy';
import { plainRoleWord, type SwitcherRow } from '../../relationships/relationshipModel';
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';
import { farmColoursFor, type FarmColour } from './farmColour';
import { farmInitial, groupRowsByRole } from './farmSwitchModel';
import { noteSwitchMoment } from './farmSwitchMoment';
import './farmSwitch.css';

interface FarmContextSwitcherProps {
    farms: MyFarmDto[];
    currentFarmId: string | null;
    onSwitch: (farmId: string) => void;
    onCreateFarm: () => void;
    onJoinViaQr: () => void;
    /** Compact variant used in the top app bar */
    compact?: boolean;
}

const roleLabel = (role: string) => {
    switch (role) {
        case 'PrimaryOwner':
        case 'SecondaryOwner':
        case 'Mukadam':
        case 'Worker': {
            const l = getRoleLabel(role);
            return `${l.mr} / ${l.en}`;
        }
        default: return role;
    }
};

const FarmContextSwitcher: React.FC<FarmContextSwitcherProps> = ({
    farms,
    currentFarmId,
    onSwitch,
    onCreateFarm,
    onJoinViaQr,
    compact = false,
}) => {
    const [isOpen, setIsOpen] = useState(false);
    useBackDismiss(isOpen, () => setIsOpen(false));

    // State 1: no farms yet.
    if (farms.length === 0) {
        return (
            <button
                type="button"
                onClick={onCreateFarm}
                className={`group inline-flex items-center gap-1.5 rounded-full border-2 border-dashed border-emerald-300 bg-emerald-50/60 px-3 py-1.5 text-xs font-bold text-emerald-800 transition-colors hover:border-emerald-400 hover:bg-emerald-50 ${compact ? '' : 'sm:px-4 sm:py-2 sm:text-sm'}`}
            >
                <Plus size={14} className="shrink-0" />
                <span className="truncate">शेती तयार करा · Create farm</span>
            </button>
        );
    }

    const current = farms.find(f => f.farmId === currentFarmId) ?? farms[0];

    // State 2: one farm — render the pill but disable the dropdown.
    const isSingleFarm = farms.length === 1;

    return (
        <>
            <button
                type="button"
                onClick={() => !isSingleFarm && setIsOpen(true)}
                aria-label={`Current farm: ${current.name}`}
                className={`group inline-flex max-w-full items-center gap-2 rounded-full border border-stone-200 bg-white/80 px-3 py-1.5 text-left shadow-sm backdrop-blur-sm transition-colors hover:border-stone-300 ${compact ? '' : 'sm:px-3.5'} ${isSingleFarm ? 'cursor-default' : 'cursor-pointer'}`}
            >
                <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                    <Sprout size={13} strokeWidth={2.25} />
                </div>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-bold leading-tight text-stone-800">
                        {current.name}
                    </div>
                    <div className={`truncate text-[10px] font-semibold leading-tight ${compact ? 'hidden sm:block' : ''} text-stone-500`}>
                        {roleLabel(current.role)}
                    </div>
                </div>
                {!isSingleFarm && (
                    <ChevronDown size={14} className="shrink-0 text-stone-400 transition-transform group-hover:text-stone-600" />
                )}
            </button>

            {isOpen && !isSingleFarm && (
                <FarmSwitcherSheet
                    farms={farms}
                    currentFarmId={current.farmId}
                    onClose={() => setIsOpen(false)}
                    onSwitch={(farmId) => {
                        onSwitch(farmId);
                        setIsOpen(false);
                    }}
                    onCreateFarm={() => {
                        setIsOpen(false);
                        onCreateFarm();
                    }}
                    onJoinViaQr={() => {
                        setIsOpen(false);
                        onJoinViaQr();
                    }}
                />
            )}
        </>
    );
};

export interface FarmSwitcherSheetProps {
    farms: MyFarmDto[];
    currentFarmId: string;
    onClose: () => void;
    onSwitch: (farmId: string) => void;
    onCreateFarm: () => void;
    onJoinViaQr: () => void;
    /**
     * spec: plr-d10 lane MU-1 (MU design §6) - the ONE relationship read model (`/me/context`), as the rows to draw: one per
     * ACTIVE relationship with its farm name, relationship word, scope summary, an expiry only when near, and which is open
     * now. Absent (the context has not answered yet) = the plain farm list, as before. A waiting invitation or request is
     * never a row here (visible is not operational): it is a card in "माझी शेती व जबाबदाऱ्या".
     */
    rows?: SwitcherRow[];
    /** MU-1 - the person owns no farm of his own: the sheet asks "तुमचं स्वतःचं शेत आहे का?" (a worker's line). */
    ownsNoFarm?: boolean;
    /**
     * R14 B8 (founder round 1, answer 10 = A) - the person already owns a farm (`ownsAFarm`): no "शेती तयार करा" button, and the
     * join button spans the row. Absent = both buttons, as before.
     */
    hideCreateFarm?: boolean;
    /** MU-1 - the person's language ("mr" / "en"); every other value reads Marathi. Passed in, so the sheet needs no language provider. */
    language?: string | null;
    /**
     * V3-D (repair R3) - each farm's colour, from the caller that also colours the header, so the two always agree. Absent = worked
     * out here from the farms the sheet lists (`farmColour.ts`).
     */
    colourOf?: (farmId: string) => FarmColour;
}

/** R17 E: the ring a keyboard user sees on ✕, every farm and the doors (the prototype's 3 px blue). */
const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-blue-600 focus-visible:ring-offset-2';
const DEVANAGARI = /[ऀ-ॿ]/;
/** A farm's name is a heading: Noto Serif Devanagari for Marathi, DM Sans otherwise (the project font rule). */
const nameFont = (name: string): React.CSSProperties => (
    DEVANAGARI.test(name) ? { fontFamily: "'Noto Serif Devanagari', serif" } : { fontFamily: "'DM Sans', sans-serif" }
);
/** The letter in a farm's round mark: the sans face, as the prototype draws it. */
const markFont = (name: string): React.CSSProperties => (
    DEVANAGARI.test(name) ? { fontFamily: "'Noto Sans Devanagari', sans-serif" } : { fontFamily: "'DM Sans', sans-serif" }
);

/**
 * Exported (spec: owner-oversight-loop, §2.1/task-6 brief) so `AppHeader` - and the setup hub's "तुमच्या शेती" - open the SAME screen,
 * with the open/close state lifted to them. `FarmContextSwitcher` above (the pill + its own internal `isOpen` state) is untouched.
 *
 * spec: plr-d10 lane MU-1 - one language at a time, the whole row is the button, and the rows come from the relationship read model.
 *
 * R17 lane L1 - the founder's farm switch "E" (17 Dec 2026; spec r14-test-build-review-repair-plan-2026-12-14). Only the look and the
 * grouping changed; the rows, the colours, the buttons and what a tap does are as before.
 *  - A FULL screen (white, a title bar with "तुमच्या शेती" and a round ✕), sliding up (no motion under "reduce motion").
 *  - The farms stand in groups by his role there: "मालक म्हणून", then सहमालक, कुटुंब, मुकादम, कामगार (`groupRowsByRole`), only groups
 *    that have a farm. So the open farm is no longer moved to the top; it is marked where it stands.
 *  - Each farm: a round mark in its colour with its first letter, its name, his role and plots (and the near end, as before); the open
 *    one is tinted and edged in its colour with "सध्या इथे"; the others a ›.
 *    (The prototype's third line, what that role may do, is NOT drawn: the rows carry no such fact, and the picture's lines were samples.)
 *  - The join door stays at the end; "शेती तयार करा" stays hidden for someone who owns a farm (R14 B8), exactly as before.
 *  - Keyboard: the focus starts on ✕; ✕, every farm and the doors are buttons in order, with a ring; Tab stays inside; Escape closes;
 *    closing gives the focus back to what opened it.
 *  - A tap on a DIFFERENT farm first leaves a note for the seal (which role, and whether it changed: `farmSwitchMoment.ts`).
 */
export const FarmSwitcherSheet: React.FC<FarmSwitcherSheetProps> = ({
    farms,
    currentFarmId,
    onClose,
    onSwitch,
    onCreateFarm,
    onJoinViaQr,
    rows,
    ownsNoFarm = false,
    hideCreateFarm = false,
    language: languageProp = null,
    colourOf: colourOfProp,
}) => {
    const language = toRelationshipLanguage(languageProp);
    const copy = relationshipCopy(language);
    const screenRef = useRef<HTMLDivElement>(null);
    const closeRef = useRef<HTMLButtonElement>(null);

    useEffect(() => {
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            }
        };
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [onClose]);

    // The focus starts on ✕ and goes back to what opened the screen (the board or the role line) when it closes.
    useEffect(() => {
        const opener = typeof document !== 'undefined' ? document.activeElement as HTMLElement | null : null;
        closeRef.current?.focus({ preventScroll: true });
        return () => {
            if (opener && opener !== document.body && opener.isConnected) opener.focus({ preventScroll: true });
        };
    }, []);

    if (typeof document === 'undefined') {
        return null;
    }

    // The rows: the relationship model when /me/context answered, else the plain farm list (name + the role word of /farms/mine).
    const listed: SwitcherRow[] = rows && rows.length > 0
        ? rows
        : farms.map(farm => ({
            farmId: farm.farmId,
            name: farm.name,
            word: plainRoleWord(farm.role, language),
            plots: '',
            until: null,
            current: farm.farmId === currentFarmId,
        }));
    const isCurrentRow = (row: SwitcherRow) => row.farmId === currentFarmId || row.current;
    const colourOf = colourOfProp ?? farmColoursFor([...farms.map(f => f.farmId), ...listed.map(r => r.farmId)]);
    const groups = groupRowsByRole(listed, language);
    const openRow = listed.find(r => r.farmId === currentFarmId) ?? listed.find(r => r.current) ?? null;
    const digits = (text: string) => (language === 'en' ? text : toDevanagariDigits(text));

    const choose = (row: SwitcherRow) => {
        if (!isCurrentRow(row)) {
            noteSwitchMoment({
                farmId: row.farmId,
                name: row.name,
                role: row.word || null,
                roleChanged: !openRow || openRow.word !== row.word,
            });
        }
        onSwitch(row.farmId);
    };

    // Tab stays inside the screen: past the last button back to ✕, and Shift+Tab from ✕ to the last button.
    const keepFocusInside = (event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'Tab' || !screenRef.current) return;
        const buttons = Array.from(screenRef.current.querySelectorAll<HTMLElement>('button:not([disabled])'));
        if (buttons.length === 0) return;
        const first = buttons[0]!;
        const last = buttons[buttons.length - 1]!;
        if (event.shiftKey && document.activeElement === first) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    };

    return createPortal(
        <div
            ref={screenRef}
            data-testid="farm-switcher-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="farm-switcher-title"
            onKeyDown={keepFocusInside}
            className="farm-switch-screen fixed inset-0 z-[100] flex flex-col bg-white pt-safe-area pb-safe-area"
        >
            <div className="mx-auto flex min-h-0 w-full max-w-[480px] flex-1 flex-col">
                <div className="flex h-[72px] shrink-0 items-center justify-between gap-3 border-b border-[#EEECE8] pl-[18px] pr-3">
                    <h2
                        id="farm-switcher-title"
                        data-testid="farm-switcher-title"
                        className="min-w-0 text-[22px] font-extrabold leading-[1.2] text-stone-900"
                        style={language === 'en' ? { fontFamily: "'DM Sans', sans-serif" } : { fontFamily: "'Noto Serif Devanagari', serif" }}
                    >
                        {copy.switcher.title}
                    </h2>
                    <button
                        ref={closeRef}
                        type="button"
                        onClick={onClose}
                        data-testid="farm-switcher-close"
                        aria-label={copy.switcher.close}
                        className={`grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[#F0EEEA] text-stone-700 ${FOCUS_RING}`}
                    >
                        <X size={22} strokeWidth={2.6} aria-hidden="true" />
                    </button>
                </div>

                <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2 pt-1">
                    {groups.map(group => (
                        <section key={group.word} data-testid="farm-switcher-group" data-role-word={group.word}>
                            <h3 data-testid="farm-switcher-group-heading" className="mx-1 mb-2 mt-[18px] text-[15px] font-extrabold leading-[1.3] text-stone-700">
                                {group.heading}
                            </h3>
                            <div className="space-y-1">
                                {group.rows.map(row => {
                                    const isCurrent = isCurrentRow(row);
                                    const colour = colourOf(row.farmId);
                                    return (
                                        <button
                                            key={row.farmId}
                                            type="button"
                                            data-testid={`farm-switcher-row-${row.farmId}`}
                                            data-farm-colour={colour.name}
                                            aria-current={isCurrent ? 'true' : undefined}
                                            onClick={() => choose(row)}
                                            className={`flex min-h-[76px] w-full items-center gap-3 rounded-2xl border-[1.5px] px-3 py-2.5 text-left transition-colors ${FOCUS_RING}`}
                                            style={{ background: isCurrent ? colour.tint : '#FFFFFF', borderColor: isCurrent ? colour.ink : 'transparent' }}
                                        >
                                            <span
                                                aria-hidden="true"
                                                data-testid="farm-switcher-row-mark"
                                                className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-[19px] font-extrabold leading-none"
                                                style={{ background: colour.tint, color: colour.ink, boxShadow: `inset 0 0 0 2px ${colour.ink}`, ...markFont(row.name) }}
                                            >
                                                {farmInitial(row.name)}
                                            </span>
                                            <span className="min-w-0 flex-1">
                                                <span
                                                    className="block text-[17px] font-extrabold leading-[1.25] text-stone-900 [overflow-wrap:anywhere]"
                                                    data-testid="farm-switcher-row-name"
                                                    style={nameFont(row.name)}
                                                >
                                                    {row.name}
                                                </span>
                                                <span className="mt-0.5 block text-[12.5px] font-semibold leading-[1.35]" style={{ color: '#57534E' }}>
                                                    <span className="font-extrabold" data-testid="farm-switcher-row-word">{row.word}</span>
                                                    {row.plots && (
                                                        <> · <span data-testid="farm-switcher-row-plots">{digits(row.plots)}</span></>
                                                    )}
                                                    {row.until && (
                                                        <> · <span className="font-extrabold text-amber-800" data-testid="farm-switcher-row-until">{row.until}</span></>
                                                    )}
                                                </span>
                                            </span>
                                            {isCurrent ? (
                                                <span
                                                    className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[12px] font-extrabold"
                                                    style={{ background: colour.ink, color: '#FFFFFF' }}
                                                    data-testid="farm-switcher-row-current"
                                                >
                                                    {copy.switcher.current}
                                                </span>
                                            ) : (
                                                <ChevronRight size={20} strokeWidth={2.4} className="shrink-0 text-stone-400" aria-hidden="true" />
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    ))}

                    {ownsNoFarm && (
                        <button
                            type="button"
                            onClick={onCreateFarm}
                            data-testid="farm-switcher-own-farm"
                            className={`mt-4 w-full rounded-2xl bg-amber-50 px-3 py-3 text-center text-[14px] font-extrabold text-amber-900 ring-1 ring-amber-200 ${FOCUS_RING}`}
                        >
                            {copy.switcher.workerOwnFarm}
                        </button>
                    )}
                </div>

                {/* The doors stay at the end, under the list: join by code or QR (and create, only for someone with no farm of his own). */}
                <div className={`grid shrink-0 gap-2 px-3.5 pb-[18px] pt-3 ${hideCreateFarm ? 'grid-cols-1' : 'grid-cols-2'}`} data-testid="farm-switcher-actions">
                    {!hideCreateFarm && (
                        <button
                            type="button"
                            onClick={onCreateFarm}
                            data-testid="farm-switcher-create"
                            className={`flex min-h-[52px] items-center justify-center gap-1.5 rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-3 text-[15px] font-extrabold text-emerald-800 ${FOCUS_RING}`}
                        >
                            <Plus size={18} strokeWidth={2.2} aria-hidden="true" />
                            {copy.switcher.createFarm}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={onJoinViaQr}
                        data-testid="farm-switcher-join"
                        className={`flex min-h-[52px] items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-stone-400 bg-white px-3 py-3 text-[15px] font-extrabold text-stone-700 ${FOCUS_RING}`}
                    >
                        <QrCode size={18} strokeWidth={2.2} className="shrink-0" aria-hidden="true" />
                        {/* spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — the join door takes the typed farm code too. */}
                        {language === 'en' ? 'Join with a code or QR' : JOIN_DOOR_LABEL}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default FarmContextSwitcher;
