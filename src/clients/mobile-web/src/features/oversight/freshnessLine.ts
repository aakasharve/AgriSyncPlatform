/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * In-app test 30 Nov (item 10) - the freshness sentence ("आज सकाळी 11:00 पर्यन्तची कामे दिसत आहेत. इंटरनेट सुरू आहे का बघा.") told the
 * farmer to check his internet even while the phone was online and had synced seconds ago. The connectivity hint is now said only when
 * there is a reason to: the phone says it is offline, the last sync is stale, or no last-sync instant can be stated at all.
 *
 * No new wording: the line without the hint is the FIRST sentence of the same approved template (`dataFreshnessTranslations`), and the
 * line with it is that template whole. Pure; the clock and the online flag are passed in.
 */
import type { Language } from '../../i18n/language';
import { resolveDataFreshnessString } from '../../i18n/dataFreshnessTranslations';
import { formatOversightTemplate } from './formatOversightTemplate';
import { formatUpToWhen } from './formatUpToWhen';

/** The phone syncs every 15 seconds while it is open; five minutes with no sync is not a pause between two cycles. */
export const SYNC_STALE_AFTER_MS = 5 * 60 * 1000;

/** Is the last sync older than `SYNC_STALE_AFTER_MS` (or not a readable instant, or in the future)? */
export function isSyncStale(lastSyncAt: string | null | undefined, nowMs: number): boolean {
    const at = lastSyncAt ? Date.parse(lastSyncAt) : Number.NaN;
    return !Number.isFinite(at) || at > nowMs || nowMs - at > SYNC_STALE_AFTER_MS;
}

/** The first sentence of a two-sentence template, with its full stop. */
const firstSentence = (template: string): string => {
    const end = template.indexOf('. ');
    return end < 0 ? template : template.slice(0, end + 1);
};

export function freshnessLine(language: Language, lastSyncAt: string | null | undefined, online: boolean, now: Date = new Date()): string {
    const upToWhen = formatUpToWhen(lastSyncAt, language, now);
    if (upToWhen === null) return resolveDataFreshnessString(language, 'showingWorkUpToUnknown');
    const whole = resolveDataFreshnessString(language, 'showingWorkUpTo');
    const hint = !online || isSyncStale(lastSyncAt, now.getTime());
    return formatOversightTemplate(hint ? whole : firstSentence(whole), { when: upToWhen });
}
