// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (R14 C0)
//
// The model's raw sorting answer to the founder's 14 Dec 10:08 note, as read from the PC test stack by the merge gate (C0,
// R14-C0-1008-sorting-answer.json), embedded verbatim, and the transcript it was sorted from. Shared by the R14 sorting tests
// (A1a, A2, A3). No names or numbers of people are in it.
namespace ShramSafal.Domain.Tests.AI;

internal static class R14C0Answer
{
    public const string FullTranscript =
        "15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं. त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं. आणि tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले. आणि प्रत्येक ओळीला 10 पाट्यात खत गेलं.";

    public const string StoredAnswer = """
        {
          "summary": "१५ जण होती. त्यातल्या ५ जणांनी नाती लावली, १० जणांनी सरी काढून युरियाचे खत सोडले आणि नेहमीप्रमाणे पाणी दिले. ट्रॅक्टरचे ₹१००० आणि चहा-पाण्याचे ₹५०० खर्च झाले. प्रत्येक ओळीला १० पाट्यात खत गेले.",
          "dayOutcome": "WORK_RECORDED",
          "cropActivities": [
            {
              "title": "नाती लावणे",
              "sourceText": "5 जणांनी नाती लावून घेतली",
              "systemInterpretation": "५ जणांनी नाती लावण्याचे काम केले.",
              "provenanceVerified": true
            },
            {
              "title": "सरी काढणे",
              "sourceText": "10 जणांनी सरी काढून घेतल्या",
              "systemInterpretation": "१० जणांनी सरी काढल्या.",
              "provenanceVerified": true
            }
          ],
          "irrigation": [
            {
              "sourceText": "नेहमीप्रमाणे पाणी दिलं",
              "systemInterpretation": "पाणी दिले; पद्धत किंवा कालावधी सांगितलेला नाही.",
              "provenanceVerified": true
            }
          ],
          "labour": [
            {
              "type": "HIRED",
              "count": 15,
              "sourceText": "15 जण होती",
              "systemInterpretation": "एकूण १५ जण उपस्थित होते.",
              "provenanceVerified": true
            },
            {
              "type": "HIRED",
              "count": 5,
              "sourceText": "5 जणांनी नाती लावून घेतली",
              "systemInterpretation": "५ जणांनी नाती लावली.",
              "provenanceVerified": true
            },
            {
              "type": "HIRED",
              "count": 10,
              "activity": "fertilizer_application",
              "sourceText": "10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं",
              "systemInterpretation": "१० जणांनी सरी काढल्या आणि युरियाचे खत सोडले.",
              "provenanceVerified": true
            }
          ],
          "inputs": [
            {
              "productName": "Urea",
              "rawProductName": "urea",
              "type": "fertilizer",
              "sourceText": "urea-चं खत सोडलं",
              "systemInterpretation": "युरियाचे खत जमिनीत सोडले.",
              "provenanceVerified": true
            }
          ],
          "machinery": [
            {
              "type": "tractor",
              "sourceText": "tractor-चे ₹1000 झाले",
              "systemInterpretation": "ट्रॅक्टरचा उल्लेख आणि ₹१००० खर्च सांगितला; वापराचे तपशील दिलेले नाहीत.",
              "machineKind": "tractor",
              "provenanceVerified": true
            }
          ],
          "activityExpenses": [
            {
              "reason": "tractor",
              "totalAmount": 1000,
              "sourceText": "tractor-चे ₹1000 झाले",
              "systemInterpretation": "ट्रॅक्टरसाठी ₹१००० खर्च झाले.",
              "provenanceVerified": true
            },
            {
              "reason": "चहा पाणी",
              "totalAmount": 500,
              "sourceText": "चहा पाण्याला ₹500 गेले",
              "systemInterpretation": "चहा-पाण्यासाठी ₹५०० खर्च झाले.",
              "provenanceVerified": true
            }
          ],
          "observations": [
            {
              "noteType": "observation",
              "textRaw": "प्रत्येक ओळीला 10 पाट्यात खत गेलं",
              "textCleaned": "प्रत्येक ओळीला 10 पाट्यात खत गेलं",
              "sourceText": "प्रत्येक ओळीला 10 पाट्यात खत गेलं",
              "systemInterpretation": "प्रत्येक ओळीला खत दिल्याचे सांगितले; ‘१० पाट्यात’ याचा नेमका अर्थ स्पष्ट नाही.",
              "provenanceVerified": true
            }
          ],
          "plannedTasks": [],
          "disturbance": null,
          "missingSegments": [],
          "unclearSegments": [
            {
              "rawText": "प्रत्येक ओळीला 10 पाट्यात",
              "reason": "ambiguous_quantity_or_unit",
              "confidence": 0.45,
              "userMessage": "‘१० पाट्यात’ म्हणजे खताचे प्रमाण किंवा कोणते मोजमाप आहे?"
            }
          ],
          "questionsForUser": [],
          "fieldConfidences": {
            "labour": 0.88,
            "inputs": 0.9,
            "irrigation": 0.85,
            "activityExpenses": 0.8
          },
          "confidence": 0.82,
          "fullTranscript": "15 जण होती. त्यातल्या 5 जणांनी नाती लावून घेतली. 10 जणांनी सरी काढून घेतल्या आणि urea-चं खत सोडलं. त्याच्यानंतर नेहमीप्रमाणे पाणी दिलं. आणि tractor-चे ₹1000 झाले. चहा पाण्याला ₹500 गेले. आणि प्रत्येक ओळीला 10 पाट्यात खत गेलं.",
          "_meta": {
            "schemaVersion": "1.0.0",
            "pipelineVersion": "openai-server-v1",
            "promptVersion": "legacy-2026-12-05;hash:386ca961d2eeb322"
          }
        }
        """;
}
