/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (WP-5 places) — one test on चाचण्या, in the approved card
 * (PLR-D9 `PlacePages.TestsPage`): what, where, when, the result line when the phone holds one, the state chip,
 * and ONE big button for the next real step. It was a bilingual "Due · बाकी / Mark collected · नमुना घेतला"
 * card; the words now come from `testView.ts`.
 *
 * State → button (unchanged mapping, CEI §4.5 / 4.2.1):
 *   करायची आहे / वेळ उलटून गेली → "नमुना घेतला" (opens the confirm sheet)
 *   नमुना घेतला                 → "निकाल नोंदवा" (opens the result sheet)
 *   निकाल आला                  → "निकाल पहा"   (opens the test's own page)
 *   सूट दिली                    → no button
 * The whole card used to be a second, invisible tap target doing the same thing; now the button is the one
 * place to tap. No button is drawn without a handler (P5). Server words (protocol name, stage, parameter codes)
 * are shown as they come.
 *
 * spec: plr-d10 (test app register G21; founder D-20; words P25, PROPOSED) - "sample sent". A collected test whose
 * sample the server has not recorded as sent also offers a second, quieter button "नमुना पाठवला" (confirm sheet →
 * `markSampleSent`); the first button, "निकाल नोंदवा", is unchanged and stays where it was. Once the server has
 * recorded it the button is gone and the card says "नमुना पाठवला · ‹day›" and "लॅबचा निकाल यायचा आहे" - the day is the
 * server's `sentAtUtc`, never the phone's clock. No lab name. Not drawn without an `onSend` handler (P5).
 */
import React from 'react';
import { CheckCircle2, CircleMinus, Clock3, FlaskConical, TestTube, TriangleAlert } from 'lucide-react';
import type { DexieTestInstance, DexieTestProtocol } from '../../../infrastructure/storage/DexieDatabase';
import { BigButton, Chip, GlassCard, IconDot } from '../../../shared/components/ui/placeUi';
import {
    ACTION_LABEL, SAMPLE_SENT_WORDS, STATE_VIEW, canMarkSampleSent, kindLine, paramsLine, resultLine, sentLine, stateOf,
    testName, whenLine, whereLine,
    type TestState,
} from './testView';

const STATE_ICON: Record<TestState, React.ReactNode> = {
    overdue: <TriangleAlert size={14} aria-hidden="true" />,
    due: <Clock3 size={14} aria-hidden="true" />,
    collected: <TestTube size={14} aria-hidden="true" />,
    reported: <CheckCircle2 size={14} aria-hidden="true" />,
    waived: <CircleMinus size={14} aria-hidden="true" />,
};

/** The state chip, shared with the test's own page. */
export const StateChip: React.FC<{ state: TestState }> = ({ state }) => (
    <Chip tone={STATE_VIEW[state].tone}>{STATE_ICON[state]}{STATE_VIEW[state].label}</Chip>
);

interface TestInstanceCardProps {
    instance: DexieTestInstance;
    /** Optional — if known, used for the parameter summary line. */
    protocol?: DexieTestProtocol;
    plotName?: string;
    onAction?: (instance: DexieTestInstance) => void;
    /** Opens the "sample sent" confirm sheet. The button is not drawn without it (P5). */
    onSend?: (instance: DexieTestInstance) => void;
}

const TestInstanceCard: React.FC<TestInstanceCardProps> = ({ instance, protocol, plotName, onAction, onSend }) => {
    const state = stateOf(instance.status) ?? 'due';
    const view = STATE_VIEW[state];
    const name = testName(instance, protocol);
    const kind = kindLine(instance, name);
    const where = whereLine(instance, plotName);
    const when = whenLine(instance);
    const params = paramsLine(protocol);
    const result = resultLine(instance.results);
    const action = ACTION_LABEL[state];
    const sent = sentLine(instance);

    return (
        <GlassCard testId={`test-card-${instance.id}`}>
            <div className="flex items-start gap-3">
                <IconDot tone={view.tone}><FlaskConical size={22} aria-hidden="true" /></IconDot>
                <div className="min-w-0 flex-1">
                    <p className="m-0 text-[16px] font-extrabold leading-snug text-stone-900">{name}</p>
                    {kind && <p className="m-0 text-[12.5px] font-bold text-stone-500">{kind}</p>}
                    {where && <p className="m-0 text-[13.5px] font-semibold text-stone-600">{where}</p>}
                    {when && <p className="m-0 text-[13.5px] font-semibold text-stone-600" data-testid={`test-when-${instance.id}`}>{when}</p>}
                    {sent && (
                        <>
                            <p className="m-0 text-[13.5px] font-bold text-blue-800" data-testid={`test-sent-${instance.id}`}>{sent}</p>
                            <p className="m-0 text-[13.5px] font-semibold text-stone-600" data-testid={`test-sent-state-${instance.id}`}>{SAMPLE_SENT_WORDS.mr.waiting}</p>
                        </>
                    )}
                    {params && <p className="m-0 mt-0.5 text-[12.5px] font-semibold text-stone-500">{params}</p>}
                    {result && (
                        <p className="m-0 mt-1.5 rounded-xl bg-emerald-50 p-2 text-[13.5px] font-bold leading-snug text-emerald-900" data-testid={`test-result-${instance.id}`}>
                            {result}
                        </p>
                    )}
                </div>
                <StateChip state={state} />
            </div>
            {action && onAction && (
                <div className="mt-3">
                    <BigButton onClick={() => onAction(instance)} tone={state === 'reported' ? 'white' : 'green'} testId={`test-action-${instance.id}`}>
                        {action}
                    </BigButton>
                </div>
            )}
            {onSend && canMarkSampleSent(instance) && (
                <div className="mt-2">
                    <BigButton onClick={() => onSend(instance)} tone="white" testId={`test-send-${instance.id}`}>
                        {SAMPLE_SENT_WORDS.mr.action}
                    </BigButton>
                </div>
            )}
        </GlassCard>
    );
};

export default TestInstanceCard;
