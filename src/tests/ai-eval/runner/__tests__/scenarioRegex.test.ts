// Every `regex:` tolerance in a scenario must compile as a JavaScript RegExp, because
// tolerances.ts builds it with `new RegExp(rule.regex)` and a bad one throws, failing the
// whole scenario as an "error" without comparing anything.
//
// 15 Dec 2026 (R14 D3): two R14 scenarios carried `(?i)urea|युरिया`. That is .NET/PCRE inline-flag
// syntax, which JavaScript rejects ("Invalid group"). The 14 Dec live run never reached the check,
// because the model call failed first; the 15 Dec run on Sarvam did.
//
// spec: r14-test-build-review-repair-plan-2026-12-14

import { describe, it, expect } from 'vitest';
import { loadAllScenarios } from '../loader';

describe('scenario regex tolerances', () => {
  it('every regex tolerance compiles as a JavaScript RegExp', () => {
    const broken: string[] = [];
    for (const s of loadAllScenarios()) {
      for (const [field, rule] of Object.entries(s.tolerances ?? {})) {
        if (rule && typeof rule === 'object' && 'regex' in rule) {
          try {
            new RegExp((rule as { regex: string }).regex);
          } catch (e) {
            broken.push(`${s.bucket}/${s.id} ${field}: ${(e as Error).message}`);
          }
        }
      }
    }
    expect(broken).toEqual([]);
  });
});
