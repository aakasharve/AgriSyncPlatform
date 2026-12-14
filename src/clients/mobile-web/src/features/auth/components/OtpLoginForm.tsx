/**
 * OtpLoginForm — phone number entry step of OTP-first auth.
 * Sends POST /user/auth/start-otp; on success hands off to OtpVerifyForm.
 *
 * Multi-tenant plan §3.6.
 * Design: emerald, one decision per screen. spec: plr-d10-redesign-real-integration-2026-10-25
 * (I16 — LANG-2): words in ONE language (`authCopy`), never Marathi and English side by side.
 */
import React, { useEffect, useRef, useState } from 'react';
import PhoneField from '../../../shared/components/PhoneField';
import { startOtp, type StartOtpResponse, type OtpError } from '../data/otpClient';
import { pilotCodeRefusalOf } from '../pilotCode';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { authCopy } from '../authCopy';
import { isPermissionsDeclined } from '../../consent/gate/useConsentBeforeOtp';

interface OtpLoginFormProps {
    /** `pilotCode` is what he typed in the code field ('' when nothing): the OTP step sends it again with the SMS code. */
    onOtpSent: (phone: string, response: StartOtpResponse, pilotCode: string) => void;
    /**
     * spec: plr-d10-x1-consent-tick-on-phone-screen-2026-10-25 — the page's consent tick,
     * rendered between the number and the button. The form stays consent-agnostic: it
     * only knows that something must be done before the number may leave the device.
     */
    consentSlot?: React.ReactNode;
    /** True while sending is not allowed yet (e.g. the consent box is not ticked). */
    sendBlocked?: boolean;
    /** Runs BEFORE `startOtp`; a throw means the number is not sent. */
    beforeSend?: () => Promise<void>;
    /** Shown when `beforeSend` throws. */
    beforeSendFailedMessage?: string;
    /** The number as typed — the page's consent belongs to the number it was given for. */
    onPhoneChange?: (phone: string) => void;
    /**
     * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane JOIN, V1-A) — the joining flow's number screen says
     * "पुढे जाण्यासाठी तुमचा मोबाईल नंबर" in place of "लॉग इन करा" (and no second line). Default: the login words.
     */
    title?: string;
    line?: string | null;
}

// 2026-05-13 (purvesh-demo-v2 Halt Point 3): the "purvesh" demo phone shortcut
// was removed entirely. See LoginPage.tsx for full rationale (production-look
// design-mode brief; stealth back-door removed). Demo testers type the literal
// phone 8888888888.
const OtpLoginForm: React.FC<OtpLoginFormProps> = ({
    onOtpSent, consentSlot, sendBlocked = false, beforeSend, beforeSendFailedMessage, onPhoneChange, title, line,
}) => {
    const language = useOptionalLanguage()?.language ?? 'mr';
    const copy = authCopy(language);
    const c = copy.otp;
    const [phone, setPhone] = useState('');
    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane B1) — the code ShramSafal gave him, on the SAME
    // screen as the number. It is optional here on purpose: a returning farmer leaves it empty and nothing blocks him; only the
    // server decides whether a number needs one (`PILOT_CODE_*`). `codeBad` is the server's answer, not a client-side rule.
    const [pilotCode, setPilotCode] = useState('');
    // R14 B6 (founder round 1, answer 4 = C, D-219): the box is not shown to everyone. A known number goes straight in; the box opens
    // from "माझ्याकडे पायलट कोड आहे", or by itself when the server says this number needs a code. `refusal` is the server's answer under
    // the box: 'needed' (no code was given and the number needs one) or 'bad' (the typed code is not found, revoked or used).
    const [codeOpen, setCodeOpen] = useState(false);
    const [refusal, setRefusal] = useState<'needed' | 'bad' | null>(null);
    /** The typed code does not work (red box and the approved line). "Needed" is not a fault of his: no red. */
    const codeBad = refusal === 'bad';
    const codeInputRef = useRef<HTMLInputElement>(null);
    // Only his own tap on the link moves the focus (and the phone's keyboard) to the box; a refusal opening it does not.
    const focusCodeRef = useRef(false);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // One press = one send. State alone cannot stop two taps landing in the same tick.
    const sendingRef = useRef(false);

    useEffect(() => {
        if (!codeOpen || !focusCodeRef.current) return;
        focusCodeRef.current = false;
        codeInputRef.current?.focus();
    }, [codeOpen]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const normalized = phone.trim();
        if (!normalized || sendBlocked || sendingRef.current) return;
        sendingRef.current = true;
        setIsLoading(true);
        setError(null);
        setRefusal(null);
        if (beforeSend) {
            try {
                await beforeSend();
            } catch (err) {
                // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane JOIN, V6c-A) — "नको" on the permissions page is
                // his answer, not a failure: nothing was sent, nothing saved, nothing said; he is back on his number.
                if (!isPermissionsDeclined(err)) setError(beforeSendFailedMessage ?? c.saveFailed);
                setIsLoading(false);
                sendingRef.current = false;
                return;
            }
        }
        try {
            const res = await startOtp(normalized, pilotCode);
            onOtpSent(normalized, res, pilotCode.trim());
        } catch (err) {
            const otpErr = err as OtpError;
            const refused = pilotCodeRefusalOf(err);
            if (refused) {
                // No account was made; he stays here, with the box open and ONE line under it. A number that needs a code and gave
                // none hears that plainly ("this code does not work" would be untrue: he typed none). A typed code that is not found,
                // revoked or used keeps the approved line.
                setCodeOpen(true);
                setRefusal(refused === 'required' && !pilotCode.trim() ? 'needed' : 'bad');
            } else if (otpErr.status === 429) {
                setError(c.tooMany);
            } else {
                // The server's own message is English: shown only to someone who chose English.
                setError(language === 'en' ? (otpErr.message ?? c.sendFailed) : c.sendFailed);
            }
        } finally {
            setIsLoading(false);
            sendingRef.current = false;
        }
    };

    return (
        <form onSubmit={handleSubmit} className="space-y-5">
            <div className="text-center space-y-1">
                <h2 className="text-xl font-serif font-bold text-stone-800">
                    {title ?? c.title}
                </h2>
                {line !== null && <p className="text-xs text-stone-500">{line ?? c.line}</p>}
            </div>

            <div className="space-y-1">
                <label htmlFor="otp-phone" className="block text-xs font-bold uppercase tracking-wide text-stone-500">
                    {c.phone}
                </label>
                <PhoneField
                    id="otp-phone"
                    language={language}
                    placeholder={c.phonePlaceholder}
                    value={phone}
                    disabled={isLoading}
                    onChange={next => {
                        setPhone(next);
                        setError(null);
                        onPhoneChange?.(next);
                    }}
                />
            </div>

            {!codeOpen ? (
                <button
                    type="button"
                    data-testid="otp-pilot-code-link"
                    disabled={isLoading}
                    onClick={() => { focusCodeRef.current = true; setCodeOpen(true); }}
                    className="block w-full py-1 text-center text-sm font-bold text-emerald-700 underline underline-offset-4 disabled:opacity-60"
                >
                    {copy.pilotCode.link}
                </button>
            ) : (
                <div className="space-y-1">
                    <label htmlFor="otp-pilot-code" className="block text-xs font-bold uppercase tracking-wide text-stone-500">
                        {copy.pilotCode.label}
                    </label>
                    <input
                        ref={codeInputRef}
                        id="otp-pilot-code"
                        data-testid="otp-pilot-code"
                        type="text"
                        value={pilotCode}
                        onChange={e => { setPilotCode(e.target.value); setRefusal(null); }}
                        placeholder={copy.pilotCode.placeholder}
                        autoCapitalize="characters"
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        maxLength={24}
                        disabled={isLoading}
                        aria-invalid={codeBad}
                        className={`w-full rounded-xl border-[1.5px] bg-white px-3 py-2.5 text-center text-base font-extrabold uppercase tracking-[0.12em] outline-none placeholder:font-semibold placeholder:normal-case placeholder:tracking-normal placeholder:text-stone-400 focus:ring-2 ${codeBad
                            ? 'border-red-600 focus:ring-red-200'
                            : 'border-emerald-600 focus:ring-emerald-200/70'}`}
                    />
                    {refusal === 'needed' ? (
                        <p role="alert" data-testid="otp-pilot-code-needed" className="m-0 text-[13px] font-extrabold text-amber-800">{copy.pilotCode.needed}</p>
                    ) : codeBad ? (
                        <p role="alert" data-testid="otp-pilot-code-bad" className="m-0 text-[13px] font-extrabold text-red-700">{copy.pilotCode.bad}</p>
                    ) : (
                        <p className="m-0 text-xs text-stone-500">{copy.pilotCode.hint}</p>
                    )}
                </div>
            )}

            {consentSlot}

            {error && (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                    {error}
                </div>
            )}

            <button
                type="submit"
                disabled={isLoading || phone.length !== 10 || sendBlocked}
                className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
            >
                {isLoading ? c.sending : c.send}
            </button>
        </form>
    );
};

export default OtpLoginForm;
