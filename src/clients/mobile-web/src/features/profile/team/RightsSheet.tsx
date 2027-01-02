/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (founder fault F6 option B; sketch "R18 Fix Sketches" part 1, approved 1 Jan 2027) - "अधिकार ठरवा": three short
 * full-screen steps for one person, ONE set of rights for all his plots.
 *   1 / ३ · प्लॉट - "कोणत्या प्लॉटसाठी ठरवायचं?": group chips with their counts (सगळे प्लॉट, then each crop: सगळी द्राक्षं, सगळे डाळिंब), and
 *     under each crop its plots, with a सगळं tick (half-filled when partly ticked) and one tick per plot. Writes the existing plot scope.
 *   2 / ३ - "या प्लॉटवर <name> काय करू शकतो?": five groups of ticks (काम नोंदवणे, बघणे, बदलणे, हजेरी, प्रयोग), each with its सगळं tick; a
 *     right his role can never hold is not drawn; ticking a right ticks what it needs, unticking a need unticks what needs it.
 *   3 / ३ · तपासा - "<name> असं करू शकेल:", one summary (नोंद / बघणे / बदलणे / हजेरी / प्रयोग) with बदला back to the ticks, the new-records-only
 *     line, and ठेवा, which sends everything in ONE call (PUT …/rights); the card then shows the server's answer.
 * The back strip is the screen's last strip (on the screen's edge: the tabs step away for this full-screen layer); the green button sits on the
 * strip's named room above it (BACK_STRIP_CLEARANCE), so the strip never covers it (R18 N-G/H).
 */
import React, { useMemo, useState } from 'react';
import { Check, Eye, FlaskConical, Settings2, Users } from 'lucide-react';
import { Mic } from '../../../shared/components/ui/MicIcon';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { BackStrip, BACK_STRIP_CLEARANCE } from '../../../shared/components/ui/BackStrip';
import { SANS } from '../../../shared/components/ui/placeUi';
import { cropNameIn } from '../../../shared/names/namesIn';
import { kindName, teamWorkKindWords } from '../../workKinds/workKindWords';
import type { WorkKind } from '../../../core/session/workKinds';
import type { LabourPermission } from '../data/labourPermissionsClient';
import type { SetRightsBody } from '../data/membershipAdminClient';
import { groupPlotsByCrop } from './PlotScopePicker';
import { plotScopeCopy, plotScopeSummary } from './plotScopeCopy';
import { rightsCopy, type RightsGroupKey } from './rightsCopy';
import {
    RIGHTS_GROUPS, groupState, hiddenRights, initialPlotPick, initialTicks, plotChoiceOf, rightsBody, summaryLines, toggleGroup, toggleRight,
    visibleItems, type RightId, type TickState,
} from './rightsSheetModel';
import type { FarmPlot } from './useFarmPlots';

export interface RightsSheetProps {
    row: LabourPermission;
    name: string;
    farmPlots: readonly FarmPlot[];
    busy: boolean;
    /** The ONE save. Resolves when the server answered (the card adopts its row). */
    onSave: (body: SetRightsBody) => Promise<unknown> | void;
    onClose: () => void;
}

const GROUP_LOOK: Record<RightsGroupKey, { Icon: React.ComponentType<{ size?: number }>; tone: string }> = {
    record: { Icon: Mic, tone: 'bg-emerald-100 text-emerald-800' },
    see: { Icon: Eye, tone: 'bg-blue-100 text-blue-800' },
    change: { Icon: Settings2, tone: 'bg-amber-100 text-amber-800' },
    attendance: { Icon: Users, tone: 'bg-stone-200 text-stone-700' },
    experiments: { Icon: FlaskConical, tone: 'bg-violet-100 text-violet-800' },
};

const ariaOf = (state: TickState | boolean): 'true' | 'false' | 'mixed' =>
    state === true || state === 'all' ? 'true' : state === 'some' ? 'mixed' : 'false';

/** The tick box: on (green with a check), part (pale green with a dash), off (white). */
const TickBox: React.FC<{ state: TickState | boolean }> = ({ state }) => {
    const on = state === true || state === 'all';
    const part = state === 'some';
    return (
        <span aria-hidden="true" data-part="tick" data-state={on ? 'on' : part ? 'part' : 'off'}
            className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-lg border-[2.5px] ${on ? 'border-emerald-600 bg-emerald-600 text-white' : part ? 'border-emerald-600 bg-emerald-100' : 'border-stone-400 bg-white'}`}>
            {on && <Check size={16} strokeWidth={3} />}
            {part && <span className="h-[3px] w-[11px] rounded-sm bg-emerald-800" />}
        </span>
    );
};

export const RightsSheet: React.FC<RightsSheetProps> = ({ row, name, farmPlots, busy, onSave, onClose }) => {
    const language = useOptionalLanguage()?.language;
    const c = rightsCopy(language);
    const plotWords = plotScopeCopy(language);
    const [step, setStep] = useState<1 | 2 | 3>(1);
    const [picked, setPicked] = useState<Set<string>>(() => initialPlotPick(row, farmPlots));
    const [ticked, setTicked] = useState<Set<RightId>>(() => initialTicks(row));
    const [saving, setSaving] = useState(false);

    const plots = plotChoiceOf(row, farmPlots, picked);
    const scope = plots.choice?.plotScope ?? row.plotScope ?? 'AllPlots';
    const hidden = useMemo(() => hiddenRights(row, scope), [row, scope]);
    const groups = useMemo(() => groupPlotsByCrop(farmPlots), [farmPlots]);
    const kindsTicked = visibleItems('record', hidden).some(id => ticked.has(id));

    const cropWord = (crop: FarmPlot['crop']) => (crop ? cropNameIn(crop.name, language, crop.masterId) : plotWords.otherPlots);
    const plotNames = new Map(farmPlots.map(p => [p.id, p.name]));
    const chosenLine = plots.choice
        ? plots.choice.plotScope === 'AllPlots' ? c.allPlots : plotScopeSummary(plotWords, 'ChosenPlots', plots.choice.plotIds, plotNames)
        : (row.plotScope ?? 'AllPlots') === 'AllPlots' ? c.allPlots : plotScopeSummary(plotWords, row.plotScope, row.plotIds, plotNames);

    const back = () => (step === 1 ? onClose() : setStep(step === 3 ? 2 : 1));
    const save = async () => {
        const body = rightsBody(row, plots.choice, ticked, hidden);
        if (!body) { onClose(); return; }
        setSaving(true);
        try {
            await onSave(body);
        } finally {
            setSaving(false);
            onClose();
        }
    };

    const setCrop = (ids: readonly string[], on: boolean) => setPicked(current => {
        const next = new Set(current);
        for (const id of ids) { if (on) next.add(id); else next.delete(id); }
        return next;
    });
    const stateOf = (ids: readonly string[]): TickState => {
        const on = ids.filter(id => picked.has(id)).length;
        return ids.length > 0 && on === ids.length ? 'all' : on === 0 ? 'none' : 'some';
    };
    const allIds = farmPlots.map(p => p.id);

    const chip = (testId: string, label: string, ids: readonly string[]) => {
        const on = ids.length > 0 && ids.length === picked.size && ids.every(id => picked.has(id));
        return (
            <button key={testId} type="button" data-testid={testId} aria-pressed={on} onClick={() => setPicked(new Set(ids))}
                className={`inline-flex min-h-[46px] max-w-full items-center gap-1.5 rounded-full px-3.5 text-left text-[15px] font-extrabold [overflow-wrap:anywhere] ${on ? 'bg-emerald-800 text-white ring-2 ring-emerald-200' : 'bg-white text-stone-700 ring-2 ring-inset ring-stone-300'}`}>
                {on && <Check size={16} strokeWidth={3} aria-hidden="true" />}
                <span>{label}</span><small className="text-[12.5px] font-extrabold opacity-80">{c.count(ids.length)}</small>
            </button>
        );
    };

    const itemLabel = (id: RightId) => (id.startsWith('kind:') ? kindName(id.slice(5) as WorkKind, language) : c.item[id] ?? id);

    const stepWhat = step === 1 ? c.plotsWord : step === 2 ? chosenLine : c.checkWord;

    return (
        <div role="dialog" aria-modal="true" aria-label={c.title(name)} data-testid={`rights-sheet-${row.userId}`}
            className="fixed inset-0 z-[60] overflow-y-auto bg-[#FAFAF9]" style={{ fontFamily: SANS }}>
            <header className="border-b border-[#EAD9A8] bg-[#FBF5EC] px-3.5 pb-1.5 pt-2 text-center">
                <h1 className="m-0 text-[20px] font-bold leading-relaxed text-emerald-900 [overflow-wrap:anywhere]">{c.title(name)}</h1>
                <span aria-hidden="true" className="mx-auto mt-1 block h-[3px] w-8 rounded bg-[#A8842F]" />
                <span data-testid="rights-step-line" className="mt-1 block text-[13.5px] font-bold leading-snug text-stone-600 [overflow-wrap:anywhere]">{c.stepLine(step, stepWhat)}</span>
            </header>

            <div className="px-3 pb-3">
                {step === 1 && (
                    <section data-testid="rights-step-1">
                        <p className="m-0 mx-0.5 mb-2 mt-3 text-[18px] font-extrabold leading-snug text-stone-900">{c.q1}</p>
                        <p className="m-0 mx-0.5 mb-2.5 text-[13.5px] font-bold leading-snug text-stone-600">{c.q1Sub}</p>
                        {farmPlots.length === 0 ? (
                            <p className="m-0 rounded-2xl bg-white px-3 py-2.5 text-[14.5px] font-bold text-stone-700 ring-1 ring-stone-200">{chosenLine}</p>
                        ) : (
                            <>
                                <div className="flex flex-wrap gap-2">
                                    {chip('rights-chip-all', c.allPlots, allIds)}
                                    {groups.filter(g => g.crop).map(g => chip(`rights-chip-crop-${g.key}`, c.cropChip(cropWord(g.crop)), g.plots.map(p => p.id)))}
                                </div>
                                {groups.map(g => {
                                    const ids = g.plots.map(p => p.id);
                                    const state = stateOf(ids);
                                    return (
                                        <div key={g.key || 'other'}>
                                            <div className="mx-0.5 mb-0.5 mt-3 flex items-center gap-2 text-[13px] font-extrabold text-stone-600">
                                                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{cropWord(g.crop)}</span>
                                                <button type="button" role="checkbox" aria-checked={ariaOf(state)} data-testid={`rights-crop-all-${g.key || 'other'}`}
                                                    onClick={() => setCrop(ids, state !== 'all')}
                                                    className="inline-flex min-h-[44px] items-center gap-1.5 text-emerald-800">
                                                    <TickBox state={state} />{c.all}
                                                </button>
                                            </div>
                                            <div className="rounded-[20px] border-2 border-stone-200 bg-white px-3 py-0.5">
                                                {g.plots.map(p => (
                                                    <button key={p.id} type="button" role="checkbox" aria-checked={picked.has(p.id) ? 'true' : 'false'} data-testid={`rights-plot-${p.id}`}
                                                        onClick={() => setCrop([p.id], !picked.has(p.id))}
                                                        className="flex min-h-[48px] w-full items-center gap-3 border-b border-stone-100 py-1 text-left text-[15.5px] font-extrabold text-stone-900 last:border-b-0">
                                                        <TickBox state={picked.has(p.id)} />
                                                        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{p.name || '—'}</span>
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    );
                                })}
                            </>
                        )}
                    </section>
                )}

                {step === 2 && (
                    <section data-testid="rights-step-2">
                        <p className="m-0 mx-0.5 mb-2 mt-3 text-[18px] font-extrabold leading-snug text-stone-900 [overflow-wrap:anywhere]">{c.q2(name)}</p>
                        {RIGHTS_GROUPS.map(g => {
                            const items = visibleItems(g.key, hidden);
                            if (items.length === 0) return null;
                            const state = groupState(ticked, g.key, hidden);
                            const { Icon, tone } = GROUP_LOOK[g.key];
                            return (
                                <div key={g.key} data-testid={`rights-group-${g.key}`} className="mt-2.5 rounded-[20px] border-2 border-stone-200 bg-white px-3 py-0.5">
                                    <div className="flex min-h-[48px] items-center gap-2.5 border-b-[1.5px] border-stone-200">
                                        <span aria-hidden="true" className={`grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[11px] ${tone}`}>
                                            <Icon size={18} />
                                        </span>
                                        <b className="min-w-0 flex-1 text-[16.5px] font-extrabold leading-tight text-stone-900 [overflow-wrap:anywhere]">{c.group[g.key]}</b>
                                        <button type="button" role="checkbox" aria-checked={ariaOf(state)} data-testid={`rights-group-all-${g.key}`}
                                            onClick={() => setTicked(t => toggleGroup(t, g.key, hidden))}
                                            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 text-[13.5px] font-extrabold text-emerald-800">
                                            <TickBox state={state} />{c.all}
                                        </button>
                                    </div>
                                    {items.map(id => (
                                        <button key={id} type="button" role="checkbox" aria-checked={ticked.has(id) ? 'true' : 'false'} data-testid={`rights-item-${id}`}
                                            onClick={() => setTicked(t => toggleRight(t, id, hidden))}
                                            className="flex min-h-[48px] w-full items-center gap-3 border-b border-stone-100 py-1 text-left text-[15.5px] font-extrabold text-stone-900 last:border-b-0">
                                            <TickBox state={ticked.has(id)} />
                                            <span className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]">
                                                {itemLabel(id)}
                                                {c.sub[id] && <small className="mt-px block text-[12.5px] font-bold text-stone-600">{c.sub[id]}</small>}
                                            </span>
                                        </button>
                                    ))}
                                </div>
                            );
                        })}
                        {!kindsTicked && (
                            <p data-testid="rights-pick-one" className="m-0 mt-2.5 rounded-2xl bg-amber-50 px-3 py-2 text-[13.5px] font-bold leading-snug text-amber-900 ring-1 ring-amber-200">
                                {teamWorkKindWords(language).pickOne}
                            </p>
                        )}
                    </section>
                )}

                {step === 3 && (
                    <section data-testid="rights-step-3">
                        <p className="m-0 mx-0.5 mb-2 mt-3 text-[18px] font-extrabold leading-snug text-stone-900 [overflow-wrap:anywhere]">{c.q3(name)}</p>
                        <div data-testid="rights-summary" className="rounded-[20px] border-2 border-stone-200 bg-white p-3">
                            <h4 className="m-0 mb-1 flex items-center gap-2 text-[16px] font-extrabold leading-snug text-stone-900">
                                <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-violet-600" />
                                <span className="min-w-0 [overflow-wrap:anywhere]">{chosenLine}</span>
                            </h4>
                            {summaryLines(ticked, hidden, language).map(line => {
                                const at = line.indexOf(': ');
                                return (
                                    <p key={line} className="m-0 mt-1 text-[14px] font-bold leading-normal text-stone-800 [overflow-wrap:anywhere]">
                                        {at > 0 ? <>{line.slice(0, at + 2)}<b className="font-extrabold text-emerald-800">{line.slice(at + 2)}</b></> : <b className="font-extrabold text-rose-800">{line}</b>}
                                    </p>
                                );
                            })}
                            <button type="button" data-testid="rights-edit" onClick={() => setStep(2)}
                                className="mt-2 inline-flex min-h-[40px] items-center text-[14px] font-extrabold text-[#1448E6]">
                                {c.edit}
                            </button>
                        </div>
                        <p className="m-0 mx-0.5 mt-3 text-[13.5px] font-bold leading-snug text-stone-600">{c.newOnly}</p>
                    </section>
                )}
            </div>

            {/* in-flow room for the green button and the back strip under it, so the last tick is never covered */}
            <div aria-hidden="true" style={{ height: `calc(76px + ${BACK_STRIP_CLEARANCE})` }} />
            <div className="fixed inset-x-0 z-30 px-3 pb-2" style={{ bottom: BACK_STRIP_CLEARANCE }}>
                {step < 3 ? (
                    <button type="button" data-testid="rights-next" disabled={(step === 1 && !plots.valid) || (step === 2 && !kindsTicked)}
                        onClick={() => setStep(step === 1 ? 2 : 3)}
                        className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-emerald-600 text-[18px] font-extrabold text-white shadow-[0_8px_18px_-8px_rgba(4,120,87,0.7)] disabled:opacity-50">
                        {c.next}
                    </button>
                ) : (
                    <button type="button" data-testid="rights-save" disabled={busy || saving} onClick={() => void save()}
                        className="flex min-h-[56px] w-full items-center justify-center rounded-2xl bg-emerald-600 text-[18px] font-extrabold text-white shadow-[0_8px_18px_-8px_rgba(4,120,87,0.7)] disabled:opacity-50">
                        {c.keep}
                    </button>
                )}
            </div>
            <BackStrip onBack={back} aboveTabs={false} testId={`rights-back-${row.userId}`} language={language} disabled={saving} />
        </div>
    );
};

export default RightsSheet;
