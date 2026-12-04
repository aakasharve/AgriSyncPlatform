namespace ShramSafal.Application.Ports;

// spec: farmer-experiments-fis-2026-11-30 (FIS build plan rev 2, Task 0c; implemented by lane A in Infrastructure/AI/Fis/FisNormaliser.cs)

/// <summary>
/// The number rule (P4, Review Focus 2) as a port, so the sync handlers can apply it to a reading the phone sends without reaching into Infrastructure.
/// <see cref="Clean"/> keeps a measurement only when its number is in <paramref name="saidWords"/> (digits or Marathi number words, "तीनशे अठ्ठेचाळीस
/// ग्रॅम" included); a number nobody said is dropped, as is any praise, prediction or advice line. A unit outside <paramref name="planUnits"/> is kept as
/// said, never converted. Pure: the same input always gives the same reading.
/// </summary>
public interface IFisReadingGuard
{
    FisReading Clean(string saidWords, FisReading reading, IReadOnlyCollection<string> planUnits);
}
