/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: farmer-experiments-fis-2026-11-30 (founder D-208, Task T1) - प्रयोग on a person's team card: may he START an experiment on this farm.
 * An owner or co-owner always may (one line, no switch). For anyone else the server's default is off, but NOTHING the server sends today tells this
 * phone another seat's current value (not the roster row, not the pull). So a switch is drawn only for a value this phone was really given; without
 * one the card says it does not know, and offers the two choices as what they are: requests. Never "off" by guess.
 *
 * spec: r18-build-plan-2026-12-31 (W4.1, D-242) - for a कामगार the same switch also decides whether he SEES शेतीतील प्रयोग (the server's
 * `SeesExperiments`), so his card says both: "प्रयोग दाखवा आणि सुरू करू द्या" and what turning it on does. A मुकादम (or any other seat)
 * always sees them, so his card keeps the start-only words: saying "show" there would not be true.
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
        workerLabel: 'प्रयोग दाखवा आणि सुरू करू द्या', // APPROVED R18 picture 7 (D-242)
        workerSub: (name: string) => `चालू केलं की ${name}ला शेतीतील प्रयोग दिसतील आणि तो नवा प्रयोग सुरू करू शकेल.`, // APPROVED R18 picture 7
    },
    // PROPOSED (English)
    en: {
        label: 'May start experiments',
        always: 'Owners can always start experiments',
        unknown: 'This phone cannot tell whether it is on or off now.',
        turnOn: 'Turn on',
        turnOff: 'Turn off',
        workerLabel: 'Show experiments and let him start one', // PROPOSED (English twin of R18 picture 7)
        workerSub: (name: string) => `When it is on, ${name} sees the farm experiments and can start a new one.`, // PROPOSED (English)
    },
} as const;

export const ExperimentStartRow: React.FC<{
    memberId: string;
    access: ExperimentStartAccess;
    busy: boolean;
    /** The person's seat ('Worker' = कामगार) and name: a कामगार's card names what the switch shows him (D-242). */
    role?: string | null;
    name?: string | null;
}> = ({ memberId, access, busy, role = null, name = null }) => {
    const w = WORDS[useOptionalLanguage()?.language === 'en' ? 'en' : 'mr'];
    if (access.always === true) {
        return <p className="m-0 text-[14px] font-bold leading-snug text-stone-900" data-testid={`experiment-start-always-${memberId}`}>{w.always}</p>;
    }
    const worker = role === 'Worker';
    const label = worker ? w.workerLabel : w.label;
    const who = name?.trim();
    // R18 phone test: under the switch the line starts where the switch's words start (its row's px-3); inside the box it is already in line.
    const sub = (inBox: boolean) => (worker && who
        ? <p className={`m-0 mt-1 ${inBox ? '' : 'px-3 '}text-[13px] font-semibold leading-snug text-stone-600`} data-testid={`experiment-start-sub-${memberId}`}>{w.workerSub(who)}</p>
        : null);
    if (access.value !== null) {
        return (
            <div data-testid={`experiment-start-${memberId}`} aria-busy={busy}>
                <SwitchRow on={access.value} onChange={on => { if (!busy) access.onChange(on); }} label={label} testId={`experiment-start-switch-${memberId}`} />
                {sub(false)}
            </div>
        );
    }
    return (
        // R18 phone test: drawn like the other rows of the card (the plot and kinds rows): the same box, a title row as tall, words that wrap.
        <div data-testid={`experiment-start-${memberId}`} className="space-y-1.5 rounded-2xl bg-white px-3 pb-2.5 ring-1 ring-stone-300">
            <p className="m-0 flex min-h-[48px] items-center gap-2 text-[15px] font-extrabold text-stone-900" data-testid={`experiment-start-title-${memberId}`}>
                <FlaskConical size={18} className="shrink-0 text-emerald-700" aria-hidden="true" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]" data-part="label">{label}</span>
            </p>
            {sub(true)}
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
