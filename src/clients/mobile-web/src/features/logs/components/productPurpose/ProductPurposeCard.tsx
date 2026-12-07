/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 final design, row B4; prototype result-v12-final) — what Sathi's
 * product question LOOKS like, face by face: asking (Sathi's face, the product box, the question, why, the mic, the answers),
 * listening, "साथीला समजलं", and the thank-you. Presentational only: `ProductPurposeSlot` owns every read and write.
 *
 * Three places differ from the prototype on purpose, because the prototype's words were sample promises:
 *   - the reason is the founder's own line of 24 Oct (`resultCopy.askHeading`), not "आजची नोंद पूर्ण होईल" with a score;
 *   - the thank-you says the answer was kept, and no score;
 *   - the target chips stay: the only way to answer in a browser (no mic there), and one tap away under the mic in the app, where
 *     they open by themselves when nothing was heard.
 */
import React, { useState } from 'react';
import { Check, Mic } from 'lucide-react';
import { PartIcon } from '../voiceResult/HisWords';
import { resultCopy } from '../voiceResult/resultCopy';
import { partMeta } from '../voiceResult/resultModel';
import type { AnswerStatus } from '../voiceResult/SathiQuestionCard';
import { PRODUCT_PURPOSE_MR as W, type PurposeChip } from './productPurposeWords';

const SERIF = "'Noto Serif Devanagari', 'Noto Sans Devanagari', serif";

export type Face = { kind: 'ask' } | { kind: 'listening' } | { kind: 'heard'; words: string } | { kind: 'notHeard' } | { kind: 'thanks' };

export interface ProductPurposeCardProps {
    face: Face;
    name: string;
    typeName: string | null;
    /** "आत्ताच्या फवारणीत · दुपारी १:४४". */
    where: string;
    question: string;
    chips: readonly PurposeChip[];
    canSpeak: boolean;
    status: AnswerStatus | null;
    nudging: boolean;
    onChip: (chip: PurposeChip) => void;
    onMic: () => void;
    onHeardYes: (words: string) => void;
    onNo: () => void;
    onSkip: () => void;
}

const Head: React.FC<{ face: 'bright' | 'listen' | 'nod'; title: string }> = ({ face, title }) => (
    <div className="flex items-center gap-2.5 text-[15px] font-extrabold text-[#8A6400]">
        <img alt="" src={`/images/sathi/sathi-${face}.webp`} data-testid="pq-face"
            className="h-[54px] w-[54px] flex-none rounded-full bg-[rgb(255,246,198)] object-cover shadow-[0_0_0_3px_#FFE9A8]" />
        <span>{title}</span>
    </div>
);

/** `small` = chips share the card with the mic, and both must be seen at once on a 360 x 700 phone. */
const BigMic: React.FC<{ listening: boolean; onClick?: () => void; testId?: string; small?: boolean }> = ({ listening, onClick, testId, small }) => (
    <div className={`relative flex-none self-center ${small ? 'h-[112px] w-[112px]' : 'h-[136px] w-[136px]'}`}>
        {listening && [0, 1, 2].map(i => (
            <i key={i} aria-hidden="true" className="plr-ripple absolute inset-[22px] rounded-full border-2 border-[rgba(229,72,77,0.55)] opacity-0" style={{ animationDelay: `${i * 0.45}s` }} />
        ))}
        <button type="button" onClick={onClick} disabled={!onClick} data-testid={testId} aria-label={listening ? W.micListening : W.micIdle}
            className={`absolute grid place-items-center rounded-full text-white active:scale-95 ${small ? 'inset-[10px]' : 'inset-[18px]'} ${listening
                ? 'bg-[radial-gradient(circle_at_35%_30%,#ff6b6b,#c81e1e)] shadow-[0_12px_26px_rgba(200,30,30,0.35)]'
                : 'plr-breath bg-[radial-gradient(circle_at_35%_30%,#3ccf78,#0F6B3A)] shadow-[0_12px_26px_rgba(15,107,58,0.4)]'}`}>
            <Mic size={small ? 40 : 46} aria-hidden="true" />
        </button>
    </div>
);

const Nudge: React.FC<{ on: boolean }> = ({ on }) => (
    <p aria-live="polite" data-testid="pq-nudge" data-on={on ? 'yes' : 'no'}
        className={`m-0 flex-none self-center rounded-full border-[1.5px] border-[#FDBA74] bg-[#FFEDD5] px-3 py-1 text-[14px] font-extrabold text-[#9A3412] transition-all ${on ? 'opacity-100' : 'translate-y-1.5 opacity-0'}`}>
        {W.nudge}
    </p>
);

const BIG_YES = 'flex min-h-[60px] items-center justify-center gap-2.5 rounded-[18px] bg-[#0F6B3A] text-[19px] font-extrabold text-white shadow-[0_8px_18px_rgba(15,107,58,0.3)] disabled:opacity-60';
const BIG_NO = 'flex min-h-[60px] items-center justify-center gap-2.5 rounded-[18px] border-2 border-[#E5E7E1] bg-white text-[19px] font-extrabold text-[#292524] disabled:opacity-60';

export const ProductPurposeCard: React.FC<ProductPurposeCardProps> = p => {
    const copy = resultCopy('mr');
    const [listOpen, setListOpen] = useState(false);
    const saving = p.status === 'saving';
    const statusLine = (testId: string) => p.status && (
        <p role="status" data-testid={testId} data-state={p.status}
            className={`m-0 text-center text-[15px] font-extrabold ${p.status === 'failed' ? 'text-red-800' : 'text-emerald-900'}`}>
            {{ saving: copy.answerSaving, queued: copy.answerQueued, kept: copy.answerKept, failed: copy.answerNotKept }[p.status]}
        </p>
    );
    const question = (small: boolean) => (
        <h4 id="pq-question" data-testid="vr-question-prompt" className={`m-0 font-bold leading-[1.3] text-[#1C1917] ${small ? 'text-[19px]' : 'text-[26px]'}`} style={{ fontFamily: SERIF }}>
            {p.question}
        </h4>
    );

    if (p.face.kind === 'thanks') {
        return (
            <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" data-testid="pq-thanks" role="status">
                <span className="plr-spop grid h-[96px] w-[96px] place-items-center rounded-full bg-[#1E9E5A] text-white shadow-[0_0_0_10px_#E3F5EA]"><Check size={54} strokeWidth={3.2} aria-hidden="true" /></span>
                <b id="pq-question" className="mt-3 text-[30px] leading-[1.25] text-[#0F6B3A]" style={{ fontFamily: SERIF }}>{W.thanks}</b>
                <span className="text-[16px] font-bold text-[#44403C]">{copy.answerKept}</span>
            </div>
        );
    }

    if (p.face.kind === 'listening') {
        return (
            <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="pq-listening">
                <Head face="listen" title={W.head} />
                {question(true)}
                <BigMic listening />
                <p className="m-0 text-center text-[20px] font-bold text-[#0F6B3A]" style={{ fontFamily: SERIF }}>{W.micListening}</p>
                <div className="flex-1" />
                <Nudge on={p.nudging} />
            </div>
        );
    }

    if (p.face.kind === 'heard') {
        const words = p.face.words;
        return (
            <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="pq-heard">
                <Head face="nod" title={W.understood} />
                {question(true)}
                <div className="rounded-2xl border-[1.5px] border-[#B7E4C7] bg-[#E9F8EE] px-3 py-2.5">
                    <small className="block text-[13px] font-extrabold text-[#14532D]">{W.youSaid}</small>
                    <b className="block text-[18px] font-extrabold leading-snug text-[#1C1917]" data-testid="pq-heard-words">“{words}”</b>
                </div>
                {statusLine('pq-status')}
                <div className="flex-1" />
                <Nudge on={p.nudging} />
                <div className="flex flex-col gap-2.5">
                    <button type="button" data-testid="pq-heard-yes" disabled={saving} onClick={() => p.onHeardYes(words)} className={BIG_YES}><Check size={24} aria-hidden="true" />{W.yesRight}</button>
                    <button type="button" data-testid="pq-heard-again" disabled={saving} onClick={p.onMic} className={BIG_NO}><Mic size={22} aria-hidden="true" />{W.sayAgain}</button>
                </div>
            </div>
        );
    }

    const showChips = p.chips.length > 0 && (!p.canSpeak || listOpen || p.face.kind === 'notHeard' || p.status === 'failed');
    const crowded = p.canSpeak && showChips;
    return (
        <div className="flex min-h-0 flex-1 flex-col gap-2.5">
            <Head face="bright" title={W.head} />
            {/* The middle scrolls on a very small phone; a move inside it is reading, not a try to get past the card. */}
            <div data-pq-scroll className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto" style={{ touchAction: 'pan-y' }}>
                <div className="flex items-center gap-2.5 rounded-[14px] border border-[#DDD6FE] bg-[#F5F3FF] px-2.5 py-[7px]" data-testid="pq-context">
                    <span className="grid h-[38px] w-[38px] flex-none place-items-center rounded-[11px]" style={{ background: partMeta('inputs').tint }}><PartIcon part="inputs" size={24} /></span>
                    <span className="min-w-0">
                        <b className="text-[17px] font-extrabold text-[#1C1917] [overflow-wrap:anywhere]">{p.name}</b>
                        {p.typeName && <em className="ml-1 rounded-full bg-[#E0F2FE] px-2 text-[12px] font-extrabold not-italic text-[#075985] shadow-[inset_0_0_0_1px_currentColor]">{p.typeName}</em>}
                        <small className="block text-[12.5px] font-bold text-[#57534E]">{p.where}</small>
                    </span>
                </div>
                {question(false)}
                <div className="rounded-2xl border-[1.5px] border-[#B7E4C7] bg-[#E9F8EE] px-3 py-2.5" data-testid="pq-why">
                    <b className="block text-[16px] font-extrabold leading-[1.4] text-[#14532D]">{copy.askHeading}</b>
                </div>
                {p.face.kind === 'notHeard' && <p className="m-0 text-center text-[15px] font-extrabold text-red-800" data-testid="pq-not-heard">{W.nothingHeard}</p>}
                {p.canSpeak && (
                    <>
                        <BigMic listening={false} onClick={p.onMic} testId="vr-answer-speak" small={crowded} />
                        <p className="m-0 text-center text-[20px] font-bold leading-[1.3] text-[#0F6B3A]" style={{ fontFamily: SERIF }}>
                            {W.micIdle}<small className="block text-[13px] font-bold text-[#57534E]">{W.micHint}</small>
                        </p>
                    </>
                )}
                {statusLine('vr-answer-status')}
                {!showChips && p.chips.length > 0 && (
                    <button type="button" data-testid="pq-list-open" onClick={() => setListOpen(true)}
                        className="flex-none self-center px-2 py-1 text-[15px] font-extrabold text-[#0F6B3A] underline">{W.openList}</button>
                )}
                {showChips && (
                    <div className="flex flex-none flex-wrap justify-center gap-1.5">
                        {p.chips.map(c => (
                            <button key={c.code} type="button" data-testid="vr-answer-option" disabled={saving} onClick={() => p.onChip(c)}
                                className="min-h-[44px] rounded-2xl border-2 border-[#E5E7E1] bg-white px-3 text-[15px] font-extrabold text-[#292524] active:scale-95 disabled:opacity-60">
                                {c.label}
                            </button>
                        ))}
                    </div>
                )}
            </div>
            {/* The nudge floats over the card, so it takes no room until it is needed. */}
            <div className="relative h-0">
                <div className="pointer-events-none absolute inset-x-0 bottom-1 flex justify-center"><Nudge on={p.nudging} /></div>
            </div>
            <button type="button" data-testid="pq-no" disabled={saving} onClick={p.onNo} className={`${BIG_NO} flex-none`}>{W.noRemember}</button>
            <button type="button" data-testid="vr-later" disabled={saving} onClick={p.onSkip} className="self-center px-2 py-0.5 text-[13px] font-bold text-[#78716C] underline">{W.skip}</button>
        </div>
    );
};

export default ProductPurposeCard;
