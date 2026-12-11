/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (pilot APK day 10 Dec, lane B2) - every word of the add-plot cards, the boundary stop, the
 * sample plots and the "plot is made" screen, in ONE place. The Marathi marked `drawing` is copied from the approved drawing
 * (`pilot10/design/plot-v2.cjs`, founder 10 Dec) letter for letter; the Marathi marked `PROPOSED` is new (not in the drawing, or reused from an
 * existing screen) and is listed in the lane report for review. English mode shows English only (the twins are all PROPOSED).
 */
import { digitsFor } from '../../shared/utils/marathiDigits';

export type PlotCardsLanguage = 'mr' | 'en';

export interface PlotCardsWords {
    // ---- the deck ----
    barTitle: { land: string; crop: string; bound: string; charge: string; details: string };
    barNext: (title: string) => string;
    barLast: string;
    hint: string;
    step: (n: number, of: number, language: PlotCardsLanguage) => string;
    back: string;
    close: string;
    // ---- card 1: the farm's land ----
    land: {
        title: string; sub: string; upload: string; uploadSoon: string; typeIt: string; skip: string; acresLabel: string; acresPlaceholder: string;
        next: string; privacy: string; invalid: string; savedOnServer: string; heldOnPhone: string; refused: string; noFarm: string;
    };
    // ---- card 2: the crop ----
    crop: { title: string; onFarm: string; another: string; changeCrop: string };
    // ---- card 3: the plot's boundary and area ----
    bound: {
        title: string; walk: string; walkHint: string; typeArea: string; areaLabel: string; unitAcre: string; unitGuntha: string; chips: readonly string[];
        pendingNote: string; measured: string; redo: string; next: string; needArea: string; useMeasured: string;
    };
    // ---- card 4: the charge ----
    charge: { title: string; rows: ReadonlyArray<readonly [string, string]>; cropAndArea: string; note: string; needFirst: string; goThere: string; next: string };
    // ---- card 5: the plot's details ----
    details: { title: string; plotName: string; create: string; creating: string };
    // ---- after the plot is made ----
    made: { made: (plot: string) => string; pending: string; measured: string; drawNow: string; later: string; seeInSetup: string; speak: string };
    // ---- on a plot that has no boundary (settings, plot card, place chips) ----
    pending: { tag: string; done: string; draw: string; redraw: string; blocked: (plot: string) => string; chip: string };
    // ---- the stop sheet on a spoken record ----
    stop: { title: (plots: string) => string; sub: string; draw: string; wholeFarm: string; saving: string; back: string; notSaved: string };
    // ---- the sample plots ----
    sample: {
        title: string; note: string; badge: string; cropNameLabel: string; shows: string; spokenOnFarm: string; speak: string; addReal: string;
        tag: string; open: string; forReal: string;
    };
}

const MR: PlotCardsWords = {
    barTitle: { land: 'शेताची जमीन', crop: 'पीक निवडा', bound: 'हद्द आणि क्षेत्र', charge: 'शुल्क', details: 'प्लॉटची माहिती' }, // drawing
    barNext: title => `पुढे: ${title}`, // drawing
    barLast: 'शेवटचं', // drawing
    hint: 'खाली सरका', // drawing
    step: (n, of, language) => `${digitsFor(n, language)} / ${digitsFor(of, language)}`, // drawing
    back: '← मागे', // drawing
    close: 'बंद करा', // PROPOSED
    land: {
        title: 'तुमची एकूण जमीन किती?', // drawing
        sub: 'ही शेताची माहिती आहे. प्लॉटची हद्द वेगळी.', // drawing
        upload: 'सातबारा जोडा (PDF किंवा फोटो)', // drawing
        uploadSoon: 'लवकरच', // PROPOSED ("लवकरच" is the app's own word for a feature that is not there yet)
        typeIt: 'एकर लिहितो', // drawing
        skip: 'आत्ता नको', // drawing
        acresLabel: 'एकूण जमीन (एकर)', // drawing
        acresPlaceholder: 'एकर', // drawing
        next: 'पुढे', // drawing
        privacy: 'ही माहिती फक्त मालक आणि सहमालक पाहू शकतात.', // drawing
        invalid: 'एकर बरोबर लिहा (० पेक्षा जास्त).', // PROPOSED
        savedOnServer: 'तुमची जमीन जतन झाली.', // PROPOSED
        heldOnPhone: 'एकर फोनवर ठेवले आहेत. नेट आल्यावर पाठवू.', // PROPOSED
        refused: 'ही जमीन तुमच्याकडून जतन होऊ शकत नाही.', // PROPOSED
        noFarm: 'आधी शेत निवडा.', // PROPOSED
    },
    crop: { title: 'योग्य पीक निवडा', onFarm: 'तुमची पिकं', another: 'दुसरं पीक', changeCrop: 'बदला' }, // title drawing, rest PROPOSED
    bound: {
        title: 'प्लॉटची हद्द', // drawing
        walk: 'शेतात चालत मोजा', // drawing
        walkHint: 'क्षेत्र आपोआप येईल', // drawing
        typeArea: 'आत्ता नाही, एकर लिहितो', // drawing
        areaLabel: 'क्षेत्र (एकर)', // drawing
        unitAcre: 'एकर', // existing wizard word
        unitGuntha: 'गुंठा', // existing wizard word
        chips: ['0.5', '1', '2', '3', '5'], // drawing
        pendingNote: 'हद्द बाकी राहील. हद्द आखेपर्यंत या प्लॉटवर बोलून नोंद होणार नाही आणि हवामान लागणार नाही.', // drawing
        measured: 'हद्द मोजली. हवामान या जागेचं लागेल.', // drawing
        redo: 'हद्द पुन्हा आखा', // drawing
        next: 'पुढे', // drawing
        needArea: 'क्षेत्र लिहा', // the wizard's own word
        useMeasured: 'मोजलेलं क्षेत्र वापरलं', // PROPOSED
    },
    charge: {
        title: 'या प्लॉटचं शुल्क', // drawing
        rows: [['आकारणी', 'प्रति एकर, प्रति हंगाम'], ['दर', 'लवकरच सांगू'], ['तुमची रक्कम', 'दर ठरल्यावर इथे दिसेल'], ['यात', 'शेतावर भेट']], // drawing
        cropAndArea: 'पीक आणि क्षेत्र', // drawing
        note: 'आत्ता ॲपमध्ये पैसे भरायचे नाहीत.', // drawing
        needFirst: 'आधी पीक आणि क्षेत्र सांगा.', // drawing
        goThere: 'तिथे जा', // drawing
        next: 'पुढे', // drawing
    },
    details: { title: 'प्लॉटची माहिती', plotName: 'प्लॉटचं नाव', create: 'प्लॉट तयार करा', creating: 'प्लॉट बनवत आहे…' }, // drawing, `creating` PROPOSED
    made: {
        made: plot => `${plot} तयार झाला!`, // drawing
        pending: 'हद्द बाकी. बोलून नोंद करण्याआधी हद्द आखावी लागेल.', // drawing
        measured: 'हद्द पूर्ण. आता बोलून नोंद करा.', // drawing
        drawNow: 'आत्ता हद्द आखा', // drawing
        later: 'नंतर', // drawing
        seeInSetup: 'मांडणीत पाहा', // drawing
        speak: 'बोलायला सुरुवात करा', // drawing
    },
    pending: {
        tag: 'हद्द बाकी', // drawing
        done: 'हद्द पूर्ण', // drawing
        draw: 'हद्द आखा', // drawing
        redraw: 'हद्द पुन्हा आखा', // drawing
        blocked: plot => `${plot} ची हद्द बाकी आहे. तोपर्यंत या प्लॉटवर बोलून नोंद होत नाही.`, // drawing
        chip: 'हद्द बाकी', // drawing
    },
    stop: {
        title: plots => `आधी ${plots} ची हद्द आखा`, // drawing
        sub: 'हद्दीशिवाय या प्लॉटवर नोंद होत नाही आणि हवामान लागत नाही.', // drawing
        draw: 'हद्द आखा', // drawing
        wholeFarm: 'आत्ता शेतात नाही · संपूर्ण शेतावर बोला', // drawing
        saving: 'जतन करत आहे…', // PROPOSED
        back: 'मागे', // drawing
        notSaved: 'जतन झालं नाही. पुन्हा प्रयत्न करा.', // PROPOSED
    },
    sample: {
        title: 'नमुना प्लॉट', // drawing
        note: 'हे खरे प्लॉट नाहीत. कसं दिसतं ते दाखवण्यासाठी आहेत.', // drawing
        badge: 'नमुना', // drawing
        cropNameLabel: 'पिकाचं नाव', // drawing
        shows: 'इथे दिसेल: रोजची नोंद · वेळापत्रक · खर्च', // drawing
        spokenOnFarm: 'बोललेली नोंद “संपूर्ण शेत” वर जतन होते.', // drawing
        speak: 'बोलायला सुरुवात करा', // drawing
        addReal: 'तुमच्या शेतातला खरा प्लॉट जोडा', // drawing
        tag: 'नमुना', // drawing
        open: 'नमुना पहा', // drawing
        forReal: 'प्लॉट कसा दिसतो ते बघा', // drawing
    },
};

const EN: PlotCardsWords = {
    barTitle: { land: 'Farm land', crop: 'Choose the crop', bound: 'Boundary and area', charge: 'Charge', details: 'Plot details' }, // PROPOSED
    barNext: title => `Next: ${title}`,
    barLast: 'Last one',
    hint: 'Swipe up',
    step: (n, of) => `${n} / ${of}`,
    back: '← Back',
    close: 'Close',
    land: {
        title: 'How much land do you have in all?',
        sub: 'This is about the farm. The plot boundary is separate.',
        upload: 'Add 7/12 (PDF or photo)',
        uploadSoon: 'Coming soon',
        typeIt: 'I will type the acres',
        skip: 'Not now',
        acresLabel: 'Total land (acres)',
        acresPlaceholder: 'Acres',
        next: 'Next',
        privacy: 'Only the owner and co-owners can see this.',
        invalid: 'Type the acres correctly (more than 0).',
        savedOnServer: 'Your land is saved.',
        heldOnPhone: 'The acres are kept on this phone. We will send them when the net is back.',
        refused: 'This land cannot be saved from your account.',
        noFarm: 'Choose a farm first.',
    },
    crop: { title: 'Choose the right crop', onFarm: 'Your crops', another: 'Another crop', changeCrop: 'Change' },
    bound: {
        title: 'Plot boundary',
        walk: 'Walk the field to measure',
        walkHint: 'The area comes by itself',
        typeArea: 'Not now, I will type the acres',
        areaLabel: 'Area (acres)',
        unitAcre: 'Acre',
        unitGuntha: 'Guntha',
        chips: ['0.5', '1', '2', '3', '5'],
        pendingNote: 'The boundary stays pending. Until it is drawn, spoken records on this plot are not saved and there is no weather for it.',
        measured: 'Boundary measured. Weather will be for this place.',
        redo: 'Draw the boundary again',
        next: 'Next',
        needArea: 'Enter the area',
        useMeasured: 'Measured area used',
    },
    charge: {
        title: 'Charge for this plot',
        rows: [['Billing', 'Per acre, per season'], ['Rate', 'We will tell you soon'], ['Your amount', 'Shown here once the rate is set'], ['Includes', 'A visit to your farm']],
        cropAndArea: 'Crop and area',
        note: 'Nothing is to be paid in the app right now.',
        needFirst: 'First tell us the crop and the area.',
        goThere: 'Go there',
        next: 'Next',
    },
    details: { title: 'Plot details', plotName: 'Plot name', create: 'Create the plot', creating: 'Making the plot...' },
    made: {
        made: plot => `${plot} is ready!`,
        pending: 'Boundary pending. It has to be drawn before spoken records can be saved.',
        measured: 'Boundary done. You can now speak your records.',
        drawNow: 'Draw the boundary now',
        later: 'Later',
        seeInSetup: 'See in setup',
        speak: 'Start speaking',
    },
    pending: {
        tag: 'Boundary pending',
        done: 'Boundary done',
        draw: 'Draw boundary',
        redraw: 'Draw the boundary again',
        blocked: plot => `${plot} has no boundary yet. Until then spoken records on this plot are not saved.`,
        chip: 'Boundary pending',
    },
    stop: {
        title: plots => `Draw the boundary of ${plots} first`,
        sub: 'Without a boundary, no record is saved on this plot and there is no weather.',
        draw: 'Draw boundary',
        wholeFarm: 'Not at the farm now · speak for the whole farm',
        saving: 'Saving...',
        back: 'Back',
        notSaved: 'It was not saved. Try again.',
    },
    sample: {
        title: 'Sample plots',
        note: 'These are not real plots. They show how it looks.',
        badge: 'Sample',
        cropNameLabel: 'Crop name',
        shows: 'You will see here: daily record · schedule · cost',
        spokenOnFarm: 'A spoken record is saved on the "whole farm".',
        speak: 'Start speaking',
        addReal: 'Add a real plot from your farm',
        tag: 'Sample',
        open: 'See a sample',
        forReal: 'See how a plot looks',
    },
};

export const plotCardsWords = (language: string | null | undefined): PlotCardsWords => (language === 'en' ? EN : MR);
export const plotCardsLanguage = (language: string | null | undefined): PlotCardsLanguage => (language === 'en' ? 'en' : 'mr');
