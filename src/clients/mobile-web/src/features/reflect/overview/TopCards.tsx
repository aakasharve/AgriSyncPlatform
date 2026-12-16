/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, picture r16-top, founder 16 Dec 2026) - the two cards at the top of
 * "पूर्ण शेतीचा आढावा", side by side:
 *   - left, green: "आज बोलून सांगितलेली कामे" / "आणि त्यांचा आढावा", the count of the day's voice notes; it opens "आजचा आढावा"
 *     (`DayFeedSheet`) exactly as the full-width button did (it follows the chosen day, so another day keeps its own titles);
 *   - right, amber: "करायची कामे" / "नियोजित कामे व आठवणी", a red "N बाकी" badge (the to-do list's own open count, `TodoCount`'s rule);
 *     it opens the to-do list in a sheet. The list left the page's sections for this card.
 * Words only and a count the page already holds; nothing is worked out here (P4). Every Marathi string is PROPOSED (the founder's picture).
 */
import React from 'react';
import { ChevronRight, ListChecks } from 'lucide-react';
import { Mic } from '../../../shared/components/ui/MicIcon';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import type { TodoList } from './todoModel';
import { Tap } from './ui';

const SANS = "'Noto Sans Devanagari', sans-serif";
const NUM = "'DM Sans', sans-serif";

/** PROPOSED (Marathi) / PROPOSED (English) */
export const TOP_CARD_WORDS = {
    mr: { todoTitle: 'करायची कामे', todoSubtitle: 'नियोजित कामे व आठवणी', left: (n: number) => `${digitsFor(n, 'mr')} बाकी`, allDone: 'सगळं झालं' },
    en: { todoTitle: 'Things to do', todoSubtitle: 'Planned work and reminders', left: (n: number) => `${n} left`, allDone: 'All done' },
} as const;

const Tile: React.FC<{
    tone: 'green' | 'amber'; testId: string; icon: React.ReactNode; title: string; subtitle: string; onClick: () => void; badge?: React.ReactNode;
}> = ({ tone, testId, icon, title, subtitle, onClick, badge }) => (
    <Tap onClick={onClick} data-testid={testId}
        className={`relative flex min-h-[132px] min-w-0 flex-col items-start gap-1.5 rounded-2xl border-2 px-3 pb-3 pt-3 text-left shadow-sm ${tone === 'green' ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white ${tone === 'green' ? 'bg-emerald-700' : 'bg-amber-600'}`}>{icon}</span>
        <span className={`block text-[16.5px] font-extrabold leading-tight ${tone === 'green' ? 'text-emerald-950' : 'text-amber-950'}`}>{title}</span>
        <span className="block text-[13px] font-semibold leading-snug text-stone-700">{subtitle}</span>
        {badge && <span className="absolute right-2.5 top-2.5">{badge}</span>}
        <ChevronRight size={20} className={`absolute bottom-2.5 right-2.5 ${tone === 'green' ? 'text-emerald-800' : 'text-amber-800'}`} aria-hidden="true" />
    </Tap>
);

export const TopCards: React.FC<{
    /** The day's voice notes (the page's own count). */
    voiceCount: number;
    voiceTitle: string;
    voiceSubtitle: string;
    onOpenVoice: () => void;
    todoList: TodoList;
    onOpenTodo: () => void;
}> = ({ voiceCount, voiceTitle, voiceSubtitle, onOpenVoice, todoList, onOpenTodo }) => {
    const language = useOptionalLanguage()?.language;
    const w = TOP_CARD_WORDS[language === 'en' ? 'en' : 'mr'];
    const voiceBadge = voiceCount > 0
        ? <span className="rounded-full bg-emerald-700 px-2.5 py-0.5 text-[15px] font-extrabold text-white" style={{ fontFamily: language === 'en' ? NUM : SANS }} data-testid="activity-feed-count">{digitsFor(voiceCount, language)}</span>
        : null;
    const todoBadge = todoList.total === 0 ? null : todoList.openCount > 0
        ? <span className="rounded-full bg-rose-600 px-2.5 py-0.5 text-[13px] font-extrabold text-white" style={{ fontFamily: SANS }} data-testid="todo-card-count">{w.left(todoList.openCount)}</span>
        : <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[13px] font-extrabold text-emerald-800" style={{ fontFamily: SANS }} data-testid="todo-card-count">{w.allDone}</span>;
    return (
        <div className="grid grid-cols-2 gap-2.5" style={{ fontFamily: SANS }} data-testid="top-cards">
            <Tile tone="green" testId="activity-feed-button" icon={<Mic size={24} />} title={voiceTitle} subtitle={voiceSubtitle} onClick={onOpenVoice} badge={voiceBadge} />
            <Tile tone="amber" testId="todo-card-button" icon={<ListChecks size={24} aria-hidden="true" />} title={w.todoTitle} subtitle={w.todoSubtitle} onClick={onOpenTodo} badge={todoBadge} />
        </div>
    );
};
