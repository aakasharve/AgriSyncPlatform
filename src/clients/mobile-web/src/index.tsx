/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/

// Browser tracing must be initialised before React renders so that the
// initial page-load span captures the full hydration cost.
if (import.meta.env.VITE_OTEL_ENABLED === '1') {
  // Dynamic import keeps OTel out of the main bundle in production builds
  // where VITE_OTEL_ENABLED is unset, enabling tree-shaking.
  import('./infrastructure/observability/OtelBrowserSdk').then(({ startBrowserTracing }) => {
    startBrowserTracing();
  });
}

import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';
import App from './App';
import { TenantProvider } from './core/tenant/TenantContext'; // Correct path
import { NotificationService } from './shared/services/NotificationService';
import { eventBus } from './core/telemetry/AnalyticsEventBus';
import { emitClientError } from './core/telemetry/eventEmitters';
import { installStylesheetPreloadHeal } from './core/navigation/pageLoadHealing';
import { initSentry } from './lib/sentry';
import { BUILD_TAG } from './buildInfo';

// Build-identity marker (login-cache-ghost / stale-install diagnostics): prints
// the exact running build so we can confirm a device is on the latest bundle
// rather than a silently-skipped stale install. Read by the DevTools agent.
console.log(`%c[ShramSafal] ${BUILD_TAG}`, 'color:#16a34a;font-weight:bold;font-size:13px');

// Sentry must be initialised before the React root renders so that
// the error boundary and unhandled-rejection capture are active for
// the full app lifecycle. No-op when VITE_SENTRY_DSN is not set.
initSentry();

// Register Service Worker for Push Notifications
NotificationService.registerSW();
NotificationService.scheduleDisciplineNudges();

// login-cache-ghost fix (2026-06-11): when a NEW service worker takes control
// (after an app update OR the stale-shell-cache migration), reload ONCE so the
// fresh app shell renders immediately. Without this, the first open after an
// update can briefly show the previously-cached screen (the "old login UI"
// ghost) until the user manually relaunches. Guarded so it never loops.
if ('serviceWorker' in navigator) {
    let swReloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (swReloaded) return;
        swReloaded = true;
        window.location.reload();
    });
}

// DWC v2 §2.6 — boot the analytics event bus and wire the global
// error/unhandledrejection sinks into `client.error`. The bus is
// idempotent; safe under React StrictMode double-invoke in development.
eventBus.start();
window.addEventListener('error', (e) => {
    emitClientError({ message: e.message, stack: e.error?.stack });
});
window.addEventListener('unhandledrejection', (e) => {
    emitClientError({ message: String(e.reason) });
});

// 15 Dec 2026 (R14 founder check): a screen whose style file did not arrive still opens, and the style file is asked for
// again (pageLoadHealing.ts). Reported, so a test round can see it happened.
installStylesheetPreloadHeal(window, {
    onHeal: (url) => emitClientError({ message: `vite:preloadError healed: style file asked for again ${url}` }),
});

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <TenantProvider>
      <App />
    </TenantProvider>
  </React.StrictMode>
);
