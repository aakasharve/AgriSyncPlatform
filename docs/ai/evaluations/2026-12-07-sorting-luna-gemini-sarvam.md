# Sorting model examination, 7 Dec 2026: GPT-6 Luna against Gemini 3.5 Flash-Lite and Sarvam 105B

## Result

| Model | ShramSafal score, farm-style logs (108 same cases) | Core right | Harm-free | Rs per note | 95th percentile |
|---|---|---|---|---|---|
| **GPT-6 Luna** (no thinking) | **79.5** | 65.7% | 94.4% | 0.13 | 3.2 s |
| Gemini 3.5 Flash-Lite | **79.1** | 69.4% | 91.7% | 0.41 | 1.7 s |
| GPT-6 Luna (low thinking) | 78.0 | 64.8% | 95.4% | 0.14 | 5.0 s |
| Sarvam 105B | **74.7** | 59.3% | 79.6% | 0.13 | 1.0 s |

All 349 hard farm cases (Gemini could not be run: its prepaid credit is empty):

| Model | Core right | Harm-free | Harmful events | Core: non / semi / literate speakers |
|---|---|---|---|---|
| GPT-6 Luna (no thinking) | 67.9% | 91.7% | 29 | 72.6 / 59.5 / 72.1 |
| GPT-6 Luna (low thinking) | 70.5% | 94.0% | 22 | 75.8 / 63.6 / 72.1 |
| Sarvam 105B | 60.2% | 84.2% | 61 | 67.7 / 51.2 / 61.5 |

The same score on the 20 tidy exam sentences (every model ever tested on them): Luna 92.0, Luna low thinking 91.4, Gemini 3.1
Flash-Lite 91.0, Gemini 3.5 Flash-Lite 90.3, Sarvam 84.6, Gemini 3.8 Flash 74.1 (best accuracy, but slow and dear).

## Reading it

- **Luna and Gemini 3.5 Flash-Lite are level overall.** Gemini is a little more accurate; Luna made fewer harmful mistakes and
  costs about a third.
- Gemini's figures are from 30 Nov **inside the full app, with its safety rules**; Luna and Sarvam are the model's answer alone,
  today. The comparison leans in Gemini's favour.
- Luna's most common harm is a head count made from names ("बाबू आणि लक्ष्मण" becoming 2), the same one Gemini and Sarvam
  make. A rule in the app would remove it for every model.
- **While Gemini has no credit the app sorts with Sarvam, the weakest of the three** (harmful mistakes in about 1 in 5 of the
  108 hard cases).

## What was changed to get Luna right

| Change | Why | Effect on the 20 sentences |
|---|---|---|
| Instructions sent as a `developer` message, transcript last | OpenAI's prompt-caching guide | 95% of input tokens served from cache in the farm runs |
| A "no work today is a record" rule added to a **copy** of the prompt (the app's prompt is unchanged) | Luna filed "आज काम नाही" as irrelevant | 49 → 56 of 60 |
| Reasoning effort `none` vs `low` | OpenAI lists `none` for classification | 56 vs 57; low is slower |
| JSON mode instead of a loose schema | a non-strict schema was tried | 56 vs 53: keep JSON mode |

Strict structured output was not tried: OpenAI requires every field listed with no extra keys, and our rows are open. It needs
a full field list first.

## Method

- Instructions: 20-sentence runs use the byte-identical prompt of 28 Nov plus the rule; farm runs use the app's own prompt at
  test-branch `f341fa2f9` (built per case with its farm context and date by `EvaluationPromptExportTests`) plus the rule.
- Farm cases: the 349 hand-written hard cases of the 1,549-log corpus (fictional farm and names), scored by the unchanged
  30 Nov scorer. Missing empty buckets were filled in as the server does; no other app rule was applied to Luna or Sarvam.
- Models: `gpt-6-luna` (Responses API, `store: false`), `sarvam-105b-conversations` (temperature 0.2), Gemini figures from the
  28 Nov and 30 Nov runs.
- Prices (vendor pages, 7 Dec 2026, per 1M tokens): Luna $0.10 in, $0.01 cached, $0.50 out; Gemini 3.5 Flash-Lite $0.30,
  $0.03, $2.50; Sarvam Rs 10 in, Rs 25 out. Rs 96 = $1. Rs per note assumes 12,000 tokens in and nothing cached.
- Cost of today's examination: about Rs 79 (Luna Rs 34, Sarvam Rs 45).

## Not measured

- Gemini on today's prompt, on all 349 cases, or with the new rule (no credit). About Rs 150.
- Luna inside the full app (there is no OpenAI connection yet); real recordings (typed text only); dates ("काल", "परवा").
- No locked set exists yet; the rule was written from the 20 sentences (the farm cases were not used for it).

## Recommendation

Connect Luna (about half a day), run these logs through the whole app with it, and switch the sorter only if the gates of
`MODEL-EVALUATION-RULE.md` hold. Keep Gemini or Sarvam as the backup. Photos and प्रयोग साथी stay on Gemini until examined.
