/**
 * spec: plr-d10 (test app register G21; founder D-20; words register P25, PROPOSED) - "लॅबला नमुना पाठवला का?", the
 * confirm sheet of the "sample sent" step, on the shared sheet frame and built exactly like `MarkCollectedSheet`:
 * online only, the sender is the caller (the server derives the user from the JWT and stamps the time), and the step is
 * recorded through the real `markSampleSent`. Nothing is shown as sent before the server has said so: a failed call
 * leaves the test as it was and says why in Marathi (`failureWords`: no permission / already moved on - which is also
 * what a second phone that sent it first gets / try again). No lab name: the app does not know which lab.
 *
 * Like "हो, घेतला", "हो, पाठवला" stays off from the first tap until the page has finished taking the server's answer
 * (`onSuccess` is awaited), so a second tap cannot send a second request; it comes back on only after a FAILED call.
 */
import React, { useRef, useState } from 'react';
import { Send } from 'lucide-react';
import type { DexieTestInstance } from '../../../infrastructure/storage/DexieDatabase';
import { markSampleSent } from '../data/testsClient';
import { BigButton } from '../../../shared/components/ui/placeUi';
import { SheetTestSummary, TestSheetFrame } from './TestSheetFrame';
import { SAMPLE_SENT_WORDS, failureWords } from './testView';

interface MarkSampleSentSheetProps {
    instance: DexieTestInstance;
    onClose: () => void;
    /** Awaited: the confirm button stays off until it settles. */
    onSuccess: (updated: DexieTestInstance) => void | Promise<void>;
}

const MarkSampleSentSheet: React.FC<MarkSampleSentSheetProps> = ({ instance, onClose, onSuccess }) => {
    const words = SAMPLE_SENT_WORDS.mr;
    const [isSaving, setIsSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    // A second tap can land before React has re-rendered the button as disabled.
    const inFlight = useRef(false);

    const handleConfirm = async () => {
        if (inFlight.current) return;
        inFlight.current = true;
        setIsSaving(true);
        setError(null);
        let updated: DexieTestInstance;
        try {
            updated = await markSampleSent(instance.id);
        } catch (e) {
            setError(failureWords(e, 'नोंद झाली नाही. पुन्हा प्रयत्न करा.'));
            inFlight.current = false;
            setIsSaving(false);
            return;
        }
        // The server has it now: never re-enabled, whatever the page does next (it closes this sheet).
        try {
            await onSuccess(updated);
        } catch (e) {
            console.error('[tests] sample marked sent on the server, but the page could not take the answer', { testInstanceId: instance.id, error: e });
        }
    };

    return (
        <TestSheetFrame title={words.ask} icon={<Send size={22} aria-hidden="true" />} tone="blue"
            onClose={onClose} busy={isSaving} testId="send-sheet">
            <SheetTestSummary instance={instance} />

            {error && (
                <p className="m-0 mt-3 rounded-xl bg-rose-50 px-3 py-2 text-[13.5px] font-extrabold text-rose-700 ring-1 ring-rose-200" data-testid="send-error">
                    {error}
                </p>
            )}

            <div className="mt-5 grid grid-cols-2 gap-2">
                <BigButton onClick={onClose} tone="white" disabled={isSaving} testId="send-cancel">अजून नाही</BigButton>
                <BigButton onClick={handleConfirm} disabled={isSaving} testId="send-confirm">
                    {isSaving ? 'नोंदवत आहे…' : words.confirm}
                </BigButton>
            </div>
        </TestSheetFrame>
    );
};

export default MarkSampleSentSheet;
