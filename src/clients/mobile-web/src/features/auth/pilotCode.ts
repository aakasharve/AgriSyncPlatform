/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane B1) — the pilot code on the OTP calls.
 *
 * Pure helpers with no imports, so a test that replaces the OTP client with a stub still has them (and so the three screens
 * that read a refusal agree on what one is).
 */

/**
 * The three refusals of the pilot-code gate, exactly as the server writes them in `error` (lane A). Matched on the string,
 * never on the HTTP status: the status is the server's choice and may change; the string is the contract.
 */
export const PILOT_CODE_ERRORS = ['PILOT_CODE_REQUIRED', 'PILOT_CODE_INVALID', 'PILOT_CODE_USED'] as const;

/**
 * True for a refusal of the pilot-code gate. All three read the same to the farmer: one line (`authCopy().pilotCode.bad`).
 * A plain boolean, not a type guard: a guard would narrow the caller's own error type to `never` on the false branch.
 */
export const isPilotCodeRefusal = (value: unknown): boolean =>
    typeof value === 'object'
    && value !== null
    && typeof (value as { error?: unknown }).error === 'string'
    && (PILOT_CODE_ERRORS as readonly string[]).includes((value as { error: string }).error);

/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 B6, D-219) — WHICH refusal it is, for the number screen: 'required' (this
 * number has no account and no code was given: the code box opens with a plain line), 'invalid' or 'used' (the code he typed does not
 * work: the approved one line). Anything else is null. Matched on the string, like `isPilotCodeRefusal`.
 */
export const pilotCodeRefusalOf = (value: unknown): 'required' | 'invalid' | 'used' | null => {
    if (!isPilotCodeRefusal(value)) return null;
    switch ((value as { error: string }).error) {
        case 'PILOT_CODE_REQUIRED': return 'required';
        case 'PILOT_CODE_INVALID': return 'invalid';
        default: return 'used';
    }
};

/**
 * The typed code, trimmed, as a body fragment. Empty when there is nothing to send: the key is then LEFT OUT of the body, so a
 * returning farmer sends exactly the body the old app sent (P11) and the server never sees "" or null.
 */
export const pilotCodeField = (raw: string | undefined | null): { pilotCode: string } | Record<string, never> => {
    const code = raw?.trim();
    return code ? { pilotCode: code } : {};
};
