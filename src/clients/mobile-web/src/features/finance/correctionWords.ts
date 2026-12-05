/**
 * spec: plr-d10 lane G-MONEY, second independent review (findings 1, 2) - the words of a correction. PROPOSED (Marathi).
 */
import type { CorrectionMark } from './ownCorrections';

export const CORRECTION_MARK_WORDS: Record<CorrectionMark, string> = {
    waiting: 'दुरुस्ती पाठवायची बाकी',
    refused: 'दुरुस्ती स्वीकारली नाही',
};

/** Said under an amount box that is empty, zero or less: neither correction surface saves it. */
export const CORRECTION_AMOUNT_PROBLEM = 'रक्कम ० पेक्षा जास्त हवी.';
