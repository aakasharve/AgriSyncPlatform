/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: r14-test-build-review-repair-plan-2026-12-14 (R16 lane L3; founder decisions D-226 / D-227 / D-228) - the words of the three
 * question cards on the saved screen, as the R15 sheet drew them (A1 r15-pic-machine, A2 r15-pic-tanks, A3 r15-pic-sari). ONE
 * language at a time; the drawn Marathi is marked PROPOSED until his string review, the English twins are PROPOSED. No emoji, no
 * "AI", no price of ShramSafal: only his own amounts and his farm's own rate list. No number is ever written here: every number
 * a card shows is his (said, typed or in his own setup / rate list), passed in already written in the screen's digits.
 */
import type { FarmRateBasis } from '../../../finance/farmRates/farmRateSchema';

export interface AskCardWords {
    /** "तुम्ही सांगितलं" over his words (A1). */
    youSaid: string;
    /** "तुम्ही म्हणालात" over his words (A3). */
    youSaidIt: string;
    /** The close link of a money card: nothing is saved, the card goes for now. */
    later: string;
    /** "परत सांगा": the microphone for the part. */
    sayAgain: string;
    // A1 - machine money (D-226)
    inRateList: string;
    /** "ट्रॅक्टर · ₹900 / तास": the rate as the rate list holds it, per its basis. */
    rateLine: (machine: string, amount: string, basis: FarmRateBasis) => string;
    forTheWork: (amount: string, machine: string) => string;
    yesWork: string;
    noOther: string;
    whatFor: (amount: string) => string;
    paidFor: { fuel: string; rent: string; driver: string; other: string };
    /** Tractor work with no money said: ask the driver's wage and the diesel. */
    noMoneyAsk: (machine: string) => string;
    driverWage: string;
    diesel: string;
    ok: string;
    /** Under the boxes: what is typed is saved as said; an empty box saves nothing. */
    emptyStaysEmpty: string;
    // A2 - spray tanks (D-227)
    sprayHead: (place: string) => string;
    howManyTanks: string;
    yourTank: (machine: string, litres: string) => string;
    orLitres: string;
    howManyLitres: string;
    litres: string;
    dontRemember: string;
    // A3 - "सरी सोडल्या" on a day the water did not run (D-228)
    water: string;
    whatMeant: (phrase: string) => string;
    furrowWork: string;
    furrowWater: string;
}

/** The unit a rate is per, short, after "/" as drawn ("₹900 / तास"). */
const PER_MR: Readonly<Record<FarmRateBasis, string>> = {
    PerHour: 'तास', // PROPOSED (Marathi) - R15 A1 drawing
    PerDay: 'दिवस', PerAcre: 'एकर', PerTrip: 'खेप', PerTask: 'काम', PerUnit: 'माप', // PROPOSED (Marathi) - not drawn
};
const PER_EN: Readonly<Record<FarmRateBasis, string>> = {
    PerHour: 'hour', PerDay: 'day', PerAcre: 'acre', PerTrip: 'trip', PerTask: 'job', PerUnit: 'unit', // PROPOSED (English)
};

const MR: AskCardWords = {
    youSaid: 'तुम्ही सांगितलं', // PROPOSED (Marathi) - R15 A1 drawing (D-226)
    youSaidIt: 'तुम्ही म्हणालात', // PROPOSED (Marathi) - R15 A3 drawing (D-228)
    later: 'नंतर सांगतो', // PROPOSED (Marathi) - R15 A1 drawing
    sayAgain: 'परत सांगा', // REUSED (R14 B9 card, approved)
    inRateList: 'दरपत्रकात', // PROPOSED (Marathi) - R15 A1 drawing
    rateLine: (machine, amount, basis) => `${machine} · ${amount} / ${PER_MR[basis]}`, // PROPOSED (Marathi) - R15 A1 drawing ("₹900 / तास")
    forTheWork: (amount, machine) => `हे ${amount} ${machine}च्या कामाचे का?`, // PROPOSED (Marathi) - R15 A1 drawing
    yesWork: 'हो, कामाचे', // PROPOSED (Marathi) - R15 A1 drawing
    noOther: 'नाही, दुसरं कशाचे', // PROPOSED (Marathi) - R15 A1 drawing
    whatFor: amount => `हे ${amount} कशासाठी गेले?`, // PROPOSED (Marathi) - R15 A1 drawing
    paidFor: {
        fuel: 'डिझेल', // PROPOSED (Marathi) - R15 A1 drawing
        rent: 'भाडं', // PROPOSED (Marathi) - R15 A1 drawing
        driver: 'चालकाची मजुरी', // PROPOSED (Marathi) - R15 A1 drawing
        other: 'दुसरं', // PROPOSED (Marathi) - R15 A1 drawing
    },
    noMoneyAsk: machine => `${machine}चं काम झालं. चालकाची मजुरी आणि डिझेल किती?`, // PROPOSED (Marathi) - D-226 rule line (no drawing)
    driverWage: 'चालकाची मजुरी ₹', // PROPOSED (Marathi) - D-226 rule line (no drawing)
    diesel: 'डिझेल ₹', // PROPOSED (Marathi) - D-226 rule line (no drawing)
    ok: 'ठीक', // PROPOSED (Marathi) - R15 A2 drawing
    emptyStaysEmpty: 'जे माहीत आहे तेच लिहा. रिकामं ठेवलं तर काहीच धरलं जात नाही.', // PROPOSED (Marathi) - no drawing
    sprayHead: place => (place ? `फवारणी · ${place}` : 'फवारणी'), // PROPOSED (Marathi) - R15 A2 drawing
    howManyTanks: 'किती टाक्या मारल्या?', // PROPOSED (Marathi) - R15 A2 drawing
    yourTank: (machine, litres) => `तुमचा ${machine}: ${litres} लिटरची टाकी (सेट-अप केंद्र)`, // PROPOSED (Marathi) - R15 A2 drawing
    orLitres: 'किंवा पाणी लिटरमध्ये सांगा', // PROPOSED (Marathi) - R15 A2 drawing
    howManyLitres: 'किती लिटर पाणी वापरलं?', // PROPOSED (Marathi) - D-227 rule line (no drawing)
    litres: 'लिटर', // REUSED (the app's litre word)
    dontRemember: 'आठवत नाही', // PROPOSED (Marathi) - R15 A2 drawing
    water: 'पाणी', // REUSED (the part name)
    whatMeant: phrase => `${phrase} म्हणजे काय?`, // PROPOSED (Marathi) - R15 A3 drawing
    furrowWork: 'सरीचं काम केलं', // PROPOSED (Marathi) - R15 A3 drawing
    furrowWater: 'सरीत पाणी सोडलं', // PROPOSED (Marathi) - R15 A3 drawing
};

const EN: AskCardWords = {
    youSaid: 'You said', // PROPOSED (English)
    youSaidIt: 'You said', // PROPOSED (English)
    later: 'Tell later', // PROPOSED (English)
    sayAgain: 'Say again', // PROPOSED (English)
    inRateList: 'In the rate list', // PROPOSED (English)
    rateLine: (machine, amount, basis) => `${machine} · ${amount} / ${PER_EN[basis]}`, // PROPOSED (English)
    forTheWork: (amount, machine) => `Was this ${amount} for the ${machine} work?`, // PROPOSED (English)
    yesWork: 'Yes, for the work', // PROPOSED (English)
    noOther: 'No, for something else', // PROPOSED (English)
    whatFor: amount => `What was this ${amount} for?`, // PROPOSED (English)
    paidFor: { fuel: 'Diesel', rent: 'Hire', driver: "Driver's wage", other: 'Something else' }, // PROPOSED (English)
    noMoneyAsk: machine => `The ${machine} worked. What were the driver's wage and the diesel?`, // PROPOSED (English)
    driverWage: "Driver's wage ₹", // PROPOSED (English)
    diesel: 'Diesel ₹', // PROPOSED (English)
    ok: 'OK', // PROPOSED (English)
    emptyStaysEmpty: 'Write only what you know. A box left empty counts nothing.', // PROPOSED (English)
    sprayHead: place => (place ? `Spray · ${place}` : 'Spray'), // PROPOSED (English)
    howManyTanks: 'How many tanks were sprayed?', // PROPOSED (English)
    yourTank: (machine, litres) => `Your ${machine}: ${litres} litre tank (setup)`, // PROPOSED (English)
    orLitres: 'Or say the water in litres', // PROPOSED (English)
    howManyLitres: 'How many litres of water?', // PROPOSED (English)
    litres: 'litres', // PROPOSED (English)
    dontRemember: "Don't remember", // PROPOSED (English)
    water: 'Water', // PROPOSED (English)
    whatMeant: phrase => `What did “${phrase}” mean?`, // PROPOSED (English)
    furrowWork: 'Worked on the furrows', // PROPOSED (English)
    furrowWater: 'Let water into the furrows', // PROPOSED (English)
};

/** English only for 'en'; every other language reads Marathi (the app's default). */
export function askCardWords(language: string | null | undefined): AskCardWords {
    return language === 'en' ? EN : MR;
}
