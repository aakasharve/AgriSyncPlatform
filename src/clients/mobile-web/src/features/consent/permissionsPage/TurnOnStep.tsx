// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "add trigger and then only start the app ...
// users will switch it on and let him switch it off from settings")
//
// THE ONE STEP BETWEEN THE PAGE AND THE APP. The switches open OFF, so this step offers them once, plainly, before the
// app starts. Two buttons of the SAME size: turn all three on, or go on as he is. Nothing turns on without a tap that
// says so, and the app never refuses to start. It records nothing itself.
// "Turn all three on" works only once the third card has been on screen (the page's own read-to-end rule); the refusal
// works from the start. Beside the buttons: what pressing either one records.
// The page's words come from `permissionsPageWords` - the same words `canonicalPermissionsPageText` hashes.

import React, { useRef } from 'react';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import PageSwitchCard from './PageSwitchCard';
import { scrollOn, useReadToEnd } from './useReadToEnd';
import type { PageSwitch, PermissionsPageWords } from './permissionsPageWords';

interface Props {
    words: PermissionsPageWords;
    /** The line under the title: it differs for a signed-in person, whose switches show what he has now. */
    note: string;
    choices: Record<PageSwitch['id'], boolean>;
    onFlip: (id: PageSwitch['id']) => void;
    onTurnAllOn: () => void;
    /** Goes on with the switches exactly as they stand. */
    onContinue: () => void;
    onBack: () => void;
    recording: boolean;
}

const BUTTON = 'flex min-h-[56px] w-full items-center justify-center gap-2 rounded-full px-4 text-[17px] font-black disabled:opacity-70';

const TurnOnStep: React.FC<Props> = ({ words: w, note, choices, onFlip, onTurnAllOn, onContinue, onBack, recording }) => {
    const picked = w.switches.some((s) => choices[s.id]);
    const boxRef = useRef<HTMLDivElement | null>(null);
    const { reachedEnd } = useReadToEnd(boxRef, 'turn-on');

    return (
        <div data-testid="permissions-turn-on" className="flex min-h-0 flex-1 flex-col">
            <div ref={boxRef} data-testid="permissions-turn-on-scroll"
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-[calc(0.75rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))]">
                <div className="mx-auto max-w-[560px] pb-6">
                    <button type="button" data-testid="permissions-turn-on-back" onClick={onBack} disabled={recording}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-2 text-[15px] font-bold text-emerald-800">
                        <ArrowLeft size={18} aria-hidden="true" />{w.turnOn.back}
                    </button>
                    <h2 id="permissions-turn-on-title" className="m-0 mt-2 text-[23px] font-black leading-tight text-stone-900">{w.turnOn.title}</h2>
                    <p data-testid="permissions-turn-on-note" className="m-0 mt-2 text-[15.5px] font-medium leading-[1.7] text-stone-800">{note}</p>
                    {w.switches.map((s) => (
                        <PageSwitchCard key={s.id} item={s} on={choices[s.id]} onFlip={() => onFlip(s.id)} disabled={recording} />
                    ))}
                </div>
            </div>
            <footer className="border-t border-stone-200 bg-white/95 px-4 pt-2 pb-[calc(0.85rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] shadow-[0_-8px_18px_-10px_rgba(0,0,0,0.2)]">
                <div className="mx-auto max-w-[560px] space-y-2">
                    <p data-testid="permissions-turn-on-records" className="m-0 text-[13px] leading-snug text-stone-700">{w.turnOn.records}</p>
                    <button type="button" data-testid="permissions-turn-on-all" data-ready={reachedEnd ? 'yes' : 'no'}
                        onClick={() => (reachedEnd ? onTurnAllOn() : scrollOn(boxRef.current))} disabled={recording}
                        className={`${BUTTON} ${reachedEnd
                            ? 'bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500 text-white shadow-[0_12px_28px_-10px_rgba(4,120,87,0.6)]'
                            : 'bg-stone-300 text-stone-800'}`}>
                        {recording ? w.saving : reachedEnd ? w.turnOn.all : w.readFirst}
                        {!recording && !reachedEnd && <ChevronDown size={19} aria-hidden="true" />}
                    </button>
                    <button type="button" data-testid="permissions-turn-on-skip" onClick={onContinue} disabled={recording}
                        className={`${BUTTON} bg-white text-emerald-900 ring-2 ring-inset ring-emerald-600`}>
                        {picked ? w.turnOn.keepPicked : w.turnOn.notNow}
                    </button>
                </div>
            </footer>
        </div>
    );
};

export default TurnOnStep;
