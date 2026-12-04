/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b; founder 20 Nov "No, build it now", register F305) - the गट of ONE crop,
 * on Setup's crop card: the groups with their plots, "नवीन गट बनवा", and the editor (name + the shared plot selector) that also renames and
 * removes a group.
 *
 * A group is only a label on its plots. Saving is ONLINE ONLY (`savePlotGroup`): what is listed here is the server's answer as this
 * phone holds it, a refused or half-done save is said in words, and the editor stays open for another try. Only a seat that may change the
 * farm setup is offered the doors (the server decides anyway). After an accepted save a sync run is asked for, so the selectors of the
 * other screens (which read the pulled crops) catch up.
 *
 * These screens are new: the founder has not seen them. Every string is PROPOSED (`plotGroupWords.ts`).
 */
import React, { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { CropProfile } from '../../../domain/types/farm.types';
import { backgroundSyncWorker } from '../../../infrastructure/sync/BackgroundSyncWorker';
import { Tap } from '../../../shared/components/ui/placeUi';
import { PlotSelector, cropWordsOf } from '../../context/components/PlotSelector';
import { plotShortName } from '../../context/components/plotSelectorRules';
import { changesToSave, removalOf, saveGroupChanges, type GroupChange } from '../groupChanges';
import { groupNameOf, groupsOfCrop, type PlotGroup } from '../groupsOfCrop';
import { PLOT_GROUP_NAME_MAX } from '../plotGroupClient';
import { plotGroupWords, type PlotGroupLanguage } from '../plotGroupWords';
import { useStoredPlotGroups } from '../useStoredPlotGroups';

const FONT: Record<PlotGroupLanguage, string> = { mr: "'Noto Sans Devanagari', sans-serif", en: "'DM Sans', sans-serif" };

export interface CropGroupsProps {
    crop: CropProfile;
    /** This seat may change the farm's setup (the same rule as adding a plot). */
    canEdit: boolean;
    language: PlotGroupLanguage;
}

export const CropGroups: React.FC<CropGroupsProps> = ({ crop, canEdit, language }) => {
    const words = plotGroupWords(language);
    const stored = useStoredPlotGroups(crop.plots.map(p => p.id));
    const plots = crop.plots.map(p => ({ id: p.id, name: p.name, groupName: stored.has(p.id) ? stored.get(p.id) : p.groupName ?? null }));
    const groups = groupsOfCrop(plots);
    /** null = closed; `original` = the group being changed (null = a new one). */
    const [editor, setEditor] = useState<{ original: string | null } | null>(null);
    const [name, setName] = useState('');
    const [chosen, setChosen] = useState<string[]>([]);
    const [asking, setAsking] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; lines: string[] } | null>(null);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

    if (crop.plots.length === 0 || (!canEdit && groups.length === 0)) return null;
    if (crop.plots.length < 2 && groups.length === 0) {
        return (
            <p className="m-0 px-1 text-[13px] font-semibold text-stone-600" style={{ fontFamily: FONT[language] }} data-testid={`group-need-two-${crop.id}`}>
                {words.heading}: {words.needTwo}
            </p>
        );
    }

    const cropWords = cropWordsOf(crop);
    const shortName = (plotId: string): string => plotShortName(plots.find(p => p.id === plotId)?.name ?? '', cropWords);
    const trimmed = name.trim();
    const joins = !!editor && !!trimmed && trimmed !== editor.original && groups.some(g => g.name === trimmed);
    const moving = editor
        ? plots.flatMap(p => {
            const current = groupNameOf(p);
            return chosen.includes(p.id) && current !== null && current !== editor.original && current !== trimmed ? [{ id: p.id, from: current }] : [];
        })
        : [];
    const canSave = !busy && trimmed.length > 0 && chosen.length > 0;

    const open = (group: PlotGroup | null) => {
        setEditor({ original: group?.name ?? null });
        setName(group?.name ?? '');
        setChosen(group ? [...group.plotIds] : []);
        setAsking(false);
        setMessage(null);
    };
    const close = () => { setEditor(null); setAsking(false); setMessage(null); };

    const run = async (changes: GroupChange[], accepted: string) => {
        setBusy(true);
        setMessage(null);
        const outcome = await saveGroupChanges(changes);
        // Ask for a pull even if the card was left meanwhile: the other screens read the pulled crops.
        if (outcome.done > 0) backgroundSyncWorker.triggerNow().catch((err: unknown) => console.error('[CropGroups] sync run after a group save failed', err));
        if (!alive.current) return;
        setBusy(false);
        setAsking(false);
        if (outcome.failure === null) {
            setEditor(null);
            if (changes.length > 0) setMessage({ tone: 'ok', lines: [accepted] });
            return;
        }
        // A new group that was partly saved now exists: another try changes it.
        if (outcome.done > 0) setEditor(current => (current && current.original === null ? { original: trimmed } : current));
        setMessage({ tone: 'bad', lines: [...(outcome.done > 0 ? [words.partly(outcome.done, outcome.total)] : []), words.reason[outcome.failure]] });
    };

    return (
        <div className="space-y-2 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200" style={{ fontFamily: FONT[language] }} data-testid={`groups-${crop.id}`}>
            <p className="m-0 text-[15px] font-extrabold text-stone-900">{words.heading}</p>
            {groups.length === 0 && !editor && <p className="m-0 text-[13px] font-semibold text-stone-600">{words.about}</p>}
            {groups.map(group => (
                <div key={group.name} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-stone-200" data-testid={`group-row-${group.name}`}>
                    <div className="min-w-0 flex-1">
                        <p className="m-0 text-[15px] font-extrabold text-stone-900 [overflow-wrap:anywhere]">
                            {group.name} <span className="text-[13px] font-bold text-stone-600">· {words.plotCount(group.plotIds.length)}</span>
                        </p>
                        <p className="m-0 text-[13px] font-semibold text-stone-700 [overflow-wrap:anywhere]">{group.plotIds.map(shortName).join(', ')}</p>
                    </div>
                    {canEdit && (
                        <Tap onClick={() => open(group)} disabled={busy} data-testid={`group-edit-${group.name}`}
                            className="min-h-[44px] shrink-0 rounded-full bg-white px-3.5 text-[14px] font-extrabold text-emerald-800 ring-1 ring-emerald-300">{words.edit}</Tap>
                    )}
                </div>
            ))}

            {editor && (
                <div className="space-y-2.5 rounded-2xl bg-white p-3 ring-2 ring-emerald-300" data-testid={`group-editor-${crop.id}`}>
                    <p className="m-0 text-[16px] font-extrabold text-stone-900">{editor.original === null ? words.newTitle : words.editTitle}</p>
                    <label className="block text-[13px] font-extrabold text-stone-700" htmlFor={`group-name-${crop.id}`}>{words.nameLabel}</label>
                    <input id={`group-name-${crop.id}`} data-testid={`group-name-${crop.id}`} value={name} maxLength={PLOT_GROUP_NAME_MAX} disabled={busy}
                        onChange={e => setName(e.target.value)} placeholder={words.namePlaceholder}
                        className="min-h-[48px] w-full rounded-xl border-2 border-stone-300 bg-white px-3 text-[16px] font-bold text-stone-900 outline-none focus:border-emerald-600" />
                    {joins && <p className="m-0 text-[13px] font-bold text-amber-900" data-testid={`group-joins-${crop.id}`}>{words.joins(trimmed)}</p>}
                    <p className="m-0 text-[13px] font-extrabold text-stone-700">{words.pick}</p>
                    <PlotSelector plots={crop.plots} chosen={chosen} onChange={setChosen} color={crop.color} cropNames={cropWords} underHeader language={language} disabled={busy}
                        testIds={{ plot: id => `group-plot-${id}`, all: `group-all-${crop.id}`, grid: `group-grid-${crop.id}`, search: `group-search-${crop.id}` }} />
                    {moving.map(m => <p key={m.id} className="m-0 text-[13px] font-bold text-amber-900" data-testid={`group-moves-${m.id}`}>{words.moves(shortName(m.id), m.from)}</p>)}
                    <p className="m-0 text-[12.5px] font-semibold text-stone-600">{words.needNet}</p>
                    {asking && editor.original !== null ? (
                        <div className="rounded-xl bg-rose-50 p-2.5 ring-1 ring-rose-200">
                            <p className="m-0 text-[14px] font-extrabold text-rose-900">{words.removeAsk}</p>
                            <div className="mt-2 grid grid-cols-2 gap-2">
                                <Tap onClick={() => setAsking(false)} disabled={busy} data-testid={`group-remove-no-${crop.id}`}
                                    className="min-h-[44px] rounded-full bg-white text-[14px] font-extrabold text-stone-800 ring-1 ring-stone-300">{words.removeNo}</Tap>
                                <Tap onClick={() => { void run(removalOf(plots, editor.original!), words.removed); }} disabled={busy} data-testid={`group-remove-yes-${crop.id}`}
                                    className="min-h-[44px] rounded-full bg-rose-600 text-[14px] font-extrabold text-white disabled:opacity-50">{busy ? words.saving : words.removeYes}</Tap>
                            </div>
                        </div>
                    ) : (
                        <>
                            <div className="grid grid-cols-2 gap-2">
                                <Tap onClick={close} disabled={busy} data-testid={`group-cancel-${crop.id}`}
                                    className="min-h-[48px] rounded-full bg-stone-100 text-[15px] font-extrabold text-stone-700">{words.cancel}</Tap>
                                <Tap onClick={() => { void run(changesToSave(plots, editor.original, trimmed, chosen), words.saved); }} disabled={!canSave} data-testid={`group-save-${crop.id}`}
                                    className="min-h-[48px] rounded-full bg-emerald-700 text-[15px] font-extrabold text-white disabled:opacity-40">{busy ? words.saving : words.save}</Tap>
                            </div>
                            {editor.original !== null && (
                                <Tap onClick={() => setAsking(true)} disabled={busy} data-testid={`group-remove-${crop.id}`}
                                    className="min-h-[44px] w-full rounded-full text-[14px] font-extrabold text-rose-700 ring-1 ring-rose-200">{words.remove}</Tap>
                            )}
                        </>
                    )}
                </div>
            )}

            {message && (
                <div role={message.tone === 'bad' ? 'alert' : 'status'} data-tone={message.tone} data-testid={`group-message-${crop.id}`}
                    className={`rounded-xl px-3 py-2 text-[13.5px] font-extrabold ${message.tone === 'bad' ? 'bg-amber-50 text-amber-900 ring-1 ring-amber-300' : 'bg-emerald-50 text-emerald-900'}`}>
                    {message.lines.map(line => <p key={line} className="m-0">{line}</p>)}
                </div>
            )}

            {!editor && canEdit && crop.plots.length >= 2 && (
                <Tap onClick={() => open(null)} data-testid={`group-make-${crop.id}`}
                    className="flex min-h-[48px] w-full items-center justify-center gap-1.5 rounded-full border-2 border-dashed border-emerald-400 bg-white text-[15px] font-extrabold text-emerald-800">
                    <Plus size={18} aria-hidden="true" />{words.make}
                </Tap>
            )}
        </div>
    );
};

export default CropGroups;
