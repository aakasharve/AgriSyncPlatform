// spec: farmer-experiments-fis-2026-11-30 (Task P4) - the approved celebration (confetti when an experiment starts or finishes, a burst when an
// answer lands), from v3-app.js `confetti`/`burstAt`, coloured only with the app's tokens. Nothing is drawn under reduced motion.

/** True when the phone asks for less motion. Unknown (no matchMedia) is "motion allowed", as the browser default. */
export function prefersReducedMotion(): boolean {
    try {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true;
    } catch {
        return false;
    }
}

const CONFETTI_COLOURS = ['var(--accent-leaf)', 'var(--accent-sun)', 'var(--status-confirmed)', 'var(--status-disputed)', 'var(--primary)', 'var(--accent-water)'] as const;
const CONFETTI_PIECES = 34;
const CONFETTI_MS = 1600;
const BURST_MS = 700;

/** Confetti over `host` (a positioned element), removed after the animation. */
export function confetti(host: HTMLElement | null | undefined): void {
    if (!host || prefersReducedMotion()) return;
    const box = document.createElement('div');
    box.className = 'fis-conf';
    box.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < CONFETTI_PIECES; i += 1) {
        const piece = document.createElement('i');
        const angle = Math.random() * Math.PI * 2;
        const dist = 120 + Math.random() * 220;
        piece.style.left = '50%';
        piece.style.top = '42%';
        piece.style.background = CONFETTI_COLOURS[i % CONFETTI_COLOURS.length];
        piece.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
        piece.style.setProperty('--dy', `${Math.sin(angle) * dist - 80}px`);
        piece.style.setProperty('--r', `${Math.random() * 720 - 360}deg`);
        piece.style.animationDelay = `${Math.random() * 0.15}s`;
        box.appendChild(piece);
    }
    host.appendChild(box);
    setTimeout(() => box.remove(), CONFETTI_MS);
}

/** A soft green burst inside `el` (a positioned card). */
export function burstAt(el: HTMLElement | null | undefined): void {
    if (!el || prefersReducedMotion()) return;
    const b = document.createElement('div');
    b.className = 'fis-burst';
    b.setAttribute('aria-hidden', 'true');
    b.appendChild(document.createElement('i'));
    el.appendChild(b);
    setTimeout(() => b.remove(), BURST_MS);
}
