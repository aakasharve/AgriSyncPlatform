// spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review item 9, sec-backend M2).
//
// The blank test account has a password written in the public code. SEED_BLANK_TEST_USER=true used to create it (phone
// verified, primary owner) and reset its password on every start in ANY environment, Production included. It now never
// seeds in Production, whatever the switch says, and says so loudly. It does not throw: a thrown seeder stops the live
// server's boot (Program.cs rethrows startup failures outside Development), which would turn one wrong switch into an outage.
using AgriSync.Bootstrapper.Infrastructure;
using FluentAssertions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using User.Application.Ports;
using User.Infrastructure.Persistence;
using Xunit;

namespace AgriSync.ArchitectureTests;

public sealed class BlankTestUserSeederProductionTests
{
    [Theory]
    [InlineData("true")]
    [InlineData("TRUE")]
    public async Task In_production_the_switch_is_refused_loudly_and_the_database_is_never_touched(string flag)
    {
        var log = new CapturingLogger();
        var seeder = Seeder(Environments.Production, log);

        // A context with no database provider: any read or write would throw "No database provider has been configured".
        await seeder.SeedAsync(flag, CancellationToken.None);

        var critical = log.Entries.Should().ContainSingle(e => e.Level == LogLevel.Critical).Subject;
        critical.Message.Should().Be(BlankTestUserSeeder.ProductionRefusal);
        critical.Message.Should().StartWith("Blank test user NOT seeded: SEED_BLANK_TEST_USER is set, but this is Production.");
    }

    [Fact]
    public async Task In_production_without_the_switch_it_is_skipped_quietly()
    {
        var log = new CapturingLogger();

        await Seeder(Environments.Production, log).SeedAsync(null, CancellationToken.None);

        log.Entries.Should().NotContain(e => e.Level >= LogLevel.Warning);
    }

    [Fact]
    public async Task In_staging_without_the_switch_it_is_skipped_as_before()
    {
        var log = new CapturingLogger();

        await Seeder(Environments.Staging, log).SeedAsync(null, CancellationToken.None);

        log.Entries.Should().NotContain(e => e.Level >= LogLevel.Warning);
    }

    [Fact]
    public async Task Outside_production_the_switch_still_seeds_and_so_reaches_the_database()
    {
        // The test stack runs as Staging/CI with the switch on: it must still seed there, so it reaches the (absent) database.
        var act = () => Seeder(Environments.Staging, new CapturingLogger()).SeedAsync("true", CancellationToken.None);

        await act.Should().ThrowAsync<InvalidOperationException>();
    }

    private static BlankTestUserSeeder Seeder(string environmentName, CapturingLogger log) =>
        new(
            new UserDbContext(new DbContextOptionsBuilder<UserDbContext>().Options),
            new NeverHasher(),
            new TestEnvironment(environmentName),
            log);

    private sealed class NeverHasher : IPasswordHasher
    {
        public string Hash(string password) => throw new InvalidOperationException("the seeder hashed a password");

        public bool Verify(string password, string hash) => throw new InvalidOperationException("the seeder checked a password");
    }

    private sealed class TestEnvironment(string name) : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = name;
        public string ApplicationName { get; set; } = "AgriSync.Bootstrapper";
        public string ContentRootPath { get; set; } = AppContext.BaseDirectory;
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class CapturingLogger : ILogger<BlankTestUserSeeder>
    {
        public List<(LogLevel Level, string Message)> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter) =>
            Entries.Add((logLevel, formatter(state, exception)));
    }
}
