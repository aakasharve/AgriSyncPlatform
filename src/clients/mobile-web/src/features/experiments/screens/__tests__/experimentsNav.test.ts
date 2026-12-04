// spec: farmer-experiments-fis-2026-11-30 (Task P5) - the one-shot open note, and the waiting Sathi work started once at app start.
import { describe, expect, it, vi } from 'vitest';
import { requestExperimentsOpen, startExperimentsWorkerOnce, takeExperimentsRequest } from '../../experimentsNav';

describe('experimentsNav', () => {
    it('a request is read once', () => {
        requestExperimentsOpen({ experimentId: 'e1', deck: 'observation' });
        expect(takeExperimentsRequest()).toEqual({ experimentId: 'e1', deck: 'observation' });
        expect(takeExperimentsRequest()).toBeNull();
    });

    it('the waiting work is not started with the switch off, and is started once with it on', () => {
        const install = vi.fn();
        expect(startExperimentsWorkerOnce(false, install)).toBe(false);
        expect(install).not.toHaveBeenCalled();
        expect(startExperimentsWorkerOnce(true, install)).toBe(true);
        expect(startExperimentsWorkerOnce(true, install)).toBe(false);
        expect(install).toHaveBeenCalledTimes(1);
    });
});
