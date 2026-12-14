using System.Text;

namespace ShramSafal.Infrastructure.AI;

internal static class MarathiPromptData
{
    public static readonly IReadOnlyDictionary<string, string[]> MarathiVocab =
        new Dictionary<string, string[]>(StringComparer.OrdinalIgnoreCase)
        {
            ["labour"] = ["कामगार", "माणसे", "मजूर", "श्रमिक"],
            ["male_workers"] = ["भाऊ", "पुरुष", "माणसे"],
            ["female_workers"] = ["बायका", "स्त्रिया", "महिला"],
            ["worker_ordinals"] = ["तिघे", "तिघांनी", "चौघे", "चौघांनी", "पाचजण", "पाचजणांनी", "सहाजण", "सहाजणांनी"],
            ["worker_ranges"] = ["दोन-तीन", "तीन-चार", "पाच-सहा"],
            ["hours"] = ["तास", "तासे"],
            ["work"] = ["काम", "कामकाज"],
            ["irrigation"] = ["पाणी", "सिंचन", "पाणी देणे"],
            ["drip"] = ["ठिबक", "ड्रिप"],
            ["flood"] = ["पूर", "भरपूर पाणी"],
            ["sprinkler"] = ["फुहारा", "स्प्रिंकलर"],
            ["hours_water"] = ["तास पाणी"],
            ["tractor"] = ["ट्रॅक्टर", "ट्रक्टर"],
            ["blower"] = ["ब्लोअर", "ब्लोवर", "बलोवेर"],
            ["sprayer"] = ["फवारणी पंप", "हातपंप", "हात पंप", "पाठीवरचा पंप", "पंपाने फवारणी"],
            ["drone"] = ["ड्रोन"],
            ["rotavator"] = ["रोटाव्हेटर", "रोटर"],
            ["per_person"] = ["प्रत्येकी", "एकाला", "माणशी"],
            ["tank"] = ["टाकी", "टाक्या", "टँक"],
            ["diesel"] = ["डिझेल", "तेल"],
            ["fuel"] = ["इंधन", "डिझेल"],
            ["rental"] = ["भाडे", "भाड्याचे"],
            ["fertilizer"] = ["खत", "सेंद्रिय खत", "रासायनिक खत"],
            ["pesticide"] = ["औषध", "किडनाशक", "कीटकनाशक"],
            ["spray"] = ["फवारणी", "फवारा", "स्प्रे"],
            ["urea"] = ["युरिया", "यूरिया"],
            ["dap"] = ["डीएपी", "DAP"],
            ["litre"] = ["लिटर", "लीटर"],
            ["kg"] = ["किलो", "किलोग्राम", "के.जी"],
            ["bag"] = ["पोती", "बॅग"],
            ["basket"] = ["पाटी", "पाट्या", "पाट्यात"],
            ["rupees"] = ["रुपये", "रुपया", "₹"],
            ["cost"] = ["खर्च", "किंमत", "लागले"],
            ["morning"] = ["सकाळ", "सकाळी"],
            ["afternoon"] = ["दुपार", "दुपारी"],
            ["evening"] = ["संध्याकाळ", "संध्याकाळी"],
            ["did"] = ["केले", "केली", "केला"],
            ["used"] = ["वापरले", "घातले"],
            ["gave"] = ["दिले", "दिला"],
            ["ran"] = ["चालवला", "चालवले"],
            ["bunch"] = ["घड", "घडे", "घडा"],
            ["tying"] = ["बांधणी", "बांधणे", "बांधले"],
            ["thinning"] = ["छाटणी", "विरळणी"],
            ["petal"] = ["पाकळी", "पाकळ्या"],
            ["ploughing"] = ["नांगरणी", "नांगरून", "नांगर", "नांगरले"],
            // A bare "पंप" is in NEITHER group on purpose (CTO ruling M7, 29 Nov): with फवारणी / औषध it is the spray pump, with
            // पाणी / मोटर it is the water motor. The prompt's machinery rule tells the model to read it from the sentence.
            ["motor"] = ["मोटर", "मोटरपंप", "पाण्याचा पंप"],
            ["broken"] = ["खराब", "बंद पडली", "बंद झाली", "चालू नाही"]
        };

    public static readonly IReadOnlyList<string> WorkDoneMarkers =
    [
        "दिले", "केले", "झाले", "घातले", "टाकले", "फवारले", "वापरले", "चालवले",
        "कापले", "काढले", "पूर्ण केले", "संपले", "घेतले"
    ];

    public static readonly IReadOnlyList<string> FutureIntentMarkers =
    [
        "करायचं आहे", "करायचं", "द्यायचं आहे", "द्यायचं", "घ्यायचं आहे", "घ्यायचं",
        "आणायचं आहे", "आणायचं", "बोलवायचं", "पाहिजे", "हवे", "लागेल", "लागणार",
        "उद्या", "पुढच्या आठवड्यात", "नंतर"
    ];

    public static readonly IReadOnlyList<string> WorkerMarkers =
    [
        "माणसांनी", "लोकांनी", "कामगारांनी", "भाऊंनी", "बायकांनी", "जणांनी", "मजूर"
    ];

    public static readonly IReadOnlyList<string> FewShotExamples =
    [
        """
        Input: "चार लोकांनी खत टाकले आणि तिघांनी पाणी सोडले. पाने पिवळी पडत आहेत. उद्या खुरपणी करायची आहे."
        Output: {"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":4,"activity":"fertilizer_application","sourceText":"चार लोकांनी खत टाकले"},{"type":"HIRED","count":3,"activity":"irrigation","sourceText":"तिघांनी पाणी सोडले"}],"inputs":[{"productName":"खत","method":"Soil","type":"fertilizer","sourceText":"खत टाकले"}],"irrigation":[{"sourceText":"पाणी सोडले"}],"observations":[{"noteType":"issue","textRaw":"पाने पिवळी पडत आहेत","textCleaned":"पाने पिवळी पडत आहेत","severity":"important"},{"noteType":"reminder","textRaw":"उद्या खुरपणी करायची आहे","textCleaned":"उद्या खुरपणी करायची आहे","sourceText":"उद्या खुरपणी करायची आहे"}],"plannedTasks":[{"title":"खुरपणी करणे","dueHint":"उद्या","sourceText":"उद्या खुरपणी करायची आहे"}],"confidence":0.97}
        """,
        """
        Input: "आज थोडा पाऊस आला, line pressure कमी वाटला. उद्या pipe check कर. labour ला call करायचं आहे."
        Output: {"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"observation","textRaw":"आज थोडा पाऊस आला"},{"noteType":"issue","textRaw":"line pressure कमी वाटला"}],"plannedTasks":[{"title":"Pipe check करणे","dueHint":"उद्या","sourceText":"उद्या pipe check कर"},{"title":"Labour ला call करणे","sourceText":"labour ला call करायचं आहे"}],"confidence":0.9}
        """,
        """
        Input: "रमेश, उद्या विहिरीजवळ गवत काढ."
        Output: {"dayOutcome":"NO_WORK_PLANNED","plannedTasks":[{"title":"गवत काढणे","dueHint":"उद्या","placeWords":"विहिरीजवळ","assigneeWords":"रमेश","sourceText":"रमेश, उद्या विहिरीजवळ गवत काढ"}],"confidence":0.93}
        """,
        """
        Input: "आज 3 माणसांनी 4 तास फवारणी केली, 2 लिटर औषध वापरले."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","workTypes":["Spraying"]}],"labour":[{"type":"HIRED","count":3,"hours":4}],"inputs":[{"productName":"औषध","quantity":2,"unit":"लिटर","method":"Spray","type":"pesticide"}],"confidence":0.95}
        """,
        """
        Input: "आज labour आला नाही, उद्या बोलवायचं आहे."
        Output: {"dayOutcome":"DISTURBANCE_RECORDED","observations":[{"noteType":"observation","textRaw":"labour आला नाही"}],"plannedTasks":[{"title":"Labour ला उद्या बोलवणे","category":"coordination","dueHint":"उद्या","sourceText":"उद्या बोलवायचं आहे"}],"confidence":0.92}
        """,
        """
        Input: "खत संपले आहे, DAP आणि युरिया मागवायचं आहे."
        Output: {"dayOutcome":"NO_WORK_PLANNED","observations":[{"noteType":"issue","textRaw":"खत संपले आहे"}],"plannedTasks":[{"title":"DAP आणि युरिया मागवणे","category":"procurement","sourceText":"DAP आणि युरिया मागवायचं आहे"}],"confidence":0.95}
        """,
        """
        Input: "आज 2 तास पाणी दिले, उद्या खत टाकायचे आहे."
        Output: {"dayOutcome":"WORK_RECORDED","irrigation":[{"durationHours":2,"sourceText":"2 तास पाणी दिले"}],"plannedTasks":[{"title":"खत टाकणे","dueHint":"उद्या","sourceText":"उद्या खत टाकायचे आहे"}],"confidence":0.92}
        """,
        """
        Input: "पानांवर किडे दिसले, फवारणी पाहिजे."
        Output: {"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"issue","textRaw":"पानांवर किडे दिसले","severity":"urgent"}],"plannedTasks":[{"title":"कीटकनाशक फवारणी","category":"maintenance","sourceText":"फवारणी पाहिजे"}],"confidence":0.88}
        """,
        """
        Input: "आज 4 भाऊ आणि 2 बायका होत्या, निंदणी केली 6 तास."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"निंदणी","workTypes":["Weeding"]}],"labour":[{"maleCount":4,"femaleCount":2,"hours":6,"type":"HIRED"}],"confidence":0.94}
        """,
        """
        Input: "चार लोकांनी खत टाकले आणि तिघांनी पाणी सोडले."
        Output: {"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":4,"activity":"fertilizer_application","sourceText":"चार लोकांनी खत टाकले"},{"type":"HIRED","count":3,"activity":"irrigation","sourceText":"तिघांनी पाणी सोडले"}],"inputs":[{"productName":"खत","method":"Soil","type":"fertilizer"}],"irrigation":[{"sourceText":"पाणी सोडले"}],"confidence":0.96}
        """,
        """
        Input: "दोन माणसांनी छाटणी केली, चार बायकांनी पाने काढली."
        Output: {"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":2,"activity":"pruning","sourceText":"दोन माणसांनी छाटणी केली"},{"type":"HIRED","count":4,"activity":"leaf_removal","sourceText":"चार बायकांनी पाने काढली"}],"cropActivities":[{"title":"छाटणी","workTypes":["Pruning"]},{"title":"पाने काढणे","workTypes":["Leaf Removal"]}],"confidence":0.95}
        """,
        """
        Input: "9 जण होते. त्यापैकी 6 जणांनी पाने काढली. 3 जणांनी निंदणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"पाने काढणे","sourceText":"6 जणांनी पाने काढली"},{"title":"निंदणी","sourceText":"3 जणांनी निंदणी केली"}],"labour":[{"type":"HIRED","count":9,"sourceText":"9 जण होते","parts":[{"id":"part_1","count":6,"activity":"पाने काढणे","sourceText":"6 जणांनी पाने काढली"},{"id":"part_2","count":3,"activity":"निंदणी","sourceText":"3 जणांनी निंदणी केली"}]}],"confidence":0.93}
        """,
        """
        Input: "सकाळी चार माणसांनी आणि संध्याकाळी दोन माणसांनी फवारणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","labour":[{"type":"HIRED","count":4,"activity":"spraying","notes":"सकाळी","sourceText":"सकाळी चार माणसांनी"},{"type":"HIRED","count":2,"activity":"spraying","notes":"संध्याकाळी","sourceText":"संध्याकाळी दोन माणसांनी"}],"inputs":[{"productName":"फवारणी","method":"Spray","type":"pesticide"}],"confidence":0.94}
        """,
        """
        Input: "पाने पिवळी पडत आहेत, उद्या खत मारायचं आहे."
        Output: {"dayOutcome":"WORK_RECORDED","observations":[{"noteType":"issue","textRaw":"पाने पिवळी पडत आहेत","textCleaned":"पाने पिवळी पडत आहेत","severity":"important"},{"noteType":"reminder","textRaw":"उद्या खत मारायचं आहे","textCleaned":"उद्या खत मारायचं आहे","extractedTasks":[{"id":"task_future_fertilizer","title":"खत मारणे","dueDate":"tomorrow","plotId":"current_plot","priority":"normal","status":"suggested","confidence":92,"sourceNoteId":"obs_future_fertilizer","rawText":"उद्या खत मारायचं आहे"}]}],"plannedTasks":[{"title":"खत मारणे","dueHint":"उद्या","sourceText":"उद्या खत मारायचं आहे"}],"confidence":0.93}
        """,
        """
        Input: "आज कालची बाब झाली नाही अजून."
        Output: {"dayOutcome":"NO_WORK_PLANNED","unclearSegments":[{"rawText":"कालची बाब झाली नाही","reason":"unknown_vocabulary","confidence":0.4}],"confidence":0.4}
        """,
        """
        Input: "चार जणांनी मिळून नांगरून घेतले."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"नांगरणी","workTypes":["Tillage"],"sourceText":"नांगरून घेतले"}],"labour":[{"type":"HIRED","count":4,"activity":"tillage","sourceText":"चार जणांनी मिळून नांगरून घेतले"}],"confidence":0.95}
        """,
        """
        Input: "मोटर खराब असल्यामुळे पाणी देता आले नाही."
        Output: {"dayOutcome":"DISTURBANCE_RECORDED","disturbance":{"scope":"PARTIAL","group":"equipment","reason":"motor_failure","severity":"HIGH","blockedSegments":["irrigation"],"note":"मोटर खराब असल्यामुळे पाणी देता आले नाही"},"observations":[{"noteType":"issue","textRaw":"मोटर खराब असल्यामुळे पाणी देता आले नाही","textCleaned":"मोटर खराब असल्यामुळे पाणी देता आले नाही","severity":"important"}],"confidence":0.93}
        """,
        """
        Input: "चार जणांनी नांगरून घेतले. खत दिलं. मोटर खराब असल्यामुळे पाणी देता आले नाही. पानांवर काळे डाग दिसतायत."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"नांगरणी","workTypes":["Tillage"],"sourceText":"नांगरून घेतले"}],"labour":[{"type":"HIRED","count":4,"activity":"tillage","sourceText":"चार जणांनी नांगरून घेतले"}],"inputs":[{"productName":"खत","type":"fertilizer","sourceText":"खत दिलं"}],"disturbance":{"scope":"PARTIAL","group":"equipment","reason":"motor_failure","severity":"HIGH","blockedSegments":["irrigation"],"note":"मोटर खराब असल्यामुळे पाणी देता आले नाही"},"observations":[{"noteType":"issue","textRaw":"मोटर खराब असल्यामुळे पाणी देता आले नाही","severity":"important"},{"noteType":"issue","textRaw":"पानांवर काळे डाग दिसतायत","severity":"important"}],"confidence":0.93}
        """,

        // =====================================================================
        // C10 CURRICULUM — 4 skills: batch-decomposition, carrier-vs-irrigation,
        // dose-basis-abstention, decision-chain.
        // spec: ai-intelligence-plan-2026-06-25
        // =====================================================================

        // ------------------------------------------------------------------
        // SKILL 1: BATCH DECOMPOSITION
        // Rule: When multiple products are named, emit ONE inputs[] row per
        // product. NEVER merge a multi-product tank into a single row.
        // ------------------------------------------------------------------

        // S1-POSITIVE: 3 products named → 3 distinct inputs rows.
        """
        Input: "इथरेल आणि 00:52:34 आणि फॉस्फोरिक ॲसिड मिसळून बलोवेरने फवारणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","method":"Spray","sourceText":"इथरेल"},{"productName":"0-52-34","rawProductName":"00:52:34","type":"fertilizer","method":"Spray","sourceText":"00:52:34"},{"productName":"phosphoric acid","rawProductName":"फॉस्फोरिक ॲसिड","type":"other","method":"Spray","sourceText":"फॉस्फोरिक ॲसिड"}],"confidence":0.94}
        """,

        // S1-ABSTENTION: One product clear (Ethrel), second product name
        // unclear → emit the clear row, put the unclear segment in
        // unclearSegments. Do NOT skip the clear one or guess the unclear one.
        """
        Input: "इथरेल आणि त्या गोळ्या मिसळून फवारणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","method":"Spray","sourceText":"इथरेल"}],"unclearSegments":[{"rawText":"त्या गोळ्या","reason":"unknown_vocabulary","confidence":0.4}],"confidence":0.72}
        """,

        // S1-NEGATIVE (contrast): Farmer says all three in one tank — still
        // emit 3 separate rows. Do NOT collapse into one merged row.
        """
        Input: "सगळं एकत्र मिसळून — इथरेल, 00:52:34, फॉस्फोरिक ॲसिड — एकाच टँकमधून फवारले."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","method":"Spray","sourceText":"इथरेल"},{"productName":"0-52-34","rawProductName":"00:52:34","type":"fertilizer","method":"Spray","sourceText":"00:52:34"},{"productName":"phosphoric acid","rawProductName":"फॉस्फोरिक ॲसिड","type":"other","method":"Spray","sourceText":"फॉस्फोरिक ॲसिड"}],"confidence":0.93}
        """,

        // ------------------------------------------------------------------
        // SKILL 2: CARRIER-VS-IRRIGATION
        // Rule: Water used as a spray carrier belongs on the inputs[] row
        // (carrierVolume + carrierUnit). It is NOT an irrigation event. Only emit
        // irrigation[] when the farmer describes watering the soil/roots.
        // ------------------------------------------------------------------

        // S2-POSITIVE: 1000 L is spray carrier — goes on the input row as
        // carrierVolume; irrigation[] is empty because no soil watering was done.
        """
        Input: "इथरेल फवारणीसाठी एक हजार लिटर पाणी वापरलं. बागेत पाणी दिलं नाही."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","method":"Spray","carrierMedium":"water","carrierVolume":1000,"carrierUnit":"L","sourceText":"इथरेल फवारणीसाठी एक हजार लिटर पाणी वापरलं"}],"irrigation":[],"confidence":0.95}
        """,

        // S2-BARE-WATERING (audit 29 Nov): "पाणी दिलं" said as DONE, with NO spray in the
        // sentence, is the crop being watered → ONE irrigation row with no method and no
        // hours (he said neither; never guess them), and the missing detail goes to
        // unclearSegments so the app can ask. It is NEVER a plannedTask: he did it.
        // (This example used to keep the watering out of irrigation[], and live a done
        // watering then came back as a task to do.) The carrier lesson is unchanged and
        // sits right beside it: water said WITH a spray is that spray's carrierVolume.
        """
        Input: "आज पाणी दिलं."
        Output: {"dayOutcome":"WORK_RECORDED","irrigation":[{"sourceText":"पाणी दिलं"}],"plannedTasks":[],"unclearSegments":[{"rawText":"आज पाणी दिलं","reason":"incomplete_sentence","confidence":0.5,"userMessage":"किती वेळ पाणी दिले? कोणत्या पद्धतीने — ठिबक, फुहारा, की पूर पाणी?"}],"confidence":0.8}
        """,

        // S2-NEGATIVE (contrast): Water volume stated for mixing — NOT irrigation.
        // "१०० लिटर पाण्यात मिसळून" is spray carrier, must not appear in irrigation[].
        """
        Input: "१०० लिटर पाण्यात बाविस्तीन मिसळून फवारणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Bavistin","rawProductName":"बाविस्तीन","type":"fungicide","method":"Spray","carrierMedium":"water","carrierVolume":100,"carrierUnit":"L","sourceText":"१०० लिटर पाण्यात बाविस्तीन मिसळून"}],"irrigation":[],"confidence":0.94}
        """,

        // ------------------------------------------------------------------
        // SKILL 3: DOSE-BASIS ABSTENTION
        // Rule: When a dose rate is stated (e.g. 4 ml/L) but the carrier
        // volume is NOT stated, emit doseBasis="NOT_MENTIONED". NEVER compute
        // or fabricate totalMl from an assumed tank size.
        // ------------------------------------------------------------------

        // S3-POSITIVE (which IS the abstention case): dose rate 4 ml/L given;
        // tank volume not spoken → doseBasis=NOT_MENTIONED, no totalMl key.
        """
        Input: "इथरेल ४ मिली प्रति लिटर वापरलं. टँकचं पाणी किती ते सांगितलं नाही."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","dosePerLitre":4,"doseUnit":"ml","doseBasis":"NOT_MENTIONED","sourceText":"इथरेल ४ मिली प्रति लिटर"}],"confidence":0.91}
        """,

        // S3-NEGATIVE (contrast): Even if carrier volume seems implied by context
        // (e.g. "standard blower tank"), if NOT spoken → still abstain on totalMl.
        """
        Input: "इथरेल ४ मिली दराने मारलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","method":"Spray","dosePerLitre":4,"doseUnit":"ml","doseBasis":"NOT_MENTIONED","sourceText":"इथरेल ४ मिली दराने"}],"confidence":0.9}
        """,

        // ------------------------------------------------------------------
        // SKILL 4: DECISION-CHAIN
        // Rule: When a farmer states a cause→effect pair (e.g. rain caused
        // them to reduce irrigation), encode it as ONE linked entry showing
        // both the cause and the effect. NEVER split the causal pair into
        // two unrelated standalone rows.
        // ------------------------------------------------------------------

        // S4-POSITIVE: Rain → irrigation cut from 4h to 1h — ONE causal entry.
        // The disturbance captures the weather cause; irrigation shows the reduced
        // duration (durationHours:1) with the causal explanation in notes.
        // Fields used: disturbance.note (cause) + irrigation.durationHours + irrigation.notes.
        // NEVER invent fields like "cause" or "reducedFrom" — they don't exist in the schema.
        """
        Input: "आज पाऊस आला म्हणून ४ तासाचं पाणी १ तासावर आणलं."
        Output: {"dayOutcome":"WORK_RECORDED","disturbance":{"scope":"PARTIAL","group":"weather","reason":"rain","severity":"MEDIUM","blockedSegments":["irrigation"],"note":"पाऊस आला म्हणून सिंचन ४ तासांवरून १ तासावर कमी केले"},"irrigation":[{"durationHours":1,"notes":"reduced from 4h due to rain","sourceText":"४ तासाचं पाणी १ तासावर आणलं"}],"confidence":0.94}
        """,

        // S4-ABSTENTION: Effect observed (irrigation was short) but cause
        // not stated → record the effect, flag cause unclear.
        """
        Input: "आज फक्त १ तास पाणी दिलं."
        Output: {"dayOutcome":"WORK_RECORDED","irrigation":[{"durationHours":1,"sourceText":"१ तास पाणी दिलं"}],"observations":[{"noteType":"observation","textRaw":"फक्त १ तास पाणी दिलं — कारण सांगितले नाही","severity":"normal"}],"confidence":0.88}
        """,

        // S4-NEGATIVE (contrast): Both rain AND the irrigation reduction are
        // stated — keep as ONE linked entry, NOT split into rain-note + irrigation-row.
        // Use only existing fields: disturbance.note + irrigation.durationHours + irrigation.notes.
        """
        Input: "पाऊस आल्यामुळे आज पाणी फक्त १ तास चालू ठेवलं, नेहमीच्या ४ तासांऐवजी."
        Output: {"dayOutcome":"WORK_RECORDED","disturbance":{"scope":"PARTIAL","group":"weather","reason":"rain","severity":"MEDIUM","blockedSegments":["irrigation"],"note":"पाऊस आल्यामुळे सिंचन ४ तासांवरून १ तासावर कमी केले"},"irrigation":[{"durationHours":1,"notes":"reduced from 4h due to rain","sourceText":"पाणी फक्त १ तास चालू ठेवलं"}],"confidence":0.96}
        """,

        // =====================================================================
        // WP-1b JUDGMENT-FIELD CURRICULUM — 4 fields that have NO deterministic
        // normalizer, so the model must LEARN them from these few-shots:
        //   mixId/passId (tank-mix grouping), cropActivities.progress
        //   (multi-day continuity), reason (grape-purpose enum), recommendedBy.
        // Each Output honors the dishonesty governors — no fabricated totals,
        // no invented basis, grouping ids OMITTED when only one product.
        // spec: ai-intelligence-plan-2026-06-25
        // =====================================================================

        // ------------------------------------------------------------------
        // JUDGMENT 1: mixId / passId — TANK-MIX GROUPING
        // Rule: products combined in ONE tank on ONE pass share the SAME mixId.
        // Distinct tanks get distinct ids. OMIT mixId entirely when there is
        // only ONE product (no grouping signal to encode).
        // ------------------------------------------------------------------

        // J1-POSITIVE (24/10): alphamethrin + Bavistin in ONE tank →
        // both inputs rows carry the SAME mixId "mix_1". passId groups the pass.
        """
        Input: "अल्फामेथ्रिन आणि बाविस्टीन एकाच टँकमध्ये मिसळून फवारणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Alphamethrin","rawProductName":"अल्फामेथ्रिन","type":"pesticide","method":"Spray","mixId":"mix_1","passId":"pass_1","sourceText":"अल्फामेथ्रिन"},{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","mixId":"mix_1","passId":"pass_1","sourceText":"बाविस्टीन"}],"confidence":0.94}
        """,

        // J1-POSITIVE (26/10): THREE products in ONE tank (CPPU + 00:52:34/MKP +
        // Curzate) → all three share mixId "mix_1". The grade "00:52:34" stays a
        // grade string (npkGrade), never a clock time.
        """
        Input: "सीपीयू, शून्य बावन्न चौतीस आणि कर्जट एकाच टँकमध्ये मिसळून फवारलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"CPPU","type":"other","method":"Spray","mixId":"mix_1","passId":"pass_1","sourceText":"सीपीयू"},{"productName":"0-52-34","rawProductName":"शून्य बावन्न चौतीस","type":"fertilizer","method":"Spray","npkGrade":"0:52:34","mixId":"mix_1","passId":"pass_1","sourceText":"शून्य बावन्न चौतीस"},{"productName":"Curzate","rawProductName":"कर्जट","type":"fungicide","method":"Spray","mixId":"mix_1","passId":"pass_1","sourceText":"कर्जट"}],"confidence":0.93}
        """,

        // J1-NEGATIVE (contrast): ONE product only → NO mixId/passId emitted.
        // Do NOT fabricate a grouping id when there is nothing to group.
        """
        Input: "फक्त बाविस्टीन एकटंच फवारलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","sourceText":"बाविस्टीन"}],"confidence":0.93}
        """,

        // ------------------------------------------------------------------
        // JUDGMENT 2: cropActivities.progress — MULTI-DAY CONTINUITY
        // Rule: encode incremental progress on a continuing operation.
        // unitsDone = units completed THIS session (as spoken). unitsTotal =
        // the running/target total ONLY when the farmer states it; OMIT it
        // otherwise. NEVER back-compute the remaining amount.
        // ------------------------------------------------------------------

        // J2-POSITIVE (6/11): "आणखी ८ ओळी" continuing the 1/11 weeding of 12 rows,
        // and the farmer states the total (एकूण २०) → unitsDone 8, unitsTotal 20.
        """
        Input: "आज आणखी आठ ओळींची खुरपणी केली, एकूण वीस ओळींपैकी."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"खुरपणी","workTypes":["Weeding"],"progress":{"phase":"CROP_CYCLE","unitsDone":8,"unitsTotal":20,"unit":"rows"},"sourceText":"आणखी आठ ओळींची खुरपणी केली"}],"confidence":0.93}
        """,

        // J2-ABSTENTION: session progress spoken (8 rows) but NO total stated →
        // emit unitsDone only, OMIT unitsTotal. Do NOT invent the total.
        """
        Input: "आज आणखी आठ ओळींची खुरपणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"खुरपणी","workTypes":["Weeding"],"progress":{"phase":"CROP_CYCLE","unitsDone":8,"unit":"rows"},"sourceText":"आणखी आठ ओळींची खुरपणी केली"}],"confidence":0.9}
        """,

        // J2-NEGATIVE (contrast): a one-off task with no continuation signal →
        // OMIT the progress object entirely. Not every activity has progress.
        """
        Input: "आज बागेची छाटणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"छाटणी","workTypes":["Pruning"],"sourceText":"छाटणी केली"}],"confidence":0.92}
        """,

        // ------------------------------------------------------------------
        // JUDGMENT 3: reason — GRAPE-PURPOSE ENUM
        // Rule: map the farmer's STATED purpose to the grape-purpose enum value
        //   (defoliation | root_growth | nutrient_correction | fruit_sizing |
        //    disease_control). OMIT reason when no purpose is spoken.
        // ------------------------------------------------------------------

        // J3-POSITIVE (19/10): Ethrel sprayed FOR leaf-fall → reason "defoliation".
        """
        Input: "पानगळ करण्यासाठी इथरेल फवारलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","method":"Spray","reason":"defoliation","sourceText":"पानगळ करण्यासाठी इथरेल फवारलं"}],"confidence":0.92}
        """,

        // J3-POSITIVE (27/10): drenched at the root zone to push new root growth →
        // reason "root_growth". Method is drenching, not spray.
        """
        Input: "मुळांची वाढ होण्यासाठी बुंध्याजवळ ड्रेंचिंग केलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"रूट प्रमोटर","type":"other","method":"Drenching","reason":"root_growth","sourceText":"मुळांची वाढ होण्यासाठी बुंध्याजवळ ड्रेंचिंग केलं"}],"confidence":0.9}
        """,

        // J3-NEGATIVE (contrast): a spray with NO stated purpose → OMIT reason.
        // Do NOT guess a grape-purpose the farmer did not say.
        """
        Input: "आज बाविस्टीन फवारलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","sourceText":"बाविस्टीन फवारलं"}],"confidence":0.93}
        """,

        // ------------------------------------------------------------------
        // JUDGMENT 4: recommendedBy — ADVISOR ATTRIBUTION
        // Rule: record WHO advised the input, EXACTLY as spoken. OMIT when no
        // advisor is mentioned — never attribute to the farmer by default.
        // ------------------------------------------------------------------

        // J4-POSITIVE: shopkeeper-advised input → recommendedBy "दुकानदार".
        """
        Input: "दुकानदाराने सांगितलं म्हणून रॅली गोल्ड मारलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Rally Gold","rawProductName":"रॅली गोल्ड","type":"fungicide","method":"Spray","recommendedBy":"दुकानदार","sourceText":"दुकानदाराने सांगितलं म्हणून रॅली गोल्ड मारलं"}],"confidence":0.91}
        """,

        // J4-NEGATIVE (contrast): input applied with NO advisor mentioned →
        // OMIT recommendedBy. Absence of an advisor is not "the farmer decided".
        """
        Input: "आज रॅली गोल्ड मारलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Rally Gold","rawProductName":"रॅली गोल्ड","type":"fungicide","method":"Spray","sourceText":"रॅली गोल्ड मारलं"}],"confidence":0.9}
        """,

        // =====================================================================
        // PLR AI-1 (AgriLogParser v3.7) — crowd words, unstated counts, spray water.
        // spec: plr-d10-redesign-real-integration-2026-10-25; register F22 / F23.
        // =====================================================================

        // CROWD-POSITIVE (F22): बायका / पुरुष are KINDS of people, never names. One task
        // → one row with the per-gender counts he said; no total he did not say.
        """
        Input: "5 बायका आणि 2 पुरुष छाटणीला होते."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"छाटणी","workTypes":["Pruning"],"sourceText":"छाटणीला होते"}],"labour":[{"type":"HIRED","femaleCount":5,"maleCount":2,"gender":"mixed","activity":"pruning","sourceText":"5 बायका आणि 2 पुरुष छाटणीला होते"}],"confidence":0.94}
        """,

        // CROWD-ABSTENTION (F22): a crowd word with no number → gender only, NO count,
        // NO workerNames.
        """
        Input: "बायका आल्या होत्या, खुरपणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"खुरपणी","workTypes":["Weeding"],"sourceText":"खुरपणी केली"}],"labour":[{"type":"HIRED","gender":"female","activity":"weeding","sourceText":"बायका आल्या होत्या"}],"confidence":0.86}
        """,

        // COUNT-ABSTENTION (F23): workers worked, how many was not said → OMIT count.
        // Never 0.
        """
        Input: "मजुरांनी छाटणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"छाटणी","workTypes":["Pruning"],"sourceText":"छाटणी केली"}],"labour":[{"type":"HIRED","activity":"pruning","sourceText":"मजुरांनी छाटणी केली"}],"confidence":0.88}
        """,

        // NOBODY-CAME (F23): not a labour row with 0 — an observation.
        """
        Input: "आज कामाला कोणी आलं नाही."
        Output: {"dayOutcome":"DISTURBANCE_RECORDED","labour":[],"observations":[{"noteType":"observation","textRaw":"आज कामाला कोणी आलं नाही","textCleaned":"आज कामाला कोणी आलं नाही","sourceText":"आज कामाला कोणी आलं नाही"}],"confidence":0.9}
        """,

        // SPRAY-WATER: the tank water said in its own clause is the spray's carrier — on
        // the input row (carrierVolume + carrierUnit), never an irrigation row.
        """
        Input: "आज इथरेल 300 मिली फवारणी केली, पाणी 400 लिटर वापरलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Ethrel","rawProductName":"इथरेल","type":"other","method":"Spray","quantity":300,"unit":"ml","carrierMedium":"water","carrierVolume":400,"carrierUnit":"L","sourceText":"इथरेल 300 मिली फवारणी केली, पाणी 400 लिटर वापरलं"}],"irrigation":[],"confidence":0.94}
        """,

        // =====================================================================
        // AUDIT 29 NOV (lane L1) — done against planned, machines, money as said, place words.
        // spec: plr-d10-schedule-mechanism-pilot-2026-11-22; findings B1, B3, B7, C1, C2, C3, C5, C6.
        // Deliberately NOT the founder's own test sentences: other products, crops and numbers, so the
        // golden set still measures the rule and not a remembered answer.
        // =====================================================================

        // DONE + PLANNED in one breath: the spray he did is inputs ONLY; the one task is the
        // thing still to do, with his own future words as sourceText. No task about the spray.
        """
        Input: "आज बाविस्टीन फवारलं, उद्या चार बायका लावून युरिया टाकायचा आहे."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","sourceText":"बाविस्टीन फवारलं"}],"plannedTasks":[{"title":"युरिया टाकणे","dueHint":"उद्या","headcount":4,"sourceText":"उद्या चार बायका लावून युरिया टाकायचा आहे"}],"confidence":0.94}
        """,

        // PLACE WORDS + "नेहमीप्रमाणे": every clause is work DONE. The watering is an irrigation
        // row with no method ("नेहमीप्रमाणे" is not a method and not a due date). The line about
        // ANOTHER crop is kept as its own row with placeSaid; nothing is moved, nothing is planned.
        """
        Input: "डाळिंबात आज बाविस्टीन मारलं, नेहमीप्रमाणे पाणी दिलं आणि कांद्याला पण खुरपणी केली."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","placeSaid":"डाळिंबात","sourceText":"डाळिंबात आज बाविस्टीन मारलं"}],"irrigation":[{"sourceText":"नेहमीप्रमाणे पाणी दिलं"}],"cropActivities":[{"title":"खुरपणी","workTypes":["Weeding"],"placeSaid":"कांद्याला","sourceText":"कांद्याला पण खुरपणी केली"}],"plannedTasks":[],"confidence":0.93}
        """,

        // ALL-WORD: he said where ("सगळ्या प्लॉटवर") → copy it into placeSaid. Do not decide
        // which plots it means. A done job has no planned task.
        """
        Input: "आज सगळ्या प्लॉटवर युरिया टाकला."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Urea","rawProductName":"युरिया","type":"fertilizer","method":"Soil","placeSaid":"सगळ्या प्लॉटवर","sourceText":"सगळ्या प्लॉटवर युरिया टाकला"}],"plannedTasks":[],"confidence":0.94}
        """,

        // ONLY ANOTHER CROP: the whole recording is about a crop that is not the chosen one.
        // It is still farm work — WORK_RECORDED with the row and placeSaid. Never IRRELEVANT_INPUT.
        """
        Input: "आज कांद्याला पाणी दिलं."
        Output: {"dayOutcome":"WORK_RECORDED","irrigation":[{"placeSaid":"कांद्याला","sourceText":"कांद्याला पाणी दिलं"}],"plannedTasks":[],"confidence":0.9}
        """,

        // TRACTOR SPRAY + TANKS: the product is an inputs row AND the tractor is a machinery row.
        // Tank size and tank count stay apart: tankVolume 500 + tankCount 3, and NO carrierVolume (1500 is nobody's word;
        // carrierVolume is only a total he said himself). No hours, fuel or cost: none said.
        """
        Input: "आज ट्रॅक्टरने बाविस्टीन फवारलं, तीन टाक्या मारल्या, एक टाकी पाचशे लिटरची."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","carrierMedium":"water","tankVolume":500,"tankUnit":"L","tankCount":3,"sourceText":"बाविस्टीन फवारलं, तीन टाक्या मारल्या, एक टाकी पाचशे लिटरची"}],"machinery":[{"type":"tractor","sourceText":"ट्रॅक्टरने"}],"plannedTasks":[],"confidence":0.94}
        """,

        // HAND PUMP + WAGE PER PERSON: the pump is machinery (sprayer / hand pump). The wage he
        // said for ONE person is wagePerPerson on the labour row. No total, no expense row.
        """
        Input: "आज पाठीवरच्या पंपाने फवारणी केली, दोन गडी होते, प्रत्येकी तीनशे रुपये दिले."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"sourceText":"पाठीवरच्या पंपाने फवारणी केली"}],"labour":[{"type":"HIRED","count":2,"wagePerPerson":300,"sourceText":"दोन गडी होते, प्रत्येकी तीनशे रुपये दिले"}],"machinery":[{"type":"sprayer","implement":"hand pump","sourceText":"पाठीवरच्या पंपाने"}],"activityExpenses":[],"plannedTasks":[],"confidence":0.93}
        """,

        // BLOWER ON A TRACTOR, HOURS AND DIESEL: one machinery row with what he said. Diesel
        // said in litres is the machine's fuelQuantity; no money was said, so no expense row.
        """
        Input: "आज ब्लोअरने फवारणी केली, ट्रॅक्टर तीन तास चालला, डिझेल आठ लिटर लागलं."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"sourceText":"ब्लोअरने फवारणी केली"}],"machinery":[{"type":"tractor","implement":"blower","hoursUsed":3,"fuelQuantity":8,"fuelUnit":"L","sourceText":"ब्लोअरने फवारणी केली, ट्रॅक्टर तीन तास चालला, डिझेल आठ लिटर लागलं"}],"activityExpenses":[],"plannedTasks":[],"confidence":0.94}
        """,

        // RENTED MACHINE + A REAL EXPENSE: rent he said is the machine's rentalCost; money for
        // rope is an activityExpenses row with reason + totalAmount, each exactly as said.
        """
        Input: "आज ट्रॅक्टर भाड्याने आणला, दोन तास नांगरणी केली, भाडं सोळाशे रुपये दिलं. सुतळीला दोनशे रुपये लागले."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"नांगरणी","workTypes":["Tillage"],"sourceText":"दोन तास नांगरणी केली"}],"machinery":[{"type":"tractor","ownership":"rented","hoursUsed":2,"rentalCost":1600,"sourceText":"ट्रॅक्टर भाड्याने आणला, दोन तास नांगरणी केली, भाडं सोळाशे रुपये दिलं"}],"activityExpenses":[{"reason":"सुतळी","totalAmount":200,"sourceText":"सुतळीला दोनशे रुपये लागले"}],"plannedTasks":[],"confidence":0.93}
        """,

        // =====================================================================
        // R14 D3 (15 Dec) — the misses of the live OpenAI run on the founder's 10:08 and 10:21 notes.
        // spec: r14-test-build-review-repair-plan-2026-12-14. Again NOT his sentences: other products and numbers.
        // =====================================================================

        // JOB NAMES (-णे) ARE TODAY'S WORK: a note that only names jobs is what he did today. No question
        // "done or still to do?", no plannedTask. This example is the WHOLE fix: a written rule for it was measured live
        // (15 Dec) and moved rain days and Monday plans, so there is none. And it carries NO plan: with "उद्या पोटॅश टाकणे
        // आहे" in it, Sarvam copied that half and made "युरिया टाकणे" a plan 6 times in 6 on the 10:21 note.
        """
        Input: "खुरपणी करणे आणि बाविस्टीन फवारणे."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"खुरपणी","workTypes":["Weeding"],"sourceText":"खुरपणी करणे"}],"inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","method":"Spray","sourceText":"बाविस्टीन फवारणे"}],"plannedTasks":[],"unclearSegments":[],"confidence":0.9}
        """,

        // MACHINE MONEY WITH NO HIRE OR FUEL WORD: ONE expense row named after the machine, the
        // amount as said. The machinery row carries no money, and nothing is asked.
        """
        Input: "आज ट्रॅक्टरने नांगरणी केली. ट्रॅक्टरचे बाराशे रुपये झाले."
        Output: {"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"नांगरणी","workTypes":["Tillage"],"sourceText":"ट्रॅक्टरने नांगरणी केली"}],"machinery":[{"type":"tractor","sourceText":"ट्रॅक्टरने नांगरणी केली"}],"activityExpenses":[{"reason":"ट्रॅक्टर","totalAmount":1200,"sourceText":"ट्रॅक्टरचे बाराशे रुपये झाले"}],"unclearSegments":[],"plannedTasks":[],"confidence":0.93}
        """,

        // RAIN STOPPED THE WHOLE DAY: work blocked by the weather is a disturbance with its reason, not a plain no-work
        // day. Measured 15 Dec: once the job-name example above was added, a rain day ("काम झालं नाही") came back
        // NO_WORK_PLANNED 2 times in 30 (0 in 26 before), losing why nothing was done. Not that sentence: other words.
        """
        Input: "दिवसभर पाऊस होता, त्यामुळे शेतात कोणतंच काम करता आलं नाही."
        Output: {"dayOutcome":"DISTURBANCE_RECORDED","disturbance":{"scope":"FULL_DAY","group":"weather","reason":"rain","severity":"MEDIUM","blockedSegments":[],"note":"दिवसभर पाऊस होता, त्यामुळे शेतात कोणतंच काम करता आलं नाही"},"unclearSegments":[],"plannedTasks":[],"confidence":0.92}
        """,

        // ONE PRODUCT, ONE ROW, PER ROW: the later "खत" amount belongs to the one product he named.
        // It goes on that row with its basis (per row), both phrases quoted. No second row, no question.
        """
        Input: "आज डीएपी टाकलं. प्रत्येक ओळीला दोन पाट्या खत गेलं."
        Output: {"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"DAP","rawProductName":"डीएपी","type":"fertilizer","quantity":2,"unit":"पाटी","basisQty":1,"basisUnit":"row","sourceText":"डीएपी टाकलं. प्रत्येक ओळीला दोन पाट्या खत गेलं"}],"unclearSegments":[],"plannedTasks":[],"confidence":0.92}
        """
    ];

    public static string BuildVocabListing()
    {
        var builder = new StringBuilder();
        foreach (var pair in MarathiVocab.OrderBy(x => x.Key, StringComparer.OrdinalIgnoreCase))
        {
            builder
                .Append("- ")
                .Append(pair.Key)
                .Append(": ")
                .AppendLine(string.Join(", ", pair.Value));
        }

        return builder.ToString().TrimEnd();
    }
}
