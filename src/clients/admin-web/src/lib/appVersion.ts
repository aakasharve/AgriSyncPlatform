/**
 * How a farmer-app version is worded, in one place (spec control-room-app-versions-2026-11-12).
 *
 * Every release up to 1.0.17 reports the same number, which was never a release. The server names
 * that number; a screen shows it as "1.0.17 or earlier" with the reported number beside it.
 */
export const LEGACY_LABEL = '1.0.17 or earlier';

/** The number old releases report, or null when the server did not send it: nothing is then relabelled. */
export function legacyNumberFrom(reported: unknown): string | null {
  return typeof reported === 'string' && reported !== '' ? reported : null;
}

/** "reports as 0.9.0" for the number old releases report; null for every other version. */
export function legacyNote(appVersion: string, legacyNumber: string | null): string | null {
  return legacyNumber !== null && appVersion === legacyNumber ? `reports as ${legacyNumber}` : null;
}

/** What a screen shows for a version: its own number, or the label for the number old releases report. */
export function versionLabel(appVersion: string, legacyNumber: string | null): string {
  return legacyNote(appVersion, legacyNumber) !== null ? LEGACY_LABEL : appVersion;
}
