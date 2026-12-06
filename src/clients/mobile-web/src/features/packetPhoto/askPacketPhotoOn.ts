/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10 test app register G15 (founder 19 Nov) - is the farm's "ask for the product packet photo every time" switch ON, as the server's
 * last pull said it? The pull writes `accessScopes[].askPacketPhoto` ONLY while the switch is on, so only an explicit `true` is on: an absent
 * field, a null, a farm the phone has no scope for, or no pull yet are all OFF. Kept in its own tiny module so a screen that only needs the
 * answer (the product card) does not load the outbox code the switch uses.
 */
import { scopeForFarm, type StoredAccessScopes } from '../../infrastructure/storage/accessScopeStore';

export const askPacketPhotoOn = (stored: StoredAccessScopes | null | undefined, farmId: string | null | undefined): boolean =>
    scopeForFarm(stored ?? null, farmId)?.askPacketPhoto === true;
