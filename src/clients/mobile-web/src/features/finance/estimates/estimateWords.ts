/**
 * S5 stage 1 (D-206, 29 Nov) - every NEW word of the rate-list estimate ("दरपत्रकातून अंदाज") and its one-tap confirm: Marathi PROPOSED with
 * an English twin, ONE language at a time (Marathi mode Marathi only, English mode English only). The rate card's own words (तासाला, एकरी, …)
 * and the machine words ("‹n› तास", "नोंदीत किती ते सांगितलेलं नाही") are reused from `farmRateWords` / `machineRateWords`, not copied.
 * No emoji, no "AI", no price of ShramSafal (only the farmer's own rates and his own records' amounts).
 */
export interface EstimateWords {
    blockTitle: string;
    homeTitle: string;
    estimated: (amount: string) => string;
    source: (version: number) => string;
    acres: (n: number) => string;
    wholePlotArea: string;
    apart: string;
    confirm: string;
    change: string;
    sheetTitle: string;
    sheetSave: string;
    sheetReason: string;
    sheetAmount: string;
    cancel: string;
    noRight: string;
    held: string;
    refused: string;
    refusedMark: string;
    /** Lane S round 3: refused because an earlier confirmed cost on the record no longer matches a line. */
    refusedOrphan: string;
    rateChanged: string;
    saveFailed: string;
    refusal: { plotAreaMissing: string; severalMachines: string; sameDayMoney: string };
    /** The reason written on the confirmed line (`<machine> — दरपत्रकातून`): the record's own words, always Marathi. */
    lineReason: (machine: string) => string;
    /** A confirmed line the server HOLDS (review B001: only then "पक्का"). */
    confirmedLine: (machine: string) => string;
    /** A confirmed line whose edit still waits to go. */
    heldLine: (machine: string) => string;
    /** A confirmed line the server did not take. */
    refusedLine: (machine: string) => string;
    /** A confirmed line read by a screen that has no queue facts: says where it came from, never "पक्का". */
    neutralLine: (machine: string) => string;
    /** Review B004: a line this seat could confirm but cannot here (an open-place record, a machine line without its own id). */
    /** Review minor 2: a voice correction left the confirmed cost and its machine as they were. */
    confirmKeptInCorrection: string;
}

const num = (n: number): string => n.toLocaleString('en-IN', { maximumFractionDigits: 4 });

const mr: EstimateWords = {
    blockTitle: 'दरपत्रकातून अंदाज', // PROPOSED
    homeTitle: 'दरपत्रकातून अंदाजे खर्च', // PROPOSED (was "यंत्राचा अंदाजे खर्च")
    estimated: amount => `अंदाजे ${amount}`, // PROPOSED
    source: v => `दरपत्रकातून · दर आवृत्ती ${v}`, // PROPOSED
    acres: n => `${num(n)} एकर`, // PROPOSED
    wholePlotArea: 'प्लॉटचं पूर्ण क्षेत्र धरून', // PROPOSED
    apart: 'हा अंदाज आहे. पक्का केल्याशिवाय तो कोणत्याही एकूण खर्चात धरला जात नाही.', // PROPOSED
    confirm: 'हा खर्च बरोबर', // PROPOSED
    change: 'बदला', // REUSED (the app's "बदला")
    sheetTitle: 'खर्च पक्का करा', // PROPOSED
    sheetSave: 'पक्का करा', // PROPOSED
    sheetReason: 'कारण (हवं तर)', // PROPOSED
    sheetAmount: 'रक्कम (₹)', // PROPOSED
    cancel: 'रद्द करा', // REUSED (CostCorrectionSheet)
    noRight: 'पैशांच्या नोंदी तपासणारी व्यक्ती हा खर्च पक्का करेल.', // PROPOSED
    held: 'पक्का केला — अजून पाठवलेला नाही', // PROPOSED
    refused: 'हा खर्च पक्का झाला नाही — पैशांच्या नोंदी तपासणारी व्यक्ती हा खर्च पक्का करेल.', // PROPOSED (ShramSafal.RateConfirm.Conflict only; the orphan case has its own words)
    refusedOrphan: 'या नोंदीतला आधी पक्का केलेला खर्च आता कोणत्याही ओळीशी जुळत नाही. आधी तो काढा.', // PROPOSED (lane S round 3)
    refusedMark: 'हा खर्च पक्का करता आला नाही. नवा अंदाज पाहून पुन्हा पक्का करा.', // PROPOSED (lane S: the mark was not taken)
    rateChanged: 'दर बदलला आहे. नवा अंदाज पाहून पुन्हा पक्का करा.', // PROPOSED
    saveFailed: 'हा खर्च पक्का करता आला नाही. पुन्हा प्रयत्न करा.', // PROPOSED
    refusal: {
        plotAreaMissing: 'प्लॉटचं क्षेत्र लिहिलेलं नाही, म्हणून अंदाज नाही.', // PROPOSED
        severalMachines: 'कोणतं यंत्र ते नक्की नाही, म्हणून अंदाज नाही.', // PROPOSED
        sameDayMoney: 'त्याच दिवशी असाच खर्च आधीच नोंदलेला आहे, म्हणून अंदाज नाही.', // PROPOSED
    },
    lineReason: machine => `${machine} — दरपत्रकातून`, // PROPOSED
    confirmedLine: machine => `${machine} — दरपत्रकातून पक्का`, // PROPOSED
    heldLine: machine => `${machine} — पक्का केला, अजून पाठवलेला नाही`, // PROPOSED (review B001)
    refusedLine: machine => `${machine} — पक्का झाला नाही`, // PROPOSED (review B001)
    neutralLine: machine => `${machine} — दरपत्रकातून`, // PROPOSED (review B001)
    confirmKeptInCorrection: 'दरपत्रकातून पक्का केलेला खर्च आणि त्याचं यंत्र तसंच ठेवलं आहे. ते बदलायचं असेल तर त्या ओळीवर दाबा.', // PROPOSED (review minor 2)
};

const en: EstimateWords = {
    blockTitle: 'Estimate from the rate list', // PROPOSED
    homeTitle: 'Estimated cost from the rate list', // PROPOSED
    estimated: amount => `about ${amount}`, // PROPOSED
    source: v => `from the rate list · rate version ${v}`, // PROPOSED
    acres: n => `${num(n)} acres`, // PROPOSED
    wholePlotArea: 'taking the whole plot area', // PROPOSED
    apart: 'This is an estimate. Until it is confirmed it is not counted in any total.', // PROPOSED
    confirm: 'This cost is right', // PROPOSED
    change: 'Change', // PROPOSED
    sheetTitle: 'Confirm the cost', // PROPOSED
    sheetSave: 'Confirm', // PROPOSED
    sheetReason: 'Reason (optional)', // PROPOSED
    sheetAmount: 'Amount (₹)', // PROPOSED
    cancel: 'Cancel', // PROPOSED
    noRight: 'Someone who checks money entries confirms this cost.', // PROPOSED
    held: 'Confirmed — not sent yet', // PROPOSED
    refused: 'Not confirmed — someone who checks money entries confirms this cost.', // PROPOSED
    refusedOrphan: 'A cost confirmed earlier on this record no longer matches any line. Remove it first.', // PROPOSED (lane S round 3)
    refusedMark: 'This cost could not be confirmed. Look at the new estimate and confirm again.', // PROPOSED
    rateChanged: 'The rate has changed. Look at the new estimate and confirm again.', // PROPOSED
    saveFailed: 'This cost could not be confirmed. Try again.', // PROPOSED
    refusal: {
        plotAreaMissing: 'No plot area is written, so no estimate.', // PROPOSED
        severalMachines: 'Which machine is not certain, so no estimate.', // PROPOSED
        sameDayMoney: 'The same kind of cost is already recorded that day, so no estimate.', // PROPOSED
    },
    lineReason: machine => `${machine} — दरपत्रकातून`, // the record's own words stay Marathi (written once, shown through `confirmedLine`)
    confirmedLine: machine => `${machine} — confirmed from the rate list`, // PROPOSED
    heldLine: machine => `${machine} — confirmed, not sent yet`, // PROPOSED (review B001)
    refusedLine: machine => `${machine} — not confirmed`, // PROPOSED (review B001)
    neutralLine: machine => `${machine} — from the rate list`, // PROPOSED (review B001)
    confirmKeptInCorrection: 'The cost confirmed from the rate list and its machine are kept as they were. To change them, tap that line.', // PROPOSED (review minor 2)
};

/**
 * R18 W6.1 (founder D-244, 31 Dec: "keep मंजूर where it's approved by someone else and keep the word पक्कं करा when it's being cross verified
 * by himself"): the words of confirming an estimate on SOMEONE ELSE's record. Only the act's words change; what is written to the record
 * (`lineReason`) and the line states ("दरपत्रकातून पक्का") stay as they are, and so does what is sent.
 */
const mrOthers: EstimateWords = {
    ...mr,
    apart: 'हा अंदाज आहे. मंजूर केल्याशिवाय तो कोणत्याही एकूण खर्चात धरला जात नाही.', // PROPOSED (D-244)
    sheetTitle: 'खर्च मंजूर करा', // PROPOSED (D-244)
    sheetSave: 'मंजूर करा', // PROPOSED (D-244)
    held: 'मंजूर केला — अजून पाठवलेला नाही', // PROPOSED (D-244)
    refused: 'हा खर्च मंजूर झाला नाही — पैशांच्या नोंदी तपासणारी व्यक्ती हा खर्च मंजूर करेल.', // PROPOSED (D-244)
};
const enOthers: EstimateWords = {
    ...en,
    apart: 'This is an estimate. Until it is approved it is not counted in any total.', // PROPOSED (D-244)
    sheetTitle: 'Approve the cost', // PROPOSED (D-244)
    sheetSave: 'Approve', // PROPOSED (D-244)
    held: 'Approved — not sent yet', // PROPOSED (D-244)
    refused: 'Not approved — someone who checks money entries approves this cost.', // PROPOSED (D-244)
};

/**
 * English only for 'en'; every other language reads Marathi (the app's default). `own` = the record is his own (he cross-checks it: पक्का);
 * `false` = someone else's (मंजूर). A caller that does not know keeps today's words.
 */
export function estimateWords(language: string | null | undefined, own = true): EstimateWords {
    if (language === 'en') return own ? en : enOthers;
    return own ? mr : mrOthers;
}
