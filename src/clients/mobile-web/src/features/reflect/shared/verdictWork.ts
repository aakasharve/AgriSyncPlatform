/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (founder D-205 = 1; review 5 Dec; doctrine P1, P4) - WHICH work a shared record's schedule
 * verdict is about, in the record's own work words. The server gives the verdict on one of the record's task lines and the
 * pull keeps that line's words (`PlotScheduleCheck.workLine`, the labels of `buildTaskPayloads`). Here they are matched
 * back to the item the record holds and named as the record's screens name it. '' = it cannot be named in this language:
 * then no verdict is shown, because an unnamed "on time" would read as a verdict on the whole record. Pure.
 */
import type { DailyLog } from '../../../domain/types/log.types';
import { labelIn, machineNameOf, workIn } from '../../logs/components/voiceResult/resultModel';
import { inputNamesOf } from '../../logs/components/voiceResult/productModel';
import { partNameIn } from '../../logs/components/voiceResult/partNames';
import { workTypeNameIn } from '../../../shared/names/namesIn';

const SPRAY = 'Spray ';
const FERTILIZER = 'Fertilizer ';
const MACHINERY = 'Machinery ';
/** The task line's stand-in when no product was named. */
const NO_PRODUCT = 'Input';

/** The one name all these items share; '' when there is none, or they differ. */
const oneName = (names: string[]): string => {
    const said = [...new Set(names)];
    return said.length === 1 ? said[0] : '';
};

export function verdictWorkName(record: DailyLog, line: string, language: string | null | undefined): string {
    const lang = language === 'en' ? 'en' : 'mr';
    // Crop work: the line is its first work type, else its title.
    const crop = (record.cropActivities ?? []).filter(a => a.plannedOnly !== true && (a.workTypes?.[0] || a.title) === line);
    if (crop.length > 0) return oneName(crop.map(a => workIn(lang, a.title, ...(a.workTypes ?? [])))) || workTypeNameIn(line, lang, { strict: true });
    if (line === 'Irrigation') return partNameIn('irrigation', lang);
    if (line === 'Observation') return partNameIn('observation', lang);
    if (line === 'Reminder') return partNameIn('planned', lang);
    const prefix = [SPRAY, FERTILIZER].find(p => line.startsWith(p));
    if (prefix) {
        const kind = workTypeNameIn(prefix === SPRAY ? 'Spraying' : 'Fertilizer application', lang);
        const product = line.slice(prefix.length).trim();
        const held = (record.inputs ?? []).filter(e => (e.productName || e.mix?.[0]?.productName || NO_PRODUCT) === product);
        const named = held.length > 0
            ? oneName(held.map(e => inputNamesOf(e, labelIn(lang))))
            : (product === NO_PRODUCT ? '' : labelIn(lang)(product));
        return named ? `${kind} (${named})` : kind;
    }
    if (line.startsWith(MACHINERY)) {
        const word = line.slice(MACHINERY.length).trim().toLowerCase();
        const held = (record.machinery ?? []).filter(e => [e.type, e.machineKind, e.implement].some(v => v?.trim().toLowerCase() === word));
        return oneName(held.map(e => machineNameOf(e, lang))) || partNameIn('machinery', lang);
    }
    return workTypeNameIn(line, lang, { strict: true });
}
