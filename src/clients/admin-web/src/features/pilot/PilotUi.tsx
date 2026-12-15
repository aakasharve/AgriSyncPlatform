/**
 * The small parts every pilot box draws the same way (pilot measurement plan v2, frozen 11 Dec 2026): the note opener with the
 * register's three lines (`PILOT_ITEMS`, plan §5), "Not measured yet:" with the reason in the register's words, the source pill,
 * a line's value with its count. Shared by the Pilot Overview (T10) and the farm research page's pilot block (T16, T11).
 */
import type { ReactNode } from 'react';
import { PILOT_ITEMS, type PilotItem } from '@/features/mis/misItems';
import { cx } from '@/features/mis/MisUi';
import {
  perFarm, pilotReason, pilotReasonPrefix, share, type PilotLine, type PilotTodayItem,
} from '@/features/pilot/pilotOverview';

export const PILOT_ITEM_BY_KEY: ReadonlyMap<string, PilotItem> = new Map<string, PilotItem>(PILOT_ITEMS.map((i) => [i.key, i]));

export function itemOf(key: string): PilotItem {
  const item = PILOT_ITEM_BY_KEY.get(key);
  if (!item) throw new Error(`Unknown pilot box: ${key}`);
  return item;
}

/** The note opener every box carries: the register's three lines. */
export function NoteOpener({ itemKey, label = 'About this number' }: { itemKey: string; label?: string }) {
  const { note } = itemOf(itemKey);
  return (
    <details className="mt-3 text-caption text-text-2" data-note={itemKey}>
      <summary className="cursor-pointer font-semibold text-text-1">{label}</summary>
      <dl className="mt-2 space-y-1.5">
        <div><dt className="font-semibold text-text-1">What it is</dt><dd>{note.what}</dd></div>
        <div><dt className="font-semibold text-text-1">How we count it</dt><dd>{note.how}</dd></div>
        <div><dt className="font-semibold text-text-1">How to make it better</dt><dd>{note.improve}</dd></div>
      </dl>
    </details>
  );
}

/** "Not measured yet: <reason>" in the register's words. */
export function Reason({ code }: { code: string | null }) {
  return (
    <p className="text-caption text-text-2" data-not-measured={code ?? 'unknown'}>
      <b className="font-semibold text-text-1">{pilotReasonPrefix(code)}</b> {pilotReason(code)}
    </p>
  );
}

export function Pill({ children, kind }: { children: ReactNode; kind: 'app' | 'team' | 'practice' }) {
  const tone = kind === 'app' ? 'bg-sky-50 text-sky-800' : kind === 'team' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800';
  return <span className={cx('rounded-full px-2 py-0.5 text-[11px] font-semibold', tone)}>{children}</span>;
}

/** A line's value as the page says it: the count (of its total, with the share), or a dash and the reason beside it. */
export function lineText(line: PilotLine | undefined, asPerFarm = false): string {
  if (!line || line.value === null) return '—';
  if (line.of !== null && !asPerFarm) return share(line.value, line.of);
  return asPerFarm ? perFarm(line.value) : String(line.value);
}

export function lineOf(lines: PilotLine[], key: string): PilotLine | undefined {
  return lines.find((l) => l.key === key);
}

/** The reasons of a box's lines that are not measured, said once each under the box. */
export function LineReasons({ lines, keys, except }: { lines: PilotLine[]; keys?: string[]; except?: string | null }) {
  const missing = lines.filter((l) => l.value === null && (!keys || keys.includes(l.key)));
  const codes = [...new Set(missing.map((l) => l.notMeasuredReason))].filter((c) => except === undefined || c !== except);
  if (codes.length === 0) return null;
  return <div className="mt-1 space-y-0.5">{codes.map((c) => <Reason key={c ?? 'unknown'} code={c} />)}</div>;
}

/** What a Today item asks the team to do, in the register's words (the overview's Today list and the farm page's next action). */
export function todayActionText(item: PilotTodayItem): string {
  const alert = PILOT_ITEM_BY_KEY.get(item.source);
  switch (item.kind) {
    case 'urgentProblem': return `Act now: ${alert ? lower(alert.name) : item.source}`;
    case 'farmerToContact': return `Call: ${alert ? lower(alert.name) : item.source}`;
    case 'readyForVisit': return 'Visit: ready after 8 days of real use';
    case 'followUpDue': return 'Follow up: a research event asks for it';
    case 'researchCheckDue': return item.source === 'check.profile' ? 'Check: farm starting profile' : voiceCheckText(item.releaseName);
  }
}

/**
 * A voice check after a release names its release (T14, picture of 15 Dec: "Check: voice after version 1.0.18-test"); a release
 * entered without an app version is named by its kind of entry ("typed entry", "manifest entry").
 */
function voiceCheckText(releaseName: string | null | undefined): string {
  const name = releaseName?.trim();
  if (!name) return 'Check: voice after a release';
  return name.endsWith(' entry') ? `Check: voice after a release (${name})` : `Check: voice after version ${name}`;
}

function lower(name: string): string {
  return name.charAt(0).toLowerCase() + name.slice(1);
}
