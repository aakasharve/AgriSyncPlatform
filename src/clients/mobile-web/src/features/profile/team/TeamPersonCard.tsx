/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * TeamPersonCard — one person let into the farm, on ONE card (design ported from the approved
 * preview, plr-d1a `multiuser/MuTeam.tsx` PersonCard): name, role chip in the role's colour, the
 * last four digits of the account phone (M-7), how the person came in (M-8), ONE line of what they
 * may do, a paused note with the owner's reason; "बदला" opens the two choices (काम सांगणे / काम +
 * हजेरी), the real हजेरी व पक्कं switch, and — folded under "आणखी" — pause / restore / remove with a
 * reason.
 *
 * lane 2b (MU design §2, §11.1): when the server sends the person's authorities and says the caller
 * may set them (`canEditAuthorities`), the card shows ONE switch per enforced responsibility
 * (`AuthoritySwitches`) in place of the old हजेरी व पक्कं switch and the co-owner confirm switch; an
 * older server keeps the old switches.
 *
 * lane MU-4: one row, "प्लॉट: सर्व प्लॉट ›", opens the owner's plot choice (`PlotScopePicker`) for a let-in person.
 *
 * Real data only (spec: plr-d7-m1-multiuser-2026-10-26, step 2, MU-10). NOT here on purpose (P5,
 * plan §4, founder D-22 / D-24 of 26 Oct): any permission switch (money,
 * planning — no switch until the step whose server rule it would control exists), the family /
 * co-owner choice (proposed step 2b). Only the PRIMARY owner decides about people; no control is
 * drawn on the registrant or on yourself — the server refuses both.
 */
import React, { useState } from 'react';
import { Pause, Play, Smartphone, Trash2, User } from 'lucide-react';
import { Chip, Tap } from '../../../shared/components/ui/placeUi';
import type { LabourPermission } from '../data/labourPermissionsClient';
import type { ApprovePreset } from '../data/membershipAdminClient';
import { LabourAccessControl, type LabourAccessView } from '../components/LabourAccessControl';
import { ConfirmAccessControl, type ConfirmAccessView } from './ConfirmAccessControl';
import { AuthoritySwitches, type AuthorityAccessView } from './AuthoritySwitches';
import { PlotScopePicker } from './PlotScopePicker';
import { WorkKindsPicker } from './WorkKindsPicker';
import { ExperimentStartRow, type ExperimentStartAccess } from './ExperimentStartRow';
import type { PlotScopeChoice, PlotScopeName } from '../data/membershipAdminClient';
import type { FarmPlot } from './useFarmPlots';
import { PRESETS, TEAM_CARD_SHAPE, arrivalLine, doLine, phoneLine, presetOf, roleTone, seatWord, type DecisionRights } from './teamModel';
import { ReasonStep } from './ReasonStep';
import { TEAM_COPY } from './teamCopy';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { SWITCHABLE_AUTHORITIES } from '../../../core/session/farmAuthorities';
import { getOperatorRoleLabel } from '../../../shared/roles/roleLabels';
import { authorityCopy, authorityShortLabel, type AuthorityCopy } from './authorityCopy';
import { responsibilitiesInForce } from './authoritySwitchModel';
import { plotScopeCopy, plotScopeSummary } from './plotScopeCopy';
import { rightsCopy } from './rightsCopy';
import { OFF_PAGE_AUTHORITIES, cardPlotsLine, cardRightsLine } from './rightsSheetModel';

/** English seat words for the card's role line (Marathi mode reads `seatWord`, as the chip does). */
const SEAT_EN: Record<string, string> = { CoOwner: 'Co-owner', Family: 'Family member', Mukadam: 'Mukadam', Worker: 'Worker' };

/**
 * Repair FIX-1 item 9 — "काय करू शकतात: …": the responsibilities in force now, then "बाकी काही नाही" (nothing else is on);
 * "बाकी काही नाही" alone when none is; "सर्व जबाबदाऱ्या" when every one is.
 */
function canDoText(copy: AuthorityCopy, inForce: readonly string[]): string {
    if (inForce.length === 0) return copy.canDoLine(copy.nothingElse);
    if (SWITCHABLE_AUTHORITIES.every(n => inForce.includes(n))) return copy.canDoLine(copy.all);
    return copy.canDoLine([...inForce.map(n => authorityShortLabel(copy, n)), copy.nothingElse].join(' · '));
}

export interface TeamPersonCardProps {
    row: LabourPermission;
    name: string;
    isYou: boolean;
    rights: DecisionRights;
    busy: boolean;
    /**
     * The real labour-grant switch, passed ONLY when the caller may move it for this person (an
     * owner-tier caller, someone else, not owner tier). Owner tier carries it by role: their line
     * already says हजेरी · पक्कं करणे, and a switch that cannot move is never drawn (P5).
     */
    labourAccess?: LabourAccessView;
    /**
     * PLR-D10 I27 (founder D-44 §2) — the primary owner's switch for a CO-OWNER's responsibility to confirm
     * records, passed ONLY when the server says he may move it for this person.
     */
    confirmAccess?: ConfirmAccessView;
    /**
     * lane 2b — the primary owner's per-responsibility switches, passed ONLY when the server sent this
     * person's authorities and says the caller may set them. When present, the two older switches
     * above are not drawn.
     */
    authorityAccess?: AuthorityAccessView;
    /**
     * lane MU-4 — the primary owner's plot choice for this person ("प्लॉट: सर्व प्लॉट ›"), passed ONLY when he may set
     * it (the primary account holder, a let-in person who is not the primary owner, not himself).
     */
    plotAccess?: {
        value: PlotScopeChoice;
        /** lane MU-4 fix pass 1 (M7) — the choices that change something for him (absent = all three). */
        choices?: readonly PlotScopeName[];
        farmPlots: readonly FarmPlot[];
        onSave: (choice: PlotScopeChoice) => void;
    };
    /**
     * pilot lane PERM (S4.5) - the farm's registrant's row "काय नोंदवू शकतात: …" for this person, passed ONLY when he may set it (the
     * registrant, on a let-in person who is not the primary owner, not himself). The server's row is adopted after a save.
     */
    workKindsAccess?: { value: readonly string[] | null | undefined; onSave: (kinds: string[]) => void };
    /**
     * FIS (D-208) - प्रयोग: may this person start an experiment. Passed ONLY to the farm's registrant, with this build's experiments switch on: an
     * owner or co-owner always may (a line), anyone else has the switch.
     */
    experimentStart?: ExperimentStartAccess;
    /**
     * spec: r18-build-plan-2026-12-31 (F6 option B) - a server that sends the seat rights: the card says his plots and his rights in short lines and
     * ONE full-width "अधिकार ठरवा" opens the three steps (drawn by the page). The plot row, the work-kinds row and the old प्रयोग switch are then
     * not drawn (their choices are in the steps); the rights that are not in the steps (शेताची रचना बदलणे and three more) stay under "आणखी".
     */
    rightsAccess?: { farmPlots: readonly FarmPlot[]; onOpen: () => void };
    onChangePreset: (preset: ApprovePreset) => void;
    onSuspend: (reason: string) => void;
    onRestore: () => void;
    onRemove: (reason: string) => void;
}

type Step = null | 'pause' | 'remove';

export const TeamPersonCard: React.FC<TeamPersonCardProps> = ({
    row, name, isYou, rights, busy, labourAccess, confirmAccess, authorityAccess, plotAccess, workKindsAccess, experimentStart, rightsAccess,
    onChangePreset, onSuspend, onRestore, onRemove,
}) => {
    const [open, setOpen] = useState(false);
    const [step, setStep] = useState<Step>(null);
    const paused = row.status === 'Suspended';
    const language = useOptionalLanguage()?.language;
    // Repair FIX-1 item 9 (R2-B 16 Step A): a server that sends the responsibilities gets the three plain lines (role,
    // plots, what he may do). The always-open line then keeps only what every member does: the responsibilities have
    // their own line, so हजेरी is never said twice. An older server keeps the card exactly as before.
    const duties = Array.isArray(row.authorities);
    const line = duties ? doLine({ ...row, authorities: [] }) : doLine(row);
    const dutyCopy = authorityCopy(language);
    const plotCopy = plotScopeCopy(language);
    const roleText = language === 'en' ? (row.label ? SEAT_EN[row.label] : undefined) ?? getOperatorRoleLabel(row.role).en : seatWord(row);
    const plotText = `${plotCopy.rowLabel}: ${plotScopeSummary(plotCopy, row.effectivePlotScope ?? row.plotScope ?? 'AllPlots', row.plotIds,
        new Map((plotAccess?.farmPlots ?? []).map(p => [p.id, p.name])))}`;
    const canDo = duties ? canDoText(dutyCopy, responsibilitiesInForce(row.authorities ?? [], row.authoritiesNotInForce, Date.now())) : '';
    const phone = phoneLine(row);
    const arrival = arrivalLine(row);
    const current = presetOf(row.role);
    const hasChangeable = rights.canDecide || !!labourAccess?.isEditable || !!confirmAccess || !!authorityAccess;
    // family member seat (founder 2 Jan 2027): owner-like rights, people stay with the 7/12 owner - said as the card's one role line.
    const family = row.label === 'Family' && row.role === 'SecondaryOwner';
    const words = rightsCopy(language);
    const familyLine = family && row.status === 'Active'
        ? <p className="m-0 mt-1.5 text-[14px] font-bold leading-snug text-stone-900" data-testid="team-person-family-line">{words.familyLine}</p>
        : null;

    if (rightsAccess) {
        const plotNames = new Map(rightsAccess.farmPlots.map(p => [p.id, p.name]));
        return (
            <li data-testid={`team-person-${row.userId}`} data-status={row.status}
                className={`list-none ${TEAM_CARD_SHAPE} bg-white ${paused ? 'border-amber-400 bg-amber-50/50' : 'border-stone-200'}`}>
                <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                        <h3 className="m-0 text-[19px] font-extrabold text-stone-900 [overflow-wrap:anywhere]">{name}</h3>
                        {phone && (
                            <p className="m-0 flex items-center gap-1 text-[13.5px] font-bold text-stone-700" data-testid="team-person-phone">
                                <Smartphone size={14} aria-hidden="true" />{phone}
                            </p>
                        )}
                    </div>
                    <Chip tone={roleTone(row.role)}><User size={13} aria-hidden="true" /><span className="[overflow-wrap:anywhere]">{language === 'en' ? roleText : seatWord(row)}</span></Chip>
                </div>
                {familyLine ?? (line && <p className="m-0 mt-1.5 text-[14px] font-bold leading-snug text-stone-900" data-testid="team-person-line">{line}</p>)}
                {arrival && <p className="m-0 mt-0.5 text-[12.5px] font-semibold text-stone-500" data-testid="team-person-arrival">{arrival}</p>}
                <div className="mt-2 flex items-start gap-2.5 rounded-[14px] bg-stone-50 px-3 py-2.5 ring-1 ring-inset ring-stone-200">
                    <span aria-hidden="true" className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-violet-600" />
                    <span className="min-w-0 flex-1">
                        <b className="block text-[14.5px] font-extrabold leading-snug text-stone-900 [overflow-wrap:anywhere]" data-testid={`team-person-rights-plots-${row.userId}`}>
                            {cardPlotsLine(row, rightsAccess.farmPlots, plotNames, language)}
                        </b>
                        <small className="mt-px block text-[12.8px] font-bold leading-normal text-stone-700 [overflow-wrap:anywhere]" data-testid={`team-person-rights-line-${row.userId}`}>
                            {cardRightsLine(row, language)}
                        </small>
                    </span>
                </div>
                {paused && (
                    <div className="mt-1 space-y-0.5" data-testid="team-person-paused">
                        <p className="m-0 text-[13px] font-extrabold text-amber-900">{TEAM_COPY.pausedNote}</p>
                        {row.statusReason && <p className="m-0 text-[13px] font-bold text-amber-900">{TEAM_COPY.reasonLine(row.statusReason)}</p>}
                    </div>
                )}
                <Tap onClick={rightsAccess.onOpen} disabled={busy} data-testid={`team-rights-open-${row.userId}`} rippleColor="rgba(255,255,255,0.35)"
                    className="mt-3 flex min-h-[50px] w-full items-center justify-center rounded-[14px] bg-[#1448E6] px-5 text-[15.5px] font-extrabold text-white disabled:opacity-60">
                    {words.open}
                </Tap>
                {(rights.canDecide || authorityAccess) && (
                    <details className="mt-2" data-testid={`team-more-${row.userId}`}>
                        <summary className="cursor-pointer py-2 text-[13.5px] font-extrabold text-stone-600">{TEAM_COPY.more}</summary>
                        <div className="space-y-2.5">
                            {authorityAccess && <AuthoritySwitches memberId={row.userId} access={{ ...authorityAccess, only: OFF_PAGE_AUTHORITIES }} />}
                            {rights.canDecide && (
                                <div className="flex flex-wrap gap-2">
                                    {paused ? (
                                        <Tap onClick={onRestore} disabled={busy} data-testid={`team-restore-${row.userId}`}
                                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 border-emerald-600 px-4 text-[14px] font-extrabold text-emerald-800 disabled:opacity-60">
                                            <Play size={16} aria-hidden="true" />{TEAM_COPY.resume}
                                        </Tap>
                                    ) : (
                                        <Tap onClick={() => setStep('pause')} disabled={busy} data-testid={`team-pause-${row.userId}`}
                                            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 border-amber-500 px-4 text-[14px] font-extrabold text-amber-900 disabled:opacity-60">
                                            <Pause size={16} aria-hidden="true" />{TEAM_COPY.pause}
                                        </Tap>
                                    )}
                                    <Tap onClick={() => setStep('remove')} disabled={busy} data-testid={`team-remove-${row.userId}`}
                                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 border-red-300 px-4 text-[14px] font-extrabold text-red-700 disabled:opacity-60">
                                        <Trash2 size={16} aria-hidden="true" />{TEAM_COPY.remove}
                                    </Tap>
                                </div>
                            )}
                            {step === 'pause' && (
                                <ReasonStep question={TEAM_COPY.pauseAsk} confirmLabel={TEAM_COPY.pause} reasonIsShown busy={busy}
                                    onConfirm={reason => { onSuspend(reason); setStep(null); }} onCancel={() => setStep(null)}
                                    testId={`pause-step-${row.userId}`} />
                            )}
                            {step === 'remove' && (
                                <ReasonStep question={TEAM_COPY.removeAsk} confirmLabel={TEAM_COPY.remove} busy={busy}
                                    onConfirm={reason => { onRemove(reason); setStep(null); }} onCancel={() => setStep(null)}
                                    testId={`remove-step-${row.userId}`} />
                            )}
                        </div>
                    </details>
                )}
            </li>
        );
    }

    return (
        <li data-testid={`team-person-${row.userId}`} data-status={row.status}
            className={`list-none ${TEAM_CARD_SHAPE} bg-white ${paused ? 'border-amber-400 bg-amber-50/50' : 'border-stone-200'}`}>
            <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                    <h3 className="m-0 text-[19px] font-extrabold text-stone-900 [overflow-wrap:anywhere]">{name}</h3>
                    {isYou && <p className="m-0 text-[13px] font-bold text-stone-600">{TEAM_COPY.you}</p>}
                    {row.isRegistrant && <p className="m-0 text-[13px] font-bold text-stone-600" data-testid="team-person-registrant">{TEAM_COPY.registrantNote}</p>}
                    {phone && (
                        <p className="m-0 flex items-center gap-1 text-[13.5px] font-bold text-stone-700" data-testid="team-person-phone">
                            <Smartphone size={14} aria-hidden="true" />{phone}
                        </p>
                    )}
                </div>
                <Chip tone={roleTone(row.role)}><User size={13} aria-hidden="true" />{seatWord(row)}</Chip>
            </div>
            {familyLine ?? (line && <p className="m-0 mt-1.5 text-[14px] font-bold leading-snug text-stone-900" data-testid="team-person-line">{line}</p>)}
            {arrival && <p className="m-0 mt-0.5 text-[12.5px] font-semibold text-stone-500" data-testid="team-person-arrival">{arrival}</p>}
            {duties && <p className="m-0 mt-1.5 text-[14px] font-bold leading-snug text-stone-900" data-testid="team-person-role">{dutyCopy.roleLine(roleText)}</p>}
            {plotAccess ? (
                // The owner's plot row already reads "प्लॉट: …" (and opens his choice): it IS the plot line.
                <div className="mt-2">
                    <PlotScopePicker memberId={row.userId} value={plotAccess.value} farmPlots={plotAccess.farmPlots} busy={busy}
                        choices={plotAccess.choices} onSave={plotAccess.onSave} />
                </div>
            ) : duties && (
                <p className="m-0 mt-0.5 text-[14px] font-bold leading-snug text-stone-900" data-testid="team-person-plots">{plotText}</p>
            )}
            {/* R18 phone test: what he may do is said WITH his role and plots (the three plain lines together), before the rows that open a choice. */}
            {duties && <p className="m-0 mt-0.5 text-[14px] font-bold leading-snug text-stone-900" data-testid="team-person-can">{canDo}</p>}
            {workKindsAccess && (
                <div className="mt-2">
                    <WorkKindsPicker memberId={row.userId} value={workKindsAccess.value} busy={busy} onSave={workKindsAccess.onSave} />
                </div>
            )}
            {experimentStart && (
                <div className="mt-2">
                    <ExperimentStartRow memberId={row.userId} access={experimentStart} busy={busy} role={row.role} name={name} />
                </div>
            )}
            {paused && (
                <div className="mt-1 space-y-0.5" data-testid="team-person-paused">
                    <p className="m-0 text-[13px] font-extrabold text-amber-900">{TEAM_COPY.pausedNote}</p>
                    {row.statusReason && <p className="m-0 text-[13px] font-bold text-amber-900">{TEAM_COPY.reasonLine(row.statusReason)}</p>}
                </div>
            )}

            {hasChangeable && (
                <Tap onClick={() => { setOpen(o => !o); setStep(null); }} aria-expanded={open} data-testid={`team-change-${row.userId}`}
                    rippleColor="rgba(255,255,255,0.35)"
                    className="mt-2.5 flex min-h-[48px] w-full items-center justify-center rounded-full bg-[#1448E6] px-5 text-[15px] font-extrabold text-white">
                    {open ? TEAM_COPY.close : TEAM_COPY.change}
                </Tap>
            )}

            {open && (
                <div className="mt-3 space-y-2.5 rounded-2xl bg-stone-50 p-3" data-testid={`team-change-panel-${row.userId}`}>
                    {/* lane 2b fix 1 (orchestrator's live finding): ONE control per power. With the
                        server's per-authority switches the old "काम सांगणे / काम + हजेरी" chooser is not
                        drawn (it would be a second हजेरी control); the server keeps its old route for
                        installed APKs (P11). An older server (no authorities) keeps the chooser. */}
                    {rights.canChangeRole && !paused && !authorityAccess && (
                        <div className="space-y-1.5">
                            <p className="m-0 text-[13.5px] font-extrabold text-stone-700">{TEAM_COPY.quick}</p>
                            <div className="flex flex-wrap gap-1.5">
                                {PRESETS.map(p => (
                                    <Tap key={p.id} disabled={busy || current === p.id} aria-pressed={current === p.id}
                                        onClick={() => onChangePreset(p.id)} data-testid={`team-preset-${p.id}-${row.userId}`}
                                        className={`min-h-[44px] rounded-full px-3.5 text-[14.5px] font-extrabold ${current === p.id ? 'bg-[#1448E6] text-white' : 'bg-white text-stone-700 ring-1 ring-stone-300'}`}>
                                        {p.label}
                                    </Tap>
                                ))}
                            </div>
                        </div>
                    )}
                    {authorityAccess
                        ? <AuthoritySwitches memberId={row.userId} access={authorityAccess} />
                        : (
                            <>
                                {labourAccess && <LabourAccessControl memberId={row.userId} memberName={name} access={labourAccess} />}
                                {confirmAccess && <ConfirmAccessControl memberId={row.userId} access={confirmAccess} />}
                            </>
                        )}

                    {rights.canDecide && (
                        <details className="pt-1" data-testid={`team-more-${row.userId}`}>
                            <summary className="cursor-pointer text-[13.5px] font-extrabold text-stone-600">{TEAM_COPY.more}</summary>
                            <div className="mt-2 flex flex-wrap gap-2">
                                {paused ? (
                                    <Tap onClick={onRestore} disabled={busy} data-testid={`team-restore-${row.userId}`}
                                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 border-emerald-600 px-4 text-[14px] font-extrabold text-emerald-800 disabled:opacity-60">
                                        <Play size={16} aria-hidden="true" />{TEAM_COPY.resume}
                                    </Tap>
                                ) : (
                                    <Tap onClick={() => setStep('pause')} disabled={busy} data-testid={`team-pause-${row.userId}`}
                                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 border-amber-500 px-4 text-[14px] font-extrabold text-amber-900 disabled:opacity-60">
                                        <Pause size={16} aria-hidden="true" />{TEAM_COPY.pause}
                                    </Tap>
                                )}
                                <Tap onClick={() => setStep('remove')} disabled={busy} data-testid={`team-remove-${row.userId}`}
                                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border-2 border-red-300 px-4 text-[14px] font-extrabold text-red-700 disabled:opacity-60">
                                    <Trash2 size={16} aria-hidden="true" />{TEAM_COPY.remove}
                                </Tap>
                            </div>
                            {step === 'pause' && (
                                <ReasonStep question={TEAM_COPY.pauseAsk} confirmLabel={TEAM_COPY.pause} reasonIsShown busy={busy}
                                    onConfirm={reason => { onSuspend(reason); setStep(null); }} onCancel={() => setStep(null)}
                                    testId={`pause-step-${row.userId}`} />
                            )}
                            {step === 'remove' && (
                                <ReasonStep question={TEAM_COPY.removeAsk} confirmLabel={TEAM_COPY.remove} busy={busy}
                                    onConfirm={reason => { onRemove(reason); setStep(null); }} onCancel={() => setStep(null)}
                                    testId={`remove-step-${row.userId}`} />
                            )}
                        </details>
                    )}
                </div>
            )}
        </li>
    );
};

export default TeamPersonCard;
