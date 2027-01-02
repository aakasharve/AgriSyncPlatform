/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r18-build-plan-2026-12-31 (founder fault F6 option B; sketch "R18 Fix Sketches" part 1, approved 1 Jan 2027; family member seat, founder
 * 2 Jan 2027) - the words of the three-step ticks page ("अधिकार ठरवा"), of the card's short rights lines and of a family member's card. Marathi is
 * the approved sketch's (APPROVED); English is its twin (PROPOSED). Marathi digits in Marathi mode.
 */
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';

export type RightsGroupKey = 'record' | 'see' | 'change' | 'attendance' | 'experiments';

export interface RightsCopy {
    open: string;
    title: (name: string) => string;
    stepLine: (step: 1 | 2 | 3, what: string) => string;
    plotsWord: string;
    checkWord: string;
    q1: string;
    q1Sub: string;
    allPlots: string;
    cropChip: (cropName: string) => string;
    all: string;
    next: string;
    q2: (name: string) => string;
    group: Record<RightsGroupKey, string>;
    item: Record<string, string>;
    sub: Partial<Record<string, string>>;
    q3: (name: string) => string;
    /** The summary's and the card's short word for a "see" right (शेड्यूल बघणे -> शेड्यूल). */
    seeShort: Record<string, string>;
    prefix: { record: string; see: string; change: string; attendance: string; experiments: string };
    everyKind: string;
    experimentsSee: string;
    experimentsRecord: string;
    cardExperimentsSee: string;
    cardExperimentsRecord: string;
    nothingYet: string;
    edit: string;
    newOnly: string;
    keep: string;
    familyLine: string;
    count: (n: number) => string;
}

const mr: RightsCopy = {
    open: 'अधिकार ठरवा', // APPROVED (sketch part 1)
    title: name => `${name}चे अधिकार`, // APPROVED (sketch part 1)
    stepLine: (step, what) => `पायरी ${toDevanagariDigits(step)} / ३ · ${what}`, // APPROVED
    plotsWord: 'प्लॉट', // APPROVED
    checkWord: 'तपासा', // APPROVED
    q1: 'कोणत्या प्लॉटसाठी ठरवायचं?', // APPROVED
    q1Sub: 'एक गट निवडा, किंवा प्लॉट एक एक करून खूण करा.', // APPROVED
    allPlots: 'सगळे प्लॉट', // APPROVED
    cropChip: cropName => (cropName.startsWith('द्राक्ष') ? 'सगळी द्राक्षं' : cropName.startsWith('डाळिंब') ? 'सगळे डाळिंब' : `सगळे ${cropName} प्लॉट`), // APPROVED for the two crops drawn; PROPOSED for any other crop
    all: 'सगळं', // APPROVED
    next: 'पुढे', // APPROVED
    q2: name => `या प्लॉटवर ${name} काय करू शकतो?`, // APPROVED
    group: { record: 'काम नोंदवणे', see: 'बघणे', change: 'बदलणे', attendance: 'हजेरी', experiments: 'प्रयोग' }, // APPROVED
    item: {
        'seat:SeeSchedule': 'शेड्यूल बघणे',
        'auth:SeeAllTasks': 'सगळी कामे पाहणे',
        'auth:SeeCompare': 'तुलना पाहणे',
        'auth:SeeMoney': 'शेताचा पैशांचा हिशोब पाहणे',
        'auth:SeeWages': 'इतरांची मजुरी पाहणे',
        'auth:PlanWork': 'कामाचं नियोजन करणे',
        'auth:AssignWork': 'काम सोपवणे',
        'auth:ConfirmRecords': 'नोंदी पक्क्या करणे',
        'auth:ReviewMoney': 'पैशांच्या नोंदी तपासणे व दुरुस्त करणे',
        'auth:TakeAttendance': 'हजेरी घेणे',
        'seat:SeeExperiments': 'प्रयोग बघणे',
        'seat:RecordObservations': 'निरीक्षण नोंदवणे',
    }, // APPROVED
    sub: {
        'seat:SeeSchedule': 'आजची आणि पुढची कामं',
        'auth:SeeAllTasks': 'इतरांना दिलेली कामंही',
        'auth:ConfirmRecords': 'मंजूर / शंका',
        'seat:RecordObservations': 'नवीन प्रयोग फक्त तुम्ही सुरू करता',
    }, // APPROVED
    q3: name => `${name} असं करू शकेल:`, // APPROVED
    seeShort: {
        'seat:SeeSchedule': 'शेड्यूल', // APPROVED
        'auth:SeeAllTasks': 'सगळी कामे', // PROPOSED (the row's words without its verb, as शेड्यूल बघणे -> शेड्यूल)
        'auth:SeeCompare': 'तुलना', // PROPOSED (same rule)
        'auth:SeeMoney': 'शेताचा पैशांचा हिशोब', // PROPOSED (same rule)
        'auth:SeeWages': 'इतरांची मजुरी', // PROPOSED (same rule)
    },
    prefix: { record: 'नोंद', see: 'बघणे', change: 'बदलणे', attendance: 'हजेरी', experiments: 'प्रयोग' }, // APPROVED (बदलणे: the group's own word)
    everyKind: 'सर्व कामं', // REUSED (work kinds row)
    experimentsSee: 'बघणे', // APPROVED
    experimentsRecord: 'निरीक्षण नोंदवणे', // APPROVED
    cardExperimentsSee: 'बघणे', // PROPOSED (the summary's word)
    cardExperimentsRecord: 'निरीक्षण', // APPROVED
    nothingYet: 'अजून काहीही नाही', // APPROVED
    edit: 'बदला', // APPROVED
    newOnly: 'बदल फक्त नवीन नोंदींना लागू. आधीच्या नोंदी जशा आहेत तशाच राहतात.', // APPROVED
    keep: 'ठेवा', // APPROVED
    familyLine: 'मालकासारखे सगळे अधिकार. लोक जोडणे, काढणे फक्त मालक करतात.', // APPROVED (founder 2 Jan 2027)
    count: n => toDevanagariDigits(n),
};

const en: RightsCopy = {
    open: 'Set rights',
    title: name => `${name}'s rights`,
    stepLine: (step, what) => `Step ${step} / 3 · ${what}`,
    plotsWord: 'Plots',
    checkWord: 'Check',
    q1: 'Which plots are these rights for?',
    q1Sub: 'Choose a group, or tick plots one by one.',
    allPlots: 'All plots',
    cropChip: cropName => `All ${cropName}`,
    all: 'All',
    next: 'Next',
    q2: name => `What may ${name} do on these plots?`,
    group: { record: 'Record work', see: 'See', change: 'Change', attendance: 'Attendance', experiments: 'Experiments' },
    item: {
        'seat:SeeSchedule': 'See the schedule',
        'auth:SeeAllTasks': 'See all tasks',
        'auth:SeeCompare': 'See the comparison',
        'auth:SeeMoney': "See the farm's money",
        'auth:SeeWages': "See others' wages",
        'auth:PlanWork': 'Plan work',
        'auth:AssignWork': 'Assign work',
        'auth:ConfirmRecords': 'Confirm records',
        'auth:ReviewMoney': 'Check and fix money entries',
        'auth:TakeAttendance': 'Take attendance',
        'seat:SeeExperiments': 'See experiments',
        'seat:RecordObservations': 'Record observations',
    },
    sub: {
        'seat:SeeSchedule': "Today's and upcoming work",
        'auth:SeeAllTasks': 'Also work given to others',
        'auth:ConfirmRecords': 'Approve / doubt',
        'seat:RecordObservations': 'Only you start a new experiment',
    },
    q3: name => `${name} will be able to:`,
    seeShort: {
        'seat:SeeSchedule': 'schedule', 'auth:SeeAllTasks': 'all tasks', 'auth:SeeCompare': 'comparison', 'auth:SeeMoney': "farm's money", 'auth:SeeWages': "others' wages",
    },
    prefix: { record: 'Record', see: 'See', change: 'Change', attendance: 'Attendance', experiments: 'Experiments' },
    everyKind: 'All work',
    experimentsSee: 'see',
    experimentsRecord: 'record observations',
    cardExperimentsSee: 'see',
    cardExperimentsRecord: 'observations',
    nothingYet: 'Nothing yet',
    edit: 'Change',
    newOnly: 'A change applies to new records only. Earlier records stay as they are.',
    keep: 'Keep',
    familyLine: 'Every right like the owner. Only the owner adds or removes people.',
    count: n => String(n),
};

export const rightsCopy = (language: string | null | undefined): RightsCopy => (language === 'en' ? en : mr);
