/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: owner-oversight-loop (Task 13)
 *
 * OversightNavCards — replaces `PageToggle`'s segmented Log/Reflect/Compare
 * pill (`shared/components/ui/PageToggle.tsx`, still present but no longer
 * wired into `AppHeader`) with three bigger, more legible cards, sitting in
 * their own row beneath `AppHeader`'s row 1 — see `CanonicalStrip.tsx`'s
 * header comment for the row diagram.
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R17 lane L2, "more room" option B, founder 17 Dec 2026) - the three big cards are now ONE slim
 * row of tabs: the picture (18 px) and the word side by side, the page you are on solid green, the others quiet grey on a soft grey track. 48 px to touch.
 * The header keeps this row at the top of the screen while the board and the red line scroll away (`AppHeader.tsx`). Same words, same icons, same
 * rules about which tabs show (`hiddenViews`, `plotsOnly`); the old big-card pill, underline and finger ripple are gone (a slim tab has no room for them).
 *
 * Founder-approved 2026-10-25 ("trial v3", the big cards - replaced by the slim row above). This row is the page switcher, the
 * hero of the header, so it must be impossible to misread:
 *   - the card you are on is SOLID green with white icon and words; the other
 *     two are white with grey icons (no guessing which page is open);
 *   - icons 26px in a pill, words 13.5px;
 *   - a tap answers at once: the card presses in, a ripple spreads from the
 *     finger, and the newly chosen card's icon pill pops.
 * The words: "आजची कामे" / "पूर्ण शेतीचा आढावा" (it used to be "माझं शेत") /
 * "तुलना". Icons are `lucide-react`: `ClipboardCheck`, `Map` (the whole farm),
 * `Scale`. The longer middle label may take two lines; every card keeps the
 * same height.
 *
 * Same route list `AppHeader.tsx` previously gated `PageToggle` on
 * (`PAGE_TOGGLE_ROUTES`) — this component itself is route-agnostic (props
 * only); the caller decides when to render it.
 */
import React from 'react';
import { ClipboardCheck, Map as MapIcon, Scale } from 'lucide-react';
import type { PageView } from '../../../types';
import type { Language } from '../../../i18n/language';
import { resolveOversightString, type OversightTranslations } from '../../../i18n/oversightTranslations';
import { hapticFeedback } from '../../../shared/utils/haptics';
import { plotScopeCopy } from '../../profile/team/plotScopeCopy';

// Same font-selection convention every other oversight component uses
// (root CLAUDE.md Font Rules) — picks which of the two locked fonts a
// resolved string needs, never what text renders.
const DEVANAGARI_PATTERN = /[ऀ-ॿ]/;
const MARATHI_BODY_FONT = { fontFamily: "'Noto Sans Devanagari', sans-serif" } as const;
const ENGLISH_FONT = { fontFamily: "'DM Sans', sans-serif" } as const;

function fontStyleFor(text: string): React.CSSProperties {
    return DEVANAGARI_PATTERN.test(text) ? MARATHI_BODY_FONT : ENGLISH_FONT;
}

const NAV_ITEMS: ReadonlyArray<{
    key: PageView;
    icon: typeof ClipboardCheck;
    labelKey: keyof OversightTranslations;
}> = [
    { key: 'log', icon: ClipboardCheck, labelKey: 'navToday' },
    { key: 'reflect', icon: MapIcon, labelKey: 'navMyFarm' },
    { key: 'compare', icon: Scale, labelKey: 'navCompare' },
];

export interface OversightNavCardsProps {
    /** Drives every label via `resolveOversightString`. */
    language: Language;
    /** The currently active sub-view - decides which tab is solid green. */
    view: PageView;
    /** Fired with the tapped tab's `PageView`. */
    onChange: (view: PageView) => void;
    disabled?: boolean;
    /** Pages this person may not open (founder 2026-10-25: a worker gets no तुलना). The rest share the row. Default: none hidden. */
    hiddenViews?: readonly PageView[];
    /**
     * spec: plr-d10 lane MU-4 - this person covers CHOSEN plots on the open farm: the overview shows only his plots, so
     * its tab must not say "पूर्ण शेती" to him (`plotScopeCopy.overviewTitle`, PROPOSED).
     */
    plotsOnly?: boolean;
}

const GRID_COLS: Record<number, string> = { 1: 'grid-cols-1', 2: 'grid-cols-2', 3: 'grid-cols-3' };

const OversightNavCards: React.FC<OversightNavCardsProps> = ({ language, view, onChange, disabled, hiddenViews, plotsOnly }) => {
    const items = hiddenViews?.length ? NAV_ITEMS.filter(i => !hiddenViews.includes(i.key)) : NAV_ITEMS;
    return (
        <div className={`grid w-full ${GRID_COLS[items.length]} gap-1 rounded-[15px] bg-[#f1f0ec] p-0.5`} data-testid="oversight-nav-cards">
            {items.map((item) => {
                const isActive = view === item.key;
                const label = plotsOnly && item.key === 'reflect'
                    ? plotScopeCopy(language).overviewTitle
                    : resolveOversightString(language, item.labelKey);
                const Icon = item.icon;

                return (
                    <button
                        key={item.key}
                        type="button"
                        data-testid={`oversight-nav-card-${item.key}`}
                        aria-current={isActive ? 'true' : undefined}
                        disabled={disabled}
                        onClick={() => {
                            hapticFeedback.medium();
                            onChange(item.key);
                        }}
                        className={`flex min-h-[48px] min-w-0 flex-row items-center justify-center gap-1.5 rounded-xl px-2 transition-[transform,background-color,box-shadow] duration-200 active:scale-[0.97] ${
                            isActive
                                ? 'bg-gradient-to-b from-emerald-600 to-emerald-700 text-white shadow-[0_4px_10px_-6px_rgba(4,120,87,0.7)]'
                                : 'bg-transparent text-stone-700 hover:bg-stone-50'
                        }`}
                    >
                        <Icon size={18} strokeWidth={isActive ? 2.4 : 2.2} aria-hidden="true" data-nav-icon={item.key} className="shrink-0" />
                        <span
                            className={`line-clamp-2 min-w-0 text-left text-[13px] leading-[1.15] ${isActive ? 'font-extrabold text-white' : 'font-bold text-stone-700'}`}
                            style={fontStyleFor(label)}
                        >
                            {label}
                        </span>
                    </button>
                );
            })}
        </div>
    );
};

export default OversightNavCards;
