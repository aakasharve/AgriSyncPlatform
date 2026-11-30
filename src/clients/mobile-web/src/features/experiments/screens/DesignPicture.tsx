// spec: farmer-experiments-fis-2026-11-30 (Task P6) - the design picture of the review card (v3-app.js `designPic`): the trial rows, and beside them
// either the usual rows or "तुलना नाही". Coloured only with the app's tokens.
import React from 'react';
import { useOptionalLanguage } from '../../../i18n/LanguageContext';
import { creationWords } from './creationWords';

const Rows: React.FC<{ x: number; fill: string; label: string }> = ({ x, fill, label }) => (
    <g>
        {[0, 1, 2, 3].map(i => (
            <g key={i}>
                <rect x={x + i * 22} y={22} width={12} height={78} rx={6} fill={fill} />
                {[0, 1, 2, 3, 4].map(j => <circle key={j} cx={x + i * 22 + 6} cy={32 + j * 15} r={4} fill="var(--surface)" opacity={0.85} />)}
            </g>
        ))}
        <text x={x + 40} y={118} textAnchor="middle" fontSize={12} fontWeight={800} fill="var(--on-surface)">{label}</text>
    </g>
);

export const DesignPicture: React.FC<{ comparative: boolean }> = ({ comparative }) => {
    const w = creationWords(useOptionalLanguage()?.language);
    return (
        <div className="grid place-items-center rounded-3xl p-2.5" style={{ background: 'var(--surface-success)' }} data-testid="design-picture">
            <svg viewBox="0 0 220 128" role="img" aria-label={w.picAria} className="h-auto w-full max-w-[260px]">
                <Rows x={12} fill="var(--accent-leaf)" label={w.picTrial} />
                {comparative
                    ? <Rows x={122} fill="var(--outline)" label={w.picNormal} />
                    : <text x={165} y={64} textAnchor="middle" fontSize={12} fontWeight={800} fill="var(--status-draft)">{w.picNone}</text>}
            </svg>
        </div>
    );
};

export default DesignPicture;
