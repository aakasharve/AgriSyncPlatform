/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: R14-TEST-BUILD-REVIEW-REPAIR-PLAN-2026-12-14 (A1c, design A0 §m) - the job cards of the labour part, one per part of the total
 * he said (or one per row when he said parts and no total), in the order he said them: "१० जण · सरी काढणे". Drawn inside the labour
 * part of "यातून काय समजलं" (`SavedPartsGrid`), under its total line. Nothing here is a number the app made (P4).
 */
import React from 'react';
import type { LabourCard } from '../voiceResult/labourParts';
import { savedWords } from './savedCopy';

export interface LabourPartsCardsProps {
    cards: readonly LabourCard[];
    language: string | null | undefined;
}

export const LabourPartsCards: React.FC<LabourPartsCardsProps> = ({ cards, language }) => {
    const SW = savedWords(language);
    if (cards.length === 0) return null;
    return (
        <ul className="m-0 mt-1 flex list-none flex-col gap-1 p-0" data-testid="vr2-labour-cards">
            {cards.map((card, i) => (
                <li key={i} data-testid={`vr2-labour-card-${i}`}
                    className="rounded-[10px] border border-[#F2D68A] bg-white/85 px-2.5 py-1 text-[14px] font-extrabold leading-snug text-[#1C1917] [overflow-wrap:anywhere]">
                    {card.count ? SW.labourPartLine(card.count, card.work) : card.work}
                </li>
            ))}
        </ul>
    );
};

export default LabourPartsCards;
