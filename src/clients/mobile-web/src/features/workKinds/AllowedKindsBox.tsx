/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (W5.2, D-243; approved R18 picture 8, "Mukadam's mic page") - limits before he speaks. On the mic page of a
 * seat the owner limited to some kinds of work, one clear box names the only work he may record (a chip per kind), says that an observation
 * and tomorrow's work are always open, and names what is closed. Nothing is drawn for a seat that may record every kind, or when the phone
 * does not know (`null`): the server still checks every note after it is said.
 */
import React from 'react';
import { Droplets, FlaskConical, Lock, ShieldCheck, Sprout, Tractor, Users, Wallet, type LucideIcon } from 'lucide-react';
import { useOptionalLanguage } from '../../i18n/LanguageContext';
import type { WorkKind } from '../../core/session/workKinds';
import { kindName, limitWords, limitsKinds, splitKinds } from './workKindWords';

const SANS = "'Noto Sans Devanagari', sans-serif";

const KIND_ICON: Readonly<Record<WorkKind, LucideIcon>> = {
    cropActivities: Sprout,
    irrigation: Droplets,
    inputs: FlaskConical,
    labour: Users,
    machinery: Tractor,
    activityExpenses: Wallet,
};

export const AllowedKindsBox: React.FC<{ allowed: ReadonlySet<WorkKind> | null }> = ({ allowed }) => {
    const language = useOptionalLanguage()?.language;
    if (!limitsKinds(allowed)) return null;
    const w = limitWords(language);
    const { open, closed } = splitKinds(allowed);
    return (
        <div data-testid="allowed-kinds" className="rounded-[18px] border-2 border-blue-300 bg-blue-50 px-3 py-2.5" style={{ fontFamily: SANS }}>
            <p className="m-0 flex items-center gap-[7px] text-[15.5px] font-extrabold leading-snug text-blue-900">
                <ShieldCheck size={18} className="shrink-0" aria-hidden="true" />{w.onlyThese}
            </p>
            {open.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-[7px]">
                    {open.map(kind => {
                        const Icon = KIND_ICON[kind];
                        return (
                            <span key={kind} data-testid={`allowed-kind-${kind}`}
                                className="inline-flex min-h-[38px] items-center gap-[5px] rounded-full border-2 border-emerald-600 bg-white px-[13px] text-[15.5px] font-extrabold text-emerald-800">
                                <Icon size={16} aria-hidden="true" />{kindName(kind, language)}
                            </span>
                        );
                    })}
                </div>
            )}
            <p className="m-0 mt-2 text-[13.5px] font-bold leading-snug text-blue-800">{w.alwaysOpen}</p>
            <p data-testid="allowed-kinds-closed" className="m-0 mt-1.5 flex items-start gap-1.5 text-[13px] font-bold leading-snug text-stone-600">
                <Lock size={14} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{w.closedLine(closed)}</span>
            </p>
        </div>
    );
};

export default AllowedKindsBox;
