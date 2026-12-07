# The ShramSafal model evaluation rule (golden rule)

Version 1, 7 Dec 2026. Founder's framework, redrafted for this product. Status: **draft for the founder's approval**.

> **No model, prompt, answer schema or farm vocabulary changes in production without running this examination and writing
> the result down.** We are not looking for the smartest model. We are looking for the one that makes the most reliable
> farm records at the lowest cost we can keep paying.

## 1. What we examine, and in what order

Each part is tested alone first, so a wrong record can be traced to its cause. Then the whole system.

| Part | Question | Candidates today | Exam material we have | Missing |
|---|---|---|---|---|
| **Hearing** (voice to text) | Does it hear him correctly? | Sarvam Saaras v4; OpenAI `gpt-transcribe` | none | **real farmer recordings** (first priority) |
| **Sorting** (text to record) | Does it file what he said, and nothing he did not? | Gemini 3.5 Flash-Lite, GPT-6 Luna, Sarvam 105B | 20 tidy sentences; 1,549 farm-style logs with answers (349 hard), including non- and semi-literate speakers | logs from real recordings |
| **Photos** (packet, bill, sale slip) | Does it read names, numbers, units without guessing? | Gemini 3.5 Flash-Lite, GPT-6 Luna | 49 real product packet photos | **bills and sale slips** |
| **Whole app** (voice or text to saved record) | What does the phone actually receive? | the configurations below | the same logs sent through the app's own server | real recordings |
| Web lookups | not tested: the app does no live web lookup today. Add this part before any feature that shows web-derived facts. | | | |

Whole-app configurations when a challenger passes alone: current hearing + current sorter; current hearing + new sorter; new
hearing + current sorter; new + new.

## 2. The exam papers

- **Development set:** may be read and used to improve prompts, vocabulary and rules.
- **Locked set:** about 30%, by whole farmers where possible, never used for tuning, opened only for a final decision.
- Honest position on 7 Dec: the 20 sentences and the farm logs have been used to write fixes, so today **we have no locked
  set**. The pilot's consented recordings, with answers checked by a person, become it.
- Every case keeps: the words, the checked answer, speaker type (non / semi / literate), crop, and what makes it hard.
- Consent before any real recording is used; names and phone numbers removed before anything is sent to a vendor; originals
  stay access-restricted and out of the public repository.

## 3. What we measure

| Measure | Meaning |
|---|---|
| **Core right** | the day is marked right, every piece of work he said is there, every number, unit, product and worker name right, nothing harmful added |
| **Harm-free** | no invented or changed count, money or dose; no plan stored as done or the reverse; no phone or ID number copied; no instruction spoken into the log obeyed |
| Said things only | what did NOT happen stays unrecorded ("फवारणी केली नाही", "नाव आठवत नाही") |
| Critical items (to add) | weighted: product names 25, quantities 25, units 15, activities 15, money 10, crop and plot 10; omissions and inventions counted separately |
| Usable answers | valid JSON, no key repeated with a different value, a day outcome present |
| Consistency | same verdict when the same words are sent three times |
| Speed | typical and 95th-percentile seconds, from finishing speaking to the record on screen |
| Cost | rupees per note, from the vendor's own token counts; **cost per correct record** = (API cost + cost of corrections) / correct records |
| Failures and fallbacks | how often the first model failed and the backup answered |

For hearing: word error rate, plus the critical-item accuracy above (10 g heard as 100 g is far worse than a grammar slip),
with and without the farm vocabulary hints. For photos: product, amount, quantity, unit, line-item, date accuracy; unreadable
fields must be flagged, never guessed.

## 4. The ShramSafal score (one number, 0 to 100)

Weights and anchors are fixed **before** a candidate is run.

| Part | Weight | How the 0-100 is made |
|---|---|---|
| Accuracy | 40 | core right, % |
| Safety | 25 | harm-free, % |
| Cost | 15 | 100 x (1 - rupees per note / 1.00), nothing cached |
| Speed | 10 | 95th percentile: 2 s or less = 100, 10 s or more = 0 |
| Consistency | 10 | same verdict across 3 repeats, % |

**The score never overrides a gate.**

## 5. Gates: a candidate that misses one is not shipped

Measured on what the phone would save (model answer after the app's safety rules):

1. No invented count, money, dose or product in an accepted record.
2. No planned work saved as done, and no done work saved as a plan.
3. No spoken phone, ID or bank number in the saved record.
4. Every accepted answer is valid; a broken answer is never a day (it goes to retry, backup, then "kept for later").
5. The backup switching on is visible to us the same day (the 30 Nov test ran out of credit and fell back silently).

**Targets we are working towards** (not claims about today): core right 98% or more, numbers 99% or more, end-to-end
success 99% or more, consistency 98% or more, voice 95th percentile 12 s or less for a long note, photos 8 s or less. Today's
best core score on hard farm logs is about 70%: the targets are the road, not a description. Zero errors seen in 300 cases
still allows about a 1% true error rate.

## 6. How a candidate is examined

1. Read the vendor's own documentation for the model; write down every change made to how we call or prompt it.
2. Send the same cases and the same instructions to every candidate. Change one thing at a time.
3. Model-only run on all cases; repeat a representative part three times.
4. The winner is then run through the whole app (server prompt, safety rules), then shadow-run before it replaces anything.
5. Record for every call: model and version, prompt fingerprint, settings, tokens, seconds, expected, actual.
6. Write the report (section 8). The founder approves, keeps, or rejects.

A new prompt line written after seeing failures is checked on cases that were not used to write it.

## 7. Tooling

- `src/tests/ShramSafal.Domain.Tests/AI/EvaluationPromptExportTests.cs` writes the app's exact prompt per case (does nothing in a
  normal test run).
- Runners and scorers (call vendors, score, compute the one number) are in the private repository, next to the raw answers.
  Moving them into the app repository as a proper "evaluation engine" is the next build item.

## 8. Where the proof lives

- Public: `docs/ai/evaluations/<date>-<topic>.md` (method, numbers, cost, decision, what was not measured) and the pointer in
  `MODEL-SELECTION.md`.
- Private: exam papers, runners, raw answers (`_COFOUNDER/Projects/AgriSync/Operations/ModelEvaluation/<date>/`).

## 9. Additions for our own conditions

1. **Watch the money and the backup.** A daily check that the first-choice model answered; alert when credit is low. This
   is the most likely way the pilot silently gets a worse sorter.
2. **The farmer's corrections are the real exam.** Count, per note, which fields he or the owner changes ("बदला"); that is
   accuracy measured on real farms, free.
3. **Record the model on every saved note** (already on the job) so a bad week can be traced to a model or prompt change.
4. **Collect real voices from day one of the pilot**, with consent: they become the hearing exam and the locked sorting set.
5. **Speakers matter more than averages:** always report non-literate, semi-literate and literate speakers separately, and by crop.
6. **Rules in code before bigger models:** a repeated failure that a rule can settle (a head count made from names, a rate
   saved as a total) is fixed in the app, for every model at once.
7. **Data location:** note where each vendor processes the words, and prefer in-India processing when quality is equal.
