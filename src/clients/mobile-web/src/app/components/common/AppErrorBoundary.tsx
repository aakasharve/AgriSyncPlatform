
import React, { Component, ErrorInfo, ReactNode } from 'react';
import { logger } from '../../../infrastructure/observability/Logger';
import { CorrelationId } from '../../../infrastructure/observability/CorrelationContext';
import { reportClientError } from '../../../infrastructure/telemetry/ClientErrorReporter';
import { isPageLoadError } from '../../../core/navigation/pageLoadHealing';

const CRASH_REPORT_MAX = 1500;

/**
 * The crash as one short line set: its id, the message, the top stack frames and the top component frames. Code places
 * only, enough to find the line; capped so a runaway message cannot flood the anonymous endpoint.
 */
function crashReportMessage(errorId: string, error: Error, errorInfo: ErrorInfo): string {
    const stack = (error.stack ?? '').split('\n').slice(1, 6).map(l => l.trim()).join('\n');
    const components = (errorInfo.componentStack ?? '').split('\n').map(l => l.trim()).filter(Boolean).slice(0, 4).join('\n');
    return `crash ${errorId}: ${error.message}\n${stack}\n${components}`.slice(0, CRASH_REPORT_MAX);
}

interface Props {
    children: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
    errorId: string;
}

/**
 * AppErrorBoundary
 * 
 * Top-level error catcher.
 * Prevents white screen of death.
 * Logs error to infrastructure.
 * Provides user with "Reload" and "Copy Error ID" options.
 */
export class AppErrorBoundary extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = {
            hasError: false,
            error: null,
            errorId: ''
        };
    }

    public static getDerivedStateFromError(error: Error): State {
        return {
            hasError: true,
            error,
            errorId: CorrelationId.generate() // Generate distinct ID for this crash
        };
    }

    public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        logger.error('Uncaught UI Error', error, {
            errorId: this.state.errorId,
            componentStack: errorInfo.componentStack
        });
        // Pre-pilot gate item 3 (CTO call, 11 Dec 2026): a crashed screen reaches OUR server, not only his clipboard.
        // No outside crash vendor in the pilot; the same channel as unhandled rejections (`installGlobalErrorHandlers`).
        reportClientError({ type: 'js_exception', message: crashReportMessage(this.state.errorId, error, errorInfo) });
    }

    private handleReload = () => {
        window.location.reload();
    };

    private handleCopyError = () => {
        // The report used to carry the message and nothing else. A founder
        // pasting "Cannot read properties of undefined" gives no way to find
        // the line — and the stack was right here, unused. Withholding it made
        // every crash report cost a reproduction attempt that often failed,
        // because these crashes are state-dependent and do not reproduce on a
        // clean device.
        //
        // Trimmed to the top frames: enough to locate it, short enough to paste.
        const stack = (this.state.error?.stack ?? "")
            .split("\n")
            .slice(0, 8)
            .join("\n");
        const report = `Error ID: ${this.state.errorId}\nMessage: ${this.state.error?.message}\nTime: ${new Date().toISOString()}\n\n${stack}`;
        navigator.clipboard.writeText(report);
        alert('Error report copied to clipboard');
    };

    public render() {
        // 15 Dec founder check: a screen whose files did not arrive is the connection, not a bug. It used to show
        // "Something went wrong" with the file name. Say it in Marathi and offer one retry (it is still reported above).
        if (this.state.hasError && isPageLoadError(this.state.error)) {
            return (
                <div className="min-h-screen flex items-center justify-center bg-stone-50 p-4">
                    <div className="max-w-md w-full bg-white rounded-2xl shadow p-8 text-center border border-stone-200">
                        <h1 className="text-2xl font-bold text-stone-900 mb-2">हा भाग उघडता आला नाही</h1>
                        <p className="text-stone-600 mb-6">फोनला सर्व्हर थोडा वेळ मिळाला नाही. तुमच्या नोंदी सुरक्षित आहेत.</p>
                        <button
                            onClick={this.handleReload}
                            className="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-3 px-4 rounded-xl"
                        >
                            पुन्हा प्रयत्न करा
                        </button>
                    </div>
                </div>
            );
        }
        if (this.state.hasError) {
            return (
                <div className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
                    <div className="max-w-md w-full bg-white rounded-xl shadow-lg p-8 text-center border border-gray-200">
                        <div className="mb-6 flex justify-center">
                            <div className="h-16 w-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center text-3xl">
                                ⚠️
                            </div>
                        </div>

                        <h1 className="text-2xl font-bold text-gray-900 mb-2">Something went wrong</h1>
                        <p className="text-gray-600 mb-6">
                            The application encountered an unexpected error.
                        </p>

                        <div className="bg-gray-100 rounded p-3 mb-6 text-left overflow-auto max-h-32">
                            <code className="text-xs text-red-600 font-mono">
                                {this.state.error?.message}
                            </code>
                            <div className="text-xs text-gray-500 mt-1">Ref: {this.state.errorId}</div>
                        </div>

                        <div className="space-y-3">
                            <button
                                onClick={this.handleReload}
                                className="w-full bg-green-600 hover:bg-green-700 text-white font-medium py-3 px-4 rounded-lg transition-colors"
                            >
                                Reload Application
                            </button>

                            <button
                                onClick={this.handleCopyError}
                                className="w-full bg-white border border-gray-300 text-gray-700 font-medium py-3 px-4 rounded-lg hover:bg-gray-50 transition-colors"
                            >
                                Copy Error Report
                            </button>
                        </div>
                    </div>
                </div>
            );
        }

        return this.props.children;
    }
}
