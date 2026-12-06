namespace ShramSafal.Application.Ports;

/// <summary>
/// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (test app register G31; fix round 1 after the independent review, B007).
///
/// <para>The ONE server setting <c>Provenance:WriteTypedTextSource</c>. <b>Default false</b>, and absent from every shipped
/// settings file. The source value <c>"text"</c> (<see cref="Domain.Common.Source.Text"/>) is new: a server one version
/// back cannot READ a row that carries it, so writing it would close the way back. Reading it is always accepted.</para>
/// <list type="bullet">
/// <item>Off: the parse job of typed words and its attempts, a record sorted from them, the rows read out of it, its
/// observations and money added from that parse are written exactly as before (<c>"voice"</c>).</item>
/// <item>On: they say they came from typed words.</item>
/// </list>
/// <para>The server's own note on the parse job that its input arrived as text does not depend on this setting.</para>
/// </summary>
public sealed class ProvenanceWriteOptions
{
    public const string SectionName = "Provenance";

    /// <summary>False (the default) = "text" is read but never written. True = typed words are recorded as <c>"text"</c>.</summary>
    public bool WriteTypedTextSource { get; set; }
}
