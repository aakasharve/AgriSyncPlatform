// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane B1, 10 Dec).
//
// A worker who scans the owner's QR and has a number the server does not know yet reaches the server's pilot-code gate
// (lane A) - and this page has no field for the code. Whatever the server answers, the page must not say "the OTP could not
// be sent" (false: it was refused for a different reason). It says what is true, in the screen's own language.
import { describe, expect, it } from 'vitest';
import { joinLandingCopy, otpSendProblem, otpVerifyProblem } from '../joinLandingCopy';

describe('the QR join page and the pilot code', () => {
    it.each(['PILOT_CODE_REQUIRED', 'PILOT_CODE_INVALID', 'PILOT_CODE_USED'])('a %s refusal of the send says the code is needed, whatever the status', (error) => {
        for (const status of [400, 403, 409, 422]) {
            expect(otpSendProblem({ error, message: 'Pilot code required', status })).toEqual({ key: 'pilotCodeNeeded' });
        }
    });

    it.each(['PILOT_CODE_REQUIRED', 'PILOT_CODE_INVALID', 'PILOT_CODE_USED'])('a %s refusal of the verify is the same line', (error) => {
        expect(otpVerifyProblem({ error, message: 'x', status: 400 })).toEqual({ key: 'pilotCodeNeeded' });
    });

    it('other refusals keep their old meaning: too many, and the server\'s own words for the catch-all', () => {
        expect(otpSendProblem({ error: 'otp.rate_limited', message: 'slow down', status: 429 })).toEqual({ key: 'sendTooMany' });
        expect(otpSendProblem({ error: 'something', message: 'Boom', status: 500 })).toEqual({ key: 'sendFailed', server: 'Boom' });
        expect(otpVerifyProblem({ error: 'otp.mismatch', status: 401 })).toEqual({ key: 'wrongCode' });
        expect(otpVerifyProblem({ error: 'otp.expired', status: 410 })).toEqual({ key: 'otpStale' });
    });

    it('the line is in ONE language each and never the false "OTP could not be sent"', () => {
        const mr = joinLandingCopy('mr').errors;
        const en = joinLandingCopy('en').errors;
        expect(mr.pilotCodeNeeded).toBe('नवीन खातं उघडण्यासाठी श्रमसफलने दिलेला कोड लागतो. कोड देणाऱ्याशी बोला.');
        expect(mr.pilotCodeNeeded).not.toMatch(/[A-Za-z]/);
        expect(en.pilotCodeNeeded).not.toMatch(/[ऀ-ॿ]/);
        expect(mr.pilotCodeNeeded).not.toBe(mr.sendFailed);
        expect(en.pilotCodeNeeded).not.toBe(en.sendFailed);
    });
});
