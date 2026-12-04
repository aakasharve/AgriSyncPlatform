/**
 * What a producer can SAY about which way the money moved.
 *
 * Deliberately only two members. A capture surface always knows — the farmer
 * is either recording a sale or a spend — so there is nothing here for it to
 * hedge with.
 */
export type MoneyEventType = 'Expense' | 'Income';

/**
 * What a money event can BE, once read back.
 *
 * `'Unknown'` is a read-side state and only a read-side state: it is what a
 * cost entry that reached the server before `direction` existed comes back as.
 * Those rows are not all expenses — the client used to push income down the
 * expense wire, which is the defect the field closes — so resolving them to
 * `'Expense'` to keep a total tidy would re-create it here (`P4`).
 *
 * Consequence, stated rather than hidden: an `'Unknown'` row is counted in
 * NEITHER the income total nor the expense total, because it belongs to
 * neither. It is still listed, with its amount, and is still the farmer's
 * record — what is missing is a claim nobody ever made.
 */
export type MoneyEventDirection = MoneyEventType | 'Unknown';

export type MoneyCategory =
    | 'Labour'
    | 'Input'
    | 'Machinery'
    | 'Transport'
    | 'Repair'
    | 'Fuel'
    | 'Electricity'
    | 'Other';

export type MoneySourceType =
    | 'Manual'
    | 'VoiceLog'
    | 'Procurement'
    | 'Income'
    | 'ScheduleAuto'
    | 'Adjustment';

export type MoneyTrustStatus = 'Unverified' | 'Verified' | 'Adjusted';
export type MoneyReviewStatus = 'OK' | 'NeedsReview';
export type MoneyPriceSource = 'PriceBook' | 'Manual' | 'Unknown';

/**
 * spec: plr-d10 lane BILL-1 (founder D-12: "a separate "मंजूर" stamp with who and when") — one reviewer's मंजूर on a bill,
 * as the server holds it. `billVersion` below the bill's own `billVersion` = the stamp is for an older version (the bill was
 * corrected after it was approved). `approvedByName` is absent when this person is not sent that name (MU-3).
 */
export interface MoneyApproval {
    id: string;
    approvedByUserId: string;
    approvedByName?: string;
    approvedAtUtc: string;
    billVersion: number;
}

export interface MoneyEvent {
    id: string;
    farmId: string;
    plotId?: string;
    cropId?: string;
    dateTime: string;
    /**
     * `'Unknown'` only ever arrives from the server for a row written before
     * the wire could carry a direction. Nothing this client creates is Unknown:
     * `createMoneyEventFromSource` takes a `MoneyEventType`.
     */
    type: MoneyEventDirection;
    category: MoneyCategory;
    amount: number;
    qty?: number;
    unit?: string;
    unitPrice?: number;
    paymentMode?: 'Cash' | 'UPI' | 'Bank' | 'Credit';
    vendorName?: string;
    sourceType: MoneySourceType;
    sourceId: string;
    createdByUserId: string;
    verifiedByUserId?: string;
    trustStatus: MoneyTrustStatus;
    reviewStatus: MoneyReviewStatus;
    reviewReasons?: string[];
    priceSource: MoneyPriceSource;
    notes?: string;
    attachments?: string[];
    createdAt: string;
    updatedAt?: string;
    /** CEI Phase 4 §4.8 — set when this cost entry was created by a job card settlement */
    jobCardId?: string;
    /** lane BILL-1 — which version of the bill this is (the server's); absent from an older server or an unsent entry. */
    billVersion?: number;
    /** lane BILL-1 — the latest मंजूर stamp; absent when nobody approved it (or the server is older). */
    approval?: MoneyApproval;
    /**
     * lane BILL-1b (founder D-105 (b), 2026-11-08) — when the main owner changed this bill's price AFTER it was approved
     * (the date of his latest such change). Once a bill is approved only he may change its price, and the bill says so to
     * everyone, him included: "मालकाने बदलला" / "Changed by owner". Absent when no such change happened (or the server is older).
     */
    changedByOwnerAtUtc?: string;
}

export interface PriceBookItem {
    id: string;
    name: string;
    category: MoneyCategory;
    defaultUnit: string;
    defaultUnitPrice: number;
    vendorDefaults?: string[];
    effectiveFrom: string;
    isActive: boolean;
}

export interface MoneyAdjustment {
    id: string;
    adjustsMoneyEventId: string;
    deltaAmount?: number;
    correctedFields?: Partial<Pick<MoneyEvent, 'amount' | 'category' | 'plotId' | 'cropId' | 'notes'>>;
    reason: string;
    correctedByUserId: string;
    correctedAt: string;
}

export interface FinanceFilters {
    fromDate?: string;
    toDate?: string;
    plotId?: string;
    cropId?: string;
    sourceType?: MoneySourceType;
    sourceId?: string;
    reviewStatus?: MoneyReviewStatus;
    trustStatus?: MoneyTrustStatus;
    type?: MoneyEventType;
}

export interface EffectiveMoneyEvent extends MoneyEvent {
    effectiveAmount: number;
    adjustments: MoneyAdjustment[];
    /**
     * spec: plr-d10 lane G-MONEY (D-39) - set only on a PLOT-filtered read: this line is the plot's part of one
     * expense split over several plots (`amount` / `effectiveAmount` are the part). Correcting this line would set the
     * WHOLE expense to the part, so a screen offers no correction on it.
     */
    sharedPart?: { wholeAmount: number };
}

export interface MoneySourcePayload {
    type: MoneySourceType;
    sourceId: string;
    dateTime: string;
    eventType: MoneyEventType;
    category: MoneyCategory;
    /**
     * The farm this money belongs to. Absent = the farm the app is working on now. `null` = the caller
     * looked (e.g. the log's own plot) and no farm is known: the entry stays on this phone and is never
     * sent to a guessed farm (spec: pre-launch-repair L2a, R-3).
     */
    farmId?: string | null;
    plotId?: string;
    cropId?: string;
    amount?: number;
    qty?: number;
    unit?: string;
    unitPrice?: number;
    paymentMode?: 'Cash' | 'UPI' | 'Bank' | 'Credit';
    vendorName?: string;
    notes?: string;
    attachments?: string[];
    createdByUserId?: string;
    location?: import('../../infrastructure/api/AgriSyncClient').LocationDto | null;
    /**
     * The log this money came from, when it came from one (spec: pre-launch-repair L2b, R-4): lets money kept on
     * this phone for want of a farm find its farm again from the log once the log's farm is known.
     */
    logId?: string;
}

export interface FinancePipelineBucket {
    key: 'Captured' | 'NeedsReview' | 'Approved' | 'Adjusted';
    count: number;
    total: number;
    topIssue: string;
}
