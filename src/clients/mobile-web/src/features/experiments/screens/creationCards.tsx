// spec: farmer-experiments-fis-2026-11-30 (Task P6) - the creation deck's cards (v3-app.js createCards, planCard): idea hero, think-1, the match card,
// साथीला समजलं, one flashcard per question, think-2, the review (title, criteria, design, plan with day edit and the reminder switch, the technical
// sheet's card - register S2) and the confirm "हो, सुरू करा". Built on the deck kit (P4) and placeUi.
// The plan card edits as the prototype's does: days moved, a point added ("जोडा") or removed (never one fed from the work logs).
// A spoken idea or answer that could not be heard shows no empty quote: it says his voice is kept and "साथी नंतर समजून घेईल" (register S2: such a
// question is not asked again). A ready answer and "माहीत नाही" are shown in the language he reads now; what is stored is not changed.
import React from 'react';
import { ArrowDown, BookOpen, CalendarDays, Check, HelpCircle, Pencil, Plus, Target, Trash2 } from 'lucide-react';
import { BigButton, SwitchRow, Tap } from '../../../shared/components/ui/placeUi';
import type { DeckCard } from '../deck/StoryDeck';
import { Burst, SathiFace, Stamp, Steps, Tag, ThinkCard, Tiles } from '../deck/DeckBits';
import { DeckMic } from '../deck/DeckMic';
import type { FisAnswerType, FisQuestionType } from '../../../../../../../sync-contract/schemas/payloads/_fis.zod';
import { FIS_WORDS } from '../fisWords';
import { isComparative } from '../model/experimentModel';
import { mayAddPlanItem, mayRemovePlanItem } from '../model/planEdit';
import { NOT_RECORDED } from '../model/protocolDoc';
import { chipIn } from '../model/questionBank';
import { DesignPicture } from './DesignPicture';
import { MatchCard } from './MatchCard';
import { activeQuestion, askedQuestions, ideaWaiting, type CreationApiOut } from './useCreation';
import { creationWords, mrDigits, type CreationWords } from './creationWords';
import { protocolWords } from './protocolWords';

/** One answer as it reads on its question's card. */
function shownAnswer(question: FisQuestionType, a: FisAnswerType, language: 'mr' | 'en', w: CreationWords): string {
    if (a.mode === 'skip') return w.skipped;
    if (a.mode === 'unknown') return w.unknown;
    return a.mode === 'chip' ? chipIn(question, a.text, language) : a.text;
}

const Kick: React.FC<{ children: React.ReactNode; light?: boolean }> = ({ children, light }) => (
    <span className={`flex items-center gap-1.5 text-[13px] font-black ${light ? 'text-emerald-100' : 'text-emerald-800'}`}>{children}</span>
);
const H2: React.FC<{ children: React.ReactNode; xl?: boolean; light?: boolean }> = ({ children, xl, light }) => (
    <h2 className={`m-0 font-black ${xl ? 'text-[32px] leading-[1.18]' : 'text-[27px] leading-[1.22]'} ${light ? 'text-white' : 'text-stone-900'}`}>{children}</h2>
);
const Why: React.FC<{ children: React.ReactNode; small?: boolean }> = ({ children, small }) => (
    <p className={`m-0 leading-relaxed ${small ? 'text-[15px] text-stone-600' : 'text-[17px] text-stone-800'}`}>{children}</p>
);
const Minor: React.FC<{ onClick: () => void; children: React.ReactNode; testId?: string; light?: boolean }> = ({ onClick, children, testId, light }) => (
    <Tap onClick={onClick} data-testid={testId}
        className={`inline-flex min-h-[44px] items-center gap-1.5 self-start rounded-full border-[1.5px] px-3 text-[13.5px] font-extrabold ${light ? 'border-white/40 bg-white/10 text-white' : 'border-stone-200 bg-white text-stone-800'}`}>
        {children}
    </Tap>
);
const DownHint: React.FC<{ w: CreationWords; light?: boolean }> = ({ w, light }) => (
    <div className={`fis-downhint mt-auto flex flex-col items-center gap-0.5 text-[13px] font-extrabold ${light ? 'text-emerald-100' : 'text-stone-500'}`}>
        <ArrowDown size={20} aria-hidden="true" />{w.swipeDown}
    </div>
);

export interface CreationView {
    c: CreationApiOut;
    language: 'mr' | 'en';
    whyOpen: string | null;
    setWhyOpen: (key: string | null) => void;
    editPlan: boolean;
    setEditPlan: (v: boolean) => void;
    thinkDone: number;
    onConfirm: () => void;
    /** Opens the full technical sheet of the draft on the review card. */
    onOpenSheet: () => void;
    onPendingBack: () => void;
    /** Leaves the deck (his kept idea waits for Sathi); absent when there is nowhere to go back to. */
    onLeave?: () => void;
}

export function creationProgress(c: CreationApiOut): number {
    const r = c.row;
    if (!r) return 0;
    if (r.stage === 'review') return 100;
    if (ideaWaiting(r)) return 6;
    if (r.stage === 'think2' || r.stage === 'pending') return 96;
    if (r.stage === 'idea') return 2;
    if (r.stage === 'think1') return 6;
    if (r.stage === 'match') return 8;
    const asked = askedQuestions(r);
    const done = asked.filter(q => r.answers.some(a => a.key === q.key) || r.keptVoice?.includes(q.key)).length;
    return asked.length ? Math.round((done / asked.length) * 90) : 8;
}

export function buildCreationCards(v: CreationView): DeckCard[] {
    const { c, language } = v;
    const r = c.row;
    if (!r) return [];
    const w = creationWords(language);
    const shared = FIS_WORDS[language];
    const num = (n: number) => (language === 'mr' ? mrDigits(n) : String(n));
    const cards: DeckCard[] = [];
    const notice = c.notice ? <p role="alert" className="m-0 rounded-2xl bg-amber-50 px-3 py-2 text-[14px] font-bold text-amber-900">{c.notice}</p> : null;

    // idea
    if (r.stage === 'idea') {
        cards.push({
            id: 'idea', kind: 'hero', node: (
                <>
                    <div className="flex items-center gap-2.5"><SathiFace big /><Kick>{w.ideaKick}</Kick></div>
                    <H2 xl>{w.ideaTitle}</H2>
                    <Why>{w.ideaWhy}</Why>
                    <DeckMic id="idea" label={w.speak} sub={w.ideaMicSub} disabled={c.busy} onAudio={a => c.ideaAudio(a)} onText={t => c.startIdea(t, 'typed')} />
                    {notice}
                </>
            ),
        });
    } else {
        cards.push({
            id: 'idea', node: (
                <>
                    <Kick>{w.yourIdea} {r.ideaMode === 'typed' && <Tag kind="typed" />}</Kick>
                    {r.ideaText
                        ? <blockquote className="m-0 border-l-[5px] border-emerald-500 pl-3 text-[21px] font-extrabold leading-normal text-stone-900">“{r.ideaText}”</blockquote>
                        : <p data-testid="idea-voice-kept" className="m-0 border-l-[5px] border-emerald-500 pl-3 text-[19px] font-extrabold leading-normal text-stone-900">{w.voiceKept}</p>}
                    {!r.created && <Minor onClick={c.redoIdea} testId="idea-redo"><Pencil size={14} aria-hidden="true" />{w.sayAgain}</Minor>}
                    <DownHint w={w} />
                </>
            ),
        });
    }

    if (r.stage === 'think1') cards.push({ id: 't1', kind: 'think', node: <ThinkCard steps={w.think1} done={v.thinkDone} /> });

    if (r.stage === 'match') {
        cards.push({
            id: 'match', kind: 'ask', node: (
                <MatchCard matches={r.matchChoices} reason={r.match ? r.match.reason : null} busy={c.busy} onJoin={id => c.joinExisting(id)} onNew={c.chooseNew} />
            ),
        });
    }

    if (['q', 'think2', 'review', 'pending'].includes(r.stage) && !ideaWaiting(r)) {
        const asked = askedQuestions(r);
        const info = r.info;
        cards.push({
            id: 'got', node: (
                <>
                    <Kick>{w.understood}</Kick>
                    {info?.typeLabel && <span className="self-start rounded-full bg-blue-100 px-3 py-1 text-[13px] font-extrabold text-blue-800">{info.typeLabel}</span>}
                    {info?.understood && (
                        <div className="flex flex-col items-stretch gap-1">
                            <div className="rounded-2xl bg-stone-100 px-3.5 py-3"><small className="block text-[12px] font-black text-stone-500">{w.youChange}</small><b className="text-[20px] font-black leading-snug">{info.understood.change}</b></div>
                            <ArrowDown size={24} strokeWidth={2.6} className="self-center text-emerald-500" aria-hidden="true" />
                            <div className="rounded-2xl bg-emerald-50 px-3.5 py-3"><small className="block text-[12px] font-black text-stone-500">{w.youExpect}</small><b className="text-[20px] font-black leading-snug text-emerald-900">{info.understood.expectation}</b></div>
                        </div>
                    )}
                    {info && info.known.length > 0 && (
                        <div className="border-t border-dashed border-stone-200 pt-2.5"><small className="block text-[12px] font-black text-stone-500">{w.known}</small><b className="text-[14.5px] font-bold leading-normal">{info.known.join(' · ')}</b></div>
                    )}
                    <div className="flex items-center gap-2">
                        <span className="text-[14px] font-black text-stone-500">{w.startLabel}</span>
                        <div className="flex-1">
                            <Tiles small options={[{ key: 'now', label: w.startNow }, { key: 'started', label: w.startStarted }]} selected={r.startKind}
                                onPick={k => c.setStartKind(k as 'now' | 'started')} disabled={r.created} testId="start-kind" />
                        </div>
                    </div>
                    <div className="mt-auto flex items-center gap-3">
                        <b className="text-[58px] font-black leading-none text-emerald-700">{num(asked.length)}</b>
                        <span className="text-[19px] font-black leading-tight">{w.shortQuestions}<small className="block text-[13px] font-bold text-stone-500">{w.oneSentenceEach}</small></span>
                    </div>
                </>
            ),
        });

        const active = activeQuestion(r);
        asked.forEach((q, ix) => {
            const a = r.answers.find(x => x.key === q.key);
            // answered by voice, not yet written down: his answer all the same
            const kept = r.keptVoice?.includes(q.key) ?? false;
            const isActive = r.stage === 'q' && active?.key === q.key;
            if (!a && !kept && !isActive) return;
            const fills = a ? r.answers.filter(x => x.mode === 'auto' && x.fromKey === q.key) : [];
            const fresh = c.justAnswered === q.key;
            const shown = a ? shownAnswer(q, a, language, w) : null;
            cards.push({
                id: `q-${q.key}`, kind: isActive ? 'ask' : 'done', node: (
                    <>
                        <div className="flex items-center justify-between gap-2">
                            <span className="rounded-full bg-amber-50 px-3 py-1 text-[15px] font-black text-amber-900">{w.questionN(ix + 1, asked.length)}</span>
                            {(a || kept) && !isActive && <span className="fis-pop grid h-8 w-8 place-items-center rounded-full bg-emerald-700 text-white"><Check size={16} strokeWidth={3} aria-hidden="true" /></span>}
                        </div>
                        <h2 className="m-0 text-[30px] font-black leading-[1.24] text-stone-900">{q.text}</h2>
                        {isActive && q.hint && (
                            <div className="flex flex-col gap-0.5 rounded-2xl bg-gradient-to-br from-amber-50 to-amber-100 px-3 py-2.5">
                                <b className="text-[12px] font-black text-amber-900">{w.sayLikeThis}</b>
                                <span className="text-[16px] font-bold leading-normal text-amber-950">{q.hint}</span>
                            </div>
                        )}
                        {a && !(isActive && r.editKey) && (
                            <Stamp fresh={fresh} label={w.yourAnswer} testId={`q-${q.key}-stamp`}
                                tag={a.mode === 'unknown' ? <Tag kind="unknown" /> : a.mode === 'typed' ? <Tag kind="typed" /> : null}
                                text={shown!} />
                        )}
                        {kept && !isActive && (
                            <>
                                <Stamp fresh={fresh} label={w.yourAnswer} testId={`q-${q.key}-stamp`} text={w.voiceKept} />
                                <p data-testid={`q-${q.key}-voice-kept`} className="m-0 text-[14px] font-bold text-amber-800">{w.pending}</p>
                            </>
                        )}
                        {fills.map(f => {
                            const fq = r.questions.find(x => x.key === f.key);
                            return fq ? (
                                <div key={f.key} className="flex items-start gap-1.5 rounded-xl bg-violet-50 px-2.5 py-2 text-[13.5px] font-bold text-violet-800">
                                    <Check size={14} strokeWidth={3} className="mt-0.5 shrink-0" aria-hidden="true" />{w.filledToo(fq.text)}
                                </div>
                            ) : null;
                        })}
                        {isActive ? (
                            <div className="mt-auto flex flex-col gap-2.5">
                                <DeckMic id={`q-${q.key}`} label={w.speak} sub={w.answerMicSub} chips={q.chips} selected={shown} disabled={c.busy}
                                    onAudio={au => c.answerAudio(q.key, au)} onText={t => c.answer(q.key, t, 'typed')} onChip={t => c.answer(q.key, t, 'chip')} />
                                {notice}
                                {kept && r.editKey === q.key && <Minor onClick={c.keepAsIs} testId={`q-${q.key}-keep`}><Check size={14} aria-hidden="true" />{w.keepVoice}</Minor>}
                                <div className="flex flex-wrap items-center gap-4">
                                    <Tap onClick={() => c.answer(q.key, w.unknown, 'unknown')} data-testid={`q-${q.key}-unknown`} className="min-h-[44px] text-[14px] font-extrabold text-stone-500 underline underline-offset-[3px]">{w.unknown}</Tap>
                                    <Tap onClick={() => c.answer(q.key, '', 'skip')} data-testid={`q-${q.key}-skip`} className="min-h-[44px] text-[14px] font-extrabold text-stone-500 underline underline-offset-[3px]">{w.skip}</Tap>
                                    {q.why && (
                                        <Tap onClick={() => v.setWhyOpen(v.whyOpen === q.key ? null : q.key)} aria-expanded={v.whyOpen === q.key} data-testid={`q-${q.key}-why`}
                                            className="inline-flex min-h-[44px] items-center gap-1 text-[14px] font-extrabold text-stone-500 underline underline-offset-[3px]">
                                            <HelpCircle size={14} aria-hidden="true" />{w.whyAsk}
                                        </Tap>
                                    )}
                                </div>
                                {v.whyOpen === q.key && <p className="m-0 rounded-xl bg-stone-100 px-3 py-2 text-[14.5px] leading-relaxed text-stone-600">{q.why}</p>}
                            </div>
                        ) : (
                            !c.confirmed && <Minor onClick={() => c.edit(q.key)} testId={`q-${q.key}-edit`}><Pencil size={14} aria-hidden="true" />{w.change}</Minor>
                        )}
                        <Burst show={fresh} />
                    </>
                ),
            });
        });
    }

    if (r.stage === 'think2') cards.push({ id: 't2', kind: 'think', node: <ThinkCard steps={w.think2} done={v.thinkDone} /> });

    if (r.stage === 'pending') {
        cards.push({
            id: 'pending', kind: 'final', node: (
                <>
                    <SathiFace big />
                    <H2>{w.pending}</H2>
                    {(r.keptVoice?.length ?? 0) > 0 && <p data-testid="pending-voice-kept" className="m-0 text-[17px] font-bold leading-normal text-stone-800">{w.voiceKept}</p>}
                    {r.created && <BigButton tone="white" onClick={v.onPendingBack} testId="creation-pending-back">{w.pendingBack}</BigButton>}
                    {ideaWaiting(r) && v.onLeave && <BigButton tone="white" onClick={v.onLeave} testId="creation-pending-leave">{w.pendingLeave}</BigButton>}
                </>
            ),
        });
    }

    if (r.stage === 'review' && r.draft) {
        const d = r.draft;
        const comp = isComparative(d);
        const dated = d.plan.filter(p => p.day !== null).length;
        cards.push({
            id: 'r-title', kind: 'reveal', node: (
                <div className="-m-[18px] flex flex-1 flex-col gap-3 rounded-[inherit] bg-gradient-to-br from-emerald-800 via-emerald-700 to-emerald-500 p-[18px] text-white">
                    <SathiFace big />
                    <Kick light>{w.readyKick}</Kick>
                    <H2 xl light>{d.title}</H2>
                    <span className="self-start rounded-full bg-white/20 px-3 py-1 text-[13px] font-extrabold">{d.typeLabel}</span>
                    <blockquote className="m-0 border-l-[5px] border-amber-200 pl-3 text-[21px] font-extrabold leading-normal">“{r.ideaText}”</blockquote>
                    <small className="text-[13.5px] font-bold opacity-85">{w.ideaByYou(r.startKind === 'started')}</small>
                    <DownHint w={w} light />
                </div>
            ),
        });
        cards.push({
            id: 'r-crit', node: (
                <>
                    <Kick><Target size={16} aria-hidden="true" />{w.critKick}</Kick>
                    <H2>{w.critTitle(d.criteria.length)}</H2>
                    <Steps items={d.criteria.map(x => <><b>{x.id}</b> {x.text}</>)} />
                </>
            ),
        });
        cards.push({
            id: 'r-design', node: (
                <>
                    <Kick>{w.designKick}</Kick>
                    <H2>{comp ? w.designComparative : w.designExploratory}</H2>
                    <DesignPicture comparative={comp} />
                    <Why>{comp ? w.designWhyComparative : w.designWhyExploratory}</Why>
                    {d.refinements.length > 0 && (
                        <div className="flex flex-col gap-1 rounded-2xl bg-stone-100 px-3 py-2.5">
                            <small className="flex items-center gap-1.5 text-[12px] font-black text-stone-500">{w.sathiSuggestions} <Tag kind="sathi" /></small>
                            <Steps items={d.refinements} />
                        </div>
                    )}
                </>
            ),
        });
        cards.push({
            id: 'r-plan', node: (
                <>
                    <Kick><CalendarDays size={16} aria-hidden="true" />{w.planKick}</Kick>
                    <H2>{w.planTitle(dated)}</H2>
                    <Why small>{w.planWhy}</Why>
                    <ol className="m-0 flex list-none flex-col p-0" data-testid="creation-plan">
                        {d.plan.map(p => (
                            <li key={p.id} className="grid grid-cols-[58px_1fr] gap-3 border-t border-stone-100 py-2.5 first:border-t-0">
                                <span className="flex h-fit flex-col items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-50 to-emerald-100 px-0.5 py-1.5 text-emerald-900">
                                    {p.day === null ? <small className="text-[11px] font-extrabold">{w.later}</small>
                                        : <><small className="text-[11px] font-extrabold">{w.day}</small><b className="text-[22px] font-black leading-tight" data-testid={`plan-day-${p.id}`}>{num(p.day)}</b></>}
                                </span>
                                <div>
                                    <b className="text-[17px] font-black">{p.what}</b>
                                    <small className="block text-[13.5px] font-semibold leading-normal text-stone-600">{p.day === null && p.when ? `${p.when} · ` : ''}{p.how}</small>
                                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                                        {p.evidence.map(e => <span key={e} className="rounded-lg bg-stone-100 px-2 py-0.5 text-[11.5px] font-extrabold text-stone-600">{shared.evidence[e]}</span>)}
                                        <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-[11.5px] font-extrabold text-amber-900">{w.checks(p.criteria.join(', '))}</span>
                                    </div>
                                    {v.editPlan && (p.day !== null || mayRemovePlanItem(d, p)) && (
                                        <div className="mt-1.5 flex flex-wrap gap-1.5">
                                            {p.day !== null && (
                                                <>
                                                    <Minor onClick={() => c.shiftDay(p.id, -1)} testId={`plan-less-${p.id}`}>{w.dayLess}</Minor>
                                                    <Minor onClick={() => c.shiftDay(p.id, 1)} testId={`plan-more-${p.id}`}>{w.dayMore}</Minor>
                                                </>
                                            )}
                                            {mayRemovePlanItem(d, p) && (
                                                <Tap onClick={() => c.removePlanItem(p.id)} aria-label={w.removeItem} data-testid={`plan-remove-${p.id}`}
                                                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border-[1.5px] border-stone-200 bg-white px-3 text-stone-800">
                                                    <Trash2 size={15} aria-hidden="true" />
                                                </Tap>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </li>
                        ))}
                    </ol>
                    <div className="flex flex-wrap gap-1.5">
                        <Minor onClick={() => v.setEditPlan(!v.editPlan)} testId="plan-edit"><Pencil size={15} aria-hidden="true" />{v.editPlan ? w.editDone : w.editDays}</Minor>
                        {v.editPlan && mayAddPlanItem(d) && <Minor onClick={c.addPlanItem} testId="plan-add"><Plus size={15} aria-hidden="true" />{w.addItem}</Minor>}
                    </div>
                    <SwitchRow on={r.remindersOn} onChange={c.setReminders} label={w.reminder} testId="creation-reminders" />
                    <small className="px-1 text-[13px] font-semibold text-stone-500">{w.reminderSub}</small>
                </>
            ),
        });
        const sheet = protocolWords(language);
        // the summary of the technical sheet, English as the sheet is; a part Sathi left empty says so
        const summary: ReadonlyArray<readonly [string, string]> = [
            ['Design', comp ? 'Comparative, non-randomised paired' : 'Exploratory before/after'],
            ['Hypothesis', d.protocol.h1.trim() || NOT_RECORDED],
            ['Unit', d.protocol.unitShort.trim() || NOT_RECORDED],
            ['Readiness', FIS_WORDS.en.readiness[0]],
        ];
        cards.push({
            id: 'r-tech', node: (
                <>
                    <Kick><BookOpen size={16} aria-hidden="true" />{sheet.cardKick}</Kick>
                    <H2>{sheet.cardTitle}</H2>
                    <dl lang="en" data-testid="creation-tech-summary" className="m-0 grid grid-cols-1 gap-1.5" style={{ fontFamily: "'DM Sans', 'Noto Sans Devanagari', sans-serif" }}>
                        {summary.map(([k, value]) => (
                            <div key={k} className="rounded-2xl bg-stone-100 px-3 py-2">
                                <dt className="text-[11.5px] font-black uppercase tracking-wider text-stone-500">{k}</dt>
                                <dd className="m-0 text-[14.5px] font-bold leading-snug text-stone-900">{value}</dd>
                            </div>
                        ))}
                    </dl>
                    <BigButton tone="white" onClick={v.onOpenSheet} testId="creation-open-sheet"><BookOpen size={18} aria-hidden="true" />{sheet.readAll}</BigButton>
                </>
            ),
        });
        cards.push({
            id: 'r-go', kind: 'final', node: (
                <>
                    <H2>{w.goTitle}</H2>
                    <Why>{w.goWhy}</Why>
                    <div className="fis-glow w-full rounded-full">
                        <BigButton onClick={v.onConfirm} disabled={c.confirmed} testId="creation-confirm"><Check size={26} strokeWidth={3} aria-hidden="true" />{w.goYes}</BigButton>
                    </div>
                    {!c.confirmed && <Minor onClick={() => c.scrollTo('idea')} testId="creation-edit-above"><Pencil size={14} aria-hidden="true" />{w.goEditAbove}</Minor>}
                </>
            ),
        });
    }
    return cards;
}
