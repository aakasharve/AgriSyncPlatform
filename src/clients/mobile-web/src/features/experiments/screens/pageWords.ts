// spec: farmer-experiments-fis-2026-11-30 (Tasks P5, P7) - the words of the experiments place (Home card, list, crop and plot pick, experiment page,
// observation and finish decks, work-log review). The shared words (readiness, tags, outcomes, evidence, nextNeed) are `fisWords.ts`. Marathi is the
// plan's and the prototype's (v3-app.js), verbatim. Marathi mode is Marathi only, English mode is English only. No emoji, no "AI" wording.
import { toDevanagariDigits } from '../../../shared/utils/marathiDigits';

export interface PageWords {
    num: (n: number) => string;
    /** A local calendar day (YYYY-MM-DD) as "7 Dec" / "७ डिसें". */
    date: (ymd: string) => string;
    card: {
        title: string; sub: string; dueToday: string; running: (n: number) => string; fresh: string;
        /** The Home section (founder, 7 Dec 2026): the heading apart from daily work, the motivating line, three steps, the open button. */
        beyond: string; lineLead: string; lineMain: string; steps: [string, string, string]; see: string;
    };
    list: {
        title: string;
        no: (n: number) => string;
        status: { running: string; done: string; stopped: string; idea: string };
        nextDue: (day: number, date: string) => string;
        dueToday: string;
        open: string;
        /** Opens the review card of a draft that waits for his yes. */
        review: string;
        newOne: string;
        mayNotStart: string;
        /** spec: r18-build-plan-2026-12-31 (F1) - a seat that is not the owner's: the experiment's band, the purple button, the one line. */
        byOwner: string;
        observe: string;
        seatMayRecord: string;
        seatMayNotRecord: string;
        pending: string;
    };
    place: { title: string; leadCrop: string; leadPlot: string; choose: string; onePlot: string };
    page: {
        day: (n: number) => string;
        observeNow: string;
        observeAny: string;
        today: string;
        missedNotice: (items: ReadonlyArray<{ day: number; what: string }>) => string;
        journey: string;
        missedRow: string;
        byYou: string;
        byName: (name: string) => string;
        byOther: string;
        sathiPending: string;
        readiness: (stage: string) => string;
        nextStep: (need: string) => string;
        plan: string;
        objectives: string;
        fromStart: string;
        science: string;
        watch: string;
        scienceNote: string;
        finish: string;
        privacy: string;
    };
    /** Something he answered by voice that is not written down yet (register S2). */
    kept: {
        voice: string;
        sayAgain: string;
        title: string;
        answers: string;
        openQuestions: string;
        closeChoose: string;
        closeWaits: string;
        closeSaved: string;
        objectiveChoose: string;
        objectiveWaits: string;
        objectiveSaved: string;
    };
    review: { title: string; sathiCheck: string; keep: string; notThis: string; pendingReview: string; pickOutcome: string };
    obs: {
        title: string;
        whatSeen: string;
        sayLike: string;
        speak: string;
        speakSub: string;
        photoOnly: string;
        yourWords: string;
        thinkSteps: readonly [string, string];
        followTitle: string;
        followSpeak: string;
        yourAnswer: string;
        willRecord: string;
        seen: string;
        pickOutcome: string;
        addPhoto: string;
        photoAdded: string;
        save: string;
        saved: string;
        savedWhy: string;
        next: (day: number, what: string) => string;
        back: string;
        /** R14 B11: his spoken words could not be heard (his voice is kept); "परत सांगा" is `kept.sayAgain`. */
        notHeard: string;
        write: string;
    };
    finish: {
        title: string;
        kindQ: string;
        done: string;
        doneSub: string;
        stopped: string;
        stoppedSub: string;
        conclusion: string;
        doneQ: string;
        stopQ: string;
        sayDone: string;
        sayStop: string;
        speak: string;
        yourWords: string;
        willRecord: string;
        pickOutcome: string;
        notProven: string;
        save: string;
        savedDone: string;
        savedStopped: string;
        savedWhy: string;
        back: string;
    };
    objective: {
        open: string;
        title: string;
        question: string;
        sayLike: string;
        speak: string;
        yourWords: string;
        same: string;
        fresh: string;
        sameNote: (day: number) => string;
        newNote: string;
        save: string;
        saved: string;
        savedWhy: (day: number) => string;
        back: string;
    };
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
        beyond: 'रोजच्या कामाच्या पुढे', // PROPOSED (Marathi)
        lineLead: 'नियोजनबद्ध शेतकरी तर व्हाच —', // FOUNDER (7 Dec 2026), smoothed
        lineMain: 'प्रयोगसिद्ध शेतकरीही व्हा.', // FOUNDER (7 Dec 2026), smoothed
        steps: ['कल्पना सांगा', 'निरीक्षण नोंदवा', 'निकाल बघा'], // PROPOSED (Marathi)
        see: 'प्रयोग बघा', // PROPOSED (Marathi)
    },
    list: {
        title: 'माझे प्रयोग',
        no: n => `प्रयोग ${mrNum(n).padStart(2, '०')}`,
        status: { running: 'सुरू आहे', done: 'पूर्ण झाला', stopped: 'थांबवला', idea: 'कल्पना नोंदली' },
        nextDue: (day, date) => `पुढचं निरीक्षण: दिवस ${mrNum(day)} · ${date}`,
        dueToday: 'आज निरीक्षण',
        open: 'उघडा',
        review: 'तपासा आणि सुरू करा', // PROPOSED (Marathi)
        newOne: '+ नवीन प्रयोग',
        mayNotStart: 'मालकांनी "प्रयोग" चालू केल्यावर तुम्ही नवीन प्रयोग सुरू करू शकता',
        byOwner: 'मालकाने सुरू केलेला प्रयोग', // APPROVED (sketch "R18 Fix Sketches" part 2)
        observe: 'निरीक्षण नोंदवा', // APPROVED
        seatMayRecord: 'नवीन प्रयोग मालक सुरू करतात. तुम्ही चालू प्रयोगावर निरीक्षण नोंदवू शकता.', // APPROVED
        seatMayNotRecord: 'निरीक्षण नोंदवण्याची परवानगी मालकाने दिलेली नाही.', // APPROVED
        pending: 'पाठवायचं बाकी',
    },
    place: {
        title: 'शेतीतील प्रयोग',
        leadCrop: 'कोणत्या पिकात प्रयोग?',
        leadPlot: 'कोणता प्लॉट?',
        choose: 'हा प्लॉट निवडा',
        onePlot: 'एकाच प्लॉटवर एक प्रयोग',
    },
    page: {
        day: n => `दिवस ${mrNum(n)}`,
        observeNow: 'आजचं निरीक्षण सांगा',
        observeAny: 'कधीही सांगता येतं',
        today: 'आज',
        missedNotice: items => `${items.map(t => `दिवस ${mrNum(t.day)}: “${t.what}” राहिलं`).join(' · ')}. ते “राहिलं” म्हणूनच दिसेल; साथी भरून काढत नाही.`,
        journey: 'प्रयोगाचा प्रवास',
        missedRow: 'राहिलं · नोंद नाही',
        byYou: 'तुम्ही नोंदवलं',
        byName: name => `${name} यांनी नोंदवलं`,
        byOther: 'शेतातील दुसऱ्या व्यक्तीने नोंदवलं', // PROPOSED (Marathi)
        sathiPending: 'साथी नंतर समजून घेईल',
        readiness: stage => `स्थिती · ${stage}`,
        nextStep: need => `पुढच्या पायरीसाठी: ${need} ही पद्धतीची स्थिती आहे, “सिद्ध झालं” असा अर्थ नाही.`,
        plan: 'निरीक्षण आणि पुरावा योजना',
        objectives: 'उद्दिष्टं आणि निकष',
        fromStart: 'सुरुवातीपासून',
        science: 'या प्रयोगामागचं विज्ञान · प्राथमिक',
        watch: 'पुढे काय पाहावं:',
        scienceNote: 'कोणत्याही संशोधनपत्रातून तपासलेलं नाही. साथी प्रमाण, कृती किंवा फवारणी सुचवत नाही.',
        finish: 'प्रयोग पूर्ण करा / थांबवा',
        privacy: 'फक्त तुमच्या शेतातल्या परवानगी असलेल्या लोकांना दिसतो. तुमच्या होकाराशिवाय बाहेर कोणालाही नाही.',
    },
    // PROPOSED (Marathi), every line (the first is the creation deck's own; 'परत सांगा' is the prototype's)
    kept: {
        voice: 'तुमचा आवाज या फोनवर जपून ठेवला आहे.',
        sayAgain: 'परत सांगा',
        title: 'आवाज जपून ठेवला',
        answers: 'काही उत्तरांचा आवाज या फोनवर जपून ठेवला आहे. साथी नंतर समजून घेईल.',
        openQuestions: 'प्रश्न उघडा',
        closeChoose: 'निष्कर्षाचा आवाज या फोनवर जपून ठेवला आहे. परिणाम निवडायचा बाकी आहे.',
        closeWaits: 'निष्कर्षाचा आवाज या फोनवर जपून ठेवला आहे. तो लिहून झाल्यावर नोंदवला जाईल.',
        closeSaved: 'साथी नंतर समजून घेईल. तो लिहून झाल्यावर तुमचा निष्कर्ष नोंदवला जाईल.',
        objectiveChoose: 'नवीन उद्दिष्टाचा आवाज या फोनवर जपून ठेवला आहे. कुठे जोडायचं ते निवडायचं बाकी आहे.',
        objectiveWaits: 'नवीन उद्दिष्टाचा आवाज या फोनवर जपून ठेवला आहे. तो लिहून झाल्यावर त्याची नोंद होईल.',
        objectiveSaved: 'साथी नंतर समजून घेईल. तो लिहून झाल्यावर त्याची नोंद होईल.',
    },
    review: {
        title: 'तपासायची नोंद',
        sathiCheck: 'साथीने समजून घेतलं — तपासा',
        keep: 'हो, या प्रयोगाचं आहे',
        notThis: 'हे या प्रयोगाचं नाही',
        pendingReview: 'तपासायचं बाकी',
        pickOutcome: 'परिणाम — तुम्ही निवडा',
    },
    obs: {
        title: 'आजचं निरीक्षण',
        whatSeen: 'आज काय दिसलं?',
        sayLike: 'असं सांगा',
        speak: 'निरीक्षण बोलून सांगा',
        speakSub: 'काय दिसलं, काय नाही, आकडे',
        photoOnly: 'फक्त फोटो',
        yourWords: 'तुमचं बोलणं',
        thinkSteps: ['बोलणं लिहून घेतलं', 'योजनेशी जुळवलं'],
        followTitle: 'छोटा प्रश्न',
        followSpeak: 'आकडा सांगा',
        yourAnswer: 'तुमचं उत्तर',
        willRecord: 'नोंद अशी होईल',
        seen: 'दिसलेलं',
        pickOutcome: 'परिणाम — तुम्ही निवडा',
        addPhoto: 'फोटो जोडा',
        photoAdded: 'फोटो जोडला', // PROPOSED (Marathi)
        save: 'असं नोंदवा',
        saved: 'निरीक्षण नोंदलं',
        savedWhy: 'आधीची निरीक्षणं तशीच आहेत.',
        next: (day, what) => `पुढचं: दिवस ${mrNum(day)} — ${what}`,
        back: 'प्रयोगावर परत',
        notHeard: 'शब्द ऐकू आले नाहीत. आवाज जपून ठेवला आहे.', // APPROVED (R14 round 2, card 3)
        write: 'लिहा', // APPROVED (R14 round 2, card 3)
    },
    finish: {
        title: 'प्रयोग पूर्ण करा',
        kindQ: 'प्रयोगाचं काय झालं?',
        done: 'पूर्ण',
        doneSub: 'निकाल मिळाला',
        stopped: 'थांबवला',
        stoppedSub: 'मध्येच',
        conclusion: 'तुमचा निष्कर्ष',
        doneQ: 'या प्रयोगातून काय समजलं?',
        stopQ: 'का थांबवला?',
        sayDone: '‘फरक दिसला पण दहा टक्के नाही; पुढच्या वर्षी परत’',
        sayStop: '‘पावसामुळे ठिबक बंद ठेवावं लागलं’',
        speak: 'बोलून सांगा',
        yourWords: 'तुमचे शब्द',
        willRecord: 'नोंद अशी होईल',
        pickOutcome: 'परिणाम — तुम्ही निवडा',
        notProven: '“हो” म्हटल्याने तुमचं म्हणणं बरोबर लिहिलं गेलं, एवढंच नक्की होतं — विज्ञानाने सिद्ध झालं असा अर्थ नाही.',
        save: 'हो, नोंदवा',
        savedDone: 'प्रयोग पूर्ण',
        savedStopped: 'प्रयोग थांबवला',
        savedWhy: 'तुमचा निष्कर्ष तुमच्या नावाने जतन. पुराव्यासह संपूर्ण प्रवास कधीही पाहता येईल.',
        back: 'प्रयोगावर परत',
    },
    objective: {
        open: 'नवीन उद्दिष्ट सांगा',
        title: 'नवीन उद्दिष्ट',
        question: 'आणखी काय तपासायचं आहे?',
        sayLike: '‘गोडवा पण वाढतो का ते बघायचंय’',
        speak: 'बोलून सांगा',
        yourWords: 'तुमचं बोलणं',
        same: 'याच प्रयोगात',
        fresh: 'वेगळा प्रयोग',
        sameNote: day => `“दिवस ${mrNum(day)} ला जोडलं” असं दिसेल; मूळ अंदाज बदलत नाही.`,
        newNote: 'वेगळ्या प्रयोगासाठी ही नोंद म्हणून ठेवली जाईल; हा प्रयोग बदलत नाही.', // PROPOSED (Marathi)
        save: 'हो, जोडा',
        saved: 'उद्दिष्ट जोडलं',
        savedWhy: day => `दिवस ${mrNum(day)} ची नोंद. आधीचं सगळं तसंच.`,
        back: 'प्रयोगावर परत',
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
        beyond: 'Beyond the daily work',
        lineLead: 'Be a farmer who plans —',
        lineMain: 'and one who has tested it.',
        steps: ['Tell your idea', 'Record what you see', 'See the result'],
        see: 'See experiments',
    },
    list: {
        title: 'My experiments',
        no: n => `Experiment ${String(n).padStart(2, '0')}`,
        status: { running: 'Running', done: 'Finished', stopped: 'Stopped', idea: 'Idea documented' },
        nextDue: (day, date) => `Next observation: day ${day} · ${date}`,
        dueToday: 'Observation today',
        open: 'Open',
        review: 'Check and start', // PROPOSED (English)
        newOne: '+ New experiment',
        mayNotStart: 'Once the owner turns on "Experiments" for you, you can start a new experiment',
        byOwner: 'Experiment started by the owner',
        observe: 'Record an observation',
        seatMayRecord: 'The owner starts new experiments. You can record observations on a running one.',
        seatMayNotRecord: 'The owner has not given you the right to record observations.',
        pending: 'Not sent yet',
    },
    place: {
        title: 'Farm experiments',
        leadCrop: 'Which crop is the experiment in?',
        leadPlot: 'Which plot?',
        choose: 'Choose this plot',
        onePlot: 'One experiment on one plot',
    },
    page: {
        day: n => `Day ${n}`,
        observeNow: "Tell today's observation",
        observeAny: 'You can tell it any time',
        today: 'today',
        missedNotice: items => `${items.map(t => `Day ${t.day}: "${t.what}" missed`).join(' · ')}. It stays shown as missed; Sathi does not fill it in.`,
        journey: 'The experiment so far',
        missedRow: 'Missed · no record',
        byYou: 'Recorded by you',
        byName: name => `Recorded by ${name}`,
        byOther: 'Recorded by another person on the farm',
        sathiPending: 'Sathi will understand it later',
        readiness: stage => `Stage · ${stage}`,
        nextStep: need => `For the next step: ${need} This is the method's stage; it does not mean "proven".`,
        plan: 'Observation and evidence plan',
        objectives: 'Objectives and criteria',
        fromStart: 'From the start',
        science: 'The science behind this experiment · basic',
        watch: 'What to watch next:',
        scienceNote: 'Not checked against any research paper. Sathi does not suggest a dose, a method or a spray.',
        finish: 'Finish / stop the experiment',
        privacy: 'Seen only by the people allowed on your farm. Nobody outside without your yes.',
    },
    kept: {
        voice: 'Your voice is kept on this phone.',
        sayAgain: 'Say it again',
        title: 'Voice kept',
        answers: 'The voice of some answers is kept on this phone. Sathi will understand it later.',
        openQuestions: 'Open the questions',
        closeChoose: 'The voice of your conclusion is kept on this phone. The outcome is still to be chosen.',
        closeWaits: 'The voice of your conclusion is kept on this phone. It will be recorded once it is written down.',
        closeSaved: 'Sathi will understand it later. Your conclusion will be recorded once it is written down.',
        objectiveChoose: 'The voice of the new objective is kept on this phone. Where to add it is still to be chosen.',
        objectiveWaits: 'The voice of the new objective is kept on this phone. It will be recorded once it is written down.',
        objectiveSaved: 'Sathi will understand it later. It will be recorded once it is written down.',
    },
    review: {
        title: 'To check',
        sathiCheck: 'Sathi understood it — check',
        keep: 'Yes, it belongs to this experiment',
        notThis: 'Not this experiment',
        pendingReview: 'Still to check',
        pickOutcome: 'Outcome — you choose',
    },
    obs: {
        title: "Today's observation",
        whatSeen: 'What did you see today?',
        sayLike: 'Say it like this',
        speak: 'Speak the observation',
        speakSub: 'What you saw, what you did not, the numbers',
        photoOnly: 'Photo only',
        yourWords: 'Your words',
        thinkSteps: ['Words written down', 'Matched with the plan'],
        followTitle: 'A short question',
        followSpeak: 'Say the number',
        yourAnswer: 'Your answer',
        willRecord: 'It will be recorded like this',
        seen: 'Seen',
        pickOutcome: 'Outcome — you choose',
        addPhoto: 'Add a photo',
        photoAdded: 'Photo added',
        save: 'Record it like this',
        saved: 'Observation recorded',
        savedWhy: 'Earlier observations stay as they were.',
        next: (day, what) => `Next: day ${day} — ${what}`,
        back: 'Back to the experiment',
        notHeard: 'The words could not be heard. Your voice is kept.', // PROPOSED (English)
        write: 'Write', // PROPOSED (English)
    },
    finish: {
        title: 'Finish the experiment',
        kindQ: 'What happened to the experiment?',
        done: 'Finished',
        doneSub: 'Got a result',
        stopped: 'Stopped',
        stoppedSub: 'Midway',
        conclusion: 'Your conclusion',
        doneQ: 'What did this experiment teach you?',
        stopQ: 'Why did you stop it?',
        sayDone: '"A difference showed, but not ten percent; again next year"',
        sayStop: '"The drip had to stay off because of rain"',
        speak: 'Speak it',
        yourWords: 'Your words',
        willRecord: 'It will be recorded like this',
        pickOutcome: 'Outcome — you choose',
        notProven: 'Saying "yes" only confirms your words were written correctly — it does not mean science proved it.',
        save: 'Yes, record it',
        savedDone: 'Experiment finished',
        savedStopped: 'Experiment stopped',
        savedWhy: 'Your conclusion is saved in your name. The whole journey with its evidence can be seen any time.',
        back: 'Back to the experiment',
    },
    objective: {
        open: 'Tell a new objective',
        title: 'New objective',
        question: 'What else do you want to check?',
        sayLike: '"I want to see if the sweetness goes up too"',
        speak: 'Speak it',
        yourWords: 'Your words',
        same: 'In this experiment',
        fresh: 'A separate experiment',
        sameNote: day => `It will show "added on day ${day}"; the original expectation does not change.`,
        newNote: 'It is kept as a note for a separate experiment; this experiment does not change.',
        save: 'Yes, add it',
        saved: 'Objective added',
        savedWhy: day => `Recorded on day ${day}. Everything before stays as it was.`,
        back: 'Back to the experiment',
    },
};

export const pageWords = (language: string | null | undefined): PageWords => (language === 'en' ? en : mr);
