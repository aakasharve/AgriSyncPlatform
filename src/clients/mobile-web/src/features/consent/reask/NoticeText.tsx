// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (founder, 7 Dec 2026: "mix into one scrollable notice", then
// "integrated into this first scrolling Before you begin page, not a separate page or separate section").
//
// THE WHOLE NOTICE ON ONE SCROLL, in its own order. A changed part stays where it belongs and carries a small mark:
// nothing is lifted into a box of its own and nothing is said twice. Every statement is read from `CONSENT_NOTICE` - the
// text `canonicalNoticeText` hashes into the acceptance this screen records.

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
const MARK = 'mr-1.5 inline-block rounded-full bg-emerald-700 px-2 py-0.5 align-middle text-[11.5px] font-bold text-white';

const NoticeText: React.FC<Props> = ({ language, changes, newMark, onOpen }) => {
    const n = CONSENT_NOTICE[language];
    const changed = new Set(changes.map((line) => line.id));

    /** One paragraph in its place; a changed one has the mark above it, outside the words themselves. */
    const para = (id: NoticeChangeLine['id'] | null, words: React.ReactNode, className: string = BODY, key?: string) => {
        const isNew = id !== null && changed.has(id);
        const testId = isNew ? `notice-change-${id === 'improvement' ? 'promise' : id}` : undefined;
        return (
            <React.Fragment key={key}>
                {isNew && <span className={`${MARK} mt-2`}>{newMark}</span>}
                <p data-testid={testId} className={className}>{words}</p>
            </React.Fragment>
        );
    };

    return (
        <div data-testid="notice-change-full">
            <p className={BODY}>{n.intro}</p>
            <p className={FINE}>{n.brandLine}</p>

            <h2 className={HEAD}>{n.purposeCardsHeading}</h2>
            {n.cards.map((c) => para(c.id === 'voiceUploads' ? 'proof' : null,
                <><strong>{c.title}</strong>: {c.data} — {c.purpose}</>, BODY, c.id))}
            {/* The companies belong with "what information": who handles it. One per line. */}
            {para('ai', n.processors, `${BODY} whitespace-pre-line`)}

            <h2 className={HEAD}>{n.willNotDo.heading}</h2>
            {n.willNotDo.items.map((line, i) => para(i === 2 ? 'improvement' : null, line, BODY, line))}

            <h2 className={HEAD}>{n.rights.heading}</h2>
            <p className={`${BODY} font-semibold`}>{n.rights.where}</p>
            {n.rights.items.map((line, i) => para(i === 2 ? 'erasure' : null, line, BODY, line))}
            {para('kept', n.rights.withdrawal, FINE)}
            <p className={FINE}>{n.rights.boardComplaint}</p>

            <h2 className={HEAD}>{n.entity.heading}</h2>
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
    );
};

export default NoticeText;
