// spec: farmer-experiments-fis-2026-11-30 (Tasks P5, P7) - the words of the experiments place (Home card, list, crop and plot pick, experiment page,
// observation and finish decks, work-log review). The shared words (readiness, tags, outcomes, evidence, nextNeed) are `fisWords.ts`. Marathi is the
// plan's and the prototype's (v3-app.js), verbatim. Marathi mode is Marathi only, English mode is English only. No emoji, no "AI" wording.
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';

export interface PageWords {
    num: (n: number) => string;
    /** A local calendar day (YYYY-MM-DD) as "7 Dec" / "७ डिसें". */
    date: (ymd: string) => string;
    card: { title: string; sub: string; dueToday: string; running: (n: number) => string; fresh: string };
    list: {
        title: string;
        no: (n: number) => string;
        status: { running: string; done: string; stopped: string; idea: string };
        nextDue: (day: number, date: string) => string;
        dueToday: string;
        open: string;
        newOne: string;
        mayNotStart: string;
        pending: string;
    };
    place: { title: string; leadCrop: string; leadPlot: string; choose: string; onePlot: string };
}

const mrNum = (n: number): string => toDevanagariDigits(n);

const dayMonth = (ymd: string, locale: string): string => {
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
    try {
        return new Date(y, m - 1, d).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
    } catch {
        return ymd.slice(0, 10);
    }
};

const mr: PageWords = {
    num: mrNum,
    date: ymd => toDevanagariDigits(dayMonth(ymd, 'mr-IN')),
    card: {
        title: 'शेतीतील प्रयोग',
        sub: 'नवीन काय करून पाहत आहात?',
        dueToday: 'आज निरीक्षण',
        running: n => `${mrNum(n)} चालू`,
        fresh: 'नवीन',
    },
    list: {
        title: 'माझे प्रयोग',
        no: n => `प्रयोग ${mrNum(n).padStart(2, '०')}`,
        status: { running: 'सुरू आहे', done: 'पूर्ण झाला', stopped: 'थांबवला', idea: 'कल्पना नोंदली' },
        nextDue: (day, date) => `पुढचं निरीक्षण: दिवस ${mrNum(day)} · ${date}`,
        dueToday: 'आज निरीक्षण',
        open: 'उघडा',
        newOne: '+ नवीन प्रयोग',
        mayNotStart: 'मालकांनी "प्रयोग" चालू केल्यावर तुम्ही नवीन प्रयोग सुरू करू शकता',
        pending: 'पाठवायचं बाकी',
    },
    place: {
        title: 'शेतीतील प्रयोग',
        leadCrop: 'कोणत्या पिकात प्रयोग?',
        leadPlot: 'कोणता प्लॉट?',
        choose: 'हा प्लॉट निवडा',
        onePlot: 'एकाच प्लॉटवर एक प्रयोग',
    },
};

// PROPOSED (English)
const en: PageWords = {
    num: n => String(n),
    date: ymd => dayMonth(ymd, 'en-IN'),
    card: {
        title: 'Farm experiments',
        sub: 'What new thing are you trying?',
        dueToday: 'Observation today',
        running: n => `${n} running`,
        fresh: 'New',
    },
    list: {
        title: 'My experiments',
        no: n => `Experiment ${String(n).padStart(2, '0')}`,
        status: { running: 'Running', done: 'Finished', stopped: 'Stopped', idea: 'Idea documented' },
        nextDue: (day, date) => `Next observation: day ${day} · ${date}`,
        dueToday: 'Observation today',
        open: 'Open',
        newOne: '+ New experiment',
        mayNotStart: 'Once the owner turns on "Experiments" for you, you can start a new experiment',
        pending: 'Not sent yet',
    },
    place: {
        title: 'Farm experiments',
        leadCrop: 'Which crop is the experiment in?',
        leadPlot: 'Which plot?',
        choose: 'Choose this plot',
        onePlot: 'One experiment on one plot',
    },
};

export const pageWords = (language: string | null | undefined): PageWords => (language === 'en' ? en : mr);
