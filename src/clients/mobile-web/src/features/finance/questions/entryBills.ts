/**
 * spec: plr-d10 lane G-MONEY (founder D-19, D-41) - the bill that belongs to a money entry, and attaching one later.
 * A bill is a photo the entry itself names (the खरेदी sheet's photo) or one linked to the entry (`CostEntry`, attached
 * later); never "the farm's photos". Attaching uses the existing attachment path only: it makes no expense and changes
 * no figure.
 */
import { captureAttachment, type CaptureAttachmentDependencies } from '../../../application/use-cases/CaptureAttachment';
import { attachmentUploadWorker } from '../../../infrastructure/sync/AttachmentUploadWorker';
import type { AttachmentRecord } from '../../../infrastructure/storage/DexieDatabase.types';
import { toPaise } from '../confirmedSplits';
import { countedElsewhere, type MoneyFact, type MoneySnapshot } from './moneySnapshot';

const BILL_PARENTS = ['bill', 'farm', 'costentry'];

/** The bill photos of one entry itself. */
export function billPhotosOf(fact: MoneyFact, attachments: readonly AttachmentRecord[]): AttachmentRecord[] {
    return attachments.filter(a => {
        const parent = (a.linkedEntityType ?? '').toLowerCase();
        if (parent === 'costentry' && a.linkedEntityId === fact.event.id) return true;
        return !!fact.event.attachments?.includes(a.id) && BILL_PARENTS.includes(parent);
    });
}

export interface EntryBill {
    photos: AttachmentRecord[];
    /** Every entry on this bill (all its lines), the asked one first. */
    facts: MoneyFact[];
}

/** What `billOf` looks up, built once for each reading of the phone: the वही asks it for every row. */
interface BillIndex {
    /** Entry id → its own bill photos. */
    photosOf: Map<string, AttachmentRecord[]>;
    /** Photo id → the entries showing it. */
    onPhoto: Map<string, MoneyFact[]>;
    /** Entry id → the entries he said were this same purchase. */
    countedInto: Map<string, MoneyFact[]>;
}

const indexes = new WeakMap<MoneySnapshot, BillIndex>();
const addTo = <T>(map: Map<string, T[]>, key: string, item: T): void => {
    const held = map.get(key);
    if (held) held.push(item);
    else map.set(key, [item]);
};

function indexOf(snapshot: MoneySnapshot): BillIndex {
    let index = indexes.get(snapshot);
    if (index) return index;
    index = { photosOf: new Map(), onPhoto: new Map(), countedInto: new Map() };
    const mayBeBill = snapshot.attachments.filter(a => BILL_PARENTS.includes((a.linkedEntityType ?? '').toLowerCase()));
    for (const fact of snapshot.facts) {
        for (const photo of billPhotosOf(fact, mayBeBill)) {
            addTo(index.photosOf, fact.event.id, photo);
            addTo(index.onPhoto, photo.id, fact);
        }
        for (const keptId of countedElsewhere(fact) ?? []) addTo(index.countedInto, keptId, fact);
    }
    indexes.set(snapshot, index);
    return index;
}

/** The one bill record of an entry, or `null`. A bill he said was this same purchase opens from here too. */
export function billOf(snapshot: MoneySnapshot, entryId: string): EntryBill | null {
    const fact = snapshot.byId.get(entryId);
    if (!fact) return null;
    const index = indexOf(snapshot);
    const countedHere = index.countedInto.get(entryId) ?? [];
    const photos = new Map<string, AttachmentRecord>();
    for (const owner of [fact, ...countedHere]) {
        for (const photo of index.photosOf.get(owner.event.id) ?? []) photos.set(photo.id, photo);
    }
    if (photos.size === 0) return null;
    const lines = new Map<string, MoneyFact>([[fact.event.id, fact]]);
    for (const photoId of photos.keys()) {
        for (const other of index.onPhoto.get(photoId) ?? []) lines.set(other.event.id, other);
    }
    for (const other of countedHere) lines.set(other.event.id, other);
    return { photos: [...photos.values()], facts: [...lines.values()] };
}

/** A bill belongs to a purchase: a spending entry that is not wages. */
export const mayAttachBill = (fact: MoneyFact): boolean =>
    fact.event.type === 'Expense' && fact.event.category !== 'Labour' && toPaise(fact.effectiveAmount) > 0;

/** D-19 honest upload states: saved on the phone, saved on the server, needs attention. */
export type BillUploadState = 'on-phone' | 'on-server' | 'attention';

export const uploadStateOf = (attachment: Pick<AttachmentRecord, 'status'>): BillUploadState =>
    attachment.status === 'uploaded' ? 'on-server' : attachment.status === 'failed' ? 'attention' : 'on-phone';

export async function attachBillLater(fact: MoneyFact, file: File, dependencies?: CaptureAttachmentDependencies): Promise<AttachmentRecord> {
    // The server refuses a photo for an expense it does not hold, and the upload queue has no wait for it.
    if (!fact.onServer) throw new Error('The expense has not reached the server yet.');
    if (!mayAttachBill(fact)) throw new Error('This entry takes no bill.');
    const record = await captureAttachment({
        source: 'file',
        farmId: fact.event.farmId,
        linkedEntityType: 'CostEntry',
        linkedEntityId: fact.event.id,
        file,
        fileName: file.name,
        mimeType: file.type,
    }, dependencies);
    void attachmentUploadWorker.triggerNow();
    return record;
}
