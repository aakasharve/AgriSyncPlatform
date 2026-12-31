/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Domain Farm Types
 *
 * Pure domain types for farm structure, plots, crops, and infrastructure.
 * No imports from features/ or UI. This is the canonical location.
 *
 * Layer: Domain (can only import from other domain types)
 *
 * Note: Scheduler types are imported from features/scheduler since they are
 * standalone feature types that don't depend on farm types.
 */

import type {
    PlotScheduleInstance,
    ScheduleShiftEvent,
    PlotIrrigationConfig,
    IrrigationPlan,
} from './scheduler.types';

// =============================================================================
// UNITS & MEASUREMENTS
// =============================================================================

export type LandUnit = 'Acre' | 'Guntha' | 'Are';

// =============================================================================
// GEO TYPES
// =============================================================================

export interface GeoPoint {
    lat: number;
    lng: number;
}

/** How a boundary was made: corners taken on foot, or tapped on the map. */
export type PlotBoundarySource = 'gps_walk' | 'map_drawn';

export interface PlotGeo {
    lat: number;
    lon: number;
    /** `measured_boundary` = the middle of this plot's own measured corners. */
    source: 'google_maps' | 'manual' | 'approx' | 'measured_boundary';
    accuracyMeters?: number;
    updatedAt?: string;
    centroidLat?: number;
    centroidLon?: number;
}

export interface PlotGeoData {
    boundary: GeoPoint[]; // Array of lat/lng defining the polygon
    center: GeoPoint;     // Centroid for marker placement
    calculatedAreaAcres: number;
    drawnAt: string;      // ISO String
    source?: PlotBoundarySource;
    /** The least accurate corner taken on foot, in metres. Absent for a boundary drawn on the map. */
    accuracyMeters?: number;
    /** The server's row version. Absent while only this phone holds this shape. */
    serverVersion?: number;
    /** The queued save this shape came from, until the server's own row replaces it. */
    clientRequestId?: string;
    /** This plot has no server identity, so the shape cannot be sent. */
    localOnly?: boolean;
    /**
     * A walked boundary (`gps_walk`) whose corners at these places in `boundary` (counted from 0) were fixed on the map:
     * placed by hand, so they have no accuracy. Absent when none was (R18 W9.3; it lives inside the stored plot, so no
     * Dexie version bump).
     */
    cornersMovedOnMap?: number[];
}

// =============================================================================
// PLOT BASELINE & INFRASTRUCTURE
// =============================================================================

export interface PlotBaseline {
    totalArea?: number;
    unit: LandUnit;
    totalRows?: number;
    totalPlants?: number;
    rowSpacing?: number; // Feet
    plantSpacing?: number; // Feet
}

export interface LandPrepInfo {
    startedAt?: string; // ISO Date
    estimatedDays?: number;
    notes?: string;
}

export interface PlantingMaterial {
    type: 'Seed' | 'Nursery';
    // Seed specific
    seedCompany?: string;
    seedQuantity?: number;
    seedUnit?: string;
    // Nursery specific
    nurseryName?: string;
    plantAgeDays?: number;
}

export interface DripDetails {
    pipeSize?: string; // 16mm, 20mm
    hasFilter: boolean;
    flowRatePerHour?: number; // L/hr per acre or total
}

export interface PlotInfrastructure {
    irrigationMethod: 'Drip' | 'Flood' | 'Sprinkler' | 'None';
    linkedMotorId?: string; // Hard link to FarmMotor
    dripDetails?: DripDetails;
    linkedMachineryIds?: string[]; // IDs of blowers/tractors usually used here
}

// =============================================================================
// PLOT (The Land Unit)
// =============================================================================

/**
 * Plot - A discrete piece of land with a specific crop cycle.
 * Plots are the primary unit of work tracking.
 */
export interface Plot {
    id: string;
    name: string;
    variety?: string;
    startDate?: string; // Cycle Start Date
    createdAt?: string;
    /**
     * spec: plr-d10 lane GRP-1a - the owner's group label for this plot, copied from the server's plot on every pull (never typed
     * into this record by hand). Absent or null = no group. Display only: it is never an access list.
     */
    groupName?: string | null;
    /**
     * Repair FIX-2 (founder 27 Nov) - the farm this plot was ADDED on, written by this phone when the plot is made here (the farm open
     * in the header at that moment). Never written onto a downloaded plot (the downloaded plots table holds its farm). Read only by
     * the open-farm read layer (`app/helpers/openFarmView.ts`), after the downloaded table and the plot's waiting `create_plot`.
     */
    farmId?: string;
    landPrep?: LandPrepInfo;
    baseline: PlotBaseline;

    // Setup Fields
    plantingMaterial?: PlantingMaterial;
    infrastructure?: PlotInfrastructure;

    // Scheduler Model — MANDATORY: Every plot must have an adopted schedule
    schedule: PlotScheduleInstance;

    // Geo Data (The Truth)
    geo?: PlotGeo;
    geoData?: PlotGeoData; // Legacy polygon data

    // Schedule Adaptation
    scheduleShifts?: ScheduleShiftEvent[];

    // Legacy / Schedule (mark deprecated)
    irrigationConfig?: PlotIrrigationConfig; // @deprecated
    irrigationPlan?: IrrigationPlan;         // @deprecated
}

// =============================================================================
// CROP PROFILE
// =============================================================================

export type CropLifecycle = 'Short (≤120 days)' | 'Medium (120-240 days)' | 'Long (>1 year)';

export interface WorkflowStep {
    id: string;
    name: string; // e.g., "Ethrel Spray", "Pruning"
    type: 'activity' | 'gap' | 'milestone';
    isRepeatable?: boolean;
    defaultDays?: number;
}

export interface SeedInfo {
    sourceType: 'Saved' | 'Purchased';
    nurseryName?: string;
    providerPhone?: string;
}

/**
 * CropProfile - A crop type with its plots and configuration.
 */
export interface CropProfile {
    id: string;
    /** The crop's name as stored (never rewritten; shown through `shared/names/namesIn.cropNameIn`). */
    name: string;
    /** spec I18 — the founder's crop master id (MHCR-0001…) when the crop was chosen from it. */
    masterId?: string;
    iconName: string;
    color: string;
    plots: Plot[];
    activeScheduleId?: string | null; // Single adopted baseline schedule for the crop
    lifecycle?: CropLifecycle;
    seedInfo?: SeedInfo;
    supportedTasks: string[];
    workflow: WorkflowStep[];
    contractUnitDefault?: 'Tree' | 'Acre' | 'Row';
    createdAt?: string;
    /**
     * Repair FIX-2 (founder 27 Nov) - the farm a crop MADE ON THIS PHONE was added on (the farm open in the header then). A crop the
     * download made (`crop_<name>`) carries none: it is shown on a farm by its plots. Read only by `app/helpers/openFarmView.ts`.
     */
    farmId?: string;
}

// =============================================================================
// FARM INFRASTRUCTURE
// =============================================================================

export interface WaterResource {
    id: string;
    type: 'Well' | 'Borewell' | 'Canal' | 'Farm Pond' | 'Tanker';
    name: string;
    isAvailable: boolean;
    notes?: string;
}

export interface PowerSchedule {
    windowStart: string;
    windowEnd: string;
    days: string[];
    rotationType: 'Weekly' | 'Fixed';
}

export interface ElectricitySchedule {
    dependency: 'Grid' | 'Solar' | 'Mixed';
    loadShedding: {
        morningWindow: string;
        eveningWindow: string;
        notes: string;
    };
}

export type ElectricityPatternMode = 'FIXED_WEEKLY' | 'CUSTOM_DAILY' | 'ROTATIONAL';
export type ElectricityRepeatRule = 'DAILY' | 'WEEKLY' | 'ALTERNATE_WEEK';
export type ElectricityWeekType = 'A' | 'B';

export interface ElectricityOffWindow {
    id: string;
    startTime: string; // HH:mm
    endTime: string;   // HH:mm
    repeatRule: ElectricityRepeatRule;
    days: string[];    // Mon..Sun
}

export interface ElectricityPhaseSchedule {
    patternMode: ElectricityPatternMode;
    alternateWeeklyPattern: boolean;
    weekAOffWindows: ElectricityOffWindow[];
    weekBOffWindows?: ElectricityOffWindow[];
}

export interface ElectricityTimingConfiguration {
    singlePhase: ElectricityPhaseSchedule;
    threePhase: ElectricityPhaseSchedule;
    updatedAt?: string;
    /**
     * Set only when the farmer presses जतन करा on the power page. The app's own starting timetable
     * never carries it, so the Setup Hub can tell "saved by him" from "the default" (repair FIX-1 item 3).
     */
    savedByFarmerAt?: string;
}

export interface FarmMotor {
    id: string;
    name: string;
    hp: number;
    phase: '1' | '3';
    powerSourceType: 'MSEB' | 'Solar' | 'Generator';
    powerSourceName?: string;
    linkedWaterSourceId: string;
    schedule?: PowerSchedule;
    dripDetails?: DripDetails;
}

export interface FarmMachinery {
    id: string;
    name: string; // "John Deere 5050"
    /** 'Blower' added by repair FIX-1 item 7 (founder 27 Nov); a machine saved before it keeps its own type. */
    type: 'Tractor' | 'Blower' | 'Sprayer' | 'Rotavator' | 'Harvester' | 'Other';
    ownership: 'Owned' | 'Rented';
    defaultOperatorId?: string;
    capacity?: number; // Liters (for Sprayers/Blowers)
    // Repair FIX-1 item 7 — optional details by type (all optional, so every machine saved before still loads).
    /** कंपनी (any type). */
    company?: string;
    /** मॉडेल (any type). */
    model?: string;
    /** HP (tractor). */
    hp?: number;
    /** नोझलची संख्या (blower, sprayer). */
    nozzleCount?: number;
    /** One free line of other details (blower, sprayer), until the founder names exact fields. */
    otherDetails?: string;
}

export interface FarmInfrastructure {
    waterManagement: 'Centralized' | 'Decentralized';
    filtrationType: 'Sand' | 'Disc' | 'Screen' | 'None';
}

export interface FarmLocation {
    lat: number;
    lon: number;
    source: 'gps' | 'manual' | 'unknown';
    updatedAt: string;
}

// =============================================================================
// OPERATORS & TRUST
// =============================================================================

export enum OperatorCapability {
    VIEW_ALL = 'VIEW_ALL',
    LOG_DATA = 'LOG_DATA',
    APPROVE_LOGS = 'APPROVE_LOGS',
    MANAGE_PEOPLE = 'MANAGE_PEOPLE',
    MANAGE_SETTINGS = 'MANAGE_SETTINGS'
}

export enum VerificationStatus {
    Unverified = 'Unverified',
    PhoneVerified = 'PhoneVerified',
    GovernmentVerified = 'GovernmentVerified'
}

export interface FarmTrustSettings {
    requirePinForVerification: boolean;
    reviewPolicy: 'ALWAYS_REVIEW' | 'AUTO_APPROVE_OWNER' | 'AUTO_APPROVE_ALL';
    autoApproveDelayDays?: number; // If set, logs auto-approve after N days
}

export interface Person {
    id: string;
    name: string;
    role: string; // e.g. "Labour", "Driver", "Manager"
    phone?: string;
    skills?: string[]; // e.g. ["Spraying", "Harvesting"]
    isActive: boolean;
    capabilities?: OperatorCapability[];
}

export interface FarmOperator {
    id: string;
    name: string;
    /** UNKNOWN = the client was not told this member's role (server hides other members' roles); never shown as a role. */
    role: 'PRIMARY_OWNER' | 'SECONDARY_OWNER' | 'MUKADAM' | 'WORKER' | 'UNKNOWN';
    phone?: string;
    isActive?: boolean;

    // Trust Layer
    capabilities: OperatorCapability[];
    isVerifier: boolean;
    pinHash?: string; // Optional for MVP

    // Identity & Audit
    assignedBy?: string; // ID of PRIMARY_OWNER or SECONDARY_OWNER who added this person
    joinedAt?: string;   // ISO Date
    verificationStatus?: 'Unverified' | 'Verified_Phone' | 'Verified_FarmerID_Pending';

    /**
     * 7-day Labour cache (founder 2026-10-12): when this person was last DOWNLOADED from
     * the server's /sync/pull. A downloaded person older than 7 days is not shown.
     */
    downloadedAtUtc?: string;
    /** Added on this device (never downloaded): unsent local work, exempt from the 7-day cache cap. */
    localOnly?: true;
}

// =============================================================================
// FARMER PROFILE (The Root Aggregate)
// =============================================================================

/**
 * FarmerProfile - The root entity representing the farm and its owner.
 */
export interface FarmerProfile {
    name: string;
    village: string;
    phone: string;
    language: string;
    verificationStatus: VerificationStatus;
    landHoldings?: { value: number; unit: LandUnit };
    operators: FarmOperator[];
    activeOperatorId?: string;
    people?: Person[];
    trust?: FarmTrustSettings;
    location?: FarmLocation;

    // Infrastructure
    waterResources: WaterResource[];
    motors: FarmMotor[];
    electricityTiming?: ElectricityTimingConfiguration;
    machineries?: FarmMachinery[];
    infrastructure: FarmInfrastructure;
}

// =============================================================================
// LABOUR SETTINGS
// =============================================================================

export interface LabourShift {
    id: string;
    name: string; // "Morning Shift", "Full Day"
    startTime?: string;
    endTime?: string;
    // PLR-D10 I20 / N2 (founder D-7): `defaultRateMale` / `defaultRateFemale` were DELETED. A shift
    // rate multiplied by a headcount is a wage nobody stated; nothing reads or writes a rate now.
}

export interface LedgerDefaults {
    irrigation: {
        method: string;
        source: string;
        defaultDuration: number;
    };
    labour: {
        // `defaultWage` DELETED (N2, D-7): a constant ₹400 that was never saved and never stated.
        defaultHours: number;
        shifts: LabourShift[];
    };
    /**
     * S5 lane R (B13, P4): no default machine money. The phone used to seed ₹1000 rent / ₹100 fuel that nobody stated; the
     * seed is gone and both amounts are optional: absent = "no amount", never a number to fill in. Nothing reads them today.
     */
    machinery?: {
        defaultRentalCost?: number;
        defaultFuelCost?: number;
    };
}

// =============================================================================
// APP STATE TYPES
// =============================================================================

export type InputMode = 'voice' | 'manual';
export type AppStatus = 'idle' | 'recording' | 'processing' | 'confirming' | 'success' | 'error';
export type PageView = 'log' | 'reflect' | 'compare';
export type AppRoute =
    | 'main'
    | 'profile'
    | 'settings'
    | 'voiceDiary'
    | 'ai-admin'
    | 'ops-admin'
    | 'schedule'
    | 'procurement'
    | 'income'
    | 'test-e2e'
    | 'finance-manager'
    | 'finance-ledger'
    | 'finance-price-book'
    | 'finance-review-inbox'
    | 'finance-reports'
    | 'qr-demo'
    | 'referrals'
    | 'attention'
    /** Sub-plan 04 Task 5 — offline conflict resolution UI. */
    | 'offline-conflicts'
    /** CEI Phase 2 §4.5 — test queue + detail */
    | 'tests'
    | 'test-detail'
    /** CEI Phase 3 §4.6 — compliance signals */
    | 'compliance'
    /** CEI Phase 3 §23.2 — service proof export */
    | 'service-proof'
    /** CEI Phase 4 §4.8 — job cards list */
    | 'jobs'
    /** CEI Phase 4 §4.8 — job card detail (id passed via sessionStorage) */
    | 'job-detail'
    /** CEI Phase 4 §4.8 — worker profile (id passed via sessionStorage) */
    | 'worker-profile'
    /** Labour Management — hub + मुकादम + attendance + wages + उचल + dashboard + हजेरी वही (sub-nav local). */
    | 'labour'
    /** Canonical farm boundary drawing (weather anchor). */
    | 'farm-boundary'
    /** DATA_PRINCIPLE_SPINE Phase 06.4 — privacy/consent settings screen. */
    | 'consent'
    /** DATA_PRINCIPLE_SPINE Phase 08.6 — DPDP §12 self-serve erasure screen. */
    | 'dataRights/erasure'
    /** DATA_PRINCIPLE_SPINE Phase 08.6 — DPDP §11 self-serve export screen. */
    | 'dataRights/export'
    /** DATA_PRINCIPLE_SPINE Phase 10.4 — admin PII review queue. */
    | 'piiReview'
    /** spec: 2026-08-14-founder-decisions-launch-cohort-and-scope — offline
     * voice-note drafts (`pendingAiJobs.result`) waiting for the farmer to
     * confirm or discard them. */
    | 'ai-drafts'
    /** Lane L8c-2 - the plan section: "कामांचे नियोजन करा" for a planner, "तुमच्यावर सोपवलेली कामे" for everyone else. */
    | 'plan-work'
    /** spec: farmer-experiments-fis-2026-11-30 (Task P5) - शेतीतील प्रयोग: the list of experiments, or the crop and plot pick for a new one. */
    | 'experiments';

export interface AudioData {
    blob: Blob;
    base64: string;
    mimeType: string;
    // SARVAM_PRIMARY_VOICE_PIPELINE_2026-05-21 founder fix (capturedAt
    // = recordedAt, Option B) — ISO-8601 UTC instant the audio was
    // captured by MediaRecorder.onstop. Threaded through to the
    // multipart `recorded_at` form field so the backend structurer
    // prompt resolves "काल"/"आज" against the actual recording moment.
    //
    // Optional: legacy AudioRecorder builds (pre-fix) did not stamp
    // this; hooks downstream (useVoiceRecorder.handleAudioReady) fall
    // back to Date.now() at receipt — slightly less accurate than the
    // onstop edge but still better than the server's request-receipt
    // wall clock. Once both AudioRecorder.tsx and AudioRecorderStreaming.tsx
    // re-pass through their UI gate to stamp this directly, the
    // fallback can be removed and the field made required.
    recordedAtUtc?: string;
    /**
     * Lane V-1 — a recording already final (every one since voice-instant-phase-a Task 1): encoded while he spoke, or
     * (fix pass B002, the live encoding failed or returned nothing) his raw sound as a complete mu-law WAV. Upload it as
     * it is. Re-encoding plays the sound through the browser in real time, so a recording is never re-encoded.
     */
    encodedLive?: boolean;
    /** Lane V-1 — how long he spoke, as the recorder measured it (sent with an `encodedLive` recording). */
    durationMs?: number;
    /** S7 — set when this recording is already kept on the phone as this clip (nothing was heard, he sends it anyway). */
    clipId?: string;
}

export interface AppConfig {
    version: string;
    buildNumber: number;
    features: {
        useVoice: boolean;
        useGps: boolean;
        offlineMode: boolean;
    };
}

// =============================================================================
// ACTIVITY TYPE ENUM
// =============================================================================

export enum ActivityType {
    Irrigation = 'Irrigation',
    Labor = 'Labor',
    Input = 'Input',
    Harvest = 'Harvest',
    Other = 'Other'
}

export interface AgriLogEntry {
    activityType: ActivityType;
    details: string;
    plot?: string;
    quantity?: string;
    cost?: number;
    crop?: string;
}

// =============================================================================
// TODAY COUNTS (Summary type)
// =============================================================================

export interface TodayCounts {
    cropActivities: number;
    irrigation: number;
    labour: number;
    inputs: number;
    machinery: number;
    activityExpenses: number;
    observations: number;
    reminders: number;
    disturbance: number;
    harvest: number;
}

// =============================================================================
// TRANSCRIPTION TYPES
// =============================================================================

export enum Emotion {
    Happy = 'Happy',
    Sad = 'Sad',
    Angry = 'Angry',
    Neutral = 'Neutral'
}

export interface TranscriptionSegment {
    speaker: string;
    timestamp: string;
    language: string;
    content: string;
    emotion?: Emotion;
    translation?: string;
}

export interface TranscriptionResponse {
    summary: string;
    segments: TranscriptionSegment[];
}
