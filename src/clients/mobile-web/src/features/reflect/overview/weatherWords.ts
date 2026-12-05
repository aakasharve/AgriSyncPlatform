/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-s4p-5dec (G8; audit 29 Nov A8; doctrine P1, P4) - the weather on a plot's card: the record's own
 * stamp, only when it was observed on the record's own day, and said as the FARM's weather (the provider is anchored
 * on the farm, so a reading is no plot's own measurement). A made-up (`mock`) reading, or one recorded against
 * another plot, is not drawn. Never `weatherSnapshot`, the phone's reading of "now". Pure. All words PROPOSED.
 */
import type { DailyLog } from '../../../domain/types/log.types';
import type { WeatherStamp } from '../../../domain/types/weather.types';
import { weatherOfRecordDay } from '../../../core/domain/services/recordWeather';
import { formatTemperature } from '../../../shared/utils/weatherFormatter';

type Lang = string | null | undefined;

const LABEL = { mr: 'शेताचं हवामान', en: 'Farm weather' } as const;
/** The server's own icon codes (its provider mapping), except `storm`, which it uses for two different things. */
const CONDITION_MR: Readonly<Record<string, string>> = {
    clear_day: 'निरभ्र', partly_cloudy: 'थोडं ढगाळ', cloudy: 'ढगाळ', fog: 'धुकं', rain: 'पाऊस', snow: 'बर्फ',
};
const DEVANAGARI = /[ऀ-ॿ]/;

/** The condition in this language; '' when there is none to say truthfully (the server's "Unknown", an unlisted icon). */
function conditionIn(stamp: WeatherStamp, language: Lang): string {
    const said = stamp.conditionText?.trim() ?? '';
    if (said === 'Unknown') return '';
    if (DEVANAGARI.test(said)) return language === 'en' ? '' : said;
    if (language === 'en') return said;
    if (stamp.iconCode === 'storm') return /thunder/i.test(said) ? 'वादळी पाऊस' : 'जोरदार पाऊस';
    return CONDITION_MR[stamp.iconCode] ?? '';
}

export interface CardWeather {
    /** Whose weather it is: the farm's. */
    label: string;
    temp: string;
    /** '' when there is no word for it. */
    condition: string;
}

/** The weather a plot's card may show for its records of the day; undefined when none of them holds one that is true of it. */
export function plotCardWeather(logs: readonly DailyLog[], plotId: string | undefined, language: Lang): CardWeather | undefined {
    for (const log of logs) {
        const stamp = weatherOfRecordDay(log.weatherStamp, log.date);
        if (!stamp || stamp.provider === 'mock' || (stamp.plotId && stamp.plotId !== plotId)) continue;
        return { label: LABEL[language === 'en' ? 'en' : 'mr'], temp: formatTemperature(stamp.tempC), condition: conditionIn(stamp, language) };
    }
    return undefined;
}
