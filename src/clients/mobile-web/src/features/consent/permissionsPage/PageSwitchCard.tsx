// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A)
//
// One optional switch with its words, as the permissions page and its turn-on step draw it. It owns no state.

import React from 'react';
import type { PageSwitch } from './permissionsPageWords';

interface Props {
    item: PageSwitch;
    on: boolean;
    onFlip: () => void;
    disabled: boolean;
}

const PageSwitchCard: React.FC<Props> = ({ item, on, onFlip, disabled }) => (
    <div className="mt-2 rounded-2xl bg-white p-3 ring-1 ring-stone-200">
        <div className="flex items-center gap-3">
            <span id={`permissions-switch-${item.id}-title`} className="flex-1 text-[15px] font-extrabold leading-snug text-stone-900">{item.title}</span>
            {/* The button is the 44 px touch target (the app gives every button that height); the track inside it is the switch. */}
            <button type="button" role="switch" aria-checked={on} aria-labelledby={`permissions-switch-${item.id}-title`}
                data-testid={`permissions-switch-${item.id}`} onClick={onFlip} disabled={disabled}
                className="flex h-11 w-14 shrink-0 items-center justify-center">
                <span aria-hidden="true" className={`relative block h-8 w-14 rounded-full transition-colors ${on ? 'bg-emerald-600' : 'bg-stone-300'}`}>
                    <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-[left] ${on ? 'left-7' : 'left-1'}`} />
                </span>
            </button>
        </div>
        <p className="m-0 mt-1 text-[13.5px] leading-relaxed text-stone-700">{item.body}</p>
    </div>
);

export default PageSwitchCard;
