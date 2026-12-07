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

## Inside the app (same day, after Luna was connected)

The 349 hard cases were sent through the app's own sorting path: the orchestrator, the real OpenAI connection, today's server
prompt (plus Luna's one rule) and the server's safety rules (`EvaluationInAppRunTests`; the words stand in for
speech-to-text, nothing is stored, and the request handler's later place marks are not applied). All 349 were answered.

| | Core right | Harm-free | Harmful events | Core: non / semi / literate |
|---|---|---|---|---|
| Luna, all 349 | 73.4% | 96.3% | 14 | 75.8 / 66.1 / 78.8 |

Against Gemini on the 108 cases it answered on 30 Nov, with today's safety rules re-applied to its saved answers (the app's
`_meta` bookkeeping set aside for all):

| | ShramSafal score | Core right | Harm-free | Harmful events | Consistency | Rs per note | 95th percentile |
|---|---|---|---|---|---|---|---|
| **GPT-6 Luna** | **82.4** | 71.3% | 97.2% | 3 | 80% | 0.13 | 3.2 s |
| Gemini 3.5 Flash-Lite | **80.5** | 71.3% | 94.4% | 8 | 95% | 0.41 | 1.7 s |

- As saved on 30 Nov, Gemini scored 69.4% core and 91.7% harm-free: today's rules removed three of its harmful events.
  Quoting that older figure against Luna's would flatter Luna.
- Still not exact: Gemini answered the 30 Nov instructions. Consistency and speed are from the 20 sentences, model call only.
- Luna's harm in all 349: a head count made from names 9, a plan stored as done or the reverse 2, bought stored as applied 2,
  wrong money or count 1.
- Cost of the run Rs 10 (12,106 tokens in, 272 out per note, 96% from cache; Rs 0.03 a note as run, 0.13 uncached).
  Whole call through the app: median 1.9 s, 95th percentile 3.9 s, worst 27 s.
- **Gates:** Luna still misses gate 1 (no invented count) and gate 2, as every sorter tested does. It misses them least.

## Speed, rechecked the same evening

**Gemini is faster.** Sorting only (speech-to-text comes before it and is the same for both). Luna through the app's own
sorting path, one note at a time, on the same 108 notes; Gemini's whole app request on 30 Nov (it still answers HTTP 402,
"prepayment credits are depleted", so it could not be timed again).

| Seconds | Gemini 3.5 Flash-Lite (30 Nov) | GPT-6 Luna, standard |
|---|---|---|
| All 108: median / 95th / worst | 1.4 / 2.4 / 7.4 | 1.9 / 4.5 / 54.8 |
| 103 short notes (under 150 characters): median / 95th / worst | 1.4 / 1.9 / 3.1 | 1.9 / 2.9 / 4.8 |
| 5 long talks (over 600 characters): median / worst | 3.9 / 7.4 | 11.0 / 54.8 |

OpenAI's paid faster lane (`service_tier: priority`, their "Fast mode"; $0.20 in, $0.02 cached, $1.00 out per 1M: twice the
standard price, about Rs 0.26 a note uncached), each note on both lanes back to back, straight to OpenAI without the app:

| Seconds | Standard | Faster lane |
|---|---|---|
| 36 mixed notes: median / 95th / worst | 2.3 / 3.3 / 8.5 | 1.6 / 2.6 / 6.6 |
| 5 long talks twice: median | 10.4 (10 calls) | 6.7 (9 calls) |

- The longest note (2,978 characters) took between 20 and 75 s on the standard lane. The app's limit is 60 s a try.
- **OpenAI refused that note once** (HTTP 400, "flagged as potentially violating our usage policy"). It is an ordinary day's
  talk (sprays, wages, a sale) and the same words were answered on other tries. The app passes a refusal to Sarvam.
- The faster lane is `OpenAI:ServiceTier=priority`, empty (off) as shipped.

## Words only: Luna without the farm details

The founder does not want OpenAI given the farm's context. The same 108 notes with an empty farm (no crop, plot, motor or
water names; the recording date still sent), against two runs of the usual set-up:

| Luna, 108 notes | Core right | Harm-free | Day marked right | Place words wrong or missing |
|---|---|---|---|---|
| With farm details, run 1 / run 2 | 71.3% / 75.0% | 97.2% / 98.1% | 97.2% / 97.2% | 48 / 46 |
| Words only | 73.1% | 96.3% | 95.4% | 53 |

- No clear loss: the gap is inside the gap between two identical runs. One run, 108 notes, so a small loss cannot be ruled out.
- The server decides which plot a row belongs to (`PlaceSaidClassifier`, from the place words and the farm list); the model
  only reports the words. This run did not include that later step.
- **Not built.** The orchestrator hands one prompt to the sorter and its backup; words only needs its own prompt for OpenAI
  on both the recording and the typed-words path. A "change this" note would still send the entry being changed. Learned
  words, wage and machine defaults were not in this test.

## Not measured

- Gemini on today's prompt, on all 349 cases, or with the new rule (no credit). About Rs 150.
- The phone and the request handler with Luna; real recordings (typed text only); dates ("काल", "परवा").
- No locked set exists yet; the rule was written from the 20 sentences (the farm cases were not used for it).

## Recommendation

Luna is connected and has been run through the app. Sort with it on the faster lane, Sarvam as backup: no sorter holds the
gates today, Luna breaks them least, and even on the faster lane it costs less than Gemini. It is the slower of the two: if
speed matters most, Gemini (once its credit is topped up) is the better choice. Before real farmers' words go to OpenAI, the
privacy notice must name it (founder's decision). Photos and प्रयोग साथी stay on Gemini until examined.
