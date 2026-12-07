/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - one place for warnings (founder, 7 Dec 2026, choice 1): लक्ष द्या's
 * red box. "तुमच्यासाठी बाकी" and the one number at the top, then one white row for each kind that waits. Presentational;
 * no number is drawn when not everything could be read (`total` null).
 */
import React from 'react';
import { ChevronRight, TriangleAlert } from 'lucide-react';
import { Tap } from '../../../shared/components/ui/placeUi';
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';
import { resolveOversightString } from '../../../i18n/oversightTranslations';
import type { WaitingKey, WaitingRow } from '../waitingSummary';

const OTHER_INK = '#292524';
const INK: Partial<Record<WaitingKey, string>> = { approvals: '#9A3412', late: '#991B1B' };

const WaitingBox: React.FC<{ rows: readonly WaitingRow[]; total: number | null; onOpen: (key: WaitingKey) => void }> = ({ rows, total, onOpen }) => (
    <section className="rounded-[14px] bg-[#991B1B] px-[7px] pb-[7px]" data-testid="waiting-box">
        <div className="flex min-h-[52px] items-center gap-3 px-2 text-white">
            <TriangleAlert size={19} aria-hidden="true" className="shrink-0 text-[#FDE047]" />
            <h2 className="m-0 min-w-0 flex-1 text-[16px] font-extrabold leading-snug">{resolveOversightString('mr', 'waitingLabel')}</h2>
            {total !== null && <span className="shrink-0 text-[28px] font-black leading-none" data-testid="waiting-total">{toDevanagariDigits(total)}</span>}
        </div>
        <div className="flex flex-col gap-1.5">
            {rows.map(row => (
                <Tap key={row.key} onClick={() => onOpen(row.key)} data-testid={`waiting-row-${row.key}`} rippleColor="rgba(41,37,36,0.1)"
                    className="flex min-h-[84px] w-full items-center gap-2.5 rounded-[11px] bg-white py-2 pl-1.5 pr-3 text-left">
                    <span className="w-[78px] shrink-0 text-center text-[34px] font-black leading-none" style={{ color: INK[row.key] ?? OTHER_INK }}>
                        {toDevanagariDigits(row.count)}
                    </span>
                    <span className="min-w-0 flex-1">
                        <span className="block text-[17px] font-extrabold leading-snug text-[#292524]">{row.title}</span>
                        <span className="mt-0.5 block text-[12.5px] font-semibold leading-snug text-stone-600">{row.hint}</span>
                    </span>
                    <ChevronRight size={20} aria-hidden="true" className="shrink-0 text-stone-500" />
                </Tap>
            ))}
        </div>
    </section>
);

export default WaitingBox;
