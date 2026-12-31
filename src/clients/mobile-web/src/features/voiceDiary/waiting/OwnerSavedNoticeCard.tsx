/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W3.4, founder D-240 = B; approved R18 picture group 2, owner card) — on home under the tabs, for a
 * person the approval list says may confirm on this farm: "<name>ची नोंद जतन झाली", when he spoke (only from `savedByItself`, P4)
 * and where, and "बघा आणि मंजूर करा", which opens the one review sheet on that record. The button and × mark it seen: once per record.
 * A name comes from the farm's people by the record's maker; with none, no name is said and none is guessed.
 */
import React from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import type { CropProfile, DailyLog, FarmOperator } from '../../../types';
import { Tap } from '../../../shared/components/ui/placeUi';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { placeLabelOf } from '../../../core/navigation/placeLabel';
import { resultStr } from '../../logs/components/voiceResult/resultStrings';
import { savedByItselfOf } from '../../../domain/logs/savedByItself';
import { useApprovalQueue } from '../../approval/useApprovalQueue';
import { openApprovalReview } from '../../approval/openApprovalReview';
import { spokenTime, toldWhen } from './AutoSaveNoticeCard';
import { markOwnerSeen, useOwnerSavedNotices } from './ownerSavedNotices';

const SANS = "'Noto Sans Devanagari', sans-serif";
const FARM_GLOBAL = 'FARM_GLOBAL';

interface OwnerWords {
    title: (name: string) => string;
    body: (name: string, time: string, place: string) => string;
    look: string;
    close: string;
}

const mr: OwnerWords = {
    title: name => (name ? `${name}ची नोंद जतन झाली` : 'नोंद जतन झाली'), // drawing (group 2, owner)
    body: (name, time, place) => `${name ? `${name}ने ` : ''}${time ? `${time} ला ` : ''}सांगितलेली नोंद समजली आणि जतन झाली${place ? ` — ${place}` : ''}. एकदा बघा आणि मंजूर करा.`, // drawing
    look: 'बघा आणि मंजूर करा', // drawing
    close: 'बंद करा',
};

const en: OwnerWords = {
    title: name => (name ? `${name}'s note was saved` : 'A note was saved'),
    body: (name, time, place) => `The note ${name || 'someone'} said${time ? ` at ${time}` : ''} was understood and saved${place ? ` — ${place}` : ''}. Look at it once and approve it.`,
    look: 'Look and approve',
    close: 'Close',
};

export const ownerSavedWords = (language: string | null | undefined): OwnerWords => (language === 'en' ? en : mr);

/** The record's own place: the whole farm, or its crop and plots by the farm's names. '' when it is no longer known. */
function placeOf(log: DailyLog, crops: CropProfile[], language: string | null | undefined): string {
    const sel = log.context?.selection?.[0];
    if (!sel) return '';
    const wholeFarm = resultStr(language).wholeFarm;
    if (sel.cropId === FARM_GLOBAL) return wholeFarm;
    return placeLabelOf({ selectedCropIds: [sel.cropId], selectedPlotIds: sel.selectedPlotIds ?? [], mode: 'single', applyPolicy: 'broadcast' }, crops, language, wholeFarm) ?? '';
}

export interface OwnerSavedNoticeCardProps {
    log: DailyLog;
    name: string;
    crops: CropProfile[];
    language: string | null | undefined;
    onLook: (log: DailyLog) => void;
    onClose: (log: DailyLog) => void;
    nowMs?: number;
}

export const OwnerSavedNoticeCard: React.FC<OwnerSavedNoticeCardProps> = ({ log, name, crops, language, onLook, onClose, nowMs = Date.now() }) => {
    const w = ownerSavedWords(language);
    const spokenAt = savedByItselfOf(log.savedByItself)?.spokenAtUtc ?? '';
    const time = spokenAt ? spokenTime(spokenAt, language) : '';
    const told = log.meta?.createdAtISO ? toldWhen(log.meta.createdAtISO, language, nowMs) : '';
    return (
        <section className="mt-2.5 rounded-[20px] border-2 border-emerald-300 bg-emerald-50 p-3" data-testid="owner-saved-notice" data-log={log.id} style={{ fontFamily: SANS }}>
            <div className="flex items-start gap-2.5">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-600 text-white" aria-hidden="true"><Check size={24} strokeWidth={3} /></span>
                <span className="min-w-0 flex-1">
                    <b className="block text-[16px] font-extrabold leading-[1.3] text-stone-900" data-testid="owner-saved-notice-title">{w.title(name)}</b>
                    {told && <small className="mt-px block text-[12.5px] font-bold text-stone-600">{told}</small>}
                </span>
                <button type="button" onClick={() => onClose(log)} aria-label={w.close} data-testid="owner-saved-notice-close" className="-m-1 grid h-11 w-11 shrink-0 place-items-center text-stone-500">
                    <X size={18} strokeWidth={2.5} aria-hidden="true" />
                </button>
            </div>
            <p className="m-0 mt-2 text-[14.5px] font-semibold leading-normal text-stone-800" data-testid="owner-saved-notice-body">{w.body(name, time, placeOf(log, crops, language))}</p>
            <Tap onClick={() => onLook(log)} data-testid="owner-saved-notice-look"
                className="mt-2.5 flex min-h-[52px] w-full items-center justify-center gap-2 rounded-full bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500 px-[18px] text-center text-[16px] font-extrabold leading-tight text-white">
                {w.look}<ChevronRight size={18} aria-hidden="true" />
            </Tap>
        </section>
    );
};

export interface OwnerSavedNoticesProps {
    history: DailyLog[];
    meUserId: string | null;
    farmId: string | null;
    people: readonly FarmOperator[];
    crops: CropProfile[];
}

/** Home's owner notices: only for a person the approval list says may confirm on this farm (the server's answer). */
export const OwnerSavedNotices: React.FC<OwnerSavedNoticesProps> = ({ history, meUserId, farmId, people, crops }) => {
    const language = useOptionalLanguage()?.language;
    const { mayConfirm } = useApprovalQueue(farmId);
    const logs = useOwnerSavedNotices(history, meUserId, farmId);
    if (!mayConfirm || !farmId || logs.length === 0) return null;
    const nameOf = (id: string | undefined) => (id ? people.find(p => p.id === id)?.name?.trim() ?? '' : '');
    return (
        <div data-testid="owner-saved-notices">
            {logs.map(log => (
                <OwnerSavedNoticeCard key={log.id} log={log} name={nameOf(log.meta?.createdByOperatorId)} crops={crops} language={language}
                    onLook={l => { void markOwnerSeen(farmId, l.id); openApprovalReview(l.id); }}
                    onClose={l => { void markOwnerSeen(farmId, l.id); }}
                />
            ))}
        </div>
    );
};

export default OwnerSavedNoticeCard;
