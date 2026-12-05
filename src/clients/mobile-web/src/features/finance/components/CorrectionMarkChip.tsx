/**
 * spec: plr-d10 lane G-MONEY, second independent review (findings 1, 2) - where his latest correction of an entry
 * stands, said on the entry's row: on its way, or not taken by the server. The split's own two words, said of a
 * correction (`questionWords`: वाटणी पाठवायची बाकी / वाटणी स्वीकारली नाही). Marathi, like the pages that show it.
 */
import React from 'react';
import { Chip, SANS } from '../../../shared/components/ui/placeUi';
import { CORRECTION_MARK_WORDS } from '../correctionWords';
import type { CorrectionMark } from '../ownCorrections';

export const CorrectionMarkChip: React.FC<{ mark: CorrectionMark | undefined; testId: string }> = ({ mark, testId }) => {
    if (!mark) return null;
    return (
        <span data-testid={testId} data-state={mark} lang="mr" style={{ fontFamily: SANS }}>
            <Chip tone={mark === 'refused' ? 'rose' : 'amber'}>{CORRECTION_MARK_WORDS[mark]}</Chip>
        </span>
    );
};
