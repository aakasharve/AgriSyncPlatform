namespace ShramSafal.Infrastructure.Integrations.Sarvam;

public sealed class SarvamOptions
{
    public const string SectionName = "Sarvam";

    public string ApiSubscriptionKey { get; set; } = string.Empty;
    public string SttEndpoint { get; set; } = "https://api.sarvam.ai/speech-to-text";
    public string SttModel { get; set; } = "saaras:v4";
    public string SttMode { get; set; } = "codemix";
    public string SttLanguage { get; set; } = "mr-IN";
    public string StreamingSttEndpoint { get; set; } = "wss://api.sarvam.ai/speech-to-text/ws";
    public string StreamingSttModel { get; set; } = "saaras:v4";
    public string StreamingSttMode { get; set; } = "codemix";
    public string StreamingSttLanguage { get; set; } = "mr-IN";
    public int StreamingSampleRate { get; set; } = 16000;
    public string StreamingInputAudioCodec { get; set; } = "wav";
    public bool StreamingHighVadSensitivity { get; set; } = true;
    public bool StreamingVadSignals { get; set; } = true;
    public bool StreamingFlushSignal { get; set; } = true;
    public int StreamingTimeoutSeconds { get; set; } = 30;
    public string ChatEndpoint { get; set; } = "https://api.sarvam.ai/v1/chat/completions";
    // The Sarvam structurer model. This value has now been deprecated out from
    // under us TWICE, so it is recorded with the date and the probe that
    // established it — a model name is a perishable fact, not a constant.
    //
    //   sarvam-m    DEPRECATED 2026-06.
    //   sarvam-30b  DEPRECATED by 2026-08-25. The comment that stood here said
    //               "Verified sarvam-30b works via a live probe" — true when
    //               written, false by the time it shipped. A live probe on
    //               2026-08-25 returned HTTP 400: "Model 'sarvam-30b' has been
    //               deprecated. Please use one of the available models instead:
    //               sarvam-105b, sarvam-105b-conversations."
    //
    // Both survivors were probed 2026-08-25 with the EXACT body SarvamChatClient
    // sends (model + messages + temperature, no max_tokens) on the Marathi
    // structuring case "पंधरा मजूर, चार तास":
    //
    //   sarvam-105b                -> content {"workers":15,"hours":4}, 277 completion tokens
    //                                 (a reasoning model: emits reasoning_content, and returns
    //                                  content=null if max_tokens is ever capped small)
    //   sarvam-105b-conversations  -> content {"workers":15,"hours":4},  12 completion tokens
    //
    // Same answer, ~23x the completion cost. The reasoning variant's accuracy
    // advantage on our real 700-line bucket prompt is UNMEASURED — the golden-set
    // delta has been owed since 2026-05 and has never run — so paying 23x for an
    // unproven benefit is a guess, not a trade. Chose the cheaper, lower-latency,
    // non-reasoning variant, which is also robust to a future max_tokens cap.
    // Revisit when the golden set actually runs.
    public string ChatModel { get; set; } = "sarvam-105b-conversations";
    public string VisionModel { get; set; } = "sarvam-vision";
    public decimal ChatTemperature { get; set; } = 0.2m;

    // PLR lane V-1 — the structurer's answer must fit. Sarvam's default max_tokens is 2048
    // (https://docs.sarvam.ai/api-reference/chat/chat-completions-v1.md) and this client used to send none,
    // so a long recording's answer was cut off. 4096 is the cap the PLR register reports for the plan; the
    // docs give no maximum (context 32K). A cut-off answer (finish_reason "length") stays a visible failure.
    // 0 or less = send no max_tokens (the provider default).
    public int ChatMaxTokens { get; set; } = 4096;

    // PLR lane V-1 — a 10-minute recording's answer takes longer to write than a 45 s timeout allows.
    // The speech-to-text calls keep TimeoutSeconds (each is one piece of at most 25 s of audio).
    public int ChatTimeoutSeconds { get; set; } = 120;

    // PLR lane V-1 — pieces of a long recording sent to speech-to-text at the same time (Sarvam's REST
    // rate limit on the Starter plan is 60 requests a minute).
    public int SttMaxParallelPieces { get; set; } = 2;

    /// <summary>Speech-to-text (each piece) and every other Sarvam call except the structurer.</summary>
    public int TimeoutSeconds { get; set; } = 45;

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (voice AI, 28 Nov 2026) — saaras:v4's `keyterms`: up to 50 English chemical /
    // brand and crop names that bias the answer toward the right spelling (SttKeyterms says which and why). Sent on the REST
    // speech-to-text calls only while the model is saaras:v4. Off = the call goes as it did before.
    public bool SttKeytermsEnabled { get; set; } = true;

    // spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (voice live words) — the words shown while he speaks. Each live piece is ONE
    // extra REST call (a second charge for the same seconds of audio, alongside the real transcription of the whole recording), and
    // Sarvam's REST limit is shared (Starter plan: 60 requests a minute), so the live pieces are rationed hard and shed first.
    /// <summary>The switch: false = the route answers "off" and no phone shows live words (the recording itself is unaffected).
    /// Default FALSE (founder, 28 Nov 2026: no live words for the pilot) and false in every shipped settings file; read from
    /// <c>Sarvam:LiveWordsEnabled</c>, so <c>Sarvam__LiveWordsEnabled=true</c> turns it on without a code change.</summary>
    public bool LiveWordsEnabled { get; set; }

    /// <summary>One short spoken answer to Sathi's question (founder, 8 Dec 2026: mic and tap, in the browser and the app).
    /// ON by default and independent of <see cref="LiveWordsEnabled"/>; read from <c>Sarvam:AnswerWordsEnabled</c>. Each answer is
    /// one extra short call, inside the same ration as the live pieces.</summary>
    public bool AnswerWordsEnabled { get; set; } = true;

    /// <summary>Live pieces being transcribed at the same moment, all farmers together.</summary>
    public int LiveWordsMaxConcurrent { get; set; } = 3;

    /// <summary>Live pieces sent to Sarvam per minute, all farmers together (half of the Starter limit stays free for the real transcriptions).</summary>
    public int LiveWordsMaxPerMinute { get; set; } = 24;

    /// <summary>A live piece that has not answered by then is dropped (the phrase after it is already on its way).</summary>
    public int LiveWordsTimeoutSeconds { get; set; } = 8;
    public string DocIntelEndpoint { get; set; } = "https://api.sarvam.ai/doc-digitization/job/v1";
    public int DocIntelTimeoutSeconds { get; set; } = 120;
}
