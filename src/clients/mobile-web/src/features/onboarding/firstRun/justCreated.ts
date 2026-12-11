// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec) - "अभिनंदन!" is for a farm made in THIS first run.
//
// The congratulation used to sit on the farm-name card's second card; the startup now has one fewer step and it lives on the
// "farm ready" screen with the first question. An owner who only signs in on a new phone (his farm made long ago) must not be
// congratulated, so the farm-name card notes the id of the farm it just made, here, and the screen congratulates only that
// farm. sessionStorage: it ends with the app session. It holds a farm id - never a name, never a number.
const KEY = 'agrisync:farm-just-created';

const session = (): Storage | null => {
    try {
        return typeof window === 'undefined' ? null : window.sessionStorage;
    } catch {
        return null;
    }
};

export function noteFarmJustCreated(farmId: string): void {
    try {
        session()?.setItem(KEY, farmId);
    } catch {
        /* storage blocked: the screen simply does not congratulate */
    }
}

export function peekFarmJustCreated(): string | null {
    try {
        return session()?.getItem(KEY) ?? null;
    } catch {
        return null;
    }
}

export function clearFarmJustCreated(): void {
    try {
        session()?.removeItem(KEY);
    } catch {
        /* nothing to clear */
    }
}
