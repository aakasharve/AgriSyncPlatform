import { describe, expect, it } from 'vitest';
import { farmNameFallback, needsFarmCode, tellFarmsApart } from '@/lib/farmNames';

const farms = (...rows: [string, string][]) => new Map(rows.map(([id, name]) => [id, { name, ownerPhone: null }]));
const shown = (m: Map<string, { name: string }>) => [...m.values()].map((f) => f.name);

describe('farms are told apart by what is written, never merged', () => {
  it('adds the farm code only to a name that two farms share, whatever the spaces or letter case', () => {
    const out = tellFarmsApart(farms(
      ['11111111-aaaa', 'माझं शेत'], ['22222222-aaaa', ' माझं  शेत '], ['33333333-aaaa', 'Shinde Farm'], ['44444444-aaaa', 'shinde farm'],
      ['55555555-aaaa', 'Jadhav शेत No. 2'],
    ));
    expect(out.size).toBe(5);
    expect(shown(out)).toEqual(['माझं शेत #11111111', 'माझं  शेत #22222222', 'Shinde Farm #33333333', 'shinde farm #44444444', 'Jadhav शेत No. 2']);
    expect(shown(out).map(needsFarmCode)).toEqual([true, true, true, true, false]);
  });

  it('says a farm has no name yet, and never touches a hidden name', () => {
    expect(shown(tellFarmsApart(farms(['66666666-aaaa', '  '], ['77777777-aaaa', '**redacted**'], ['88888888-aaaa', '**redacted**']))))
      .toEqual(['No farm name yet #66666666', '**redacted**', '**redacted**']);
    expect(farmNameFallback('', '66666666-aaaa', 'x')).toBe('No farm name yet #66666666');
    // Hidden, or not loaded: not the same thing as "no name".
    expect(farmNameFallback('**redacted**', '66666666-aaaa', '66666666…')).toBe('66666666…');
    expect(farmNameFallback(null, '66666666-aaaa', '66666666…')).toBe('66666666…');
  });
});
