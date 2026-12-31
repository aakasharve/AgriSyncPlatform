// @vitest-environment jsdom
/**
 * R17 release review item 12 (sec-mobile M3): nothing the farmer keeps on the phone may leave it through Android's
 * own copying — not a cloud backup, and not "move to a new phone" (device-to-device transfer).
 *
 * What would leave: the local database (records, money, the outbox), voice recordings waiting to be heard (kept as
 * plain blobs in the WebView's storage), and sign-in state. `android:allowBackup="false"` alone stops cloud backup,
 * but for an app targeting Android 12+ it does NOT stop a device-to-device transfer; only `dataExtractionRules` does.
 * On Android 11 and lower `allowBackup="false"` stops both, and `fullBackupContent="false"` says the same thing.
 *
 * HONESTY NOTE: this is a SOURCE-CONTRACT test. It parses the manifest and the rules file as XML and pins the
 * decisions; it does not run Android. Real proof is a device transfer between two phones on Android 12+.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const MAIN = join(ROOT, 'android/app/src/main');
const ANDROID_NS = 'http://schemas.android.com/apk/res/android';

function parseXml(path: string): Document {
    const doc = new DOMParser().parseFromString(readFileSync(path, 'utf8'), 'application/xml');
    const error = doc.getElementsByTagName('parsererror')[0];
    if (error) throw new Error(`${path} is not well-formed XML: ${error.textContent}`);
    return doc;
}

const application = parseXml(join(MAIN, 'AndroidManifest.xml')).getElementsByTagName('application')[0];
const attr = (name: string) => application.getAttributeNS(ANDROID_NS, name);

// Every domain Android's extraction rules know: the app's own storage and its device-protected twin.
const DOMAINS = ['root', 'file', 'database', 'sharedpref', 'external', 'device_root', 'device_file', 'device_database', 'device_sharedpref'];

describe('Android backup and move-to-new-phone rules (source contract; real proof = a device transfer)', () => {
    it('the manifest turns backup off for every Android version and names the extraction rules', () => {
        expect(attr('allowBackup')).toBe('false');
        expect(attr('fullBackupContent')).toBe('false');
        expect(attr('dataExtractionRules')).toBe('@xml/data_extraction_rules');
    });

    const rulesPath = join(MAIN, 'res/xml/data_extraction_rules.xml');

    it('the rules file the manifest names exists', () => {
        expect(existsSync(rulesPath)).toBe(true);
    });

    for (const section of ['cloud-backup', 'device-transfer']) {
        it(`${section}: includes nothing and excludes every domain whole`, () => {
            const root = parseXml(rulesPath).documentElement;
            expect(root.tagName).toBe('data-extraction-rules');
            const blocks = Array.from(root.getElementsByTagName(section));
            expect(blocks).toHaveLength(1);
            const block = blocks[0];
            // An include would make the excludes a filter over a chosen set; none means "everything, minus these".
            expect(block.getElementsByTagName('include')).toHaveLength(0);
            const excluded = Array.from(block.getElementsByTagName('exclude'))
                .filter(e => e.getAttribute('path') === '.')
                .map(e => e.getAttribute('domain'));
            expect([...excluded].sort()).toEqual([...DOMAINS].sort());
        });
    }
});
