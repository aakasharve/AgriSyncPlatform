// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 - audit 29 Nov, lane L1 (AI-SORT), ROUND 13: fixtures.
// The 14 sentences of the independent review of round 12 (.tmp-gates/l1b/round12-review.md), numbered as there.
// UNLIKE Round12StoredAnswers these are NOT real Gemini answers: the Gemini credit was empty, so no call could be made.
// Each answer is HAND-WRITTEN in the shape the model returns (the same keys the round-12 stored answers show), and is
// written the way that is HARDEST for the guard under test: a row that quotes only a fragment, a wrong label, a cost on
// the purchase row. They must be re-run on the live model once the credit is back.
namespace ShramSafal.Domain.Tests.AI;

internal static class Round13ReviewAnswers
{
    /// <summary>A GUID whose three middle groups are all digits and whose tail is twelve digits (review U3).</summary>
    internal const string DigitGuid = "0f8fad5b-1234-4567-8901-123456789012";

    /// <summary>Review sentence number => (the words, the answer as the model would send it).</summary>
    internal static readonly IReadOnlyDictionary<int, (string Words, string Answer)> Cases = new Dictionary<int, (string, string)>
    {
        [1] = ("सल्लागाराच्या सांगण्यावरून छाटणी केली",
            """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"छाटणी","workTypes":["Pruning"],"sourceText":"सल्लागाराच्या सांगण्यावरून छाटणी केली"}],"plannedTasks":[{"title":"छाटणी करणे","sourceText":"सल्लागाराच्या सांगण्यावरून छाटणी केली"}]}"""),
        [2] = ("आणलेलं खत टाकून घेतलं",
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"खत","rawProductName":"खत","type":"fertilizer","method":"Soil","sourceText":"आणलेलं खत टाकून घेतलं"}]}"""),
        [3] = ("साहेबांनी सांगितलं म्हणून एम-45 ची फवारणी घेतली",
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"M-45","rawProductName":"एम-45","type":"fungicide","method":"Spray","recommendedBy":"साहेब","sourceText":"साहेबांनी सांगितलं म्हणून एम-45 ची फवारणी घेतली"}]}"""),
        [4] = ("दुकानातून युरिया आणला चार हजार दोनशे बिल झालं आणि द्राक्षाला दिला",
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Urea","rawProductName":"युरिया","type":"fertilizer","sourceText":"दुकानातून युरिया आणला"}],"activityExpenses":[{"reason":"युरिया बिल","totalAmount":4200,"sourceText":"चार हजार दोनशे बिल झालं"}]}"""),
        [5] = ("दुकानातून युरिया आणलं, बाराशे रुपये",
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Urea","rawProductName":"युरिया","type":"fertilizer","cost":1200,"sourceText":"दुकानातून युरिया आणलं, बाराशे रुपये"}]}"""),
        [6] = ("तुमचं युरिया पाठवलं आहे, बिल 4200",
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Urea","rawProductName":"युरिया","type":"fertilizer","sourceText":"युरिया पाठवलं आहे"}],"activityExpenses":[{"reason":"युरिया बिल","totalAmount":4200,"sourceText":"बिल 4200"}]}"""),
        [7] = ("मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये",
            """{"dayOutcome":"WORK_RECORDED","summary":"मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये.","activityExpenses":[{"reason":"मोबाईल रिचार्ज","totalAmount":2550,"sourceText":"मोबाईल रिचार्ज दोन हजार पाचशे पन्नास रुपये"}]}"""),
        [8] = ("सुनंदाचा आधार 1234 5678 9012 आणि फोन 9000000000, तिला चहाचे तीनशे दिले",
            """{"dayOutcome":"WORK_RECORDED","summary":"सुनंदाचा आधार 1234 5678 9012, फोन 9000000000. चहाचे तीनशे दिले.","labour":[{"id":"0f8fad5b-1234-4567-8901-123456789012","type":"HIRED","workerNames":["सुनंदा"],"notes":"सुनंदा, आधार 1234 5678 9012","sourceText":"सुनंदाचा आधार 1234 5678 9012 आणि फोन 9000000000"}],"activityExpenses":[{"id":"9000000000","linkedActivityId":"0f8fad5b-1234-4567-8901-123456789012","reason":"चहाचे पैसे","totalAmount":300,"vendorPhone":"9000000000","sourceText":"तिला चहाचे तीनशे दिले"}]}"""),
        [9] = ("दोनशे लिटरच्या टाकीत बाविस्टीन एक ग्रॅम प्रति लिटरप्रमाणे टाकलं",
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"Bavistin","rawProductName":"बाविस्टीन","type":"fungicide","dosePerLitre":1,"doseUnit":"g","doseBasis":"per_tank","tankVolume":200,"tankUnit":"L","sourceText":"टाकीत बाविस्टीन एक ग्रॅम"}]}"""),
        [10] = ("प्रत्येक पंपाला 15 ग्रॅम टाकलं",
            """{"dayOutcome":"WORK_RECORDED","inputs":[{"productName":"औषध","type":"pesticide","dosePerLitre":15,"doseUnit":"g","doseBasis":"NOT_MENTIONED","sourceText":"प्रत्येक पंपाला 15 ग्रॅम टाकलं"}]}"""),
        [11] = ("द्राक्षाला पाट पाणी दिलं आणि उसाला ठिबकने दिलं",
            """{"dayOutcome":"WORK_RECORDED","irrigation":[{"method":"Drip","placeSaid":"द्राक्षाला","sourceText":"द्राक्षाला पाट पाणी दिलं"},{"method":"Drip","placeSaid":"उसाला","sourceText":"उसाला ठिबकने दिलं"}]}"""),
        [12] = ("भाडे आठ रुपये प्रति क्रेट, पन्नास क्रेट",
            """{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"भाडे","totalAmount":8,"sourceText":"भाडे आठ रुपये प्रति क्रेट, पन्नास क्रेट"}]}"""),
        [13] = ("तीन हजार रुपये प्रति एकर, दोन एकर, सहा हजार दिले",
            """{"dayOutcome":"WORK_RECORDED","activityExpenses":[{"reason":"नांगरणी","totalAmount":6000,"sourceText":"तीन हजार रुपये प्रति एकर, दोन एकर, सहा हजार दिले"}]}"""),
        [14] = ("परवा माणिक चमनला फवारणी केली",
            """{"dayOutcome":"WORK_RECORDED","cropActivities":[{"title":"फवारणी","workTypes":["Spraying"],"sourceText":"माणिक चमनला फवारणी केली"}],"plannedTasks":[{"title":"फवारणी","dueHint":"परवा","sourceText":"परवा माणिक चमनला फवारणी केली"}]}"""),
    };
}
