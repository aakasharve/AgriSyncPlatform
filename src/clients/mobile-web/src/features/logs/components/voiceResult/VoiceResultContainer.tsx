/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-redesign-real-integration-2026-10-25 (I13) — the ONE result screen, wired to the real stores:
 * the saved logs (`history`), the clips on this phone (`db.voiceClips`, linked by the auto-save), the sync
 * queue (server acknowledgement), the existing verify (`verify_log_v2`) and the session's identity.
 *
 * Who sees "पक्कं आहे" (spec I27, founder D-44 / D-46 — AMENDS I13): only the PRIMARY OWNER, on his own recording,
 * as the server last told this phone — his "save and confirm", sent with whether he heard his clip or read his words.
 * The speaker is never asked to confirm his own record: a worker, a मुकादम (granted or not) and a co-owner see it stay
 * "पक्कं नाही" until the owner, or someone the owner trusts, confirms it in review. A role not yet known never sees
 * the button. A log whose create is not KNOWN to be in the sync queue is not offered either: its verify would be
 * refused as "not found".
 *
 * spec: voice-flow-v2-2026-11-23 (Task 12; amendments H2, H3, M5) — behind `FEATURE_FLAGS.voiceFlowV2` (off = this screen exactly as
 * before) the SAVED screen comes first (`voiceFlowV2/SavedScreen`, the same pieces), today's result screen stays one tap away as the
 * detail page (unchanged; the owner's "पक्कं आहे" lives there), and the saved screen closes itself after 30 s untouched — never
 * while a log is not known to be on its way to the server, the sync needs a hand, or a refused / money banner is shown.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FEATURE_FLAGS } from '../../../../app/featureFlags';
import { useBackDismiss } from '../../../../core/navigation/useBackDismiss';
import { logger } from '../../../../infrastructure/observability/Logger';
import type { CropProfile, DailyLog, FarmerProfile, LogScope } from '../../../../types';
import { isOpenPlaceLog } from '../../../../domain/logs/openPlace';
import { OpenPlaceCard } from '../openPlace/OpenPlaceCard';
import { useDataSource } from '../../../../app/providers/DataSourceProvider';
import type { VoiceResultState } from '../../../../app/hooks/useVoiceAutoSave';
import { resolveVerifierUserId } from '../../../../core/domain/verifierIdentity';
import { getSessionUserId } from '../../../../infrastructure/storage/AuthTokenStore';
import { clipScanFloor } from '../../../../infrastructure/voice/clipLogLink';
import { useOptionalFarmContext } from '../../../../core/session/FarmContext';
import { AUTHORITY, holdsAuthority } from '../../../../core/session/farmAuthorities';
import { seeMoneyDoor, useStoredAccessScopes } from '../../../../core/session/storedFarmScope';
import { askPacketPhotoOn } from '../../../packetPhoto/askPacketPhotoOn';
import { mayShowFarmMoney } from '../../../labour/homeAttendanceDoor';
import { AssertInputIdentityCommand } from '../../../../application/usecases/sync/AssertInputIdentityCommand';
import { captureAttachment } from '../../../../application/use-cases/CaptureAttachment';
import { CATALOG_VERSION } from '../../../../domain/inputs/inputCatalog';
import type { MixRule } from '../../../../domain/inputs/mixVerdict';
import type { ProductAnswerKit } from './ProductCard';
import { usePlotScheduleChoices } from '../../../scheduler/schedulePage/usePlotScheduleChoices';
import { plotUsesFor, useContextFor } from './inputUseContext';
import { buildDayView, isConfirmed, ringNodesForDay, sameDayLogs, type PartKey, type WhoDeps } from './resultModel';
import { useResultStr } from './resultStrings';
import { clipSeconds, useClipPlayback, useLogClips, type AudioFactory } from './useClipPlayback';
import { useConfirmRecording, useLastSyncAt, useLogSyncState } from './useRecordingTrust';
import VoiceResultScreen from './VoiceResultScreen';
import { useOptionalLanguage } from '../../../../i18n/LanguageContext';
import { canMoveSavedEntry, SUGGESTION_ACCEPTED_REASON } from '../correction/correctionCapabilities';
import { saveSpokenCorrection } from '../correction/saveCorrection';
import { useRateConfirmSaver } from '../../../finance/estimates/rateConfirmSaver';
import { getDatabase } from '../../../../infrastructure/storage/DexieDatabase';
import { acceptSuggestedOperation, type OperationSuggestion, type SuggestionAnswer } from './operationSuggestion';
import { isLabourDoorLog } from '../correction/correctionModel';
import { readRefusedChange, refusalLines, useRefusedChangeOf } from '../correction/refusedRevision';
import { moneyNotFollowedLines, useMoneyNotFollowedOf } from '../correction/moneyNotFollowed';
import { readMoneyNotFollowed } from '../../../finance/editMoney';
import { DayPickSheet } from '../dayPick/DayPickSheet';
import { kindsNotSavedOf } from '../../../workKinds/closedKinds';
import { KindsNotSavedNote } from '../../../workKinds/KindsNotSavedNote';
import { SeenByLine } from '../../../recordAudience/SeenByLine';
import SavedScreen from '../voiceFlowV2/SavedScreen';
import { FirstRecordOffer } from '../voiceFlowV2/FirstRecordOffer';
import { useFirstRecordOffer } from '../voiceFlowV2/useFirstRecordOffer';
import { holdDetailBack } from '../voiceFlowV2/detailBack';
import { talkWindowFor } from '../voiceFlowV2/editWindow';
import { useConfirmedLineStates } from '../../../finance/estimates/confirmState';
import { useSavedQuestions } from '../voiceFlowV2/savedQuestions';

/** The holder's own name from the session profile; the app's placeholder for "no name yet" is not a name. */
const ownNameOf = (name: string | undefined): string | undefined => {
    const n = (name ?? '').trim();
    return n && n.toLowerCase() !== 'owner' ? n : undefined;
};

export interface VoiceResultContainerProps {
    result: VoiceResultState;
    history: readonly DailyLog[];
    farmerProfile: FarmerProfile;
    operatorNameById: ReadonlyMap<string, string>;
    farmId: string | null;
    /** Lane FACTS-1 - the farm's crops and plots, so a product card can say which day of the season and which stage a use was (from the plot's own schedule). Absent = those lines are left out. */
    crops?: readonly CropProfile[];
    /** The server-told role on this farm: only the primary owner confirms his own recording here (I27). */
    farmRole: string | null | undefined;
    placeLabel: string | ((language: string | undefined) => string);
    /** Per log of this recording, from the save's enqueue result (false = will not reach the server). */
    syncQueuedById: ReadonlyMap<string, boolean | null>;
    onEdit: (log: DailyLog) => void;
    onBack: () => void;
    onAddAnother: () => void;
    /** Lane MIC-1 — "… सांगितलं नाही. दाबा आणि बोला": the ONE mic for that part. Absent = the same as "आणखी सांगा". */
    onTellMore?: (part: PartKey) => void;
    questionPanel?: React.ReactNode;
    extras?: React.ReactNode;
    /** spec: r18-build-plan-2026-12-31 (F9) - the server's card about work given to him (drawn above "यातून काय समजलं"). */
    handedTask?: React.ReactNode;
    /** Test seam for the audio element. */
    createAudio?: AudioFactory;
    /**
     * Lane OF-S (rule TAP-1, item 6) — put this SAVED recording on another day: the day chip opens the calendar and the
     * chosen day is queued as a move of each of its entries (`queueSavedEntryMove`). Absent = the day is shown, not offered.
     */
    onMoveDay?: (logs: readonly DailyLog[], dateKey: string) => Promise<void>;
    /** D-204 - put a record whose place is not decided on the place he picked (`queueSavedEntryMove`). Absent = it is said, not asked. */
    onAnswerPlace?: (log: DailyLog, scope: LogScope) => Promise<unknown>;
    /** Lane IT4 - the mixing rules the combination boxes use. Default: the shippable list (no red rule is reviewed yet, D-96). Test seam. */
    mixRules?: readonly MixRule[];
    /**
     * spec voice-flow-v2-2026-11-23 — where the saved screen goes when it moves by itself. Absent = `onBack`.
     * spec plr-d10 (part 03, B6): पूर्ण शेतीचा आढावा, after his reading time and the short note (the note replaces the old toast).
     */
    onAutoClose?: () => void;
    /** spec plr-d10 (part 03, B6) — the saved screen's end button "झालं — पूर्ण शेतीचा आढावा बघा". Absent = not drawn. */
    onFinish?: () => void;
    /**
     * Repair R1-g 1b (CTO ruling 3) — "शेताची माहिती भरा" on the FIRST record's saved screen: the setup hub. Absent = the offer
     * is never drawn (and nothing about it is read or written).
     */
    onOpenSetupHub?: () => void;
}

export const VoiceResultContainer: React.FC<VoiceResultContainerProps> = ({
    result, history, farmerProfile, operatorNameById, farmId, crops, farmRole, placeLabel, syncQueuedById,
    onEdit, onBack, onAddAnother, onTellMore, questionPanel, extras, handedTask, createAudio, onMoveDay, onAnswerPlace, mixRules, onAutoClose, onOpenSetupHub, onFinish,
}) => {
    const [pickingDay, setPickingDay] = useState(false);
    // spec voice-flow-v2 (M5): the recording whose detail page is open (null = the saved screen). Keyed by the recording, so a new
    // one starts on the saved screen. Above the `return null` below: the hooks run in the same order on every render.
    const [detailOf, setDetailOf] = useState<string | null>(null);
    const detail = FEATURE_FLAGS.voiceFlowV2 === true && detailOf === result.key;
    const closeDetail = useCallback(() => setDetailOf(null), []);
    // spec: r14-test-build-review-repair-plan-2026-12-14 (B9) - his answers to the farm-job questions, per recording (the ids repeat
    // across recordings), and the app router's ONE edit path "हो" saves through (`rateConfirmSaver`: updateLog + the record list).
    const [answered, setAnswered] = useState<ReadonlyMap<string, SuggestionAnswer>>(() => new Map());
    const editSaver = useRateConfirmSaver();
    useBackDismiss(detail, closeDetail);
    useEffect(() => (detail ? holdDetailBack(closeDetail) : undefined), [detail, closeDetail]);
    const sessionUserId = getSessionUserId();
    const RS = useResultStr();
    const language = useOptionalLanguage()?.language;
    // lane F1 — the screen reads the RECORD. The L6b work-around that read this phone's own write instead
    // (`asWritten`) is gone: the server now keeps what Sathi understood and the pull hands it back exactly, so
    // the record after a pull is the write, his phrases and amounts included.
    const current = useMemo(
        () => result.logIds.map(id => history.find(l => l.id === id)).filter((l): l is DailyLog => !!l),
        [result.logIds, history],
    );
    // D-204 - a record whose place is not decided is asked about above the screen, and is never drawn or confirmed as the chosen
    // plot's: the screen shows the records that have a place (all of them only when none has one).
    const open = useMemo(() => current.filter(isOpenPlaceLog), [current]);
    const shown = useMemo(() => {
        const placed = current.filter(l => !open.includes(l));
        return placed.length > 0 ? placed : current;
    }, [current, open]);
    const shownHistory = useMemo(() => history.filter(l => shown.includes(l) || !isOpenPlaceLog(l)), [history, shown]);
    const dayLogs = useMemo(() => sameDayLogs(shown, shownHistory), [shown, shownHistory]);
    // S5 review B001: a confirmed rate-list line reads "पक्का" only once the server holds it (held / refused words before that).
    const confirmLogs = useMemo(() => [...shown, ...dayLogs], [shown, dayLogs]);
    const confirms = useConfirmedLineStates(confirmLogs);
    // Lane IT4 Task 2 (founder D-95): who may see money - the server decides; the phone only draws the right words. R18 (founder 31 Dec):
    // read BEFORE the day view, so money he may not see is left out of everything this screen shows, his own recording included.
    const currentFarm = useOptionalFarmContext()?.currentFarm ?? null;
    const storedScopes = useStoredAccessScopes();
    const canSeeMoney = mayShowFarmMoney(farmRole, seeMoneyDoor(storedScopes, farmId, currentFarm));
    const deps: WhoDeps = useMemo(() => ({
        youIds: new Set([farmerProfile.activeOperatorId, sessionUserId].filter((x): x is string => !!x)),
        nameOf: id => operatorNameById.get(id),
        // Lane IT4 Task 0b (founder 2026-11-06): the holder is shown by his own name, never "तुम्ही". The profile's default
        // placeholder ("Owner") is not a name: it reads as unknown.
        ownName: ownNameOf(farmerProfile.name),
        unknownLabel: RS.unknownPerson,
        language,
        // Lane IT-D2 (founder D-123b): in Marathi mode this screen writes its numbers and times in Devanagari digits.
        nativeDigits: true,
        confirms,
        hideMoney: !canSeeMoney,
    }), [farmerProfile.activeOperatorId, farmerProfile.name, sessionUserId, operatorNameById, RS, language, confirms, canSeeMoney]);
    const day = useMemo(() => buildDayView(shown, shownHistory, deps), [shown, shownHistory, deps]);
    const nodes = useMemo(() => ringNodesForDay(dayLogs, shown[0]?.date), [dayLogs, shown]);
    const clipFloor = useMemo(() => clipScanFloor([...current, ...dayLogs]), [current, dayLogs]);

    const { clips, ready: clipsReady } = useLogClips([...day.current, ...day.earlier].map(r => r.id), clipFloor);
    const playback = useClipPlayback(createAudio);
    const sync = useLogSyncState(result.logIds);
    // Lane OF-S fix 1 (B011): a change to this recording the server refused later (a day moved by the chip) says why HERE.
    const lastSyncAt = useLastSyncAt();
    const refused = useRefusedChangeOf(result.logIds, readRefusedChange, lastSyncAt);
    // Lane OF-M — money a change he saved here could not change, said where he saved it.
    const moneyNotFollowed = moneyNotFollowedLines(useMoneyNotFollowedOf(result.logIds, readMoneyNotFollowed, lastSyncAt), language);

    const { dataSource, auditPort } = useDataSource();
    const verifierUserId = resolveVerifierUserId(farmerProfile.activeOperatorId, sessionUserId);
    const trust = useConfirmRecording({ verifierUserId, repository: dataSource.logs, auditPort, profile: farmerProfile, logIds: current.map(l => l.id), language });
    const mayConfirmOwn = farmRole === 'PrimaryOwner';

    // Lane IT4 Task 2 (founder D-95): who may CHECK products (the confirm-records authority); who may see money is read above. The
    // server decides what an answer is; the phone only draws the right words. Without a farm context only the primary owner checks.
    const canCheck = mayConfirmOwn || holdsAuthority(currentFarm, AUTHORITY.confirmRecords);
    const ownName = deps.ownName;
    const scheduleChoices = usePlotScheduleChoices();
    // Repair R1-g 1b — the farm's FIRST record offers the setup hub, once (owner seat, a phone that had the first-record card).
    const firstRecord = useFirstRecordOffer({ farmId, farmRole, recordingKey: result.key, logIds: result.logIds, history, enabled: !!onOpenSetupHub });
    const answerKit: ProductAnswerKit = useMemo(() => {
        const logById = new Map<string, DailyLog>([...dayLogs, ...current].map(l => [l.id, l] as const));
        const farmOf = (logId: string): string | null => logById.get(logId)?.meta?.farmId ?? farmId;
        const enqueue = async (logId: string, item: { ref?: { eventId: string; mixIndex: number } }, rest: { verdict: 'confirmed' | 'rejected' | 'photo'; catalogProductId?: string; attachmentId?: string }) => {
            const farm = farmOf(logId);
            if (!farm || !item.ref) throw new Error('VoiceResultContainer: this product cannot be answered about yet.');
            await AssertInputIdentityCommand.enqueue({
                farmId: farm, dailyLogId: logId, inputEventId: item.ref.eventId, mixIndex: item.ref.mixIndex,
                catalogVersion: CATALOG_VERSION, ...rest,
            });
        };
        return {
            logById,
            canCheck,
            canSeeMoney,
            nameOfUser: userId => (userId && (operatorNameById.get(userId) || (userId === sessionUserId ? ownName : undefined))) || RS.unknownPerson,
            cropNamesOf: logId => (logById.get(logId)?.context?.selection ?? []).map(s => s.cropName).filter((n): n is string => !!n),
            useContextOf: logId => useContextFor({ log: logById.get(logId), crops: crops ?? [], choices: scheduleChoices }),
            plotUsesOf: logId => plotUsesFor({ log: logById.get(logId), crops: crops ?? [], choices: scheduleChoices }),
            // register G15: the record's farm asks for the packet photo every time (the server's last pull; absent = off). Only ever an
            // offer on the product rows and card - nothing about saving or confirming reads it.
            asksPacketPhoto: logId => askPacketPhotoOn(storedScopes, farmOf(logId)),
            onAnswer: ({ logId, item, verdict, catalogProductId }) => enqueue(logId, item, { verdict, ...(catalogProductId ? { catalogProductId } : {}) }),
            // The photo goes with the SAME record as its parent ("DailyLog"), through the existing attachment flow; the answer
            // then points at it (the photo may not have reached the server yet - the server takes a pointer).
            onPhoto: async ({ logId, item }) => {
                const farm = farmOf(logId);
                if (!farm) throw new Error('VoiceResultContainer: no farm for this photo.');
                const photo = await captureAttachment({ source: 'camera', farmId: farm, linkedEntityId: logId, linkedEntityType: 'DailyLog' });
                await enqueue(logId, item, { verdict: 'photo', attachmentId: photo.id });
            },
        };
    }, [dayLogs, current, farmId, canCheck, canSeeMoney, operatorNameById, sessionUserId, ownName, RS, crops, scheduleChoices, storedScopes]);
    // R16 L3 (D-226 / D-227 / D-228) - the saved screen's question cards about the talk he just made, answered through the same edit path.
    const asks = useSavedQuestions({
        recordingKey: result.key, logs: current, language, saver: editSaver, farmId,
        place: typeof placeLabel === 'function' ? placeLabel(language) : placeLabel, seesMoney: canSeeMoney,
        onEdit: id => { playback.stop(); onEdit(current.find(l => l.id === id) ?? current[0]); },
        onTellMore: part => { playback.stop(); if (onTellMore) onTellMore(part); else onAddAnother(); },
    });

    if (current.length === 0) return null;
    // Only a log KNOWN to be on its way to the server can be verified there. `null` (the write held but the
    // enqueue threw, or a demo save) is no evidence either way: its verify would reach the server before any
    // create and be refused as "not found" — a row he would then be asked to fix. So no button for it (P5).
    const confirmable = current.filter(l => syncQueuedById.get(l.id) === true && !open.includes(l));
    const confirmed = confirmable.length > 0 && confirmable.every(l => trust.confirmed.has(l.id) || isConfirmed(l));
    const primary = current.find(l => !!l.fullTranscript) ?? current[0];
    // D-44: "whether they listened to the original voice or reviewed the text" — his clip played on this screen, or not.
    const basis: 'heard' | 'read' = playback.heard.has(primary.id) ? 'heard' : 'read';
    const leave = (then: () => void) => () => { playback.stop(); then(); };
    // R1-g 1b (ruling 3): his line under "जतन झालं", never a block; answered either way, it is never offered again on this farm.
    const firstRecordOffer = firstRecord.show && onOpenSetupHub ? (
        <FirstRecordOffer onFill={leave(() => { firstRecord.close(); onOpenSetupHub(); })} onLater={firstRecord.close} />
    ) : null;

    // A हजेरी-door record is changed in the हजेरी वही, never moved from here (none reaches this screen today: its save
    // goes to the saved card — this keeps it so).
    // Part 03 B5: nor once the talk's own speaker is past its 24 hours (the server would refuse his move; anyone else may still).
    const moveDay = canMoveSavedEntry() && onMoveDay && !current.some(isLabourDoorLog) && talkWindowFor(current, sessionUserId) !== 'closed' ? onMoveDay : undefined;

    // lane PRV (D-26) AMENDED by pilot lane PERM (S5.2; founder 27 Nov "Every log should not be asked"): no record asks who may see it. The
    // per-record row is gone; in its place ONE read-only line "हे दिसतं: …" from the server's seat summary (none stored = no line, P4), and
    // for the farm's registrant "सेटिंग बदला", which opens माझी टीम (S5.3).
    const seenBy = (className: string) => (farmId ? <SeenByLine farmId={farmId} logs={current} selfUserId={sessionUserId} testId="vr-seen-by" className={className} /> : null);
    const refusedBanner = refused ? (
        <div className="mx-3 mt-2 rounded-2xl border border-red-200 bg-red-50 p-3 text-[15px] font-bold text-red-800" data-testid="vr-move-refused" role="status">
            {refusalLines(refused, language).map(line => <p key={line} className="m-0">{line}</p>)}
        </div>
    ) : null;
    // Pilot lane PERM (CTO ruling Q3 A) — a part he may not record was taken out before the save: which, and that the rest is saved.
    const notSaved = kindsNotSavedOf(current);
    const kindsBanner = notSaved.length > 0 ? <div className="mx-3 mt-2"><KindsNotSavedNote kinds={notSaved} testId="vr-kinds-not-saved" /></div> : null;
    const moneyBanner = moneyNotFollowed.length > 0 ? (
        <div className="mx-3 mt-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-[15px] font-bold text-amber-950" data-testid="vr-money-not-followed" role="status">
            {moneyNotFollowed.map(line => <p key={line} className="m-0">{line}</p>)}
        </div>
    ) : null;
    // D-204 - "which crop was this?". Optional: the record is saved either way. It is answered by moving that record, so
    // nothing is asked where he could not move it (the talk's 24 hours passed).
    const answerPlace = onAnswerPlace && (crops?.length ?? 0) > 0 && canMoveSavedEntry() && talkWindowFor(open, sessionUserId) !== 'closed' ? onAnswerPlace : undefined;
    const placeBanner = open.length > 0 ? (
        <div className="mx-3 mt-2 flex flex-col gap-2" data-testid="vr-open-place">
            {open.map(l => <OpenPlaceCard key={l.id} log={l} crops={crops ?? []} language={language} onAnswer={answerPlace} hideMoney={!canSeeMoney} />)}
        </div>
    ) : null;
    // The old screen keeps its order (refusal, money). The v2 saved screen's audience slot (under "बदला", F6) is empty here.
    const banners = <>{refusedBanner}{placeBanner}{kindsBanner}{seenBy('mx-3 mt-2')}{moneyBanner}{firstRecordOffer && <div className="mx-3 mt-2">{firstRecordOffer}</div>}</>;
    const bannersV2 = <>{refusedBanner}{placeBanner}{kindsBanner}{moneyBanner}</>;
    const daySheet = moveDay && pickingDay && (
        <DayPickSheet
            value={primary.date}
            onPick={key => {
                setPickingDay(false);
                if (key === primary.date) return;
                void moveDay(current, key).catch((error: unknown) => {
                    // Never silent: he is told the day did not change (pressing again is safe — the same move is
                    // queued once, `MoveDailyLogCommand`), and what failed is kept in the log.
                    console.error('VoiceResultContainer: the day could not be changed', error);
                    window.dispatchEvent(new CustomEvent('agrisync:toast', { detail: { message: RS.dayNotMoved, type: 'error' } }));
                });
            }}
            onClose={() => setPickingDay(false)}
        />
    );
    const onEditOne = (id: string) => leave(() => onEdit(current.find(l => l.id === id) ?? primary))();
    const onTellPart = (part: PartKey) => leave(() => (onTellMore ? onTellMore(part) : onAddAnother()))();

    // R14 B9 - the farm jobs Sathi could not place: asked while this screen is open, until he answers "हो" or "नाही, दुसरं काम".
    const answerKey = (s: OperationSuggestion): string => `${result.key}|${s.segmentId}`;
    const openSuggestions = (result.suggestions ?? []).filter(s => !answered.has(answerKey(s)));
    const markAnswered = (s: OperationSuggestion, answer: SuggestionAnswer) => setAnswered(prev => new Map(prev).set(answerKey(s), answer));
    // After "हो" his words are understood: they leave this screen's "not understood" list (one copy each, as the record drops one part).
    const unclearShown = (() => {
        const placed = (result.suggestions ?? []).filter(s => answered.get(answerKey(s)) === 'yes').map(s => s.heard);
        return result.unclear.filter(words => { const i = placed.indexOf(words); if (i >= 0) placed.splice(i, 1); return i < 0; });
    })();
    const answerSuggestion = async (s: OperationSuggestion, answer: SuggestionAnswer): Promise<boolean> => {
        const log = current.find(l => l.unclearSegments?.some(u => u.id === s.segmentId)) ?? primary;
        if (answer === 'again') { onTellPart('crop'); return true; }
        if (answer === 'other') { markAnswered(s, 'other'); onEditOne(log.id); return true; }
        if (!editSaver || !s.suggested) return false;
        // A new record version (P3) through the ONE edit path, from the record as this phone holds it NOW.
        const now = (await getDatabase().logs.get(log.id).catch(() => undefined))?.log ?? log;
        const outcome = await saveSpokenCorrection({ ...editSaver, language: language === 'en' ? 'en' : 'mr' }, now, acceptSuggestedOperation(now, s), SUGGESTION_ACCEPTED_REASON);
        if (outcome.ok) markAnswered(s, 'yes');
        return outcome.ok;
    };

    if (FEATURE_FLAGS.voiceFlowV2 && !detail) {
        // H2 / P10: it closes itself only when nothing on it still needs him or says something is wrong. R1-g 1b: nor while the
        // first record's setup-hub line shows (ruling 3).
        const autoCloseOff = current.some(l => syncQueuedById.get(l.id) !== true) ? 'not_queued'
            : sync === 'needsFix' ? 'needs_fix' : trust.notSent.length > 0 ? 'confirm_not_sent' : refused ? 'refused' : notSaved.length > 0 ? 'kinds_not_saved' : moneyNotFollowed.length > 0 ? 'money_not_followed'
            : open.length > 0 ? 'place_not_decided'
            : openSuggestions.length > 0 && talkWindowFor(current, sessionUserId) !== 'closed' ? 'operation_question_open' // R14 B9
            : asks.open && talkWindowFor(current, sessionUserId) !== 'closed' ? 'saved_question_open' // R16 L3
            : firstRecordOffer ? 'first_record_offer' : null;
        return (
            <>
            {bannersV2}
            <SavedScreen
                // Part 03 B1 — a new recording starts the screen fresh (no talk left open, Sathi's "heard?" asked again for the new clip).
                key={result.key}
                audience={seenBy('')}
                day={day}
                recordingKey={result.key}
                placeLabel={placeLabel}
                farmId={farmId}
                nodes={nodes}
                unclear={unclearShown}
                clips={clips}
                playingId={playback.playingId}
                progress={playback.progress}
                lengthOf={id => clipSeconds(id, clips.get(id), playback.lengths)}
                onTogglePlay={id => { const clip = clips.get(id); if (clip) void playback.toggle(id, clip); }}
                sync={sync}
                syncQueuedOf={id => syncQueuedById.get(id)}
                confirmed={confirmed}
                confirmNotSent={trust.notSent}
                onEdit={onEditOne}
                onTellMore={onTellPart}
                suggestions={openSuggestions}
                onSuggestion={answerSuggestion}
                askCards={asks.cards}
                onChangeDay={moveDay ? () => setPickingDay(true) : undefined}
                pickingDay={pickingDay}
                questionPanel={questionPanel}
                extras={extras}
                handedTask={handedTask}
                answerKit={answerKit}
                mixRules={mixRules}
                firstRecordOffer={firstRecordOffer}
                autoCloseOff={autoCloseOff}
                onOpenDetail={() => {
                    logger.info('voice_v2.saved.detail_opened', { component: 'SavedScreen', action: 'detail_opened', logCount: current.length });
                    setDetailOf(result.key);
                }}
                onAutoClose={leave(() => {
                    logger.info('voice_v2.saved.auto_close', { component: 'SavedScreen', action: 'auto_close', sync, logCount: current.length });
                    // B6 — the screen's own note "आजच्या शेतीचा आढावा बघा" (IdleClose) has just said where it goes: no toast after it.
                    (onAutoClose ?? onBack)();
                })}
                // Part 03 B1 + B6 — the final design's end button ("झालं — पूर्ण शेतीचा आढावा बघा"): the route's finish (पूर्ण शेतीचा
                // आढावा), else the SAME close handler the self-move uses; no toast: he chose to finish.
                onFinish={leave(() => {
                    logger.info('voice_v2.saved.finish', { component: 'SavedScreen', action: 'finish', sync, logCount: current.length });
                    (onFinish ?? onAutoClose ?? onBack)();
                })}
                history={history}
                crops={crops}
                heard={playback.heard}
                // Part 03 B5 — the 24-hour window binds only a talk's own speaker (the signed-in user), as the server rules it.
                viewerUserId={sessionUserId}
                viewerIsOwner={farmRole === 'PrimaryOwner'}
            />
            {daySheet}
            </>
        );
    }

    return (
        <>
        {banners}
        <VoiceResultScreen
            day={day}
            recordingKey={result.key}
            placeLabel={placeLabel}
            farmId={farmId}
            nodes={nodes}
            unclear={result.unclear}
            clips={clips}
            clipsReady={clipsReady}
            playingId={playback.playingId}
            progress={playback.progress}
            lengthOf={id => clipSeconds(id, clips.get(id), playback.lengths)}
            heard={playback.heard}
            onTogglePlay={id => { const clip = clips.get(id); if (clip) void playback.toggle(id, clip); }}
            sync={sync}
            syncQueuedOf={id => syncQueuedById.get(id)}
            canConfirm={mayConfirmOwn && !!verifierUserId && confirmable.length > 0}
            confirmed={confirmed}
            confirmFailed={!!trust.failed}
            confirmNotSent={trust.notSent}
            onConfirm={() => { void (async () => { for (const l of confirmable) await trust.confirm(l.id, basis, l.contentVersion); })(); }}
            onEdit={onEditOne}
            onBack={leave(detail ? closeDetail : onBack)}
            onAddAnother={leave(onAddAnother)}
            onTellMore={onTellPart}
            questionPanel={questionPanel}
            extras={handedTask ? <>{handedTask}{extras}</> : extras}
            onChangeDay={moveDay ? () => setPickingDay(true) : undefined}
            answerKit={answerKit}
            mixRules={mixRules}
        />
        {daySheet}
        </>
    );
};

export default VoiceResultContainer;
