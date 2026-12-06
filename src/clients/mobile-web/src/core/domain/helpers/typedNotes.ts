/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * register G31 / G65 (B4; doctrine P8) - a record made from words he TYPED has no voice anywhere in it. Every note of it carries
 * the typed source ('manual': the phone's typed value, and what the server itself falls back to for typed words), whatever the
 * factory or the parse put there; a reminder note the factory wrapped no longer says it came from voice.
 *
 * Applied only to what is built from NEW typed words. A record already saved keeps the source it was saved with, and a note
 * that carries none keeps none (absent = not stated).
 */
import type { DailyLog } from '../../../types';

/** The factory's own English wrapper on a mirrored reminder note (`LogFactory`, `log-partition-builders`). */
const VOICE_WRAPPER = / \(Extracted from Voice\)$/;

export function asTypedNotes(log: DailyLog): DailyLog {
    if (!log.observations?.length) return log;
    return {
        ...log,
        observations: log.observations.map(note => ({
            ...note,
            source: 'manual' as const,
            ...(note.textCleaned && { textCleaned: note.textCleaned.replace(VOICE_WRAPPER, '') }),
        })),
    };
}
