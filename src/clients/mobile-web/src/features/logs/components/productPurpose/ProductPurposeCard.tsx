/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (Part 03 final design, row B4; draft v13 approved 8 Dec 2026) — what Sathi's
 * product question LOOKS like, face by face: asking (Sathi's face, the product box, the question, why, THE MIC FIRST, then the
 * choices), listening, "साथीला समजलं" (spoken or tapped, with its mark) and the thank-you. Presentational only:
 * `ProductPurposeSlot` owns every read, write and recording.
 *
 * Two places differ from the prototype on purpose, because the prototype's words were sample promises:
 *   - the reason is the founder's own line of 24 Oct (`resultCopy.askHeading`), not "आजची नोंद पूर्ण होईल" with a score;
 *   - the thank-you says the answer was added, and no score.
 */
import React from 'react';
import { Check } from 'lucide-react';
import { Mic, MIC_ORB_IDLE, MIC_ORB_LIVE } from '../../../../shared/components/ui/MicIcon';
import { PartIcon } from '../voiceResult/HisWords';
import { resultCopy } from '../voiceResult/resultCopy';
import { partMeta } from '../voiceResult/resultModel';
import type { AnswerStatus } from '../voiceResult/SathiQuestionCard';
import { AddedMark } from './AddedMark';
import { PRODUCT_PURPOSE_MR as W, type PurposeChip } from './productPurposeWords';

const SERIF = "'Noto Serif Devanagari', 'Noto Sans Devanagari', serif";

/** What he is about to keep: his spoken words, or the choice he tapped. */
export type Draft = { mode: 'voice'; words: string } | { mode: 'chip'; code: string; words: string };
export type Face =
    | { kind: 'ask' }
    /** The mic is open; `hearing` = he stopped it and the words are on the way. */
    | { kind: 'listening'; hearing: boolean }
    | { kind: 'heard'; draft: Draft; mark: string }
    | { kind: 'notHeard'; why: 'silent' | 'mic' | 'send' }
    | { kind: 'thanks' };

export interface ProductPurposeCardProps {
    face: Face;
    name: string;
    typeName: string | null;
    /** "आत्ताच्या फवारणीत · दुपारी १:४४". */
    where: string;
    question: string;
    chips: readonly PurposeChip[];
    canSpeak: boolean;
    /** He opened it again to change a stored answer. */
    again: boolean;
    status: AnswerStatus | null;
    nudging: boolean;
    onChip: (chip: PurposeChip) => void;
    onMic: () => void;
    onStop: () => void;
    onHeardYes: (draft: Draft) => void;
    /** Without a mic, "again" goes back to the choices. */
    onBackToChoices: () => void;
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

const BigMic: React.FC<{ listening: boolean; onClick?: () => void; testId?: string }> = ({ listening, onClick, testId }) => (
    <div className="relative h-[120px] w-[120px] flex-none self-center">
        {listening && [0, 1, 2].map(i => (
            <i key={i} aria-hidden="true" className="plr-ripple absolute inset-[18px] rounded-full border-2 border-[rgba(229,72,77,0.55)] opacity-0" style={{ animationDelay: `${i * 0.45}s` }} />
        ))}
        <button type="button" onClick={onClick} disabled={!onClick} data-testid={testId} aria-label={listening ? W.micStopHint : W.micIdle}
            className={`absolute inset-[10px] grid place-items-center rounded-full text-white active:scale-95 ${listening
                ? MIC_ORB_LIVE
                : `plr-breath ${MIC_ORB_IDLE}`}`}>
            <Mic size={42} aria-hidden="true" />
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

const NOT_HEARD = { silent: W.nothingHeard, mic: W.micRefused, send: W.notSent } as const;

export const ProductPurposeCard: React.FC<ProductPurposeCardProps> = p => {
    const copy = resultCopy('mr');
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
                <span className="text-[16px] font-bold text-[#44403C]">{W.addedToRecord}</span>
            </div>
        );
    }

    if (p.face.kind === 'listening') {
        const hearing = p.face.hearing;
        return (
            <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="pq-listening">
                <Head face="listen" title={W.head} />
                {question(true)}
                <BigMic listening={!hearing} onClick={hearing ? undefined : p.onStop} testId="pq-mic-stop" />
                <p className="m-0 text-center text-[20px] font-bold leading-[1.3] text-[#0F6B3A]" style={{ fontFamily: SERIF }} role="status">
                    {hearing ? W.hearing : W.micListening}
                    {!hearing && <small className="block text-[13px] font-bold text-[#57534E]">{W.micStopHint}</small>}
                </p>
                <div className="flex-1" />
                <Nudge on={p.nudging} />
            </div>
        );
    }

    if (p.face.kind === 'heard') {
        const { draft, mark } = p.face;
        return (
            <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="pq-heard">
                <Head face="nod" title={W.understood} />
                {question(true)}
                <div className="rounded-2xl border-[1.5px] border-[#B7E4C7] bg-[#E9F8EE] px-3 py-2.5">
                    <small className="block text-[13px] font-extrabold text-[#14532D]">{p.name} · {W.rowLabel}</small>
                    <b className="block text-[18px] font-extrabold leading-snug text-[#1C1917] [overflow-wrap:anywhere]" data-testid="pq-heard-words">
                        {draft.mode === 'voice' ? `“${draft.words}”` : draft.words}
                    </b>
                </div>
                <AddedMark label={mark} />
                {statusLine('vr-answer-status')}
                <div className="flex-1" />
                <Nudge on={p.nudging} />
                <div className="flex flex-col gap-2.5">
                    <button type="button" data-testid="pq-heard-yes" disabled={saving} onClick={() => p.onHeardYes(draft)} className={BIG_YES}><Check size={24} aria-hidden="true" />{W.yesRight}</button>
                    <button type="button" data-testid="pq-heard-again" disabled={saving} onClick={p.canSpeak ? p.onMic : p.onBackToChoices} className={BIG_NO}>
                        {p.canSpeak && <Mic size={22} aria-hidden="true" />}{W.sayAgain}
                    </button>
                </div>
            </div>
        );
    }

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
                {p.face.kind === 'notHeard' && <p className="m-0 text-center text-[15px] font-extrabold text-red-800" data-testid="pq-not-heard">{NOT_HEARD[p.face.why]}</p>}
                {p.canSpeak && (
                    <>
                        <BigMic listening={false} onClick={p.onMic} testId="vr-answer-speak" />
                        <p className="m-0 text-center text-[20px] font-bold leading-[1.3] text-[#0F6B3A]" style={{ fontFamily: SERIF }}>
                            {W.micIdle}<small className="block text-[13px] font-bold text-[#57534E]">{W.micHint}</small>
                        </p>
                    </>
                )}
                {statusLine('vr-answer-status')}
                {p.canSpeak && p.chips.length > 0 && (
                    <p className="m-0 flex flex-none items-center gap-2.5 text-[13.5px] font-extrabold text-[#5F6B63] before:h-[1.5px] before:flex-1 before:bg-[#E7DFC6] after:h-[1.5px] after:flex-1 after:bg-[#E7DFC6]" data-testid="pq-or">
                        {W.or}
                    </p>
                )}
                {p.chips.length > 0 && (
                    <div className="grid flex-none grid-cols-2 gap-2">
                        {p.chips.map(c => (
                            <button key={c.code} type="button" data-testid="vr-answer-option" disabled={saving} onClick={() => p.onChip(c)}
                                className="min-h-[46px] rounded-[14px] border-2 border-[#E5E7E1] bg-white px-1.5 py-1 text-[16px] font-extrabold text-[#292524] active:scale-95 disabled:opacity-60">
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
            {p.again ? (
                <button type="button" data-testid="pq-keep" disabled={saving} onClick={p.onSkip} className={`${BIG_NO} flex-none`}>{W.keepOld}</button>
            ) : (
                <>
                    <button type="button" data-testid="pq-no" disabled={saving} onClick={p.onNo} className={`${BIG_NO} flex-none`}>{W.noRemember}</button>
                    <button type="button" data-testid="vr-later" disabled={saving} onClick={p.onSkip} className="self-center px-2 py-0.5 text-[13px] font-bold text-[#78716C] underline">{W.skip}</button>
                </>
            )}
        </div>
    );
};

export default ProductPurposeCard;
