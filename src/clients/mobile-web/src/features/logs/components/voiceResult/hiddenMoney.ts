/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (R18 3-phone test, tests 4 T8 and N-J; founder 31 Dec: "money must not appear anywhere on a phone unless
 * the owner allowed it", his OWN notes included). Pure.
 *
 * The one mark for an amount the person holding this phone may not see (the seat's see-money answer, `mayShowFarmMoney`): "—", the mark
 * आढावा and the check screens already used. Never 0, never a made-up number. A खर्च line loses its amount and his phrase with it (the phrase
 * would repeat the amount); a machine's money (R15: shown WITH the machine) is left out of the machine's line (`partEntriesOf`).
 */

export const HIDDEN_MONEY = '—';

/** A खर्च line with its money left out: "—", and neither his phrase nor its pieces. */
export function withoutMoney<T extends { value: string | null; quote?: string; quoteParts?: string[] }>(entry: T): T {
    const { quoteParts: _pieces, ...rest } = entry;
    return { ...rest, value: HIDDEN_MONEY, quote: undefined } as T;
}
