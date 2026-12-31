// spec: plr-d10-schedule-mechanism-pilot-2026-11-22 (lane L2 BIND round 3, review round 2 M1)
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using FluentAssertions;
using Xunit;

namespace AgriSync.ArchitectureTests;

/// <summary>
/// LIVE TASK LINES, ONE DOOR. A task line is never deleted; a line a later version of its record's content no longer stands for
/// is SUPERSEDED, and every reader that shows, counts or matches work must read live lines only:
/// <c>DailyLog.LiveTasks</c>, or the two repository methods that return bare lines already filtered.
///
/// <para>So nothing may read <c>DailyLog.Tasks</c> (every line ever written) or <c>ShramSafalDbContext.LogTasks</c> (the raw
/// table) except the places named below, each of which either WRITES lines, decides which lines are live, or is the one place
/// the rule is applied. A new reader that reaches for the raw lines fails this test, and the fix is to read
/// <c>LiveTasks</c> (or to add the type here with the reason it needs every line).</para>
///
/// <para>How it looks: the compiled assemblies are read with <c>System.Reflection.Metadata</c> and every method body is searched
/// for a call (or an expression-tree <c>ldtoken</c>) of the two getters. It reads IL, not source text, so a rename of a local
/// or a lambda parameter cannot hide a reader.</para>
/// </summary>
public sealed class LiveTaskLinesRules
{
    private static readonly string[] Assemblies =
    [
        "ShramSafal.Application.dll",
        "ShramSafal.Infrastructure.dll",
        "ShramSafal.Api.dll",
        "AgriSync.Bootstrapper.dll",
    ];

    /// <summary>Who may read EVERY line of a record (<c>DailyLog.Tasks</c>), and why.</summary>
    private static readonly Dictionary<string, string> MayReadAllLines = new(StringComparer.Ordinal)
    {
        ["ShramSafal.Application.UseCases.Logs.Content.LogContentStaging"] =
            "writes the lines of a content version: it must see every stored line to never write one twice",
        ["ShramSafal.Application.UseCases.Logs.ReviseLogContent.ReviseLogContentHandler"] =
            "decides which lines a revision supersedes (before and after), and writes their audit rows",
        ["ShramSafal.Infrastructure.Persistence.Repositories.ShramSafalRepository"] =
            "the ONE place the live-lines rule is applied: loads every line (Include) and states the superseded ones",
        ["ShramSafal.Infrastructure.Persistence.Configurations.DailyLogConfiguration"] =
            "the EF mapping of the lines collection",
        ["AgriSync.Bootstrapper.Infrastructure.PurveshDemoSeeder"] =
            "a demo-data WRITER: it checks every stored line so a re-run never seeds one twice; it shows nothing",
        // The 10 Dec join of the control room into the test app.
        ["ShramSafal.Infrastructure.Persistence.Repositories.PilotWorkRowsReader"] =
            "the control room's pilot levels (plan v2 T4): reads every line of the counted records and applies the live-lines "
            + "rule itself (TaskLineSupersession over the stored versions), so it hands over the count of LIVE lines only",
        ["ShramSafal.Infrastructure.Persistence.Repositories.CompanyMisReader"] =
            "the control room's Company MIS: reads every line of the counted records in its one entries query and applies the "
            + "live-lines rule itself (TaskLineSupersession over the stored versions of the revised records), so it counts live lines only",
    };

    /// <summary>Who may query the raw <c>log_tasks</c> table (<c>ShramSafalDbContext.LogTasks</c>), and why.</summary>
    private static readonly Dictionary<string, string> MayQueryRawLines = new(StringComparer.Ordinal)
    {
        ["ShramSafal.Infrastructure.Persistence.Repositories.ShramSafalRepository"] =
            "its two bare-line reads return live lines only (OnlyLiveLinesAsync)",
        ["AgriSync.Bootstrapper.Infrastructure.TestFixtureService"] =
            "a test-fixture tool (not a farmer-facing reader): it deletes the stored rows of a fixture farm when the fixture is reset",
    };

    [Fact]
    public void Only_the_named_places_read_every_task_line_of_a_record()
    {
        var readers = Users("DailyLog", "get_Tasks");

        readers.Should().NotBeEmpty("the scan must find the known readers, or it is looking at the wrong assemblies");
        readers.Except(MayReadAllLines.Keys).Should().BeEmpty(
            "a reader of task lines must read DailyLog.LiveTasks; DailyLog.Tasks holds superseded lines too. Allowed: {0}",
            string.Join("; ", MayReadAllLines.Select(a => $"{a.Key} ({a.Value})")));
        MayReadAllLines.Keys.Except(readers).Should().BeEmpty("an allow-list entry that reads nothing any more must be removed");
    }

    [Fact]
    public void Only_the_repository_queries_the_raw_task_line_table()
    {
        var readers = Users("ShramSafalDbContext", "get_LogTasks");

        readers.Should().NotBeEmpty("the scan must find the repository's own reads");
        readers.Except(MayQueryRawLines.Keys).Should().BeEmpty(
            "a query of ssf.log_tasks must go through the repository's live-line reads. Allowed: {0}",
            string.Join("; ", MayQueryRawLines.Select(a => $"{a.Key} ({a.Value})")));
        MayQueryRawLines.Keys.Except(readers).Should().BeEmpty("an allow-list entry that reads nothing any more must be removed");
    }

    [Fact]
    public void The_live_lines_door_itself_is_in_use()
    {
        // The other half: the readers the review named do go through LiveTasks.
        Users("DailyLog", "get_LiveTasks").Should().Contain(
        [
            "ShramSafal.Application.Contracts.Dtos.DtoMappingExtensions",
            "ShramSafal.Application.UseCases.Logs.CreateDailyLog.PersistedDayRootBuilder",
            "ShramSafal.Application.UseCases.Compare.SetLogPracticeReason.SetLogPracticeReasonHandler",
            "ShramSafal.Application.UseCases.Work.CompleteJobCard.CompleteJobCardHandler",
        ]);
    }

    /// <summary>The outermost types, in the scanned assemblies, whose code uses <c>typeName.methodName</c>.</summary>
    private static SortedSet<string> Users(string typeName, string methodName)
    {
        var users = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var assembly in Assemblies)
        {
            var path = Path.Combine(AppContext.BaseDirectory, assembly);
            File.Exists(path).Should().BeTrue("{0} must be beside the tests", assembly);
            using var stream = File.OpenRead(path);
            using var pe = new PEReader(stream);
            var md = pe.GetMetadataReader();

            var targets = new HashSet<int>();
            foreach (var handle in md.MemberReferences)
            {
                var reference = md.GetMemberReference(handle);
                if (md.GetString(reference.Name) == methodName && ParentName(md, reference.Parent) == typeName)
                {
                    targets.Add(MetadataTokens.GetToken(handle));
                }
            }

            foreach (var handle in md.MethodDefinitions)
            {
                var method = md.GetMethodDefinition(handle);
                if (md.GetString(method.Name) == methodName
                    && md.GetString(md.GetTypeDefinition(method.GetDeclaringType()).Name) == typeName)
                {
                    targets.Add(MetadataTokens.GetToken(handle));
                }
            }

            if (targets.Count == 0)
            {
                continue;
            }

            foreach (var typeHandle in md.TypeDefinitions)
            {
                var type = md.GetTypeDefinition(typeHandle);
                foreach (var methodHandle in type.GetMethods())
                {
                    var method = md.GetMethodDefinition(methodHandle);
                    if (method.RelativeVirtualAddress == 0 || targets.Contains(MetadataTokens.GetToken(methodHandle)))
                    {
                        continue;
                    }

                    var il = pe.GetMethodBody(method.RelativeVirtualAddress).GetILBytes();
                    if (il is null)
                    {
                        continue;
                    }

                    // call (0x28), callvirt (0x6F) or ldtoken (0xD0, how an expression tree names a property), then the token.
                    for (var i = 0; i + 4 < il.Length; i++)
                    {
                        if (il[i] is 0x28 or 0x6F or 0xD0 && targets.Contains(BitConverter.ToInt32(il, i + 1)))
                        {
                            users.Add(OutermostName(md, typeHandle));
                            break;
                        }
                    }
                }
            }
        }

        return users;
    }

    private static string? ParentName(MetadataReader md, EntityHandle parent) => parent.Kind switch
    {
        HandleKind.TypeReference => md.GetString(md.GetTypeReference((TypeReferenceHandle)parent).Name),
        HandleKind.TypeDefinition => md.GetString(md.GetTypeDefinition((TypeDefinitionHandle)parent).Name),
        _ => null,
    };

    private static string OutermostName(MetadataReader md, TypeDefinitionHandle handle)
    {
        var type = md.GetTypeDefinition(handle);
        while (!type.GetDeclaringType().IsNil)
        {
            type = md.GetTypeDefinition(type.GetDeclaringType());
        }

        var ns = md.GetString(type.Namespace);
        return string.IsNullOrEmpty(ns) ? md.GetString(type.Name) : $"{ns}.{md.GetString(type.Name)}";
    }
}
