// spec: dfes-input-truth-and-mix-check-2026-11-06 (lane LIB-REGISTER, founder 7 Dec 2026: "All 808 now")
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace ShramSafal.Infrastructure.Persistence.Migrations
{
    /// <summary>
    /// Lets the input library hold a source of kind <c>register</c>: a government list of registered products. The first is
    /// the CIB&amp;RC list of pesticide formulations registered for use in India, updated on 31.03.2026, which joins the library
    /// as source 2.
    ///
    /// <para><b>What changes.</b> One check constraint, <c>ck_input_library_sources_kind</c> on
    /// <c>ssf.input_library_sources</c>, gains the value <c>'register'</c>. No table, column, row, policy or grant changes.</para>
    ///
    /// <para><b>Why a migration and an edit of <c>AddInputLibrary</c>.</b> <c>AddInputLibrary</c> seeds whatever the embedded
    /// <c>catalog.json</c> holds when a database is migrated from empty, and the catalogue now carries the register; so its
    /// constraint text names <c>'register'</c> too, or a fresh database would refuse its own seed. A database that already ran
    /// it (the PC test stack) still holds the old four-kind constraint: this migration widens it there. On a fresh database it
    /// replaces the constraint with the same text. Such a database already migrated gets the register's products through the
    /// intake command (<c>--input-library-intake load sync-contract/reference/inputs/intake-cibrc-registered-2026-03-31.json</c>,
    /// then <c>publish</c>), never through a migration.</para>
    ///
    /// <para><b>Behaviour.</b> Additive. Every row allowed before is allowed after. The deployed binary never writes a source,
    /// so it runs unchanged against the migrated schema.</para>
    ///
    /// <para><b>Down()</b> changes nothing, on purpose. On a database migrated from empty, <c>AddInputLibrary</c> itself creates
    /// the five-kind constraint and seeds the register's source row, so Up() changed nothing there and narrowing the constraint
    /// would refuse that seeded row. On an older database, narrowing it would refuse once the intake has loaded the register.
    /// The constraint goes with its table when <c>AddInputLibrary</c> is reverted, so migrating down past both leaves no trace.
    /// This keeps the suites that revert and re-apply migrations mid-proof working.</para>
    /// </summary>
    /// <remarks>
    /// The model snapshot changes by the constraint text alone, and no other part of the model, so this migration is written by
    /// hand without a Designer file, like the other single-statement migrations here.
    /// </remarks>
    [DbContext(typeof(ShramSafalDbContext))]
    [Migration(MigrationId)]
    public partial class AllowRegisterLibrarySource : Migration
    {
        public const string MigrationId = "20261207160000_AllowRegisterLibrarySource";

        public const string UpSql =
            """
            ALTER TABLE ssf.input_library_sources DROP CONSTRAINT IF EXISTS ck_input_library_sources_kind;
            ALTER TABLE ssf.input_library_sources ADD CONSTRAINT ck_input_library_sources_kind
                CHECK (kind IN ('guide','company-list','university','label','register'));
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder) => migrationBuilder.Sql(UpSql);

        /// <inheritdoc />
        /// <remarks>Changes nothing: see the class summary.</remarks>
        protected override void Down(MigrationBuilder migrationBuilder)
        {
        }
    }
}
