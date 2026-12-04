/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: farmer-experiments-fis-2026-11-30 (founder D-208, Task T1) - प्रयोग on a person's team card: may he START an experiment on this farm.
 * An owner or co-owner always may (one line, no switch). For anyone else the server's default is off, but NOTHING the server sends today tells this
 * phone another seat's current value (not the roster row, not the pull). So a switch is drawn only for a value this phone was really given; without
 * one the card says it does not know, and offers the two choices as what they are: requests. Never "off" by guess.
 */
import React from 'react';
import { FlaskConical } from 'lucide-react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { SwitchRow, Tap } from '../../../shared/components/ui/placeUi';

export type ExperimentStartAccess =
    | { always: true }
    | { always: false; value: boolean | null; onChange: (on: boolean) => void };

const WORDS = {
    mr: {
        label: 'प्रयोग सुरू करू शकतो', // the build plan's words (Task T1)
        always: 'मालक नेहमी प्रयोग सुरू करू शकतात', // the build plan's words (Task T1)
        unknown: 'सध्या चालू आहे की बंद, ते या फोनवर कळत नाही.', // PROPOSED (Marathi)
        turnOn: 'चालू करा', // PROPOSED (Marathi)
        turnOff: 'बंद करा', // PROPOSED (Marathi)
    },
    // PROPOSED (English)
    en: {
        label: 'May start experiments',
        always: 'Owners can always start experiments',
        unknown: 'This phone cannot tell whether it is on or off now.',
        turnOn: 'Turn on',
        turnOff: 'Turn off',
    },
} as const;

export const ExperimentStartRow: React.FC<{ memberId: string; access: ExperimentStartAccess; busy: boolean }> = ({ memberId, access, busy }) => {
    const w = WORDS[useOptionalLanguage()?.language === 'en' ? 'en' : 'mr'];
    if (access.always === true) {
        return <p className="m-0 text-[14px] font-bold leading-snug text-stone-900" data-testid={`experiment-start-always-${memberId}`}>{w.always}</p>;
    }
    if (access.value !== null) {
        return (
            <div data-testid={`experiment-start-${memberId}`} aria-busy={busy}>
                <SwitchRow on={access.value} onChange={on => { if (!busy) access.onChange(on); }} label={w.label} testId={`experiment-start-switch-${memberId}`} />
            </div>
        );
    }
    return (
        <div data-testid={`experiment-start-${memberId}`} className="space-y-1.5 rounded-2xl bg-white px-3 py-2.5 ring-1 ring-stone-300">
            <p className="m-0 flex items-center gap-2 text-[15px] font-extrabold text-stone-900">
                <FlaskConical size={18} className="shrink-0 text-emerald-700" aria-hidden="true" />{w.label}
            </p>
            <p className="m-0 text-[13px] font-semibold leading-snug text-stone-600" data-testid={`experiment-start-unknown-${memberId}`}>{w.unknown}</p>
            <div className="flex flex-wrap gap-2">
                <Tap onClick={() => access.onChange(true)} disabled={busy} data-testid={`experiment-start-on-${memberId}`}
                    className="min-h-[44px] rounded-full border-2 border-emerald-600 bg-white px-4 text-[14px] font-extrabold text-emerald-800 disabled:opacity-60">
                    {w.turnOn}
                </Tap>
                <Tap onClick={() => access.onChange(false)} disabled={busy} data-testid={`experiment-start-off-${memberId}`}
                    className="min-h-[44px] rounded-full bg-white px-4 text-[14px] font-extrabold text-stone-700 ring-1 ring-stone-300 disabled:opacity-60">
                    {w.turnOff}
                </Tap>
            </div>
        </div>
    );
};

export default ExperimentStartRow;
