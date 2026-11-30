// spec: farmer-experiments-fis-2026-11-30 (Task A4) - the FIS fail-rule tests' own config (the package config only reaches runner/__tests__).
// Plain object (no import from 'vitest/config'), so it resolves from any vitest install. The cache goes to the OS temp folder, never a node_modules.
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export default {
    root: here,
    cacheDir: join(tmpdir(), 'agrisync-fis-vitest'),
    test: {
        globals: true,
        environment: 'node',
        include: ['*.test.ts'],
    },
};
