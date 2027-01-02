/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * FarmWorkersCard - the farm's NAMED WORKERS on the Team page, with Add and Remove that are REAL.
 *
 * Named worker = a name on the farm with no login (a field operator). Not a linked app user (that
 * is the farm QR) and not a subscription. Shown to owner / co-owner only (the page decides); the
 * server enforces the same write rule on every call and is the final word.
 *
 * Follows server truth: a row appears only after the server accepted the add; a row leaves only after
 * the server retired it. Remove RETIRES (he is no longer offered for new marks); his past attendance,
 * money and the name on them stay, so the confirmation says exactly that.
 *
 * lane WID (founder D-54): each row shows his level (फोन पडताळलेला / कार्ड / पूर्ण करा — फोन व पिन) and opens his
 * card (QR, share, print, phone check, new card); adding needs name + phone + PIN, or his card ("कोड किंवा QR ने
 * जोडा"); name-only workers get the calm "यांचा फोन व पिन भरा" list at most once a day.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Plus, Trash2, Users } from 'lucide-react';
import { useFarmWorkers, type WorkerActionFailure } from '../hooks/useFarmWorkers';
import { AddMemberWizard } from '../../people/components/AddMemberWizard';
import { buildPickerRows, toneForOperatorId } from '../../labour/components/FieldOperatorPicker';
import { Avatar, EmptyState, LoadErrorBanner, LoadingState } from '../../labour/components/LabourUiKit';
import type { FieldOperator } from '../../labour/data/fieldOperatorClient';
import { checkPhone, fetchFarmPin } from '../../labour/data/workerIdentityClient';
import { IdentityLevelBadge, hasIdentityLevelBadge } from '../../labour/identity/IdentityLevelBadge';
import { WorkerCardSheet } from '../../labour/identity/WorkerCardSheet';
import { LinkByCardSheet } from '../../labour/identity/LinkByCardSheet';
import { NameOnlyNudge } from '../../labour/identity/NameOnlyNudge';
import { CompleteIdentitySheet } from '../../labour/identity/CompleteIdentitySheet';
import { widText } from '../../labour/identity/widCopy';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { TEAM_CARD_SHAPE } from '../team/teamModel';

const REMOVE_FAILURE_COPY: Record<WorkerActionFailure, string> = {
    offline: 'इंटरनेट नसल्यामुळे आत्ता काढता आलं नाही.',
    refused: 'हे तुम्हाला करता येत नाही.',
    failed: 'काढता आलं नाही — पुन्हा प्रयत्न करा',
};

interface FarmWorkersCardProps {
    farmId: string;
}

export const FarmWorkersCard: React.FC<FarmWorkersCardProps> = ({ farmId }) => {
    const farm = useFarmWorkers(farmId);
    const language = useOptionalLanguage()?.language;
    const [wizardOpen, setWizardOpen] = useState(false);
    const [confirmId, setConfirmId] = useState<string | null>(null);
    const [notice, setNotice] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
    // lane WID — the farm's own PIN (the chip), his card, the link-by-card sheet and the phone-and-PIN sheet.
    const [farmPinCode, setFarmPinCode] = useState<string | null>(null);
    const [cardFor, setCardFor] = useState<FieldOperator | null>(null);
    const [linkOpen, setLinkOpen] = useState(false);
    const [completeFor, setCompleteFor] = useState<FieldOperator | null>(null);

    useEffect(() => {
        let cancelled = false;
        // No PIN on record (or no network) = no chip, never a guessed one.
        fetchFarmPin(farmId).then((pin) => { if (!cancelled) setFarmPinCode(pin); }).catch(() => undefined);
        return () => { cancelled = true; };
    }, [farmId]);

    const onCheckPhone = useCallback(
        (phone: string) => checkPhone(farmId, phone).catch(() => null),
        [farmId],
    );

    const rows = useMemo(() => buildPickerRows((farm.workers ?? []).filter((w) => w.isActive)), [farm.workers]);
    // The name and the level label open the same sheet: phone and PIN when they are missing, else his card.
    const openWorker = (w: FieldOperator) => (w.needsPhoneAndPin ? setCompleteFor(w) : setCardFor(w));

    const handleRemove = async (id: string, name: string) => {
        setNotice(null);
        const result = await farm.remove(id);
        if (result.ok) {
            setConfirmId(null);
            setNotice({ kind: 'ok', text: `${name} काढलं` });
        } else {
            setNotice({ kind: 'error', text: REMOVE_FAILURE_COPY[result.reason] });
        }
    };

    return (
        // R18: the team page's one card shape (it sat at p-6 beside cards at p-3.5).
        <div data-testid="farm-workers-card" className={`${TEAM_CARD_SHAPE} border-stone-200 bg-white`}>
            {wizardOpen && (
                <AddMemberWizard
                    blocked={farm.loadFailed || farm.loading}
                    onAdd={farm.add}
                    farmPinCode={farmPinCode}
                    onCheckPhone={onCheckPhone}
                    onLinkByCard={() => { setWizardOpen(false); setLinkOpen(true); }}
                    onAdded={(name) => {
                        setWizardOpen(false);
                        setNotice({ kind: 'ok', text: `${name} जोडलं` });
                    }}
                    onCancel={() => setWizardOpen(false)}
                />
            )}
            {linkOpen && (
                <LinkByCardSheet
                    farmId={farmId}
                    onCancel={() => setLinkOpen(false)}
                    onLinked={(worker) => {
                        setLinkOpen(false);
                        farm.replace(worker);
                        setNotice({ kind: 'ok', text: `${worker.displayName} जोडलं` });
                    }}
                />
            )}
            {cardFor && (
                <WorkerCardSheet
                    farmId={farmId}
                    worker={cardFor}
                    onClose={() => setCardFor(null)}
                    onChanged={(worker) => farm.replace(worker)}
                />
            )}
            {completeFor && (
                <CompleteIdentitySheet
                    farmId={farmId}
                    worker={completeFor}
                    farmPinCode={farmPinCode}
                    onCheckPhone={onCheckPhone}
                    onCancel={() => setCompleteFor(null)}
                    onSaved={(worker) => { setCompleteFor(null); farm.replace(worker); }}
                />
            )}

            <div className="mb-4">
                <h3 className="flex items-center gap-2 text-lg font-bold text-slate-800">
                    <Users size={20} className="text-emerald-600" />
                    कामगारांची नावं
                </h3>
                <p className="mt-1 text-xs text-slate-400">यांना अ‍ॅपमध्ये लॉगिन नाही — फक्त हजेरीसाठी नावं.</p>
            </div>

            <button
                type="button"
                data-testid="add-worker-open"
                onClick={() => { setNotice(null); setWizardOpen(true); }}
                className="mb-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm font-bold text-slate-900 shadow-sm transition-all active:scale-95"
            >
                <Plus size={16} aria-hidden /> {widText('addTitle', language)}
            </button>

            {notice && (
                <p
                    role="status"
                    data-testid="farm-workers-notice"
                    className={`mb-3 flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${notice.kind === 'ok' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-rose-100 bg-rose-50 text-rose-700'}`}
                >
                    {notice.kind === 'ok' && <Check size={14} aria-hidden data-testid="farm-workers-notice-icon" />}
                    {notice.text}
                </p>
            )}

            {farm.workers && <NameOnlyNudge farmId={farmId} workers={farm.workers} onOpen={(w) => setCompleteFor(w)} />}

            {farm.loading && farm.workers === null && <LoadingState label="नावांची यादी येत आहे…" compact />}
            {farm.loadFailed && <LoadErrorBanner onRetry={() => void farm.reload()} compact />}

            {!farm.loading && !farm.loadFailed && farm.workers !== null && rows.length === 0 && (
                <EmptyState
                    icon={<Users size={22} />}
                    title="अजून कुणाचं नाव नाही"
                    subtitle="वर नाव लिहून पहिलं नाव जोडा."
                />
            )}

            <div className="space-y-3">
                {rows.map((row) => {
                    const w = row.operator;
                    const confirming = confirmId === w.id;
                    const removing = farm.removingId === w.id;
                    return (
                        <div key={w.id} className="rounded-2xl border border-slate-100 bg-white p-3 shadow-sm">
                            <div className="flex items-center gap-3">
                                <Avatar tone={toneForOperatorId(w.id)} initial={w.displayName.trim().slice(0, 1)} />
                                <button type="button" data-testid={`worker-open-${w.id}`} onClick={() => openWorker(w)}
                                    className="min-w-0 flex-1 text-left">
                                    <span className="block truncate text-[15px] font-bold text-slate-800">
                                        {w.displayName}
                                        {row.tag && <span className="ml-2 rounded-lg bg-stone-100 px-2 py-0.5 text-[12px] font-bold text-stone-500">#{row.tag}</span>}
                                    </span>
                                    {row.fullName && <span className="block truncate text-xs text-slate-500">{row.fullName}</span>}
                                    {row.ambiguous && <span className="block text-xs text-slate-500">सारखं नाव — माणूस वेगळा</span>}
                                </button>
                                {!confirming && (
                                    <button
                                        type="button"
                                        data-testid={`remove-${w.id}`}
                                        aria-label={`${w.displayName} - काढा`}
                                        onClick={() => { setNotice(null); setConfirmId(w.id); }}
                                        className="flex min-h-[44px] items-center gap-1.5 rounded-xl border border-red-100 bg-white px-3 text-sm font-bold text-red-500 transition-all active:scale-95"
                                    >
                                        <Trash2 size={16} /> काढा
                                    </button>
                                )}
                            </div>
                            {/* R18 F10 (360 px check, 2 Jan 2027): the level label (one line, about 163 px) has its own line under the
                                name, clear of "काढा"; in the name column beside the button it ran under it. The spacer is the picture's width. */}
                            {hasIdentityLevelBadge(w.identityLevel, w.needsPhoneAndPin) && (
                                <div data-testid={`worker-level-${w.id}`} className="mt-1 flex gap-3">
                                    <span aria-hidden="true" className="w-11 shrink-0" />
                                    <button type="button" onClick={() => openWorker(w)} className="flex min-w-0 max-w-full text-left">
                                        <IdentityLevelBadge level={w.identityLevel} needsPhoneAndPin={w.needsPhoneAndPin} language={language} />
                                    </button>
                                </div>
                            )}

                            {confirming && (
                                <div data-testid={`remove-confirm-${w.id}`} className="mt-3 rounded-xl border border-red-100 bg-red-50/60 p-3">
                                    <p className="text-sm font-semibold text-slate-700">
                                        {w.displayName} ला यादीतून काढायचं? जुन्या हजेरीच्या नोंदी तशाच राहतील.
                                    </p>
                                    <div className="mt-3 flex gap-2">
                                        <button
                                            type="button"
                                            disabled={removing}
                                            aria-busy={removing}
                                            onClick={() => void handleRemove(w.id, w.displayName)}
                                            className="min-h-[44px] flex-1 rounded-xl bg-red-500 px-3 text-sm font-bold text-white transition-all active:scale-95 disabled:opacity-60"
                                        >
                                            काढा
                                        </button>
                                        <button
                                            type="button"
                                            disabled={removing}
                                            onClick={() => setConfirmId(null)}
                                            className="min-h-[44px] flex-1 rounded-xl border border-slate-200 bg-white px-3 text-sm font-bold text-slate-700 transition-all active:scale-95 disabled:opacity-60"
                                        >
                                            नको
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

export default FarmWorkersCard;
