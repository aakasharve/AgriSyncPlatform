/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder 8 Dec 2026, draft v13 approved) — the one mark of "this was added later",
 * so what he actually told and what came from a question can be told apart: a purple pill that names where it came from, how, and
 * when (P8). The words are the design's; every part of it is what really happened.
 */
import React from 'react';
import { formatFarmerLogTime } from '../../../../core/navigation/helpers';
import { toDevanagariDigits } from '../../../../shared/utils/marathiDigits';

export const ADDED_FROM_QUESTION = 'प्रश्नावरून';

const HOW: Record<string, string> = { voice: 'आवाजाने', chip: 'दाबून' };

/** "प्रश्नावरून · आवाजाने · दुपारी १:४५"; a time that is not known is left out. */
export function addedLabel(from: string, mode: string, atIso: string | null | undefined): string {
    const time = atIso ? formatFarmerLogTime(atIso) : '';
    return [from, HOW[mode] ?? '', time ? toDevanagariDigits(time) : ''].filter(Boolean).join(' · ');
}

export const AddedMark: React.FC<{ label: string; testId?: string }> = ({ label, testId = 'pq-added-mark' }) => (
    <span data-testid={testId}
        className="inline-flex items-center self-start rounded-full bg-[#6D28D9] px-[9px] py-[2px] text-left text-[11.5px] font-extrabold leading-[1.5] text-white">
        + {label}
    </span>
);

export default AddedMark;
