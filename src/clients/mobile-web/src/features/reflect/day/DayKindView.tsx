/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L1, P5, picture r16-review) - "कामाच्या प्रकारानुसार": the day by kind of work, in the
 * result screen's part order, only the parts the day has. Every line carries its crop · plot tag (in the crop's colour) and the time it was told,
 * so a line is never a stranger to its place. The line itself is the saved screen's (`partLineOf`: one line, a machine's money with the machine,
 * no "+N"). Newest first, as the day's lines have always read. Nothing is added up across notes (P4).
 */
import React from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { TimePill, WhoChip } from '../../logs/components/voiceResult/DayParts';
import { PartIcon } from '../../logs/components/voiceResult/HisWords';
import { partNameIn } from '../../logs/components/voiceResult/partNames';
import { blockersLineOf, partLineOf } from '../../logs/components/voiceResult/partLines';
import { PARTS } from '../../logs/components/voiceResult/resultModel';
import { sharedCountsOf } from '../shared/plotRecordContext';
import { SharedTag } from '../shared/SharedRecordParts';
import type { DayGroups } from './dayGroupModel';
import type { DayRecording } from './dayRecordings';
import { recId } from './RecordingTimes';
import { useReflectCopy } from './RecordingParts';

const Line: React.FC<{ rec: DayRecording; text: string; tag: { label: string; color: string }; showWho: boolean; testId: string }> = ({ rec, text, tag, showWho, testId }) => (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-white px-2.5 py-2 ring-1 ring-stone-200" data-testid="rf-kind-line">
        <span data-testid="rf-kind-tag" className={`inline-flex max-w-full shrink-0 items-center rounded-full px-2.5 py-0.5 text-[12.5px] font-extrabold text-white ${tag.color}`}>{tag.label}</span>
        <span className="min-w-0 flex-1 text-[15px] font-bold leading-snug text-stone-900" data-testid={`${testId}-text`}>{text}</span>
        <span className="inline-flex items-center gap-1.5" data-testid="rf-kind-time">{rec.view.timeLabel ? <TimePill label={rec.view.timeLabel} /> : null}</span>
        {showWho && <WhoChip who={rec.view.who} />}
        {sharedCountsOf(rec.logs).map(plots => <SharedTag key={plots} plots={plots} />)}
    </div>
);

export const DayKindView: React.FC<{ notes: readonly DayRecording[]; groups: DayGroups; showWho: boolean }> = ({ notes, groups, showWho }) => {
    const language = useOptionalLanguage()?.language;
    const copy = useReflectCopy();
    const newestFirst = [...notes].reverse();
    return (
        <div className="space-y-3" data-testid="rf-feed-kinds">
            {PARTS.map(p => {
                const lines = newestFirst.flatMap(rec => {
                    const entries = rec.view.entries.filter(e => e.part === p.key);
                    const text = entries.length > 0 ? partLineOf(entries, p.key, language) : '';
                    return text ? [{ rec, text }] : [];
                });
                if (lines.length === 0) return null;
                return (
                    <section key={p.key} data-testid={`rf-kind-${p.key}`} className="space-y-1.5">
                        <h4 className="m-0 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[14px] font-extrabold text-stone-900" style={{ background: p.tint }}>
                            <PartIcon part={p.key} size={18} />{partNameIn(p.key, language)}
                        </h4>
                        {lines.map(({ rec, text }) => <Line key={rec.key} rec={rec} text={text} tag={groups.tagOf(rec)} showWho={showWho} testId={`rf-kind-${p.key}-${recId(rec)}`} />)}
                    </section>
                );
            })}
            {(() => {
                const lines = newestFirst.flatMap(rec => { const text = blockersLineOf(rec.view.blockers); return text ? [{ rec, text }] : []; });
                if (lines.length === 0) return null;
                return (
                    <section data-testid="rf-kind-blockers" className="space-y-1.5">
                        <h4 className="m-0 inline-flex items-center gap-1.5 rounded-lg bg-rose-100 px-2 py-1 text-[14px] font-extrabold text-rose-900">{copy.stoppage}</h4>
                        {lines.map(({ rec, text }) => <Line key={rec.key} rec={rec} text={text} tag={groups.tagOf(rec)} showWho={showWho} testId={`rf-kind-blockers-${recId(rec)}`} />)}
                    </section>
                );
            })()}
        </div>
    );
};
