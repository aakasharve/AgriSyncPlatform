/**
 * FARM NAMES AS FARMERS TYPE THEM (founder, 31 Dec 2026). A name is not a key: many farmers call their farm the same thing,
 * and a farm may have no name yet. Rows are always kept apart by farm id; this file is only about what is WRITTEN, so that two
 * farms never read as one.
 */

/** The first eight characters of a farm's id: enough to tell two farms apart, and the same on every page. */
export const farmCode = (farmId: string): string => farmId.slice(0, 8).toLowerCase();

export const NO_FARM_NAME = 'No farm name yet';

/** Spaces and letter case do not make two names different to a reader. */
const asRead = (name: string): string => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** What stands in for a farm's name: the plain words when the farm has none, else (name hidden or not loaded) `otherwise`. */
export function farmNameFallback(name: string | null | undefined, farmId: string, otherwise: string): string {
  return typeof name === 'string' && name.trim() === '' ? `${NO_FARM_NAME} #${farmCode(farmId)}` : otherwise;
}

/**
 * For a page that shows names and no phone number: a name two of its farms share gets the farm's code behind it, and a farm
 * with no name says so. A hidden name (`**redacted**`) is left as it is.
 */
export function tellFarmsApart<T extends { name: string }>(farms: ReadonlyMap<string, T>): Map<string, T> {
  const count = new Map<string, number>();
  for (const { name } of farms.values()) count.set(asRead(name), (count.get(asRead(name)) ?? 0) + 1);
  return new Map([...farms].map(([id, farm]) => {
    if (farm.name === '**redacted**') return [id, farm];
    if (farm.name.trim() === '') return [id, { ...farm, name: farmNameFallback(farm.name, id, '') }];
    return [id, (count.get(asRead(farm.name)) ?? 0) > 1 ? { ...farm, name: `${farm.name.trim()} #${farmCode(id)}` } : farm];
  }));
}

/** True for a name `tellFarmsApart` had to add a code to. */
export const needsFarmCode = (name: string): boolean => / #[0-9a-f]{8}$/.test(name);
