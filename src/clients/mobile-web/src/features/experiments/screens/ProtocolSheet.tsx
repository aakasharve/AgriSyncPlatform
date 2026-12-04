// spec: farmer-experiments-fis-2026-11-30 (register S2; approved prototype v3-app.js sheetHTML + protocol()) - the full English research sheet of one
// experiment, in the app's bottom sheet: the chrome in his language, the note that he has nothing to fill in, then the sections of
// `model/protocolDoc.ts` in the prototype's order. The farm's name is the phone's own farm row. Read only: nothing here writes.
import React, { useEffect, useState } from 'react';
import { useBackDismiss } from '../../../core/navigation/useBackDismiss';
import type { AgriLogDatabase } from '../../../infrastructure/storage/DexieDatabase';
import { Sheet } from '../../scheduler/ownSchedule/OwnScheduleBits';
import { protocolSections, type ProtocolSection, type ProtocolSource } from '../model/protocolDoc';
import { protocolWords } from './protocolWords';

/** English and numbers in DM Sans; his own Marathi words inside it fall to Noto Sans Devanagari. */
const SHEET_FONT = "'DM Sans', 'Noto Sans Devanagari', sans-serif";

export interface ProtocolSheetProps {
    source: ProtocolSource;
    db: AgriLogDatabase;
    farmId: string;
    language: 'mr' | 'en';
    onClose: () => void;
}

/** undefined while being read; null when this phone does not hold the farm's name. */
function useFarmName(db: AgriLogDatabase, farmId: string): string | null | undefined {
    const [name, setName] = useState<string | null | undefined>(undefined);
    useEffect(() => {
        let alive = true;
        void db.farms.get(farmId)
            .then(row => (row?.payload as { name?: unknown } | undefined)?.name)
            .catch(() => undefined)
            .then(v => { if (alive) setName(typeof v === 'string' && v.trim() ? v.trim() : null); });
        return () => { alive = false; };
    }, [db, farmId]);
    return name;
}

const withFarm = (sections: ProtocolSection[], farm: string | null | undefined): ProtocolSection[] =>
    farm === undefined ? sections : sections.map(s => (s.id === 'contributor'
        ? { ...s, lines: [s.lines[0], { label: 'Farm', text: farm ?? 'name not available on this phone' }, ...s.lines.slice(1)] }
        : s));

export const ProtocolSheet: React.FC<ProtocolSheetProps> = ({ source, db, farmId, language, onClose }) => {
    const w = protocolWords(language);
    const farm = useFarmName(db, farmId);
    useBackDismiss(true, onClose);
    return (
        <Sheet testId="protocol-sheet" title={w.title} closeLabel={w.close} onClose={onClose} closeTestId="protocol-close">
            <p data-testid="protocol-notice" className="m-0 rounded-2xl bg-amber-50 px-3 py-2 text-[13.5px] font-bold leading-snug text-amber-900">{w.notice}</p>
            <div lang="en" data-testid="protocol-body" className="space-y-3 text-[13.5px] leading-relaxed text-stone-800" style={{ fontFamily: SHEET_FONT }}>
                {withFarm(protocolSections(source), farm).map(s => (
                    <section key={s.id} data-testid={`protocol-${s.id}`}>
                        <h3 className="m-0 text-[11.5px] font-black uppercase tracking-wider text-stone-600">{s.heading}</h3>
                        {s.lines.map((line, i) => (
                            <p key={i} className="m-0 mt-0.5">{line.label && <b>{line.label}: </b>}{line.text}</p>
                        ))}
                        {s.table && (
                            <div className="mt-1 overflow-x-auto">
                                <table className="w-full border-collapse text-[12.5px]">
                                    <thead>
                                        <tr>{s.table.head.map(h => <th key={h} className="border border-stone-200 bg-stone-100 px-1.5 py-1 text-left align-top">{h}</th>)}</tr>
                                    </thead>
                                    <tbody>
                                        {s.table.rows.map((row, r) => (
                                            <tr key={r}>{row.map((cell, c) => <td key={c} className="border border-stone-200 px-1.5 py-1 text-left align-top">{cell}</td>)}</tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </section>
                ))}
            </div>
        </Sheet>
    );
};

export default ProtocolSheet;
