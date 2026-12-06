/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register S9 / G65, the phone half) - the task the open recording is
 * being made for, as the router holds it NOW. "काम झालं" keeps the reference with the router (`AppRouterContext.completingTask`);
 * the save path lives outside the router, so the router tells it here. Nothing is stored: no router, no task.
 */
import type { CompletingTask } from './completingTask';

type Provider = () => CompletingTask | null;

let provider: Provider | null = null;

/** The router's word for "which task is this recording for?" (`null` = the router is gone). */
export function setTaskBeingDoneProvider(next: Provider | null): void {
    provider = next;
}

export const taskBeingDone = (): CompletingTask | null => provider?.() ?? null;
