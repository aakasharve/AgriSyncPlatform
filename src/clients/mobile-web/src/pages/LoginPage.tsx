import React, { useRef, useState } from 'react';
import { QrCode, ShieldCheck, UserCheck, Sprout } from 'lucide-react';
import { useAuth } from '../app/providers/AuthProvider';
import OtpLoginForm from '../features/auth/components/OtpLoginForm';
import OtpVerifyForm from '../features/auth/components/OtpVerifyForm';
import PhoneField from '../shared/components/PhoneField';
import PasswordField from '../features/auth/components/PasswordField';
import { testSigninLinkWanted } from '../features/auth/testSigninLink';
import type { StartOtpResponse } from '../features/auth/data/otpClient';
import { APP_VERSION } from '../buildInfo';
import { invalidateMeContext } from '../core/session/MeContextService';
import { useLanguage } from '../i18n/LanguageContext';
// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A) — consent is the ONE long permissions and
// privacy page, opened when he taps send and recorded before the phone number leaves the device (replaces the tick).
// spec: r14-test-build-review-repair-plan-2026-12-14 (B5) — the page is skipped when the server says this number's
// person already agreed; anything else shows it (`useConsentBeforeOtp`).
import PermissionsPageGate from '../features/consent/permissionsPage/PermissionsPageGate';
import { isPermissionsDeclined, useConsentBeforeOtp } from '../features/consent/gate/useConsentBeforeOtp';
// spec: plr-d7-m1-multiuser-2026-10-26 (step 1) — the join button no longer pops a
// window.prompt for a link. The server answers a farm code only for a signed-in person, so
// the button says so plainly and the join door (code or QR) opens by itself after sign-in.
import { rememberJoinAfterSignIn } from '../features/onboarding/qr/farmCodeEntry';
// spec: plr-d10-redesign-real-integration-2026-10-25 (I16 — LANG-2, FR-8) — every word on this page
// in ONE language (`authCopy`; the join hint is the step-1 PROPOSED Marathi, unchanged), and ONE
// "← मागे" back to स्वागत on the number step.
import { authCopy } from '../features/auth/authCopy';
import { FirstRunBack } from '../features/onboarding/firstRun/FirstRunShell';
import HeldJoinCard from '../features/onboarding/joinStart/HeldJoinCard';
import { joinStartCopy } from '../features/onboarding/joinStart/joinStartCopy';
import type { HeldJoin } from '../features/onboarding/joinStart/heldJoin';

// Top-level auth mode. 'otp' is the single PUBLIC flow — real users enter their
// phone, verify via OTP once, and the account is created-or-found by phone
// number (passwordless; the session then persists until logout). 'password' is
// a quiet phone+password sign-in kept ONLY for the internal test user
// (8888888888) — it is not advertised to real users.
type TopMode = 'otp' | 'password';

// Decorative farm-field band drawn inline (no extra asset weight, no network
// fetch). Purely presentational — aria-hidden.
const FarmFooter: React.FC = () => (
    <div className="pointer-events-none w-full select-none" aria-hidden="true">
        <svg viewBox="0 0 1440 240" preserveAspectRatio="xMidYMax slice" className="block h-[110px] w-full sm:h-[140px]">
            <defs>
                <linearGradient id="ssf-field" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#34d399" />
                    <stop offset="1" stopColor="#059669" />
                </linearGradient>
            </defs>
            <path d="M0,118 C260,72 520,140 760,108 C1000,78 1240,138 1440,96 L1440,240 L0,240 Z" fill="#bbf7d0" />
            <path d="M0,158 C300,118 620,182 920,150 C1140,128 1320,168 1440,150 L1440,240 L0,240 Z" fill="#6ee7b7" />
            <path d="M0,188 C360,162 720,202 1080,182 C1260,172 1380,192 1440,184 L1440,240 L0,240 Z" fill="url(#ssf-field)" />
            <g stroke="#065f46" strokeOpacity="0.18" strokeWidth="2" fill="none">
                <path d="M120,210 C480,196 960,214 1320,202" />
                <path d="M60,225 C480,211 960,229 1380,217" />
            </g>
            <g transform="translate(1108,150)">
                <rect x="0" y="14" width="46" height="30" rx="2" fill="#f0fdf4" stroke="#065f46" strokeOpacity="0.25" />
                <path d="M-7,16 L23,-3 L53,16 Z" fill="#10b981" />
                <rect x="16" y="28" width="13" height="16" fill="#34d399" />
            </g>
            <g fill="#22c55e">
                <path d="M214,150 q18,-26 40,-12 q-8,26 -40,12 Z" />
                <path d="M252,158 q26,-14 38,8 q-22,16 -38,-8 Z" opacity="0.8" />
            </g>
        </svg>
    </div>
);

const TrustItem: React.FC<{ icon: React.ReactNode; label: string }> = ({ icon, label }) => (
    <div className="flex flex-1 flex-col items-center gap-1 px-1 text-center">
        <span className="text-emerald-600">{icon}</span>
        <span className="text-[11px] font-bold leading-none text-stone-600">{label}</span>
    </div>
);

interface LoginPageProps {
    /** Back to the step before this one in the first run. Not drawn on the OTP step, which has its own. */
    onBack?: () => void;
    /**
     * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane JOIN, V1-A) — the QR or code he gave BEFORE signing in
     * (held on the phone, sent by the signed-in app after the SMS code). The screen shows it and asks for the number "to
     * go on"; the join-after-sign-in button is not drawn (he has already given the farm).
     */
    heldJoin?: HeldJoin;
    /**
     * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day, lane B1) — he chose "नाही, मी स्वतः सुरू करतोय": the
     * number screen says "सुरू करा" and draws neither the password line nor the worker-QR line (startup-new.cjs step 4: "gone
     * for a new person"). Someone who chose "लॉगिन करा" keeps today's screen, plus the code field.
     */
    startingNew?: boolean;
}

const LoginPage: React.FC<LoginPageProps> = ({ onBack, heldJoin, startingNew = false }) => {
    const { login, isLoading, authError, clearAuthError } = useAuth();
    const [topMode, setTopMode] = useState<TopMode>(() => (testSigninLinkWanted() ? 'password' : 'otp'));
    const [phone, setPhone] = useState('');
    const [password, setPassword] = useState('');
    // spec: secure-remembered-device-sessions-2026-06-24 — Task 4.2
    // Pre-checked by founder decision (2026-06-27): daily farmers stay logged in;
    // shared-phone users can uncheck to opt out.
    const [rememberDevice, setRememberDevice] = useState(true);

    // OTP state
    const [otpPhone, setOtpPhone] = useState('');
    const [otpMeta, setOtpMeta] = useState<StartOtpResponse | null>(null);
    // The pilot code typed on the number screen, kept for the OTP step (the server checks it on both calls).
    const [otpPilotCode, setOtpPilotCode] = useState('');

    const { t, language } = useLanguage();
    const c = authCopy(language);
    // The number typed in the OTP form (it owns its own input). Consent belongs to the
    // number it was given for, so the hook is told which number is on screen.
    const [otpTypedPhone, setOtpTypedPhone] = useState('');
    const consent = useConsentBeforeOtp(topMode === 'otp' ? otpTypedPhone : phone);
    const [consentError, setConsentError] = useState<string | null>(null);
    // AuthProvider's refusal text is English ("Login failed. Check phone/password…"); it is shown
    // as it is only to someone who chose English (LANG-2 — the same rule as the OTP forms).
    const shownAuthError = authError ? (language === 'en' ? authError : c.password.failed) : null;
    const shownError = consentError ?? shownAuthError;
    // One press = one sign-in. `isLoading` only turns true inside login(), so without this a
    // second tap during the consent write would sign in twice.
    const submittingRef = useRef(false);
    const [joinAfterSignIn, setJoinAfterSignIn] = useState(false);
    const askToJoinAfterSignIn = () => {
        rememberJoinAfterSignIn();
        setJoinAfterSignIn(true);
    };

    const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const normalizedPhone = phone.trim();
        const normalizedPassword = password.trim();
        if (!normalizedPhone || !normalizedPassword || !consent.canSend || submittingRef.current) {
            return;
        }
        submittingRef.current = true;
        setConsentError(null);
        try {
            try {
                await consent.recordIfNeeded();
            } catch (error) {
                // "नको" on the page: nothing was sent or saved, and nothing is said.
                if (!isPermissionsDeclined(error)) setConsentError(t('consentGate.saveFailed'));
                return;
            }
            await login(normalizedPhone, normalizedPassword, rememberDevice);
        } catch {
            // Error is surfaced by AuthProvider state.
        } finally {
            submittingRef.current = false;
        }
    };

    // OTP is the primary path and the only public sign-up flow: VerifyOtp
    // auto-creates the account on first login and finds it by phone on every
    // later login, so there is no separate "register" step here.
    if (topMode === 'otp') {
        return (
            <div className="h-full overflow-y-auto bg-gradient-to-b from-emerald-50/60 via-white to-emerald-50/40 text-stone-900">
                <div className="relative flex min-h-full flex-col">
                    <div className="flex flex-1 flex-col items-center px-4 pt-9 pb-3 pl-safe-area pr-safe-area">
                        {onBack && otpMeta === null && (
                            <div className="-mt-5 mb-3 w-full max-w-sm">
                                <FirstRunBack onBack={onBack} label={c.back} testId="login-back" />
                            </div>
                        )}
                        {heldJoin && otpMeta === null ? (
                            <HeldJoinCard held={heldJoin} />
                        ) : (
                            /* Brand lockup (shield + wordmark + tagline) — optimized WebP. */
                            <img
                                src="/brand/logo-full.webp"
                                alt={c.logoAlt}
                                className="mb-6 h-auto w-[min(300px,82%)] select-none"
                                draggable={false}
                            />
                        )}

                        <div className="w-full max-w-sm glass-panel space-y-5 border border-stone-200/70 p-6 shadow-xl">
                            {otpMeta === null ? (
                                <OtpLoginForm
                                    onOtpSent={(ph, meta, code) => { setOtpPhone(ph); setOtpPilotCode(code); setOtpMeta(meta); }}
                                    consentSlot={<PermissionsPageGate consent={consent} />}
                                    sendBlocked={!consent.canSend}
                                    beforeSend={consent.recordIfNeeded}
                                    beforeSendFailedMessage={t('consentGate.saveFailed')}
                                    onPhoneChange={setOtpTypedPhone}
                                    title={heldJoin ? joinStartCopy(language).toGoOn : startingNew ? c.otp.titleStart : undefined}
                                    line={heldJoin ? null : undefined}
                                />
                            ) : (
                                <OtpVerifyForm
                                    phone={otpPhone}
                                    otpMeta={otpMeta}
                                    pilotCode={otpPilotCode}
                                    onVerified={() => { invalidateMeContext(); /* AuthProvider will pick up session */ }}
                                    onBack={() => setOtpMeta(null)}
                                />
                            )}

                            {!startingNew && (
                                <div className="text-center">
                                    <button
                                        type="button"
                                        onClick={() => setTopMode('password')}
                                        className="text-[11px] text-stone-400 underline underline-offset-2 hover:text-stone-600"
                                    >
                                        {c.usePassword}
                                    </button>
                                </div>
                            )}

                            {/* Worker QR join (not drawn when the farm was already given before sign-in, nor for a person starting new) */}
                            {!heldJoin && !startingNew && <div className="space-y-2 pt-1">
                                <div className="flex items-center gap-2">
                                    <div className="h-px flex-1 bg-stone-200" />
                                    <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400">{c.joinSeparator}</span>
                                    <div className="h-px flex-1 bg-stone-200" />
                                </div>
                                <button
                                    type="button"
                                    onClick={askToJoinAfterSignIn}
                                    data-testid="login-join"
                                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-4 py-2.5 text-sm font-bold text-emerald-700 transition-colors hover:bg-emerald-50"
                                >
                                    <QrCode size={16} />
                                    {c.joinLabel}
                                </button>
                                {joinAfterSignIn && (
                                    <p role="status" data-testid="login-join-hint" className="m-0 rounded-xl bg-emerald-50 px-3 py-2 text-center text-[13px] font-bold leading-snug text-emerald-900 ring-1 ring-emerald-200">
                                        {c.joinAfterSignInHint}
                                    </p>
                                )}
                            </div>}
                        </div>

                        {/* Trust signals */}
                        <div className="mt-7 flex w-full max-w-sm items-start justify-center">
                            <TrustItem icon={<ShieldCheck size={20} strokeWidth={2.2} />} label={c.trustSecure} />
                            <div className="mt-1 h-8 w-px bg-stone-200" />
                            <TrustItem icon={<UserCheck size={20} strokeWidth={2.2} />} label={c.trustReliable} />
                            <div className="mt-1 h-8 w-px bg-stone-200" />
                            <TrustItem icon={<Sprout size={20} strokeWidth={2.2} />} label={c.trustForFarmers} />
                        </div>
                    </div>

                    <FarmFooter />
                    <div className="pb-[calc(0.25rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))]" />
                </div>
            </div>
        );
    }

    // Password sign-in — quiet path for the internal test user only. Real users
    // use OTP (above). No registration here: new accounts are created via OTP.
    return (
        <div className="h-full overflow-y-auto bg-gradient-to-b from-emerald-50/50 via-white to-emerald-50/30 text-stone-900">
            <div className="flex min-h-full items-center justify-center px-4 py-6 pb-[calc(1.5rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] pl-safe-area pr-safe-area">
            <div className="w-full max-w-sm glass-panel p-6 space-y-5 shadow-xl border border-stone-200/70">
                <img
                    src="/brand/logo-full.webp"
                    alt={c.logoAlt}
                    className="mx-auto mb-1 h-auto w-[min(260px,76%)] select-none"
                    draggable={false}
                />
                <p className="text-center text-xs font-medium text-stone-500">
                    {c.password.intro}
                </p>
                <button type="button" onClick={() => setTopMode('otp')} className="w-full text-xs font-bold text-emerald-600 hover:text-emerald-700 py-1 rounded-xl border border-emerald-200 bg-emerald-50">
                    ← {c.password.backToOtp}
                </button>

                <form className="space-y-4" onSubmit={handleSubmit}>
                    <div className="space-y-1">
                        <label htmlFor="auth-phone" className="block text-xs font-semibold text-stone-600 uppercase tracking-wide">
                            {c.password.phone}
                        </label>
                        <PhoneField
                            id="auth-phone"
                            autoComplete="username"
                            language={language}
                            placeholder="9876543210"
                            value={phone}
                            disabled={isLoading}
                            onChange={(next) => {
                                setPhone(next);
                                if (authError) {
                                    clearAuthError();
                                }
                            }}
                        />
                    </div>

                    <PasswordField
                        id="auth-password"
                        label={c.password.password}
                        value={password}
                        onChange={(val) => {
                            setPassword(val);
                            if (authError) {
                                clearAuthError();
                            }
                        }}
                        autoComplete="current-password"
                        disabled={isLoading}
                        showLabel={c.password.showPassword}
                        hideLabel={c.password.hidePassword}
                    />

                    {/* spec: secure-remembered-device-sessions-2026-06-24 — Task 4.2
                        Remember this device — pre-checked (founder decision 2026-06-27).
                        Visible and un-checkable so a shared-phone user can opt out. */}
                    <div className="flex items-center gap-2 pt-0.5">
                        <input
                            id="remember-device-password"
                            type="checkbox"
                            checked={rememberDevice}
                            onChange={(e) => setRememberDevice(e.target.checked)}
                            disabled={isLoading}
                            className="h-4 w-4 rounded border-stone-300 accent-emerald-600"
                        />
                        <label
                            htmlFor="remember-device-password"
                            className="text-xs font-medium text-stone-600 select-none cursor-pointer"
                        >
                            <span style={{ fontFamily: "'Noto Sans Devanagari', sans-serif" }}>
                                {c.password.remember}
                            </span>
                        </label>
                    </div>

                    <PermissionsPageGate consent={consent} />

                    {shownError && (
                        <div role="alert" className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                            {shownError}
                        </div>
                    )}

                    <button
                        type="submit"
                        disabled={isLoading || consent.recording || !consent.canSend}
                        className="w-full rounded-xl disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold text-sm py-2.5 transition-colors bg-emerald-600 hover:bg-emerald-700"
                    >
                        {isLoading ? c.password.signingIn : c.password.signIn}
                    </button>
                </form>

                <div className="mt-6 space-y-2">
                    <div className="flex items-center gap-2">
                        <div className="flex-1 h-px bg-stone-200"></div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-stone-400">
                            {c.password.workerSeparator}
                        </span>
                        <div className="flex-1 h-px bg-stone-200"></div>
                    </div>
                    <button
                        type="button"
                        onClick={askToJoinAfterSignIn}
                        data-testid="login-join"
                        className="w-full flex items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-white px-4 py-2.5 text-sm font-bold text-emerald-700 hover:bg-emerald-50 transition-colors"
                    >
                        <QrCode size={16} />
                        {c.joinLabel}
                    </button>
                    {joinAfterSignIn && (
                        <p role="status" data-testid="login-join-hint" className="m-0 rounded-xl bg-emerald-50 px-3 py-2 text-center text-[13px] font-bold leading-snug text-emerald-900 ring-1 ring-emerald-200">
                            {c.joinAfterSignInHint}
                        </p>
                    )}
                    <p className="text-[10px] text-stone-400 text-center leading-relaxed">
                        {c.password.workerNote}
                    </p>
                </div>

                <div className="mt-6 text-center">
                    <p className="text-xs text-stone-400">
                        {c.password.version} {APP_VERSION}
                    </p>
                </div>
            </div>
            </div>
        </div>
    );
};

export default LoginPage;
