<!-- spec: dfes-companion-2026-07-11 (wave-4.3) -->
<!--
  HOW THIS DOCUMENT WAS WRITTEN, and the rule for editing it.

  Every factual claim below was read out of the code before it was written down, not
  copied from a plan or a template. Where the code does something the company would
  rather it did not — an erasure request that does not reach the raw voice files, a
  consent toggle whose "off" does not delete what is already saved — this document says
  so. That is the whole point of a founder-authored privacy notice: counsel can write
  the law, but only the engineer can say what the software actually does.

  So when you edit this file: change the CODE first, verify it, then change the words.
  Never the other way round.

  The retention numbers here come from src/domain/privacy/RetentionPolicy.ts and a test
  (features/legal/__tests__/legalDocuments.test.ts) fails if they stop matching.
-->

# Privacy Notice — Shram Safal

**Version `privacy-2026-12-07.3` · revised 7 December 2026**

> **This is a founder-authored draft. It has not been reviewed by a lawyer.**
> It is published so that nobody is asked to accept a document that does not exist. It
> describes what the software actually does today. It does not claim compliance with the
> Digital Personal Data Protection Act 2023 or any other law, and it will be replaced by
> a counsel-reviewed version before that claim is ever made.

---

## 1. Who we are

**Shram Safal** is the app you use. **AgriSync** is the platform it runs on. Both are
built and operated by:

**Agriryot Value Enterprises Private Limited** ("ARVE", "we", "us")
Corporate Identity Number (CIN): **U62099PN2026PTC256337**
Registered office: H. No. 2992, Near Indira Gandhi Bhaji Market, Pandharpur,
Dist. Solapur, Maharashtra – 413304, India
Incorporated: 1 June 2026

**Privacy contact:** arvesystems@gmail.com

We are being straight with you about that last line: it is a personal email address, not
a company one. A company mailbox is owed and is not yet set up. Until it is, mail sent to
the address above does reach us — which is why it is printed here rather than an address
that would bounce.

---

## 2. What we collect, and why

Everything in this table is collected because the app cannot do the job without it. Each
row is one of the five things listed in the notice you agreed to before signing in.

| What | Specifically | Why |
|---|---|---|
| **Your account** | Mobile number, your name, account and session details | To sign you in by OTP, to keep your account yours, and to detect misuse |
| **Your farm work** | Farms, plots, crops, work done, labour, costs, income, your team | To turn what you tell us into a day's record and show you clear totals |
| **Voice and uploads** | What you speak, type, photograph or upload | To understand the work you describe and file it in the right place. The microphone runs only when you start it |
| **Farm location** | Your farm's location or drawn boundary | To fetch weather for that field. Your phone is not continuously tracked |
| **Technical information** | Device, app version, sync state, security signals | To hold your work safely while you are offline, sync it later, and detect misuse |

### 2a. The people who work on your farm

The short notice names this in one line. It is the most important paragraph in this
document, so it gets its own section.

When you speak or type a day's work, the app **reads your workers' and mukadams' names
out of what you said and stores them**, together with which farm they worked on, how many
times they have worked, what was agreed and what was paid. It does this automatically —
you do not have to type a name into a form for it to be saved.

Those workers are not the people who agreed to this notice. **You did.** We have made two
choices about that:

- A worker's record is **not shown to another farm** without a further check. This is
  enforced in code and it fails closed. But the words you speak or type, including workers'
  names and wages, are processed by the companies in §4, some of them outside India (§5).
- We ask every farmer, face to face during onboarding, to **tell his workers that their
  names go into the app.** We cannot do that for you. Please do it.

Whether a farmer can lawfully provide his workers' details at all is a question for a
lawyer, and it is open. We are not going to pretend it is settled.

---

## 3. What we will not do

- **We will not sell your personal data.**
- **We will not use it for advertising** without separate permission.
- **Your voice recordings will not be used to improve how well Shram Safal understands
  language and work without your separate permission.** That permission is optional and
  starts switched off (see §7). It is the same promise in Marathi and in English. We have
  not verified what our speech and AI providers do under their own terms.
- **We will not make lending, insurance or market decisions from your data** — that would
  need separate, specific consent that we have not asked for.

---

## 4. Who else handles your information

These are the outside companies the app actually calls. This is the complete list as of
7 December 2026, taken from the code, not from a supplier register.

| Company | What it receives | Where |
|---|---|---|
| **Amazon Web Services (AWS)** | Hosting, the database, your uploaded files, encryption keys | Mumbai, India (`ap-south-1`) |
| **Sarvam AI** | Your voice recording, to turn it into text. If the other two cannot, also that text and your farm details (such as crops, plots, wage rates), to prepare the record | India |
| **OpenAI** | First reader of your words: the words you spoke or typed and the date, **not your recording and not your other farm details**. First reader of your bill and sale-slip photos; with a sale slip, also the crop's name. First to answer in the experiment helper (Prayog Sathi): your idea, answers and observations, with that experiment's name, questions, what is being measured and plan. While an experiment is running on a plot, the words of new work records for that plot are also sent automatically, even if you are not using the helper, with the experiment's name, what is being measured and the units | **Outside India — see §5** |
| **Google (Gemini API)** | If OpenAI cannot, your words with your farm details, your bill and sale-slip photos, what you tell the experiment helper (Prayog Sathi), with details of your crop and plot, and the work-record words described above. Also your words when you correct a record. **Never your recording** | **Outside India — see §5** |
| **Tomorrow.io** | Your farm's coordinates, to return that field's weather | Outside India (United States) |
| **MSG91** | Your mobile number, to send your login OTP by SMS | India |
| **Google Maps Platform** | Your device's network address and the map area you are viewing, when you draw a farm boundary | Google's network |
| **Google Fonts** | Your device's network address, each time the app loads its typefaces | Google's network |
| **Your phone's own speech typing** (on most Android phones, Google's) | In some places the app uses it to write down what you say; that sound may go to its maker | Set by your phone |

We do not yet hold signed data-processing contracts with any of them. That paperwork is
owed and is being chased; we are telling you rather than implying it is done.

---

## 5. Some of your information is processed outside India

Most of what we hold sits on servers in Mumbai. These things do not:

- **Reading your words and photos.** The text made from your recording (or what you type),
  and your bill and sale-slip photos, are sent to **OpenAI** and, if it cannot, to
  **Google's Gemini API**. They are processed outside India. Only text comes back to us.
- **Your voice.** Our server sends your recording to Sarvam AI in India and
  never sends your voice recording to Google or OpenAI. Where the app uses your phone's own
  speech typing, that sound is handled by your phone's maker or Google and may leave India.
- **Weather.** Your farm's coordinates go to Tomorrow.io, a United States company, to get
  that field's forecast.

We are not able to tell you what these companies do with what they receive beyond what
their own terms say. We can only tell you what we send, and that is what §4 does.

---

## 6. How long we keep things

Version `retention-2026-10-13.1`.

| What | How long |
|---|---|
| **Voice recording on your phone**, while it is being turned into a record | **Not deleted automatically at present.** It stays on your phone until you clear the app's data or uninstall the app |
| **Voice recording kept on our servers** as the evidence behind a saved record. **Every recording's evidence copy is always kept, as proof** | **No automatic deletion date.** Kept while your account is open. Deleted when you ask us to |
| **Voice Diary recordings** — only if you switched "Allow playback of my original voice" on. Permission to listen: you and authorized reviewers on this farm | Kept while that setting is on and your account is open. Deleted automatically when you ask us to erase your data |
| **Farm work records** — logs, labour, costs | Kept while your account is open. If you ask us to erase your data, your name and personal notes are removed and the farm figures are kept **without you attached to them** |
| **Database backups** | Up to **607 days** (about 20 months), then deleted automatically |
| **Consent and audit records** | Kept for the life of the service. These record what you were shown and what you agreed to — they are your proof, and the app is technically prevented from editing or deleting them |

**Three honest notes on that table**, because a retention promise nothing performs is
worse than none:

1. The **no automatic deletion date** on server-held voice recordings is a deliberate
   decision, not an oversight. There is no timer on those files today, and deleting them
   is something a person at ARVE does when you ask.
2. The optional **"Allow playback of my original voice"** switch only decides whether your original voice can
   be played back by you and by authorized reviewers on this farm. ShramSafal keeps the original sound of every
   record as proof either way. **Turning the switch off stops playback and never deletes anything; a recording made
   while it is off cannot be played later.** <!-- PROPOSED (D-101) --> While your phone is offline, you may still hear your own recordings on your phone. The recordings already saved are not deleted automatically either: to
   have those removed, ask us to erase your data.
3. An erasure request today removes your account, your voice diary and your personal
   details, and anonymises your farm records. It does **not** currently reach the raw
   voice files described in row two — those are removed by hand. We would rather write
   that down than let you assume otherwise.

   An erasure request **waits 30 days** before anything is erased. During those 30 days
   you can **cancel** it in **Privacy and consent** (in the app: **गोपनीयता व संमती**), and then nothing is erased.
   Only after the 30 days does the erasure run.

---

## 7. Artificial intelligence, plainly

- Your voice is **converted to text and structured into a record**. That is the whole job.
- **You decide whether your voice helps improve Shram Safal.** "Let Shram Safal grow more
  capable from my experience" is a separate, optional permission and it starts **off**. If
  you turn it on, your voice recordings, the corrections you make and the related work
  context may be used to **train and evaluate the systems behind Shram Safal**. Your choice,
  the version of the words you were shown and the time are recorded on our server. Ticking
  to use the service, "Allow playback of my original voice", or any older setting in the app does not count
  as this permission.
- **Nothing is used for this today.** No process that selects information for improvement
  is running yet, and the two background jobs in the code that could ever build a training
  set are switched off and are not enabled in production. Recordings collected before you
  give this permission also need it before they can be used.
- **You can turn it off at any time.** Once off, your information is no longer selected for
  improvement. Nobody's information has been used this way so far; before any is, this
  notice will say separately what happens, when you turn it off, to information already
  used.
- We **do not claim a recording is anonymous** just because its link to your account was
  removed — a voice itself can identify a person.
- The app **does not invent numbers.** If a quantity, a rate or a wage appears in your
  records, it is because you said it or typed it. Where the app is unsure, it asks you.
- Anything the app suggests is a **suggestion**. You confirm it. A record you have not
  confirmed is shown to you as unconfirmed.

---

## 8. Your rights

In **Privacy and consent** (in the app: **गोपनीयता व संमती**), or by writing to arvesystems@gmail.com, you can:

- Review or withdraw the permissions you gave.
- Ask to see, correct or get a copy of your information.
- Request deletion of your account and your data. The request waits 30 days, and you
  can cancel it until then.
- Raise a grievance with us, or nominate someone to exercise these rights for you.

Withdrawing essential consent may disable some or all of the app. It does not undo
processing already lawfully done. Some information and voice recordings may still be kept;
section 6 says what and for how long.

If we do not resolve your grievance, you have the right to complain to the
**Data Protection Board of India.** We deliberately do not print an address or a form for
the Board here, because we have not verified one — the Board publishes its own procedure,
and sending you to an invented channel would be worse than sending you to none.

---

## 9. Children

**Shram Safal is not for anyone under 18.** You confirmed you were 18 or older before your
phone number was sent; the app does not send it without that.

We do not yet store that confirmation alongside your consent record. The app enforces the
rule but does not yet keep the proof; that is owed and is being added. We would rather say
so than let you believe a record exists that does not.

We do not knowingly collect information from anyone under 18. If you believe someone under
18 is using the app, write to us at the address in §1 and we will close the account.

---

## 10. Security

- Files in our cloud storage are kept **encrypted at rest** by our cloud host. The app does
  not yet encrypt voice recordings on your phone itself — that is owed, and we would rather
  say so than let you assume it.
- Your data sits behind row-level database rules that scope every read to your own farm
  and your own account.
- Consent records are **append-only by database privilege** — the application role is
  physically prevented from rewriting them.

No system is perfect and we are not going to tell you one is.

---

## 11. Changes

If this notice changes materially, the version string at the top changes with it and the
app asks you again. A version you never saw is never recorded against your name.

**Questions:** arvesystems@gmail.com
