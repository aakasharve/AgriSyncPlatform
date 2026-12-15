// @vitest-environment jsdom
/**
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pre-pilot gate item 3, crash reporting, CTO call 11 Dec 2026)
 *
 * A screen that crashes must reach our own server, not only the farmer's clipboard. The pilot has no outside crash
 * vendor: the crash screen sends its report to POST /telemetry/client-error, the same channel the unhandled-rejection
 * handler uses.
 */
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from '../AppErrorBoundary';

const Boom: React.FC = () => {
    throw new Error('plot list exploded');
};

const PageDidNotLoad: React.FC = () => {
    throw new Error('Unable to preload CSS for /assets/ReflectPage-BxS0GOyO.css');
};

describe('AppErrorBoundary sends the crash to our server', () => {
    const fetchSpy = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(new Response(null, { status: 204 })));

    beforeEach(() => {
        vi.stubGlobal('fetch', fetchSpy);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
    });

    afterEach(() => {
        cleanup();
        fetchSpy.mockClear();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('posts one js_exception report naming the error, with where it happened', async () => {
        render(
            <AppErrorBoundary>
                <Boom />
            </AppErrorBoundary>,
        );
        await new Promise(r => setTimeout(r, 0));

        const calls = fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/telemetry/client-error'));
        expect(calls).toHaveLength(1);
        const init = calls[0][1] as RequestInit;
        expect(init.method).toBe('POST');
        const body = JSON.parse(String(init.body)) as { type: string; message: string };
        expect(body.type).toBe('js_exception');
        expect(body.message).toContain('plot list exploded');
        expect(body.message).toMatch(/^crash /);
        expect(body.message).toContain('Boom');
        expect(body.message.length).toBeLessThanOrEqual(1500);
    });

    it('still shows the crash screen to the farmer', () => {
        render(
            <AppErrorBoundary>
                <Boom />
            </AppErrorBoundary>,
        );
        expect(screen.getByRole('button', { name: /Reload Application/ })).toBeTruthy();
    });

    // 15 Dec founder check: a screen whose files could not be fetched showed "Something went wrong" with the file name.
    // It is not a bug in the app, it is the connection: say so in Marathi, offer one retry, and still report it.
    it('says in Marathi that the screen could not open when its files did not load, and still reports it', async () => {
        render(
            <AppErrorBoundary>
                <PageDidNotLoad />
            </AppErrorBoundary>,
        );
        await new Promise(r => setTimeout(r, 0));

        expect(screen.getByText('हा भाग उघडता आला नाही')).toBeTruthy();
        expect(screen.getByRole('button', { name: 'पुन्हा प्रयत्न करा' })).toBeTruthy();
        expect(screen.queryByText('Something went wrong')).toBeNull();
        expect(screen.queryByText(/ReflectPage/)).toBeNull();
        const calls = fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/telemetry/client-error'));
        expect(calls).toHaveLength(1);
    });
});
