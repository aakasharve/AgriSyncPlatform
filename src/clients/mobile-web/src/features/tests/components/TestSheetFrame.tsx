/**
 * spec: plr-d10-redesign-real-integration-2026-10-25 (WP-5 places) — the bottom sheet both चाचण्या sheets sit
 * in (नमुना घेतला, निकाल नोंदवा): a dimmed backdrop that closes it, the icon + title, a Marathi close button,
 * and the test it is about. Presentational only. While saving, nothing outside the sheet's own buttons
 * closes it (the same guard each sheet had on its own).
 */
import React from 'react';
import { BackStrip } from '../../../shared/components/ui/BackStrip';
import { TitleBand } from '../../../shared/components/ui/TitleBand';
import type { DexieTestInstance } from '../../../infrastructure/storage/DexieDatabase';
import { IconDot, SANS, type Tone } from '../../../shared/components/ui/placeUi';
import { formatDayKey, testName, whereLine } from './testView';

interface TestSheetFrameProps {
    title: string;
    icon: React.ReactNode;
    tone: Tone;
    onClose: () => void;
    /** True while saving: the backdrop and the close button do nothing. */
    busy: boolean;
    testId: string;
    children: React.ReactNode;
}

export const TestSheetFrame: React.FC<TestSheetFrameProps> = ({ title, icon, tone, onClose, busy, testId, children }) => (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-stone-900/50 backdrop-blur-sm sm:items-center"
        onClick={busy ? undefined : onClose} style={{ fontFamily: SANS }}>
        <div role="dialog" aria-modal="true" aria-label={title} data-testid={testId}
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[2rem] bg-white px-5 pb-6 pt-0 shadow-2xl sm:rounded-3xl"
            onClick={e => e.stopPropagation()}>
            {/* r18 W10.2 (titles page A4): the name in the middle of the band under the grab handle; the × goes, the strip at the bottom closes. */}
            <div className="-mx-5"><TitleBand variant="sheet" title={title} left={<IconDot tone={tone}>{icon}</IconDot>} testId={`${testId}-title`} /></div>
            {children}
            <BackStrip onBack={onClose} disabled={busy} aboveTabs={false} testId={`${testId}-back`} />
        </div>
    </div>
);

/** Which test the sheet is about: what, where, and the planned day. */
export const SheetTestSummary: React.FC<{ instance: DexieTestInstance; name?: string }> = ({ instance, name }) => {
    const where = whereLine(instance);
    const due = formatDayKey(instance.plannedDueDate);
    return (
        <div className="mt-4 rounded-2xl bg-stone-50 p-3 ring-1 ring-stone-200">
            <p className="m-0 truncate text-[16px] font-extrabold text-stone-900">{name ?? testName(instance)}</p>
            {(where || due) && (
                <p className="m-0 text-[13.5px] font-semibold text-stone-600">
                    {[where, due && `ठरलेली तारीख ${due}`].filter(Boolean).join(' · ')}
                </p>
            )}
        </div>
    );
};
