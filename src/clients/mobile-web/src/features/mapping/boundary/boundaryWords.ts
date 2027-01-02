/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (plan PLOT-BOUNDARY-GPS-WALK-2026-12-07, Task 2) - every word of the
 * boundary screen and of the plot card's boundary lines, one language at a time (the founder's rule): Marathi mode Marathi
 * only, English mode English only. "शेतात चालत मोजा", "इथे कोपरा घ्या" and "मोजलेलं क्षेत्र या प्लॉटचं क्षेत्र म्हणून वापरा" are
 * the brief's own words; EVERY other line is PROPOSED until the founder says yes.
 *
 * R18 (D-245, the approved boundary page of 31 Dec): the start choices' one-line hints, the drawing tools (नकाशा हलवा /
 * कोपरा टाका / कोपरा सरकवा, सगळं पुसा), the accuracy words (अचूक / थोडं कमी अचूक), fixing a walked corner on the map
 * (नकाशावर एखादा कोपरा सुधारा, आधी इथे होता, नकाशावर सुधारला, पूर्वीसारखा करा), the line under the tick, हद्द बदला and
 * चालत मोजलं are as drawn there and approved.
 */
import { GUNTHA_PER_ACRE, type BoundaryFault } from '../../../domain/plotBoundary/boundaryGeometry';
import { MAX_CORNER_ACCURACY_METRES, type CornerAccuracyWord } from '../../../domain/plotBoundary/cornerReadings';
import { digitsFor } from '../../../shared/utils/marathiDigits';
import { SANS } from '../../../shared/components/ui/placeUi';

export type BoundaryLanguage = 'mr' | 'en';

export const boundaryLanguageOf = (language: string | null | undefined): BoundaryLanguage => (language === 'en' ? 'en' : 'mr');

/** CHARTER font rule: Marathi in Noto Sans Devanagari, English and its numbers in DM Sans. */
export const boundaryFont = (lang: BoundaryLanguage): string => (lang === 'en' ? "'DM Sans', sans-serif" : SANS);

export const acresText = (acres: number, lang: BoundaryLanguage): string => digitsFor(acres.toFixed(2), lang);
export const gunthaText = (acres: number, lang: BoundaryLanguage): string =>
    digitsFor(String(Math.round(acres * GUNTHA_PER_ACRE * 10) / 10), lang);
/** Rounded UP: a figure shown is never better than the phone said (and never reads "20" while it is being refused). */
export const metresText = (metres: number, lang: BoundaryLanguage): string => digitsFor(String(Math.ceil(metres)), lang);
export const countText = (n: number, lang: BoundaryLanguage): string => digitsFor(n, lang);

const limit = (lang: BoundaryLanguage) => metresText(MAX_CORNER_ACCURACY_METRES, lang);

const MR = {
    plotTitle: 'प्लॉटची हद्द',
    farmTitle: 'शेताची हद्द',
    cropFallback: 'पीक',
    plotFallback: 'प्लॉट',
    farmCaption: 'शेत',
    close: 'बंद करा',
    farmSaveFailed: 'शेताची हद्द सर्व्हरवर गेली नाही. नेट आहे का बघा आणि पुन्हा जतन करा.',

    chooseAsk: 'हद्द कशी घ्यायची?',
    changeAsk: 'हद्द बदला',
    walk: 'शेतात चालत मोजा',
    walkHint: 'शेतात असताना, नेट नसलं तरी चालतं',
    draw: 'नकाशावर आखा',
    drawHint: 'शेत नकाशावर ओळखता येत असेल तेव्हा',
    drawNeedsMap: 'यासाठी नेट लागतं. आत्ता नकाशा उघडत नाही.',
    adjust: 'आत्ताची हद्द सुधारा',
    current: (acres: number) => `आत्ताची हद्द: ${acresText(acres, 'mr')} एकर · ${gunthaText(acres, 'mr')} गुंठे`,
    savedWalked: 'चालत मोजलं',
    savedDrawn: 'नकाशावर आखलेला',

    searching: 'तुमचं ठिकाण शोधत आहे…',
    youAreHere: 'तुम्ही इथे आहात',
    accuracyWord: { accurate: 'अचूक', lessAccurate: 'थोडं कमी अचूक' } satisfies Record<Exclude<CornerAccuracyWord, 'refused'>, string>,
    plusMinus: (metres: number) => `±${metresText(metres, 'mr')} मी`,
    denied: 'लोकेशन बंद आहे. फोनच्या सेटिंगमध्ये या ॲपला लोकेशन द्या.',
    noLocation: 'तुमचं ठिकाण मिळत नाही. फोनचं लोकेशन चालू करा.',
    retry: 'पुन्हा प्रयत्न करा',
    centre: 'मी कुठे आहे',

    mapLoading: 'नकाशा उघडत आहे…',
    mapUnavailable: 'नकाशा उघडत नाही. कोपरे रेषांनी दाखवले आहेत.',
    sketchLabel: 'घेतलेल्या कोपऱ्यांचं रेखाचित्र',
    north: 'उत्तर',
    sketchEmpty: 'कोपऱ्यावर जा आणि बटण दाबा',

    take: 'इथे कोपरा घ्या',
    taking: 'कोपरा घेत आहे… हलू नका',
    taken: (n: number) => `कोपरा ${countText(n, 'mr')} घेतला`,
    poor: (metres: number) =>
        `कोपरा घेतला नाही. अचूकता ±${metresText(metres, 'mr')} मी आहे; ±${limit('mr')} मी किंवा त्यापेक्षा चांगली हवी. मोकळ्या आकाशाखाली थांबून पुन्हा दाबा.`,
    noReading: 'कोपरा घेतला नाही. फोनकडून ठिकाण आलं नाही. थोडं थांबून पुन्हा दाबा.',
    weakNow: (metres: number) => `अचूकता अजून कमी आहे (±${metresText(metres, 'mr')} मी). थोडं थांबा.`,
    tooMany: 'यापेक्षा जास्त कोपरे घेता येत नाहीत.',
    corners: (n: number) => `कोपरे: ${countText(n, 'mr')}`,
    needThree: 'क्षेत्र दिसण्यासाठी किमान ३ कोपरे घ्या',
    area: (acres: number) => `${acresText(acres, 'mr')} एकर · ${gunthaText(acres, 'mr')} गुंठे`,
    undo: 'शेवटचा कोपरा काढा',
    done: 'झालं',
    cancel: 'रद्द करा',
    discardAsk: 'घेतलेले कोपरे पुसायचे?',
    discardYes: 'हो, पुसा',
    discardNo: 'नको',

    tapStart: 'नकाशावर प्रत्येक कोपऱ्यावर टॅप करा',
    tapMore: 'पुढच्या कोपऱ्यावर टॅप करा, सगळे झाले की “झालं” दाबा',
    drag: 'कोपरा बोटाने धरून सरकवा',

    toolPan: 'नकाशा हलवा',
    toolAdd: 'कोपरा टाका',
    toolMove: 'कोपरा सरकवा',
    clear: 'सगळं पुसा',
    areaLabel: 'क्षेत्र',
    acresOnly: (acres: number) => `${acresText(acres, 'mr')} एकर`,
    gunthaOnly: (acres: number) => `${gunthaText(acres, 'mr')} गुंठे`,

    fixLink: 'नकाशावर एखादा कोपरा सुधारा',
    fixedOnMap: 'नकाशावर सुधारला',
    wasHere: 'आधी इथे होता',
    putBack: 'पूर्वीसारखा करा',
    movedLine: (n: number) => `कोपरा ${countText(n, 'mr')} नकाशावर सरकवला. बाकी कोपरे चालत घेतलेलेच राहिले.`,

    fault: {
        points: 'किमान ३ वेगवेगळे कोपरे हवेत.',
        position: 'एक कोपरा चुकीचा आहे. तो काढून पुन्हा घ्या.',
        crossing: 'रेषा एकमेकांना ओलांडतात. कोपरे क्रमाने घ्या.',
        area_small: 'क्षेत्र फार लहान आहे. कोपरे नीट घ्या.',
        area_large: 'क्षेत्र फार मोठं आहे. कोपरे नीट घ्या.',
    } satisfies Record<BoundaryFault, string>,

    measured: 'मोजलेलं क्षेत्र',
    recorded: 'नोंदीतलं प्लॉटचं क्षेत्र',
    notRecorded: 'नोंदीत क्षेत्र नाही',
    acreGuntha: (acres: number) => `${acresText(acres, 'mr')} एकर · ${gunthaText(acres, 'mr')} गुंठे`,
    accuracy: 'कोपऱ्यांची अचूकता',
    accuracyRange: (best: number, worst: number) => (metresText(best, 'mr') === metresText(worst, 'mr')
        ? `±${metresText(worst, 'mr')} मी` : `±${metresText(best, 'mr')} ते ±${metresText(worst, 'mr')} मी`),
    drawnOnMap: 'नकाशावर आखलेलं',
    notSurvey: 'फोनच्या मोजणीत काही मीटरचा फरक असू शकतो. ही सरकारी मोजणी नाही.',
    useAsArea: 'मोजलेलं क्षेत्र या प्लॉटचं क्षेत्र म्हणून वापरा',
    useAsAreaNote: 'टिक केली तरच नोंदीतलं क्षेत्र बदलेल',
    save: 'जतन करा',
    saving: 'जतन करत आहे…',
    back: 'मागे',
    saveFailed: 'जतन झालं नाही. पुन्हा दाबा.',

    cardWalked: (acres: number) => `चालत मोजलं: ${acresText(acres, 'mr')} एकर`,
    cardDrawn: 'नकाशावर आखलेला',
    cardWaiting: 'हद्द अजून सर्व्हरवर गेली नाही. नेट आल्यावर जाईल.',
    cardRefused: 'सर्व्हरने ही हद्द घेतली नाही. पुन्हा मोजा.',
    cardLocalOnly: 'ही हद्द फक्त या फोनवर आहे.',
    cardSee: 'हद्द बघा',
    cardAdd: 'नकाशावर हद्द आखा',
    cardRedo: 'हद्द पुन्हा आखा',
    cardGaveUp: 'हद्द सर्व्हरवर पाठवता आली नाही. पुन्हा मोजून जतन करा.',

    refusedForbidden: 'या शेताची हद्द बदलण्याची परवानगी तुम्हाला नाही.',
    refusedInvalid: 'ही हद्द सर्व्हरने घेतली नाही. पुन्हा मोजा.',
};

export type BoundaryWords = typeof MR;

const EN: BoundaryWords = {
    plotTitle: 'Plot boundary',
    farmTitle: 'Farm boundary',
    cropFallback: 'Crop',
    plotFallback: 'Plot',
    farmCaption: 'Farm',
    close: 'Close',
    farmSaveFailed: 'The farm boundary did not reach the server. Check the network and save again.',

    chooseAsk: 'How to take the boundary?',
    changeAsk: 'Change the boundary',
    walk: 'Walk and measure',
    walkHint: 'When you are in the field; works without internet',
    draw: 'Draw on the map',
    drawHint: 'When you can recognise the field on the map',
    drawNeedsMap: 'This needs internet. The map is not opening now.',
    adjust: 'Adjust the saved boundary',
    current: acres => `Saved boundary: ${acresText(acres, 'en')} acres · ${gunthaText(acres, 'en')} guntha`,
    savedWalked: 'Walked',
    savedDrawn: 'Drawn on the map',

    searching: 'Finding where you are…',
    youAreHere: 'You are here',
    accuracyWord: { accurate: 'Accurate', lessAccurate: 'A little less accurate' },
    plusMinus: metres => `±${metresText(metres, 'en')} m`,
    denied: 'Location is off. Allow location for this app in the phone settings.',
    noLocation: 'Your position is not coming. Turn on the phone\'s location.',
    retry: 'Try again',
    centre: 'Where am I',

    mapLoading: 'Opening the map…',
    mapUnavailable: 'The map is not opening. The corners are shown as a line drawing.',
    sketchLabel: 'Drawing of the corners taken',
    north: 'North',
    sketchEmpty: 'Go to a corner and press the button',

    take: 'Take a corner here',
    taking: 'Taking the corner… stand still',
    taken: n => `Corner ${countText(n, 'en')} taken`,
    poor: metres =>
        `Corner not taken. Accuracy is ±${metresText(metres, 'en')} m; it must be ±${limit('en')} m or better. Stand under open sky and press again.`,
    noReading: 'Corner not taken. The phone gave no position. Wait a moment and press again.',
    weakNow: metres => `Accuracy is still low (±${metresText(metres, 'en')} m). Wait a moment.`,
    tooMany: 'No more corners can be taken.',
    corners: n => `Corners: ${countText(n, 'en')}`,
    needThree: 'Take at least 3 corners to see the area',
    area: acres => `${acresText(acres, 'en')} acres · ${gunthaText(acres, 'en')} guntha`,
    undo: 'Remove last corner',
    done: 'Done',
    cancel: 'Cancel',
    discardAsk: 'Throw away the corners taken?',
    discardYes: 'Yes, throw away',
    discardNo: 'No',

    tapStart: 'Tap each corner on the map',
    tapMore: 'Tap the next corner; press "Done" when all are marked',
    drag: 'Hold a corner and drag it',

    toolPan: 'Move map',
    toolAdd: 'Add corner',
    toolMove: 'Move corner',
    clear: 'Clear all',
    areaLabel: 'Area',
    acresOnly: acres => `${acresText(acres, 'en')} acres`,
    gunthaOnly: acres => `${gunthaText(acres, 'en')} guntha`,

    fixLink: 'Fix a corner on the map',
    fixedOnMap: 'Fixed on the map',
    wasHere: 'It was here',
    putBack: 'Put it back',
    movedLine: n => `Corner ${countText(n, 'en')} moved on the map. The other corners stay as walked.`,

    fault: {
        points: 'At least 3 different corners are needed.',
        position: 'One corner is wrong. Remove it and take it again.',
        crossing: 'The lines cross each other. Take the corners in order.',
        area_small: 'The area is too small. Check the corners.',
        area_large: 'The area is too large. Check the corners.',
    },

    measured: 'Measured area',
    recorded: 'Plot area on record',
    notRecorded: 'No area on record',
    acreGuntha: acres => `${acresText(acres, 'en')} acres · ${gunthaText(acres, 'en')} guntha`,
    accuracy: 'Corner accuracy',
    accuracyRange: (best, worst) => (metresText(best, 'en') === metresText(worst, 'en')
        ? `±${metresText(worst, 'en')} m` : `±${metresText(best, 'en')} to ±${metresText(worst, 'en')} m`),
    drawnOnMap: 'Drawn on the map',
    notSurvey: 'A phone can be a few metres off. This is not a government survey.',
    useAsArea: 'Use the measured area as this plot\'s area',
    useAsAreaNote: 'The area on record changes only if you tick this',
    save: 'Save',
    saving: 'Saving…',
    back: 'Back',
    saveFailed: 'Not saved. Press again.',

    cardWalked: acres => `Walked: ${acresText(acres, 'en')} acres`,
    cardDrawn: 'Drawn on the map',
    cardWaiting: 'The boundary has not reached the server yet. It will go when the network is back.',
    cardRefused: 'The server did not take this boundary. Measure again.',
    cardLocalOnly: 'This boundary is on this phone only.',
    cardSee: 'See boundary',
    cardAdd: 'Add boundary',
    cardRedo: 'Redo boundary',
    cardGaveUp: 'The boundary could not be sent. Measure and save it again.',

    refusedForbidden: 'You may not change the boundaries of this farm.',
    refusedInvalid: 'The server did not take this boundary. Measure it again.',
};

export const boundaryWords = (lang: BoundaryLanguage): BoundaryWords => (lang === 'en' ? EN : MR);
