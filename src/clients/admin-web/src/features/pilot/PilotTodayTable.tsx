/**
 * THE TODAY BUTTONS (pilot measurement plan v2, T14; approved picture of 15 Dec 2026, screen 1). Each Today row of the Pilot
 * Overview has one main button and a small link:
 *
 *  - Take (an item nobody has yet) is one tap, no form: `POST /shramsafal/admin/pilot/actions` with the item, its farm, the
 *    signed-in person as the owner, the item's own due day, status "open". The owner is the person's own team row, or, for the
 *    founder (the Platform Owner seat, who has no team row; the CTO's decision of 15 Dec), the founder. With neither it is refused
 *    on screen; it never falls back to another person.
 *  - Done (an item someone has) asks "What happened" (500 at most) and posts status "done", keeping the item's owner.
 *  - "Not needed" (every row) asks "Why" (500 at most) and posts status "dropped"; on an item nobody has yet it is the signed-in
 *    person's own step.
 *
 * A row's buttons switch off the moment one is tapped and stay off until the list has been read again after the save, so a second
 * tap never posts twice. After a save the list is read again: a done or dropped item leaves it (the server's rule) and stays in
 * Team records. A refusal is shown in the server's plain words, never as a code. Without the write tick the add routes need, the
 * buttons are off and one line says why.
 */
import { useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { todayActionText } from '@/features/pilot/PilotUi';
import type { PilotTodayItem } from '@/features/pilot/pilotOverview';
import {
  NOT_ON_TEAM, PILOT_WRITE_PATHS, dayText, hasOwner, ownerWho, postTeamRecord, refusalText, useTeamPeople, useTeamWrite,
  type Owner,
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
  /** Read the list again after a save; the row's buttons stay off until it is done. */
  onChanged: () => Promise<unknown>;
  empty: string | null;
}) {
  const people = useTeamPeople();
  const { canSave, note } = useTeamWrite();
  const [open, setOpen] = useState<{ itemKey: string; mode: Closing } | null>(null);
  // The rows whose step is being sent (or whose list is being read again after it): their buttons are off. The ref answers a
  // second tap that comes before the screen has redrawn.
  const sendingRef = useRef(new Set<string>());
  const [sending, setSending] = useState<ReadonlySet<string>>(() => new Set());
  const [refusal, setRefusal] = useState<{ itemKey: string; text: string } | null>(null);

  function lock(itemKey: string): boolean {
    if (sendingRef.current.has(itemKey)) return false;
    sendingRef.current.add(itemKey);
    setSending(new Set(sendingRef.current));
    return true;
  }

  function unlock(itemKey: string) {
    sendingRef.current.delete(itemKey);
    setSending(new Set(sendingRef.current));
  }

  /** The signed-in person as an owner: their own team row, or the founder; or why neither (said on the row). */
  async function me(): Promise<Owner | { why: string }> {
    let list = people.data;
    let error: unknown = people.error;
    if (list === undefined) {
      const read = await people.refetch();
      list = read.data;
      error = read.error;
    }
    if (list === undefined) return { why: error ? refusalText(error) : NOT_ON_TEAM };
    const mine = list.find((p) => p.isYou);
    if (mine?.isFounder) return { ownerPersonId: null, ownerIsFounder: true };
    if (mine?.personId) return { ownerPersonId: mine.personId, ownerIsFounder: false };
    return { why: NOT_ON_TEAM };
  }

  async function step(item: PilotTodayItem, status: 'open' | Closing, resolution?: string) {
    if (!canSave || !lock(item.itemKey)) return;
    setRefusal(null);
    try {
      // Done keeps the item's owner (a person or the founder); Take, and "Not needed" on an item nobody has, are the
      // signed-in person's own step.
      const owner: Owner | { why: string } = status !== 'open' && hasOwner(item)
        ? { ownerPersonId: item.ownerIsFounder === true ? null : item.ownerPersonId, ownerIsFounder: item.ownerIsFounder === true }
        : await me();
      if ('why' in owner) { setRefusal({ itemKey: item.itemKey, text: owner.why }); return; }
      try {
        await postTeamRecord(PILOT_WRITE_PATHS.actions, {
          itemKey: item.itemKey, farmId: item.farmId, ownerPersonId: owner.ownerPersonId, ownerIsFounder: owner.ownerIsFounder === true,
          dueDate: item.due, status, ...(resolution !== undefined ? { resolution } : {}),
        });
      } catch (e) {
        setRefusal({ itemKey: item.itemKey, text: refusalText(e) });
        // Someone changed the item just now (or it already stands like this): show it as it is now.
        if (isAxiosError(e) && e.response?.status === 409) await onChanged().catch(() => undefined);
        return;
      }
      setOpen(null);
      await onChanged().catch(() => undefined);
    } finally {
      unlock(item.itemKey);
    }
  }

  return (
    <>
      {note && <p className="mt-3 text-caption font-semibold text-text-2" role="note" data-write-tick-note="true">{note}</p>}
      <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[560px] text-left text-body">
        <thead className="text-caption text-text-2">
          <tr><th>What to do</th><th>Farm</th><th>Who</th><th>Due</th><th><span className="sr-only">Buttons</span></th></tr>
        </thead>
        <tbody>
          {items.map((i) => {
            const nobody = !hasOwner(i);
            const busy = sending.has(i.itemKey);
            const off = busy || !canSave;
            return [
              <tr key={i.itemKey} className="border-t border-stone-100 align-middle" data-today-item={i.itemKey}>
                <td className="py-2 pr-3">{todayActionText(i)}</td>
                <td className="py-2 pr-3"><FarmCell farmId={i.farmId} name={i.farmId === null ? null : nameOf(i.farmId)} /></td>
                <td className={nobody ? 'py-2 pr-3 text-text-2' : 'py-2 pr-3'} data-who="true">
                  {nobody ? 'Nobody yet' : ownerWho(i, people.data)}
                </td>
                <td className="py-2 pr-3" data-due="true">{dayText(i.due)}</td>
                <td className="py-2">
                  <div className="flex items-center gap-3">
                    {nobody ? (
                      <button type="button" className={BTN_PRIMARY} disabled={off} onClick={() => { void step(i, 'open'); }}>Take</button>
                    ) : (
                      <button
                        type="button"
                        className={BTN_PRIMARY}
                        disabled={off}
                        onClick={() => { setRefusal(null); setOpen({ itemKey: i.itemKey, mode: 'done' }); }}
                      >
                        Done
                      </button>
                    )}
                    <button
                      type="button"
                      className={BTN_LINK}
                      disabled={off}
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
                      sending={off}
                      onCancel={() => setOpen(null)}
                      onSave={(words) => { void step(i, open.mode, words); }}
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
      </div>
    </>
  );
}
