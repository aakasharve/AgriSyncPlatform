// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot lane JOIN, V6c-A; R1 item 02)
//
// THE WORDS OF THE ONE LONG PERMISSIONS AND PRIVACY PAGE, in both languages, as data.
//
// Founder V6c-A (27 Nov): one plain text with no section titles; a vertical glowing bar with a sprout shows how far he
// has read (no percentage); the green button only at the end.
// Founder, 7 Dec 2026 (after the legal check refused switches preset ON): the three optional switches are OFF when the
// page opens and the words say so. 10 Dec (pilot lane B1): the second step that offered them again is gone from the page;
// the end of the page has one footer (`footRecords`, `turnOn.all`, `go`, `no`). `turnOn` stays for the signed-in notice sheet.
//
// Where each line comes from (so nothing is said twice in two different ways):
//   - the notice's own statements are READ from `CONSENT_NOTICE` (purpose cards, processors, the "will not do" lines,
//     rights, the Board line, the company, the Terms / Privacy names) and are not copied here;
//   - the two switches use the switch words the app already shows (`voiceSwitchWords.ts`, `IMPROVEMENT_COPY`);
//   - the rest is the approved V6c drawing (`G:\agrisync-scratch\repair\r3\design\screen-choices-final.html`, "ppText" /
//     "ppPlain"). Lines tagged "new word" there are PROPOSED Marathi with an English twin.
//   - lines of this lane's own, PROPOSED and named in the lane report for the founder and the legal check:
//     `earlierChoiceStays` (leaving a switch off never takes away what he turned on before), `acceptanceMeaning`
//     (one tap writes two records - said, as the notice has always said it about the tick), `switchesOff` and `turnOn`.
//
// FIS R1 (D-207, 30 Nov): a THIRD switch, reminders on observation days (`REMINDER_SWITCH_WORDS`); the switch-count
// line now says three. His reminder choice stays on the phone and is not a server switch (`reminderPermission.ts`).
//
// LEGAL CHECK NEEDED before release: the whole page and the turn-on step.
//
// One language at a time: Marathi mode shows only the Marathi, English mode only the English.

import { CONSENT_NOTICE, DATA_FIDUCIARY, type NoticeLanguage } from '../gate/consentNotice';
import { IMPROVEMENT_COPY } from '../improvement/improvementPermissionCopy';
import {
    D2_DESCRIPTION_EN,
    D2_DESCRIPTION_MR,
    SWITCH_MEANING_EN,
    SWITCH_MEANING_MR,
    SWITCH_TITLE_EN,
    SWITCH_TITLE_MR,
} from '../../../i18n/voiceSwitchWords';
import { REMINDER_SWITCH_WORDS } from '../../experiments/reminders/reminderWords';

/** One phone permission and its plain reasons. */
export interface PagePermission {
    id: 'mic' | 'camera' | 'location' | 'files' | 'internet';
    name: string;
    lines: string[];
}

/** One optional switch on the page. */
export interface PageSwitch {
    id: 'voicePlayback' | 'improvement' | 'reminders';
    title: string;
    body: string;
}

/** The step after the page that offers the three switches. */
export interface TurnOnWords {
    title: string;
    note: string;
    /** The line under the title for a signed-in person, whose switches show what he has now. */
    noteSignedIn: string;
    /** Beside the buttons: what pressing either one records. */
    records: string;
    all: string;
    /** The second button with nothing picked. */
    notNow: string;
    /** The second button once he has picked some. */
    keepPicked: string;
    back: string;
}

export interface PermissionsPageWords {
    title: string;
    intro: string;
    readAll: string;
    brandLine: string;
    permissions: PagePermission[];
    permissionsOff: string;
    /** "title: data. purpose." - one paragraph per purpose card of the notice. */
    cards: string[];
    whoSees: string[];
    processors: string;
    willNotDo: string[];
    rightsWhere: string;
    rights: string[];
    withdrawal: string;
    boardComplaint: string;
    switchesOff: string;
    earlierChoiceStays: string;
    switches: PageSwitch[];
    turnOn: TurnOnWords;
    notNow: string;
    entityLine: string;
    termsLink: string;
    privacyLink: string;
    acceptanceMeaning: string;
    statement: string;
    age: string;
    noLine: string;
    /** The line above the two buttons at the end of the page: what pressing either one records (10 Dec, one footer). */
    footRecords: string;
    go: string;
    readFirst: string;
    no: string;
    languageLabel: string;
    saving: string;
}

/** The first sentence of a description (the drawing uses only the first sentence of the founder's D-2 text). */
const firstSentence = (text: string): string => {
    const end = text.indexOf('. ');
    return end === -1 ? text : text.slice(0, end + 1);
};

const endWithStop = (text: string): string => (/[.।]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

const MR_ONLY = {
    // PROPOSED (new word on the V6c drawing)
    title: 'परवानग्या आणि गोपनीयता',
    // PROPOSED (new word on the V6c drawing)
    readAll: 'हे सगळं वाचा. शेवटी स्वतः खालचं हिरवं बटण दाबा.',
    permissions: [
        { id: 'mic', name: 'मायक्रोफोन', lines: ['बोलून काम सांगण्यासाठी — सगळ्यात महत्त्वाचं', 'माईक तुम्ही सुरू केल्यावरच वापरला जातो.', 'मायक्रोफोन नको असेल तरी हाताने लिहून सगळं करता येतं'] },
        { id: 'camera', name: 'कॅमेरा', lines: ['बिल, पिकाचे फोटो आणि QR साठी'] },
        { id: 'location', name: 'स्थान', lines: ['तुमच्या गावाचं हवामान दाखवण्यासाठी', 'फोनचा सतत मागोवा घेतला जात नाही'] },
        // PROPOSED (new words on the V6c drawing)
        { id: 'files', name: 'फोटो आणि फाइल', lines: ['जुन्या Android फोनवर बिलाचा फोटो किंवा फाइल निवडण्यासाठी. नवीन फोनवर ही परवानगी लागत नाही.'] },
        // PROPOSED (new words on the V6c drawing)
        { id: 'internet', name: 'इंटरनेट', lines: ['माहिती पाठवण्यासाठी आणि OTP साठी. नेटवर्क नसताना काम फोनवर राहतं आणि नंतर पाठवलं जातं.'] },
    ] as PagePermission[],
    // PROPOSED (new word on the V6c drawing)
    permissionsOff: 'प्रत्येक परवानगी फोन पहिल्यांदा वापरताना विचारेल. ती फोनच्या सेटिंगमधून कधीही बंद करता येते.',
    // PROPOSED (new words on the V6c drawing)
    whoSees: [
        'मालक: शेतातल्या सगळ्या नोंदी, हजेरी आणि पैसे.',
        'मुकादम: हजेरी आणि कामं. पैसे दिसत नाहीत.',
        'कामगार: फक्त स्वतःचं काम. इतरांचं काहीही दिसत नाही.',
        'मालक जे अधिकार देतो, तेवढंच इतरांना करता येतं.',
    ],
    // PROPOSED (new word on the V6c drawing): replaces the notice's third "will not do" line on THIS page, because the
    // switch it speaks of sits right under it.
    voiceUseLine: 'तुमच्या आवाजाच्या नोंदी श्रमसफलची भाषा व काम समजण्याची क्षमता सुधारण्यासाठी वापरायच्या की नाही, हे खालचं दुसरं बटण ठरवतं.',
    // PROPOSED (the legal check's own wording, 7 Dec)
    switchesOff: 'खालची तिन्ही बटणं आत्ता बंद आहेत. हवं तेच चालू करा. सगळी बंद ठेवूनही पुढे जाता येतं.',
    // PROPOSED (this lane, 7 Dec)
    earlierChoiceStays: 'आधी तुम्ही यातलं काही चालू केलं असेल, तर इथे बंद दिसलं तरी ते चालूच राहतं. बंद करायचं असेल तर “गोपनीयता व संमती” मध्ये करा.',
    // PROPOSED (this lane, 7 Dec)
    turnOn: {
        title: 'या तीन गोष्टी चालू करू का?',
        note: 'या ऐच्छिक आहेत. आधी चालू केलेलं असेल तर ते इथे बंद दिसलं तरी चालूच आहे. “गोपनीयता व संमती” मध्ये कधीही बंद करता येतं.',
        noteSignedIn: 'या ऐच्छिक आहेत. “गोपनीयता व संमती” मध्ये कधीही बंद करता येतात.',
        records: 'पुढे नेणारं कोणतंही बटण दाबलं की वापराच्या अटी मान्य होतात आणि मागच्या पानावरची मुख्य संमती नोंदवली जाते. वरच्या तीन गोष्टी वेगळ्या आहेत: तुम्ही चालू कराल त्याच चालू होतात.',
        all: 'तिन्ही चालू करा आणि पुढे चला',
        notNow: 'नको, पुढे चला',
        keepPicked: 'निवडलेलंच ठेवून पुढे चला',
        back: 'मागे',
    },
    // PROPOSED (new word on the V6c drawing)
    notNow: 'जाहिरातींचे संदेश, आणि कर्ज-विमा देणाऱ्यांसोबत माहिती: आम्ही हे आत्ता करत नाही. कधी करायचं ठरलं तर आधी वेगळी परवानगी मागू.',
    // PROPOSED (this lane; the notice's own "what the tick does" line, said of this page's button)
    acceptanceMeaning: '“मी वाचलं, पुढे चला” किंवा “तिन्ही चालू करा आणि पुढे चला” दाबल्यावर (१) वापराच्या अटी मान्य होतात, आणि (२) वरच्या कामांपुरतीच माहिती वापरायला तुम्ही संमती देता. दोन्ही वेगळ्या साठवल्या जातात.',
    // PROPOSED (new word on the V6c drawing)
    statement: 'मी वरील परवानग्या आणि गोपनीयतेची माहिती वाचली आहे, समजून घेतली आहे आणि माझी संमती आहे.',
    age: 'माझे वय १८ वर्षे किंवा त्याहून अधिक आहे.',
    // PROPOSED (new word on the V6c drawing)
    noLine: '“नको” दाबलं तर काहीही पाठवलं किंवा साठवलं जात नाही.',
    // PROPOSED (10 Dec, the approved startup drawing: the two buttons at the end of the page share one record line)
    footRecords: 'कोणतंही हिरवं बटण दाबलं की वापराच्या अटी आणि मुख्य संमती नोंदवली जाते.',
    go: 'मी वाचलं, पुढे चला',
    // PROPOSED (new word on the V6c drawing)
    readFirst: 'शेवटपर्यंत वाचा',
    no: 'नको',
    languageLabel: 'भाषा',
    saving: 'जतन होत आहे…',
};

const EN_ONLY: typeof MR_ONLY = {
    title: 'Permissions and privacy',
    readAll: 'Read all of it. At the end, tap a green button below yourself.',
    permissions: [
        { id: 'mic', name: 'Microphone', lines: ['To tell your work by voice — the most important one', 'The microphone runs only when you start it.', 'Without the microphone you can still type everything'] },
        { id: 'camera', name: 'Camera', lines: ['For bills, crop photos and the QR'] },
        { id: 'location', name: 'Location', lines: ["To show your village's weather", 'Your phone is not continuously tracked'] },
        { id: 'files', name: 'Photos and files', lines: ['On older Android phones, to pick a bill photo or a file. Newer phones do not need this permission.'] },
        { id: 'internet', name: 'Internet', lines: ['To send your records and for the OTP. Without network your work stays on the phone and is sent later.'] },
    ],
    permissionsOff: 'The phone asks for each permission the first time it is used. You can turn any of them off in the phone settings at any time.',
    whoSees: [
        'Owner: all records of the farm, attendance and money.',
        'Mukadam: attendance and work. Money is not shown.',
        'Worker: only his own work. Nothing of others.',
        'Others can do only what the owner allows.',
    ],
    voiceUseLine: 'Whether your voice recordings are used to improve how well Shram Safal understands language and work is decided by the second switch below.',
    // PROPOSED (English)
    switchesOff: 'All three switches below are off. Turn on only what you want. You can continue with all of them off.',
    // PROPOSED (English)
    earlierChoiceStays: 'If you turned any of these on before, it stays on even though it shows off here. To switch it off, use Privacy and consent.',
    // PROPOSED (English)
    turnOn: {
        title: 'Turn on these three?',
        note: 'They are optional. Anything you turned on before is still on, even if it shows off here. You can switch it off at any time in Privacy and consent.',
        noteSignedIn: 'They are optional. You can switch them off at any time in Privacy and consent.',
        records: 'Whichever button takes you on accepts the Terms of Use and records your main consent from the previous page. The three choices above are separate: only what you turn on is turned on.',
        all: 'Turn all three on and continue',
        notNow: 'No, continue',
        keepPicked: 'Continue with what I picked',
        back: 'Back',
    },
    notNow: 'Promotional messages, and sharing information with lenders or insurers: we do not do this now. If we ever want to, we will first ask for a separate permission.',
    acceptanceMeaning: 'Tapping “I have read this, continue” or “Turn all three on and continue” means (1) you accept the Terms of Use, and (2) you consent to use of only the data needed for the purposes above. The two are stored separately.',
    statement: 'I have read and understood the permissions and privacy information above, and I give my consent.',
    age: 'I am 18 years of age or older.',
    noLine: 'If you tap “No”, nothing is sent or saved.',
    // PROPOSED (English twin of the 10 Dec footer line)
    footRecords: 'Whichever green button you tap accepts the Terms of Use and records your main consent.',
    go: 'I have read this, continue',
    readFirst: 'Read to the end',
    no: 'No',
    languageLabel: 'Language',
    saving: 'Saving…',
};

/** The page's words in `language`. Notice statements are read from the notice itself, never copied. */
export function permissionsPageWords(language: NoticeLanguage): PermissionsPageWords {
    const n = CONSENT_NOTICE[language];
    const own = language === 'en' ? EN_ONLY : MR_ONLY;
    const willNotDo = [...n.willNotDo.items];
    willNotDo[2] = own.voiceUseLine;
    return {
        title: own.title,
        intro: n.intro,
        readAll: own.readAll,
        brandLine: n.brandLine,
        permissions: own.permissions,
        permissionsOff: own.permissionsOff,
        cards: n.cards.map((card) => `${card.title}: ${card.data}. ${endWithStop(card.purpose)}`),
        whoSees: own.whoSees,
        processors: n.processors,
        willNotDo,
        rightsWhere: n.rights.where,
        rights: [...n.rights.items],
        withdrawal: n.rights.withdrawal,
        boardComplaint: n.rights.boardComplaint,
        switchesOff: own.switchesOff,
        earlierChoiceStays: own.earlierChoiceStays,
        turnOn: own.turnOn,
        switches: [
            {
                id: 'voicePlayback',
                title: language === 'en' ? SWITCH_TITLE_EN : SWITCH_TITLE_MR,
                body: language === 'en'
                    ? `${SWITCH_MEANING_EN} ${firstSentence(D2_DESCRIPTION_EN)}`
                    : `${SWITCH_MEANING_MR} ${firstSentence(D2_DESCRIPTION_MR)}`,
            },
            { id: 'improvement', title: IMPROVEMENT_COPY[language].title, body: IMPROVEMENT_COPY[language].body },
            { id: 'reminders', title: REMINDER_SWITCH_WORDS[language].title, body: REMINDER_SWITCH_WORDS[language].body },
        ],
        notNow: own.notNow,
        entityLine: `${DATA_FIDUCIARY.legalName} · ${n.entity.contactLabel}: ${DATA_FIDUCIARY.contact}`,
        termsLink: n.links.terms,
        privacyLink: n.links.privacy,
        acceptanceMeaning: own.acceptanceMeaning,
        statement: own.statement,
        age: own.age,
        noLine: own.noLine,
        footRecords: own.footRecords,
        go: own.go,
        readFirst: own.readFirst,
        no: own.no,
        languageLabel: own.languageLabel,
        saving: own.saving,
    };
}

/** The permission paragraph exactly as the page prints it: "name: line line. name: line." */
export function permissionsParagraph(words: PermissionsPageWords): string {
    return words.permissions.map((p) => `${p.name}: ${p.lines.join(' ')}`).join(' ');
}
