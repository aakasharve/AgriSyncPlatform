namespace ShramSafal.Domain.AI;

public enum AiProviderType
{
    Sarvam = 0,
    Gemini = 1,
    /// <summary>Transcript sorting only (gpt-6-luna, 7 Dec 2026). Never audio, never photos.</summary>
    OpenAI = 2
}
