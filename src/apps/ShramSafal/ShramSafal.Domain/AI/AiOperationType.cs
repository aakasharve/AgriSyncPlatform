namespace ShramSafal.Domain.AI;

public enum AiOperationType
{
    VoiceToStructuredLog = 0,
    ReceiptToExpenseItems = 1,
    PattiImageToSaleData = 2,
    NormalizeAndCompute = 3,

    /// <summary>
    /// spec: farmer-experiments-fis-2026-11-30 (Task 0c) - a प्रयोग साथी call (questions with the match check, draft, observation reading, work-log feed).
    /// Stored as a string (no CHECK), so no migration; the provider config falls to its default provider for it.
    /// </summary>
    FisSathi = 4
}
