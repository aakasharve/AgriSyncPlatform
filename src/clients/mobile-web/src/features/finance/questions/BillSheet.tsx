/**
 * spec: plr-d10 lane G-MONEY (founder D-19, D-41) - "बिल पाहा": the original photo of the bill with the confirmed
 * details (shop, day, every entry on it), and where the photo is (this phone / the server / needs attention). A
 * purchase with no bill gets "बिल जोडा" here: the photo goes on that very expense through the existing attachment path;
 * no new expense, no changed amount. Until the server holds the expense this says so instead of offering a button.
 */
import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, FileText, Paperclip } from 'lucide-react';
import AttachmentPreview, { PHOTO_WORDS, usePhoto } from '../../attachments/components/AttachmentPreview';
import type { AttachmentRecord } from '../../../infrastructure/storage/DexieDatabase.types';
import { GlassCard, Tap } from '../../../shared/components/ui/placeUi';
import { toPaise } from '../confirmedSplits';
import { attachBillLater, billOf, mayAttachBill, uploadStateOf } from './entryBills';
import type { MoneyQuestions } from './MoneyQuestions';
import type { MoneyFact } from './moneySnapshot';
import { QuestionSheet } from './QuestionSheet';
import { QUESTION_WORDS, amountIn, categoryIn, dayIn, noteIn, type QLang } from './questionWords';

const BillPhoto: React.FC<{ attachment: AttachmentRecord; lang: QLang; onOpen: () => void }> = ({ attachment, lang, onOpen }) => {
    const w = QUESTION_WORDS[lang];
    const isImage = attachment.mimeType?.startsWith('image/') ?? false;
    const photo = usePhoto(attachment, isImage);
    const state = uploadStateOf(attachment);
    return (
        <GlassCard testId={`bill-photo-${attachment.id}`}>
            <Tap onClick={onOpen} data-testid={`bill-open-${attachment.id}`} aria-label={w.openPhoto} className="block w-full overflow-hidden rounded-2xl">
                {isImage && photo.kind === 'ready'
                    ? <img src={photo.src} alt={w.billTitle} className="max-h-[45vh] w-full bg-stone-100 object-contain" />
                    : (
                        <span className="flex min-h-[88px] flex-col items-center justify-center gap-1 bg-stone-100 p-3 text-center text-[14px] font-bold text-stone-700">
                            <FileText size={26} aria-hidden="true" />
                            {!isImage ? w.file : photo.kind !== 'ready' ? PHOTO_WORDS[lang][photo.kind] : ''}
                        </span>
                    )}
            </Tap>
            <p className={`m-0 mt-2 text-[13px] font-extrabold ${state === 'on-server' ? 'text-emerald-800' : state === 'attention' ? 'text-rose-700' : 'text-amber-800'}`}
                data-testid={`bill-state-${attachment.id}`}>{w.upload[state]}</p>
        </GlassCard>
    );
};

export const BillSheet: React.FC<{ entryId: string; q: MoneyQuestions; onClose: () => void }> = ({ entryId, q, onClose }) => {
    const lang = q.language;
    const w = QUESTION_WORDS[lang];
    const [preview, setPreview] = useState<AttachmentRecord | null>(null);
    const [outcome, setOutcome] = useState<'attached' | 'failed' | null>(null);
    const [saving, setSaving] = useState(false);
    const fact = q.snapshot.byId.get(entryId);
    if (!fact || fact.event.farmId !== q.seat.farmId) return null;
    const bill = billOf(q.snapshot, entryId);

    const line = (f: MoneyFact) => [categoryIn(f.event.category, lang), noteIn(f.event.notes, lang)].filter(Boolean).join(' · ');
    const vendor = bill?.facts.map(f => f.event.vendorName?.trim()).find(Boolean);
    const total = (bill?.facts ?? []).reduce((s, f) => s + toPaise(f.effectiveAmount), 0) / 100;

    const attach = async (file: File | undefined) => {
        if (!file || saving) return;
        setSaving(true);
        setOutcome(null);
        try {
            await attachBillLater(fact, file);
            setOutcome('attached');
        } catch (error) {
            console.error('The bill photo could not be kept', error);
            setOutcome('failed');
        } finally {
            setSaving(false);
        }
    };

    const picker = (testId: string, label: string, accept: string, icon: React.ReactNode, camera: boolean) => (
        <label className="flex min-h-[56px] w-full cursor-pointer items-center justify-center gap-2 rounded-full border-2 border-emerald-600 bg-white px-5 text-[16px] font-extrabold text-emerald-800">
            {icon}{label}
            <input type="file" accept={accept} {...(camera ? { capture: 'environment' as const } : {})} className="sr-only" data-testid={testId}
                disabled={saving} onChange={e => { void attach(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
    );

    return (
        <QuestionSheet testId="bill-sheet" lang={lang} title={bill ? w.billTitle : w.addBill} onClose={onClose}>
            <p className="m-0 text-[14px] font-bold text-stone-700">
                {[dayIn(fact.event.dateTime, lang), line(fact), amountIn(fact.effectiveAmount, lang)].filter(Boolean).join(' · ')}
            </p>

            {bill && (
                <>
                    {bill.photos.map(photo => <BillPhoto key={photo.id} attachment={photo} lang={lang} onOpen={() => setPreview(photo)} />)}
                    <GlassCard testId="bill-details">
                        {vendor && <p className="m-0 text-[15px] font-extrabold text-stone-900">{w.shop}: {vendor}</p>}
                        <p className="m-0 mt-1 text-[12.5px] font-extrabold text-stone-500">{w.lines}</p>
                        {bill.facts.map(f => (
                            <p key={f.event.id} className="m-0 flex justify-between gap-3 py-0.5 text-[14.5px] font-bold text-stone-900" data-testid={`bill-line-${f.event.id}`}>
                                <span className="min-w-0">{[dayIn(f.event.dateTime, lang), line(f)].filter(Boolean).join(' · ')}</span>
                                <span className="shrink-0">{amountIn(f.effectiveAmount, lang)}</span>
                            </p>
                        ))}
                        {bill.facts.length > 1 && (
                            <p className="m-0 mt-1 flex justify-between gap-3 border-t border-stone-200 pt-1 text-[15px] font-extrabold text-stone-900">
                                <span>{w.linesTotal}</span><span>{amountIn(total, lang)}</span>
                            </p>
                        )}
                    </GlassCard>
                </>
            )}

            {!bill && mayAttachBill(fact) && (
                fact.onServer ? (
                    <>
                        <p className="m-0 flex gap-2 text-[14px] font-bold leading-snug text-stone-700"><Paperclip size={18} className="shrink-0" aria-hidden="true" />{w.addNote}</p>
                        {picker('bill-camera', w.camera, 'image/*', <Camera size={20} aria-hidden="true" />, true)}
                        {picker('bill-file', w.chooseFile, 'image/*,application/pdf', <FileText size={20} aria-hidden="true" />, false)}
                    </>
                ) : <p className="m-0 rounded-2xl bg-stone-100 p-3 text-[14px] font-bold text-stone-700" data-testid="bill-not-yet">{w.notYet}</p>
            )}
            {outcome && (
                <p className={`m-0 text-[14px] font-extrabold ${outcome === 'attached' ? 'text-emerald-800' : 'text-rose-700'}`} role="status">
                    {outcome === 'attached' ? w.attached : w.attachFailed}
                </p>
            )}
            {/* On the body, above this sheet: the full photo covers the whole screen. */}
            {preview && createPortal(<div className="relative z-[140]"><AttachmentPreview attachment={preview} onClose={() => setPreview(null)} /></div>, document.body)}
        </QuestionSheet>
    );
};
