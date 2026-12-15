/**
 * THE TODAY BUTTONS (pilot measurement plan v2, T14; approved picture of 15 Dec 2026, screen 1). Each Today row of the Pilot
 * Overview has one main button and a small link:
 *
 *  - Take (an item nobody has yet) is one tap, no form: `POST /shramsafal/admin/pilot/actions` with the item, its farm, the
 *    signed-in person's own team row as the owner, the item's own due day, status "open". With no team row for the signed-in
 *    person it is refused on screen; it never falls back to another person.
 *  - Done (an item someone has) asks "What happened" (500 at most) and posts status "done".
 *  - "Not needed" (every row) asks "Why" (500 at most) and posts status "dropped".
 *
 * After a save the list is read again: a done or dropped item leaves it (the server's rule) and stays in Team records. A refusal is
 * shown in the server's plain words, never as a code.
 */
import { useState } from 'react';
import { todayActionText } from '@/features/pilot/PilotUi';
import type { PilotTodayItem } from '@/features/pilot/pilotOverview';
import {
  NOT_ON_TEAM, PILOT_WRITE_PATHS, dayText, postTeamRecord, refusalText, useTeamPeople,
} from '@/features/pilot/teamRecords';
import { BTN_LINK, BTN_PRIMARY, BTN_SECONDARY, FarmCell, INPUT } from '@/features/pilot/TeamRecordsUi';

const MAX_WORDS = 500;

type Closing = 'done' | 'dropped';

const BOX: Record<Closing, { title: string; label: string; placeholder: string; needsWords: string }> = {
  done: {
    title: 'Done', label: 'What happened', placeholder: 'Short is fine.', needsWords: 'Say what happened before marking it done.',
  },
  dropped: {
    title: 'Not needed', label: 'Why', placeholder: 'For example: the farmer called back.',
    needsWords: 'Say why it is not needed before saving.',
  },
};

function CloseBox({ item, mode, sending, onCancel, onSave }: {
  item: PilotTodayItem; mode: Closing; sending: boolean; onCancel: () => void; onSave: (words: string) => void;
}) {
  const [words, setWords] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const box = BOX[mode];
  const id = `today-${mode}-${item.itemKey}`;
  return (
    <div className="max-w-[520px] rounded-xl bg-stone-50 p-4 ring-1 ring-stone-200" data-close-box={mode}>
      <h4 className="text-body font-bold text-text-1">{box.title}</h4>
      <label htmlFor={id} className="mt-2 block text-caption font-semibold text-text-1">{box.label}</label>
      <textarea
        id={id}
        className={`${INPUT} mt-1 min-h-[72px]`}
        maxLength={MAX_WORDS}
        placeholder={box.placeholder}
        value={words}
        onChange={(e) => { setWords(e.target.value); setMessage(null); }}
      />
      <div className="mt-2 flex gap-2">
        <button type="button" className={BTN_SECONDARY} onClick={onCancel} disabled={sending}>Cancel</button>
        <button
          type="button"
          className={BTN_PRIMARY}
          disabled={sending}
          onClick={() => {
            const text = words.trim();
            if (text === '') { setMessage(box.needsWords); return; }
            onSave(text);
          }}
        >
          {sending ? 'Saving…' : 'Save'}
        </button>
      </div>
      {message && <p className="mt-2 text-caption font-semibold text-red-700" role="status">{message}</p>}
    </div>
  );
}

export function PilotTodayTable({ items, nameOf, onChanged, empty }: {
  items: PilotTodayItem[];
  /** The farm's name from the console's own farm read, or null when none is at hand. */
  nameOf: (farmId: string) => string | null;
  /** Read the list again after a save. */
  onChanged: () => void;
  empty: string | null;
}) {
  const people = useTeamPeople();
  const me = people.data?.find((p) => p.isYou) ?? null;
  const [open, setOpen] = useState<{ itemKey: string; mode: Closing } | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ itemKey: string; text: string } | null>(null);

  /** The signed-in person's own team row, or why there is none (said on the row; never another person). */
  async function myRow(): Promise<{ personId: string } | { why: string }> {
    let list = people.data;
    let error: unknown = people.error;
    if (list === undefined) {
      const read = await people.refetch();
      list = read.data;
      error = read.error;
    }
    if (list === undefined) return { why: error ? refusalText(error) : NOT_ON_TEAM };
    return list.find((p) => p.isYou) ?? { why: NOT_ON_TEAM };
  }

  async function post(item: PilotTodayItem, ownerPersonId: string, status: 'open' | Closing, resolution?: string) {
    setSending(item.itemKey);
    setRefusal(null);
    try {
      await postTeamRecord(PILOT_WRITE_PATHS.actions, {
        itemKey: item.itemKey, farmId: item.farmId, ownerPersonId, dueDate: item.due, status,
        ...(resolution !== undefined ? { resolution } : {}),
      });
      setOpen(null);
      onChanged();
    } catch (e) {
      setRefusal({ itemKey: item.itemKey, text: refusalText(e) });
    } finally {
      setSending(null);
    }
  }

  async function take(item: PilotTodayItem) {
    setRefusal(null);
    const row = await myRow();
    if ('why' in row) { setRefusal({ itemKey: item.itemKey, text: row.why }); return; }
    await post(item, row.personId, 'open');
  }

  async function close(item: PilotTodayItem, mode: Closing, words: string) {
    // Done keeps the item's owner; "Not needed" on an item nobody has yet is the signed-in person's own step.
    let owner = item.ownerPersonId;
    if (owner === null) {
      const row = await myRow();
      if ('why' in row) { setRefusal({ itemKey: item.itemKey, text: row.why }); return; }
      owner = row.personId;
    }
    await post(item, owner, mode, words);
  }

  function who(item: PilotTodayItem): { text: string; nobody: boolean } {
    if (item.ownerPersonId === null) return { text: 'Nobody yet', nobody: true };
    if (me && item.ownerPersonId === me.personId) return { text: 'You', nobody: false };
    return { text: item.ownerName ?? 'Not on the team list now', nobody: false };
  }

  return (
    <table className="mt-4 w-full text-left text-body">
      <thead className="text-caption text-text-2">
        <tr><th>What to do</th><th>Farm</th><th>Who</th><th>Due</th><th><span className="sr-only">Buttons</span></th></tr>
      </thead>
      <tbody>
        {items.map((i) => {
          const w = who(i);
          const busy = sending === i.itemKey;
          return [
            <tr key={i.itemKey} className="border-t border-stone-100 align-middle" data-today-item={i.itemKey}>
              <td className="py-2 pr-3">{todayActionText(i)}</td>
              <td className="py-2 pr-3"><FarmCell farmId={i.farmId} name={i.farmId === null ? null : nameOf(i.farmId)} /></td>
              <td className={w.nobody ? 'py-2 pr-3 text-text-2' : 'py-2 pr-3'} data-who="true">{w.text}</td>
              <td className="py-2 pr-3" data-due="true">{dayText(i.due)}</td>
              <td className="py-2">
                <div className="flex items-center gap-3">
                  {i.ownerPersonId === null ? (
                    <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => { void take(i); }}>Take</button>
                  ) : (
                    <button
                      type="button"
                      className={BTN_PRIMARY}
                      disabled={busy}
                      onClick={() => { setRefusal(null); setOpen({ itemKey: i.itemKey, mode: 'done' }); }}
                    >
                      Done
                    </button>
                  )}
                  <button
                    type="button"
                    className={BTN_LINK}
                    disabled={busy}
                    onClick={() => { setRefusal(null); setOpen({ itemKey: i.itemKey, mode: 'dropped' }); }}
                  >
                    Not needed
                  </button>
                </div>
              </td>
            </tr>,
            open?.itemKey === i.itemKey && (
              <tr key={`${i.itemKey}-box`} data-today-box={i.itemKey}>
                <td colSpan={5} className="pb-3">
                  <CloseBox
                    key={open.mode}
                    item={i}
                    mode={open.mode}
                    sending={busy}
                    onCancel={() => setOpen(null)}
                    onSave={(words) => { void close(i, open.mode, words); }}
                  />
                </td>
              </tr>
            ),
            refusal?.itemKey === i.itemKey && (
              <tr key={`${i.itemKey}-refusal`}>
                <td colSpan={5} className="pb-2 text-caption font-semibold text-red-700" role="alert" data-today-refusal={i.itemKey}>
                  {refusal.text}
                </td>
              </tr>
            ),
          ];
        })}
        {items.length === 0 && empty !== null && (
          <tr className="border-t border-stone-100"><td colSpan={5} className="py-2 text-text-2">{empty}</td></tr>
        )}
      </tbody>
    </table>
  );
}
