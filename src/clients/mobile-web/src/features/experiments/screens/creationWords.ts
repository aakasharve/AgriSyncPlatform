// spec: farmer-experiments-fis-2026-11-30 (Task P6) - the words of the creation deck. Marathi is the prototype's (docs/prototypes/fis-v3/v3-app.js
// createCards, planCard, designPic) and the plan's (D-209a match card), verbatim, except the lines marked PROPOSED (Marathi). Marathi mode is
// Marathi only, English mode is English only. No emoji, no "AI" wording: the helper is साथी / श्रम साथी.
import type { Language } from '../../../i18n/language';

export interface CreationWords {
    screenTitle: string;
    ideaKick: string;
    ideaTitle: string;
    ideaWhy: string;
    speak: string;
    ideaMicSub: string;
    yourIdea: string;
    sayAgain: string;
    swipeDown: string;
    think1: readonly [string, string, string];
    think2: readonly [string, string, string];
    understood: string;
    youChange: string;
    youExpect: string;
    known: string;
    startLabel: string;
    startNow: string;
    startStarted: string;
    shortQuestions: string;
    oneSentenceEach: string;
    questionN: (n: number, total: number) => string;
    sayLikeThis: string;
    yourAnswer: string;
    skipped: string;
    filledToo: (question: string) => string;
    answerMicSub: string;
    unknown: string;
    skip: string;
    whyAsk: string;
    change: string;
    voiceNotHeard: string;
    matchTitle: string;
    matchAsk: string;
    matchJoin: string;
    matchNew: string;
    readyKick: string;
    ideaByYou: (started: boolean) => string;
    critKick: string;
    critTitle: (n: number) => string;
    designKick: string;
    designComparative: string;
    designExploratory: string;
    designWhyComparative: string;
    designWhyExploratory: string;
    sathiSuggestions: string;
    picTrial: string;
    picNormal: string;
    picNone: string;
    picAria: string;
    planKick: string;
    planTitle: (n: number) => string;
    planWhy: string;
    day: string;
    later: string;
    checks: (ids: string) => string;
    dayLess: string;
    dayMore: string;
    editDays: string;
    editDone: string;
    addItem: string;
    removeItem: string;
    /** The words of a point the farmer adds to the plan; he moves its day with the day buttons. */
    addedWhat: string;
    addedHow: string;
    voiceKept: string;
    /** On a kept voice question opened with "बदला": leave it as it is. */
    keepVoice: string;
    pendingLeave: string;
    reminder: string;
    reminderSub: string;
    goTitle: string;
    goWhy: string;
    goYes: string;
    goEditAbove: string;
    pending: string;
    pendingBack: string;
}

const mr: CreationWords = {
    screenTitle: 'नवीन प्रयोग',
    ideaKick: 'शेतीतील प्रयोग',
    ideaTitle: 'तुमचा प्रयोग सांगा',
    ideaWhy: 'काय करून पाहताय, आणि काय फरक अपेक्षित आहे — एक-दोन वाक्यांत.',
    speak: 'बोलून सांगा',
    ideaMicSub: 'साथी ऐकेल आणि लिहून घेईल',
    yourIdea: 'तुमचा प्रयोग',
    sayAgain: 'परत सांगा',
    swipeDown: 'खाली सरकवा',
    think1: ['बोलणं लिहून घेतलं', 'प्रयोगाचा प्रकार ओळखला', 'फक्त गरजेचे प्रश्न ठरवले'],
    think2: ['उत्तरं जुळवली', 'निकष ठरवले', 'निरीक्षण योजना बनवली'],
    understood: 'साथीला समजलं',
    youChange: 'तुम्ही बदलणार',
    youExpect: 'तुम्हाला अपेक्षित',
    known: 'आधीच माहीत, परत विचारणार नाही',
    startLabel: 'प्रयोग',
    startNow: 'आता करणार',
    startStarted: 'सुरू केलाय',
    shortQuestions: 'छोटे प्रश्न',
    oneSentenceEach: 'एका-एका वाक्यात उत्तर',
    questionN: (n, total) => `प्रश्न ${mrDigits(n)}/${mrDigits(total)}`,
    sayLikeThis: 'असं सांगा',
    yourAnswer: 'तुमचं उत्तर',
    skipped: 'सोडला',
    filledToo: q => `या उत्तरातून “${q}” याचंही उत्तर मिळालं — ते विचारणार नाही.`,
    answerMicSub: 'एका वाक्यात पुरे',
    unknown: 'माहीत नाही',
    skip: 'सोडा',
    whyAsk: 'का विचारतोय?',
    change: 'बदला',
    // PROPOSED (Marathi): the prototype has no "nothing was heard" line
    voiceNotHeard: 'आवाज ऐकू आला नाही. परत बोला किंवा लिहून सांगा.',
    matchTitle: 'हा तुमचा चालू प्रयोग आहे',
    matchAsk: 'हे चालू प्रयोगातच जोडायचे का?',
    matchJoin: 'हो, त्यातच जोडा',
    matchNew: 'नवीन प्रयोग',
    readyKick: 'तुमचा प्रयोग तयार',
    ideaByYou: started => `कल्पना तुमच्या नावाने · ${started ? 'प्रयोग आधीच सुरू — अंदाज सुरुवातीनंतर नोंदवला' : 'अंदाज निकालाआधी नोंदवला'}`,
    critKick: 'निकाल कसा ठरणार',
    critTitle: n => `तुमच्या उत्तरांवरून ${mrDigits(n)} निकष`,
    designKick: 'प्रयोगाची रचना',
    designComparative: 'तुलनात्मक अभ्यास',
    designExploratory: 'शोधक निरीक्षण',
    designWhyComparative: 'प्रयोगाचा भाग आणि नेहमीचा भाग शेजारी-शेजारी. फरक मोजता येईल; तो फक्त याच बदलामुळे आहे, हे मात्र एका जोडीवरून सिद्ध होत नाही.',
    designWhyExploratory: 'तुलनेसाठी वेगळा भाग नाही. बदल दिसेल, पण तो कशामुळे ते सांगता येणार नाही.',
    sathiSuggestions: 'साथीच्या सूचना (हव्या तर)',
    picTrial: 'प्रयोग',
    picNormal: 'नेहमीसारखं',
    picNone: 'तुलना नाही',
    picAria: 'रचना',
    planKick: 'निरीक्षण आणि पुरावा',
    planTitle: n => `${mrDigits(n)} ठरलेले दिवस`,
    planWhy: 'प्रत्येक निरीक्षण कोणता निकष तपासतं, ते सोबत. रोज नोंद नको.',
    day: 'दिवस',
    later: 'नंतर',
    checks: ids => `तपासतं ${ids}`,
    dayLess: '− दिवस',
    dayMore: '+ दिवस',
    editDays: 'दिवस बदला',
    editDone: 'झालं',
    addItem: 'जोडा',
    // PROPOSED (Marathi): the prototype's remove button is an icon only
    removeItem: 'हे निरीक्षण काढा',
    addedWhat: 'आणखी निरीक्षण',
    addedHow: 'फोटो · काय दिसलं ते सांगा',
    // PROPOSED (Marathi): the prototype has no kept-voice line
    voiceKept: 'तुमचा आवाज या फोनवर जपून ठेवला आहे.',
    // PROPOSED (Marathi)
    keepVoice: 'तोच आवाज ठेवा',
    pendingLeave: 'मागे',
    reminder: 'त्या दिवशी फोनवर आठवण',
    reminderSub: 'सूचना दाबली की थेट हे निरीक्षण उघडेल.',
    goTitle: 'हा प्रयोग सुरू करायचा?',
    goWhy: 'उत्तरं, निकष आणि योजना “आवृत्ती १” म्हणून पक्की होतील. पुढचे बदल तारखेसह वेगळे दिसतील.',
    goYes: 'हो, सुरू करा',
    goEditAbove: 'वर जाऊन बदला',
    pending: 'साथी नंतर समजून घेईल',
    pendingBack: 'प्रयोगावर परत',
};

// PROPOSED (English)
const en: CreationWords = {
    screenTitle: 'New experiment',
    ideaKick: 'Farm experiments',
    ideaTitle: 'Tell us your experiment',
    ideaWhy: 'What are you trying, and what difference do you expect — in a sentence or two.',
    speak: 'Speak it',
    ideaMicSub: 'Sathi will listen and write it down',
    yourIdea: 'Your experiment',
    sayAgain: 'Say it again',
    swipeDown: 'Swipe down',
    think1: ['Wrote down what you said', 'Found the kind of experiment', 'Chose only the needed questions'],
    think2: ['Put the answers together', 'Set the criteria', 'Made the observation plan'],
    understood: 'Sathi understood',
    youChange: 'You will change',
    youExpect: 'You expect',
    known: 'Already known, will not ask again',
    startLabel: 'Experiment',
    startNow: 'Will do now',
    startStarted: 'Already started',
    shortQuestions: 'short questions',
    oneSentenceEach: 'one sentence each',
    questionN: (n, total) => `Question ${n}/${total}`,
    sayLikeThis: 'Say it like this',
    yourAnswer: 'Your answer',
    skipped: 'Skipped',
    filledToo: q => `This answer also answered “${q}” — it will not be asked.`,
    answerMicSub: 'One sentence is enough',
    unknown: 'Do not know',
    skip: 'Skip',
    whyAsk: 'Why ask?',
    change: 'Change',
    voiceNotHeard: 'Nothing was heard. Speak again or type it.',
    matchTitle: 'This is your running experiment',
    matchAsk: 'Add this to a running experiment?',
    matchJoin: 'Yes, add it there',
    matchNew: 'New experiment',
    readyKick: 'Your experiment is ready',
    ideaByYou: started => `Idea in your name · ${started ? 'already started — guess recorded after the start' : 'guess recorded before the result'}`,
    critKick: 'How the result is judged',
    critTitle: n => `${n} criteria from your answers`,
    designKick: 'Design of the experiment',
    designComparative: 'Comparative investigation',
    designExploratory: 'Exploratory investigation',
    designWhyComparative: 'The trial part and the usual part side by side. The difference can be measured; one pair does not prove it comes from this change alone.',
    designWhyExploratory: 'No separate part to compare. A change may show, but what caused it cannot be told.',
    sathiSuggestions: 'Sathi’s suggestions (if you want)',
    picTrial: 'Trial',
    picNormal: 'As usual',
    picNone: 'No comparison',
    picAria: 'Design',
    planKick: 'Observation and evidence',
    planTitle: n => `${n} planned days`,
    planWhy: 'Each observation names the criterion it checks. No daily record needed.',
    day: 'Day',
    later: 'Later',
    checks: ids => `Checks ${ids}`,
    dayLess: '− day',
    dayMore: '+ day',
    editDays: 'Change days',
    editDone: 'Done',
    addItem: 'Add',
    removeItem: 'Remove this observation',
    addedWhat: 'One more observation',
    addedHow: 'Photo · say what you saw',
    voiceKept: 'Your voice is kept on this phone.',
    keepVoice: 'Keep that voice',
    pendingLeave: 'Back',
    reminder: 'Reminder on the phone that day',
    reminderSub: 'Tapping it opens this observation directly.',
    goTitle: 'Start this experiment?',
    goWhy: 'Answers, criteria and plan are locked as “version 1”. Later changes show separately with their dates.',
    goYes: 'Yes, start',
    goEditAbove: 'Go up and change',
    pending: 'Sathi will understand it later',
    pendingBack: 'Back to the experiment',
};

const MR_DIGITS = '०१२३४५६७८९';
export function mrDigits(n: number): string {
    return String(n).replace(/\d/g, d => MR_DIGITS[Number(d)]);
}

export function creationWords(language?: Language | null): CreationWords {
    return language === 'en' ? en : mr;
}
