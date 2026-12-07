// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "mix into one scrollable notice")
//
// THE WHOLE NOTICE ON ONE SCROLL, with what changed first. A changed part is lifted to the top, marked, and left out of
// its place below, so nothing is said twice. Every statement is read from `CONSENT_NOTICE` - the text
// `canonicalNoticeText` hashes into the acceptance this screen records.

import React from 'react';
import { CONSENT_NOTICE, DATA_FIDUCIARY, type NoticeLanguage } from '../gate/consentNotice';
import type { LegalDocument } from '../../legal/LegalDocumentView';
import type { NoticeChangeLine } from './noticeChanges';

interface Props {
    language: NoticeLanguage;
    changes: readonly NoticeChangeLine[];
    newMark: string;
    onOpen: (document: LegalDocument) => void;
}

const BODY = 'm-0 mt-2 text-[15px] leading-relaxed text-stone-800';
const FINE = 'm-0 mt-2 text-[14px] leading-relaxed text-stone-600';
const HEAD = 'm-0 mt-4 text-[17px] font-bold leading-snug text-emerald-900';

const NoticeText: React.FC<Props> = ({ language, changes, newMark, onOpen }) => {
    const n = CONSENT_NOTICE[language];
    const changed = new Set(changes.map((line) => line.id));
    const card = (c: (typeof n.cards)[number]) => (<><strong>{c.title}</strong>: {c.data} — {c.purpose}</>);
    const voiceCard = n.cards.find((c) => c.id === 'voiceUploads');

    /** What stands at the top for a change: the part of the notice it sits in. */
    const part = (line: NoticeChangeLine): React.ReactNode =>
        line.id === 'proof' && voiceCard ? card(voiceCard) : line.text(language);

    return (
        <>
            {changes.map((line) => (
                <div key={line.id} className="mt-3 rounded-xl bg-white px-4 py-3 ring-2 ring-emerald-500">
                    <span className="inline-block rounded-full bg-emerald-700 px-2 py-0.5 text-[12px] font-bold text-white">{newMark}</span>
                    <p data-testid={`notice-change-${line.id === 'improvement' ? 'promise' : line.id}`}
                        // the companies text is a list: one per line, in a lighter weight than the one-sentence changes
                        className={`m-0 mt-1.5 whitespace-pre-line leading-snug text-stone-900 ${line.id === 'ai' ? 'text-sm font-medium' : 'text-[15px] font-semibold'}`}>
                        {part(line)}
                    </p>
                </div>
            ))}

            <div data-testid="notice-change-full">
                <h2 className="m-0 mt-6 border-t border-stone-200 pt-4 text-[19px] font-black text-stone-900">{n.title}</h2>
                <p className={BODY}>{n.intro}</p>
                <p className={FINE}>{n.brandLine}</p>

                <h3 className={HEAD}>{n.purposeCardsHeading}</h3>
                {n.cards.filter((c) => !(c.id === 'voiceUploads' && changed.has('proof'))).map((c) => (
                    <p key={c.id} className={BODY}>{card(c)}</p>
                ))}

                <h3 className={HEAD}>{n.willNotDo.heading}</h3>
                {n.willNotDo.items.filter((_, i) => !(i === 2 && changed.has('improvement'))).map((line) => (
                    <p key={line} className={BODY}>{line}</p>
                ))}
                {!changed.has('ai') && <p className={`${FINE} whitespace-pre-line`}>{n.processors}</p>}

                <h3 className={HEAD}>{n.rights.heading}</h3>
                <p className={`${BODY} font-semibold`}>{n.rights.where}</p>
                {n.rights.items.filter((_, i) => !(i === 2 && changed.has('erasure'))).map((line) => (
                    <p key={line} className={BODY}>{line}</p>
                ))}
                {!changed.has('kept') && <p className={FINE}>{n.rights.withdrawal}</p>}
                <p className={FINE}>{n.rights.boardComplaint}</p>

                <h3 className={HEAD}>{n.entity.heading}</h3>
                <p className={BODY}>{DATA_FIDUCIARY.legalName}</p>
                <p className={BODY}>{n.entity.contactLabel}: {DATA_FIDUCIARY.contact}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                    {(['terms', 'privacy'] as const).map((doc) => (
                        <button key={doc} type="button" data-testid={`notice-change-${doc}`} onClick={() => onOpen(doc)}
                            className="min-h-[44px] rounded-full bg-white px-4 text-[14px] font-bold text-emerald-800 ring-1 ring-emerald-300">
                            {doc === 'terms' ? n.links.terms : n.links.privacy}
                        </button>
                    ))}
                </div>
                <p className={BODY}>{n.acceptanceMeaning}</p>
            </div>
        </>
    );
};

export default NoticeText;
