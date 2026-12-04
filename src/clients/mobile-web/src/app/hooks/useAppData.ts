import { useState, useEffect, useMemo, useRef } from 'react';
import {
    CropProfile, FarmerProfile, DailyLog, PlannedTask, LedgerDefaults,
    ResourceItem, Person, VerificationStatus, OperatorCapability, FarmOperator
} from '../../types';
import { useDataSource } from '../providers/DataSourceProvider';
import { HarvestSession } from '../../features/logs/harvest.types';
import { ProcurementExpense } from '../../features/procurement/procurement.types';
import { backgroundSyncWorker } from '../../infrastructure/sync/BackgroundSyncWorker';
import { useAuth } from '../providers/AuthProvider';
import { generateDemoHarvestSessions, generateDemoPlannedTasks, generateDemoProcurementExpenses } from '../../features/demo/DemoDataService';
import { keepDatedLogs } from '../helpers/datedHistory';
import { useFarmerSetupPersistence } from './useFarmerSetupPersistence';
import { useOptionalFarmContext } from '../../core/session/FarmContext';
import { useOneTaskList } from '../../features/plannedWork/data/useOneTaskList';
import { useLegacyTodoUpload } from '../../features/plannedWork/data/useLegacyTodoUpload';
import { NO_PLOT_FARMS, readPlotFarmIndex, type PlotFarmIndex } from '../../features/sync/plots/plotFarmIndex';
import { cropsOnFarm, logsOnFarm, openFarmOf, peopleOnFarm } from '../helpers/openFarmView';
import { mergeFarmSave } from '../helpers/farmCropsMerge';

export interface UseAppDataResult {
    // State
    isDemoMode: boolean;
    setIsDemoMode: (val: boolean) => void;
    /**
     * Repair FIX-2 - the OPEN farm's crops, each with only the open farm's plots (`app/helpers/openFarmView.ts`): what every
     * screen reads. A one-farm person gets the stored list itself. Re-read on a farm switch (FarmContext's open farm).
     */
    crops: CropProfile[];
    /** Sets the WHOLE stored list in memory (every farm's). A screen's save goes through `handleUpdateCrops`. */
    setCrops: React.Dispatch<React.SetStateAction<CropProfile[]>>;
    farmerProfile: FarmerProfile;
    setFarmerProfile: React.Dispatch<React.SetStateAction<FarmerProfile>>;
    /**
     * Repair FIX-2 - the open farm's people, from `farmerProfile.operators` (which holds every farm's, with no farm on them):
     * for the people LISTS (माझी टीम's view-only list). Name look-ups keep reading `farmerProfile.operators`. On one farm: that list.
     */
    farmPeople: FarmOperator[];

    // Abstracted History (Replacing mockHistory/realHistory)
    /** Repair FIX-2 - the open farm's records (every alias below is this list). */
    history: DailyLog[];
    /** Sets the WHOLE record list in memory (every farm's); every caller passes an updater or the full stored list. */
    setHistory: React.Dispatch<React.SetStateAction<DailyLog[]>>;

    /**
     * Whether a hydration pass has actually COMPLETED — i.e. whether an
     * empty `history`/`crops` is a measured empty or an unfilled initial
     * value. spec: owner-oversight-loop, finding F7(a). See the state
     * declaration inside the hook for the full reasoning; read it only if
     * you turn the ABSENCE of records into a positive claim.
     */
    dataLoaded: boolean;

    // Deprecated, kept for compatibility
    mockHistory: DailyLog[];
    realHistory: DailyLog[];
    setMockHistory: React.Dispatch<React.SetStateAction<DailyLog[]>>;
    setRealHistory: React.Dispatch<React.SetStateAction<DailyLog[]>>;

    // Auxiliary Data
    ledgerDefaults: LedgerDefaults;
    setLedgerDefaults: (val: LedgerDefaults) => void;
    userResources: ResourceItem[];
    setUserResources: React.Dispatch<React.SetStateAction<ResourceItem[]>>;
    plannedTasks: PlannedTask[];
    setPlannedTasks: React.Dispatch<React.SetStateAction<PlannedTask[]>>;

    // Income & Procurement (Demo Data - TODO: Move to DataSource)
    harvestSessions: HarvestSession[];
    setHarvestSessions: React.Dispatch<React.SetStateAction<HarvestSession[]>>;
    procurementExpenses: ProcurementExpense[];
    setProcurementExpenses: React.Dispatch<React.SetStateAction<ProcurementExpense[]>>;

    // Handlers
    handleUpdateCrops: (newCrops: CropProfile[]) => void;
    handleAddPerson: (person: Person) => void;
    handleDeletePerson: (id: string) => void;
    handleSaveTask: (task: PlannedTask) => void;
    handleUpdateTask: (id: string, updates: Partial<PlannedTask>) => void;

    // UI State
    showTaskCreationSheet: boolean;
    setShowTaskCreationSheet: (val: boolean) => void;
}

interface UseAppDataProps {
    initialCrops?: CropProfile[];  // Deprecated: crops now loaded based on demo mode
    onNewPlotDetected?: (newPlotId: string, parentCropId: string) => void;
}

/**
 * The profile a farmer's device actually holds on day one — BEFORE the first
 * sync pull has ever returned an operator. Its `activeOperatorId` is the
 * literal string `'owner'`, not a server id; the three operators here are
 * placeholders so the UI has names to render.
 *
 * WAVE-1.4 (spec: dfes-companion-2026-07-11): extracted from the `useState`
 * initialiser and EXPORTED so tests can drive the real day-one state instead
 * of a hand-made GUID fixture. A fixture that invents a UUID here cannot see
 * the bugs this placeholder causes — that is exactly how the approve button
 * shipped broken. Also now a lazy initialiser, so it is built once per mount
 * rather than on every render.
 */
export function createInitialFarmerProfile(): FarmerProfile {
    return {
        // It used to be a stranger's: name "Shetkari Raja", village "Nashik", and
        // three invented colleagues — "Suresh (Manager)" and "Agronomist" — carrying
        // phone numbers that belong to somebody. None of it was behind a demo guard
        // (the real demo seed IS gated, in `purveshDemoEnrichment.ts`), so every new
        // farmer opened the app to another man's identity and had to work out that
        // the app did not know who he was.
        //
        // `P4`/`P5` — an empty field that says "—" is honest; a filled one that is
        // wrong is not. IdentitySection already renders `profile.name || '—'` and has
        // an empty-operators branch, so blank needs no new UI.
        //
        // The single `owner` operator STAYS, and so does `activeOperatorId: 'owner'`:
        // that id is a load-bearing identity check (`isOwner` in `LogFactory` and
        // `log-partition-builders` partitions logs on it), and "Owner" is a role, not
        // a claimed person. The sync pull replaces this list with real operators.
        //
        // evidence: docs/LAUNCH-READINESS-AND-AGRISTACK-2026-08-23.md — Decision 2 item 3
        name: '',
        village: '',
        phone: '',
        language: 'mr',
        verificationStatus: VerificationStatus.Unverified,
        operators: [
            {
                id: 'owner',
                name: 'Owner',
                role: 'PRIMARY_OWNER',
                capabilities: Object.values(OperatorCapability) as OperatorCapability[],
                isVerifier: true,
                isActive: true
            }
        ],
        activeOperatorId: 'owner',
        waterResources: [],
        motors: [],
        electricityTiming: {
            singlePhase: {
                patternMode: 'FIXED_WEEKLY',
                alternateWeeklyPattern: false,
                weekAOffWindows: [],
                weekBOffWindows: []
            },
            threePhase: {
                patternMode: 'FIXED_WEEKLY',
                alternateWeeklyPattern: false,
                weekAOffWindows: [],
                weekBOffWindows: []
            },
            updatedAt: new Date().toISOString()
        },
        // 20.0N 73.8E is Nashik, and `source: 'manual'` claimed the FARMER had
        // set it. He had not. It is not a cosmetic default either: weather
        // resolution goes farm centre → profile location → device GPS
        // (`useWeatherMonitor.ts`), so this stamp sat AHEAD of his real GPS and a
        // farmer in Sangli was shown Nashik's forecast — with no way to tell.
        //
        // 0/0/'unknown' is the sentinel the sync reconciler already uses for
        // "we don't know yet" (`profileAndCropsReconciler.ts`), and both the
        // profile and device paths in useWeatherMonitor explicitly reject it, so
        // the fallback chain now runs on to the farmer's actual location.
        location: {
            lat: 0,
            lon: 0,
            source: 'unknown',
            updatedAt: new Date().toISOString()
        },
        infrastructure: {
            waterManagement: 'Decentralized',
            filtrationType: 'Screen'
        }
    };
}

export const useAppData = (_props?: UseAppDataProps): UseAppDataResult => {
    // --- DATA SOURCE INTEGRATION ---
    const { dataSource, isDemoMode, setDemoMode } = useDataSource();
    const { isAuthenticated, session } = useAuth();

    // --- LOCAL STATE (Mirrors DataSource) ---
    // Start with empty crops - will be populated based on demo mode
    // Repair FIX-2: this is the WHOLE stored list (every farm's); screens read `crops`, the open farm's view of it (below).
    const [allCrops, setCrops] = useState<CropProfile[]>([]);
    // Separate state for user's real crops (persisted). Written by the hydrate
    // effect; nothing reads it, so the value binding is elided rather than
    // named — the setter call stays exactly as it was.
    const [, setRealCrops] = useState<CropProfile[]>([]);
    const [farmerProfile, setFarmerProfile] = useState<FarmerProfile>(createInitialFarmerProfile);
    // Repair FIX-2: every farm's records; screens read `history`, the open farm's.
    const [allHistory, setHistory] = useState<DailyLog[]>([]);
    // Repair FIX-2: which farm each plot is on, read with the crop list (`plotFarmIndex.ts`).
    const [plotFarms, setPlotFarms] = useState<PlotFarmIndex>(NO_PLOT_FARMS);

    // --- AUXILIARY STATE ---
    const [ledgerDefaults, setLedgerDefaults] = useState<LedgerDefaults>({
        irrigation: { method: 'Drip', source: 'Well', defaultDuration: 60 },
        labour: { defaultHours: 8, shifts: [] },
        machinery: { defaultRentalCost: 1000, defaultFuelCost: 100 }
    });
    const [userResources, setUserResources] = useState<ResourceItem[]>([]);

    // --- TODO: Move these to DataSource/Repositories ---
    // Lane L8c-4: this in-memory list is the DEMO list only. In the real app the one task list is the server's (`plannedWork`, read below
    // through `useOneTaskList`); the old local copy (`agrisync_local_planned_tasks_v1`) is left in Dexie as it is and uploaded once
    // (`useLegacyTodoUpload`), never rewritten from here.
    const [demoTasks, setPlannedTasks] = useState<PlannedTask[]>([]);
    const [harvestSessions, setHarvestSessions] = useState<HarvestSession[]>([]);
    const [procurementExpenses, setProcurementExpenses] = useState<ProcurementExpense[]>([]);

    // --- UI STATE ---
    const [showTaskCreationSheet, setShowTaskCreationSheet] = useState(false);

    /**
     * Whether the load effect below has actually FINISHED a hydration pass —
     * i.e. whether an empty `history`/`crops` is a measured empty or just an
     * unfilled initial value.
     *
     * spec: owner-oversight-loop, finding F7(a). Everything this hook returns
     * starts empty and fills in asynchronously. A surface that turns "no
     * records" into a positive claim — the oversight strip's rest state, a
     * green tick reading "आज पर्यन्त सर्व कामे पूर्ण आहेत" ("all work is
     * complete as of today") — would otherwise make that claim during the
     * first-load window, from data nobody has read yet. Consumers that only
     * RENDER the data (every existing one) are unaffected and need not read
     * this; consumers that make a claim FROM ITS ABSENCE must.
     *
     * Set only after a hydration pass completes. `loadData`'s `catch` leaves
     * it false on purpose: a failed load has proven nothing.
     */
    const [dataLoaded, setDataLoaded] = useState(false);

    // spec: plr-d10-redesign-real-integration-2026-10-25 (I3 — X2) — setup edits are
    // saved on the phone (they used to vanish when the app closed).
    const { noteStoredProfile } = useFarmerSetupPersistence({ farmerProfile, dataSource, isDemoMode, dataLoaded });

    // --- LOAD DATA EFFECT ---
    useEffect(() => {
        let mounted = true;

        const hydrateRealData = async () => {
            // Repair FIX-2: the plots' farms are read with the crops, so the open farm's view never shows a list whose farms
            // are not known yet. A failed read keeps the last one (`readPlotFarmIndex` says why).
            const [loadedCrops, index] = await Promise.all([dataSource.crops.getAll(), readPlotFarmIndex()]);
            if (!mounted) return;

            if (index) setPlotFarms(index);
            setCrops(loadedCrops.length > 0 ? loadedCrops : []);
            setRealCrops(loadedCrops);

            const loadedProfile = await dataSource.profile.get();
            if (!mounted) return;
            if (loadedProfile && loadedProfile.name) {
                noteStoredProfile(loadedProfile);
                setFarmerProfile(loadedProfile);
            }

            const loadedLogs = await dataSource.logs.getAll();
            if (!mounted) return;
            // A stored row with no date never reaches `history` (it stays in
            // Dexie, untouched). Why, and why here: helpers/datedHistory.ts.
            setHistory(keepDatedLogs(loadedLogs));

            setPlannedTasks([]);
            setHarvestSessions([]);
            setProcurementExpenses([]);
            // Last line of the pass, after every `await` above resolved —
            // see `dataLoaded`'s own doc comment (finding F7(a)).
            setDataLoaded(true);
        };

        const loadData = async () => {
            try {
                if (isDemoMode) {
                    const loadedCrops = await dataSource.crops.getAll();

                    if (mounted) {
                        setCrops(loadedCrops);
                        setPlannedTasks(generateDemoPlannedTasks());
                        setHarvestSessions(generateDemoHarvestSessions());
                        setProcurementExpenses(generateDemoProcurementExpenses());
                    }

                    // Load demo logs
                    const loadedLogs = await dataSource.logs.getAll();
                    if (mounted) setHistory(keepDatedLogs(loadedLogs));

                    // Load demo profile or use default
                    const loadedProfile = await dataSource.profile.get();
                    if (mounted && loadedProfile && loadedProfile.name) {
                        setFarmerProfile(loadedProfile);
                    }
                    // Demo branch's own completion point (finding F7(a)).
                    if (mounted) setDataLoaded(true);
                } else {
                    // spec: plr-d10 startup repair 2026-12-04 (section 01) — what is on the phone is shown first. This
                    // used to wait for a whole sync round (send, download, AI jobs) before reading the records, so on a
                    // slow or hanging network the farmer's own entries stayed off the screen for as long as it ran.
                    await hydrateRealData();

                    if (isAuthenticated) {
                        await backgroundSyncWorker.triggerNow();
                        // Read again for whatever that round brought down.
                        await hydrateRealData();
                    }
                }
            } catch (err) {
                console.error("Failed to load app data", err);
            }
        };

        const handleSyncReconciled = () => {
            if (!isDemoMode) {
                void hydrateRealData();
            }
        };

        if (typeof window !== 'undefined') {
            window.addEventListener('agrisync:sync-reconciled', handleSyncReconciled);
        }

        loadData();

        return () => {
            mounted = false;
            if (typeof window !== 'undefined') {
                window.removeEventListener('agrisync:sync-reconciled', handleSyncReconciled);
            }
        };
    }, [dataSource, isDemoMode, isAuthenticated, noteStoredProfile]);

    // --- THE OPEN FARM (repair FIX-2) ---
    // The farm in the header: FarmContext's, the ONE source since FIX-1 (the task list below reads the same). Demo mode is one
    // sandbox farm: its lists go as they are.
    const farmCtx = useOptionalFarmContext();
    const farmId = farmCtx?.currentFarmId ?? null;
    const seatKey = (farmCtx?.farms ?? []).map(f => f.farmId).join('|');
    const openFarm = useMemo(
        () => openFarmOf(isDemoMode ? null : farmId, plotFarms, seatKey ? seatKey.split('|') : []),
        [isDemoMode, farmId, plotFarms, seatKey],
    );
    const crops = useMemo(() => cropsOnFarm(allCrops, openFarm, plotFarms), [allCrops, openFarm, plotFarms]);
    const history = useMemo(() => logsOnFarm(allHistory, openFarm, plotFarms), [allHistory, openFarm, plotFarms]);
    const sessionUserId = session?.userId ?? null;
    const activeOperatorId = farmerProfile.activeOperatorId ?? null;
    const farmPeople = useMemo(
        () => peopleOnFarm(
            farmerProfile.operators, openFarm, allHistory, plotFarms,
            new Set([activeOperatorId, sessionUserId].filter((id): id is string => !!id)),
        ),
        [farmerProfile.operators, openFarm, allHistory, plotFarms, activeOperatorId, sessionUserId],
    );
    // What the screens were last shown: a save removes only what is in it and no longer in the screen's list.
    const shownCropsRef = useRef<CropProfile[]>(crops);
    shownCropsRef.current = crops;

    // --- HANDLERS ---

    // Repair FIX-2: a screen hands back the open farm's list it was shown, edited. It is MERGED into the stored list
    // (`farmCropsMerge.ts`), never written over it, so a save on one farm keeps every other farm's crops and plots. Demo mode
    // keeps its old whole-list write.
    const handleUpdateCrops = async (newCrops: CropProfile[]) => {
        if (isDemoMode) {
            setCrops(newCrops);
            await dataSource.crops.save(newCrops);
            return;
        }
        const seen = shownCropsRef.current;
        const merge = (stored: CropProfile[]) => mergeFarmSave(stored, newCrops, seen, openFarm.farmId);
        setCrops(prev => merge(prev));
        if (dataSource.crops.saveMerged) {
            await dataSource.crops.saveMerged(merge);
        } else {
            await dataSource.crops.save(merge(await dataSource.crops.getAll()));
        }
    };

    const handleAddPerson = (person: Person) => {
        setFarmerProfile(prev => ({
            ...prev,
            operators: [...(prev.operators || []), {
                id: person.id || `op_${Date.now()}`,
                name: person.name,
                role: person.role === 'SECONDARY_OWNER' ? 'SECONDARY_OWNER' : 'WORKER',
                phone: person.phone,
                capabilities: [OperatorCapability.LOG_DATA],
                isVerifier: false,
                isActive: true,
                // Added on this device, never downloaded: exempt from the 7-day cache cap.
                localOnly: true,
            }]
        }));
    };

    const handleDeletePerson = (id: string) => {
        setFarmerProfile(prev => ({
            ...prev,
            operators: (prev.operators || []).filter(op => op.id !== id)
        }));
    };

    // Lane L8c-4: ONE task list. Real app: what the server keeps, and every change a queued command; demo: the old list, as it was.
    // (`farmId` is the open farm read above.)
    const userId = sessionUserId;
    const knownPlotIds = useMemo(() => new Set(crops.flatMap(c => (c.plots ?? []).map(p => p.id))), [crops]);
    const demo = useMemo(() => ({
        tasks: demoTasks,
        save: (task: PlannedTask) => setPlannedTasks(prev => (prev.some(p => p.id === task.id) ? prev.map(p => (p.id === task.id ? task : p)) : [...prev, task])),
        update: (id: string, updates: Partial<PlannedTask>) => setPlannedTasks(prev => prev.map(t => (t.id === id ? { ...t, ...updates } : t))),
    }), [demoTasks]);
    const oneList = useOneTaskList({ farmId, userId, isDemoMode, knownPlotIds, demo });
    const plannedTasks = oneList.tasks;
    const handleSaveTask = oneList.save;
    const handleUpdateTask = oneList.update;
    // The old local to-dos are uploaded once per sign-in and farm after the first successful sync (never in demo mode).
    useLegacyTodoUpload({ farmId, userId, isDemoMode, isAuthenticated });

    return {
        isDemoMode,
        setIsDemoMode: (val: boolean) => {
            void setDemoMode(val); // Fire and forget promise handling
        }, // Adapts provider to hook interface
        crops, setCrops,
        farmerProfile, setFarmerProfile,
        farmPeople,

        // Aliases for compatibility
        mockHistory: history,
        realHistory: history,
        history,
        setHistory, // Unified setter
        setMockHistory: setHistory,
        setRealHistory: setHistory,

        // spec: owner-oversight-loop, finding F7(a) — see this flag's own
        // declaration above. Read it before turning "no records" into a
        // positive claim; ignore it if you only render the records.
        dataLoaded,

        ledgerDefaults, setLedgerDefaults,
        userResources, setUserResources,
        plannedTasks, setPlannedTasks,
        harvestSessions, setHarvestSessions,
        procurementExpenses, setProcurementExpenses,

        handleUpdateCrops,
        handleAddPerson, handleDeletePerson,
        handleSaveTask, handleUpdateTask,
        showTaskCreationSheet, setShowTaskCreationSheet
    };
};
