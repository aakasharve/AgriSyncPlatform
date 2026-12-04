// spec: plr-d10-redesign-real-integration-2026-10-25 (lane GRP-1b, founder 20 Nov "No, build it now"; register F305) - what a "save group" or a
// "remove group" tap changes on the server: only the plots whose label really moves, one by one, stopping at the first refusal.
import { describe, expect, it, vi } from 'vitest';
import { changesToSave, removalOf, saveGroupChanges } from '../groupChanges';

const plot = (id: string, groupName?: string | null) => ({ id, name: id.toUpperCase(), groupName });

describe('changesToSave', () => {
    it('a new group: each chosen plot gets the name; a plot not chosen is not touched', () => {
        expect(changesToSave([plot('g1'), plot('g2', 'खालचा'), plot('g3', 'खालचा')], null, 'वरचा', ['g1', 'g2']))
            .toEqual([{ plotId: 'g1', groupName: 'वरचा' }, { plotId: 'g2', groupName: 'वरचा' }]);
    });

    it('editing: a renamed member moves, an unticked member is cleared, an unchanged one sends nothing', () => {
        const plots = [plot('g1', 'वरचा'), plot('g2', 'वरचा'), plot('g3')];
        expect(changesToSave(plots, 'वरचा', 'वरचा', ['g1', 'g3'])).toEqual([{ plotId: 'g2', groupName: null }, { plotId: 'g3', groupName: 'वरचा' }]);
        expect(changesToSave(plots, 'वरचा', 'विहीर', ['g1', 'g2'])).toEqual([{ plotId: 'g1', groupName: 'विहीर' }, { plotId: 'g2', groupName: 'विहीर' }]);
    });

    it('nothing moved: nothing to send', () => {
        expect(changesToSave([plot('g1', ' वरचा '), plot('g2')], 'वरचा', 'वरचा', ['g1'])).toEqual([]);
    });
});

describe('removalOf', () => {
    it('clears the label from the plots that carry it, and from no other', () => {
        expect(removalOf([plot('g1', 'वरचा'), plot('g2', 'खालचा'), plot('g3', 'वरचा')], 'वरचा'))
            .toEqual([{ plotId: 'g1', groupName: null }, { plotId: 'g3', groupName: null }]);
    });
});

describe('saveGroupChanges', () => {
    const changes = [{ plotId: 'g1', groupName: 'क' }, { plotId: 'g2', groupName: 'क' }, { plotId: 'g3', groupName: 'क' }];

    it('saves one after the other and says how many the server accepted', async () => {
        const save = vi.fn(async () => ({ saved: true as const, plot: {} as never }));
        expect(await saveGroupChanges(changes, save)).toEqual({ done: 3, total: 3, failure: null });
        expect(save.mock.calls).toEqual([['g1', 'क'], ['g2', 'क'], ['g3', 'क']]);
    });

    it('stops at the first one that was not saved, and says why', async () => {
        const save = vi.fn()
            .mockResolvedValueOnce({ saved: true, plot: {} })
            .mockResolvedValueOnce({ saved: false, reason: 'not_allowed' });
        expect(await saveGroupChanges(changes, save)).toEqual({ done: 1, total: 3, failure: 'not_allowed' });
        expect(save).toHaveBeenCalledTimes(2);
    });
});
