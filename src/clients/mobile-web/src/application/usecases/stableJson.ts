/**
 * JSON with object keys in a fixed order, so "did this change?" answers the
 * question a farmer would ask rather than the one the form's key order asks.
 *
 * `finalLog` is `{...existingLog, ...updatedData}` and `updatedData` comes from
 * a form that REBUILDS its objects, so a plain `JSON.stringify` comparison
 * reports a difference whenever the rebuild happened to enumerate keys in
 * another order. That would raise the caveat over an edit that changed nothing
 * there — true-but-useless words on the correction path (`P9`). Array order is
 * preserved untouched: for these lists the order IS part of the record.
 *
 * MOVED VERBATIM out of `UpdateLog.ts` (register G62), so `movedRecordFacts.ts` asks the same question the same way.
 */
export function stableJson(value: unknown): string {
    if (value === undefined) {
        return 'null';
    }
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map(stableJson).join(',')}]`;
    }
    const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, entryValue]) => entryValue !== undefined)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${stableJson(entryValue)}`).join(',')}}`;
}
