-- spec: r14-test-build-review-repair-plan-2026-12-14 (R17 release review 19 Dec 2026, item A1)
--
-- ONE-TIME production change: the schema's objects stop belonging to the API's own role.
--
-- Until R17 the API applied every migration at boot as agrisync_app, so agrisync_app OWNS (almost) every table, view, sequence,
-- function and type in the app schemas, and the database itself. An owner can grant itself back anything a migration revoked
-- (the append-only ledger REVOKEs of 20261017080742 were therefore soft), owns DROP TABLE, and bypasses ENABLE-only row security.
-- And the R17 migration AddScheduleTotals refuses to run when its owner is a role the API's role belongs to, which stopped the
-- first R17 boot half-migrated.
--
-- After this script:
--   * agrisync_owner (NOLOGIN) owns every object agrisync_app owned in this database, the database included (so it also holds
--     public through pg_database_owner); objects in the app schemas owned by any other role the executor may act for move too;
--   * agrisync_app is no member of agrisync_owner (the DBA-prep grant of 2026-05-24 is revoked; nothing at runtime needs it: only
--     the long-applied BootstrapDbRoles migration did);
--   * agrisync_app keeps EXACTLY the runtime part of what it held directly on those objects (tables SELECT/INSERT/UPDATE/DELETE,
--     sequences USAGE/SELECT/UPDATE, functions EXECUTE, schemas USAGE, the database CONNECT/TEMPORARY, types USAGE, and the same
--     column grants), measured before the move: a privilege a migration revoked from it stays revoked, and now it cannot re-grant it;
--     owner-only powers (TRUNCATE, REFERENCES, TRIGGER, CREATE, ALTER, DROP) are gone;
--   * default privileges FOR ROLE agrisync_owner give agrisync_app SELECT/INSERT/UPDATE/DELETE on new tables and USAGE/SELECT/UPDATE
--     on new sequences in the app schemas, and repeat every other grantee's default (agrisync_readonly, mis_reader) agrisync_app had;
--   * the login running it (agrisync_admin, also the API's privileged connection: erasure, retention sweep, export, control room)
--     has been MEASURED to read past row-level security on every table that has it, before the move (reported) and after it
--     (check 5h, which refuses): that property is observed on production, not explained, so it is checked, never assumed.
-- The boot migrations then run as agrisync_owner (StartupMigrations; Migrations__OwnerRole=agrisync_owner through
-- ConnectionStrings__ShramSafalDb_Migration, the agrisync_admin login). StartupMigrations REFUSES to migrate while any app-schema
-- object still belongs to another role, or while agrisync_app is a member of agrisync_owner, so forgetting this script stops the
-- boot before anything is applied.
--
-- HOW TO RUN (see README.md in this folder, "Migration role", for when):
--   psql "<agrisync_admin connection to the agrisync database>" -v ON_ERROR_STOP=1 -v dry_run=1 -f move-ownership-to-agrisync-owner.sql
--   (dry_run=1 does everything, runs every check, prints the report, then ROLLS BACK; drop -v dry_run=1 to COMMIT)
-- Run it as the RDS master login (agrisync_admin): it must be a member of agrisync_app and of agrisync_owner (it is, since the
-- DBA-prep of 2026-05-24) and hold ADMIN on agrisync_owner (it created it). One transaction: any failed check rolls back all of it.
-- It takes an ACCESS EXCLUSIVE lock on every object it moves (a few seconds); lock_timeout makes it fail instead of queueing.
--
-- UNDO (before any R17 migration ran): REASSIGN OWNED BY agrisync_owner TO agrisync_app; GRANT agrisync_owner TO agrisync_app;
-- in the same database, as the same login. After R17 migrations ran, roll back from the pre-deploy snapshot instead (E8).

\set ON_ERROR_STOP on
\if :{?dry_run}
\else
\set dry_run 0
\endif

BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL client_min_messages = notice;

-- 0. Preconditions ---------------------------------------------------------------------------------------------------------------
DO $pre$
BEGIN
    IF current_database() <> 'agrisync' THEN
        RAISE EXCEPTION 'move-ownership refused: connected to database %, not agrisync.', current_database();
    END IF;
    IF current_user IN ('agrisync_app', 'agrisync_owner', 'agrisync_readonly') THEN
        RAISE EXCEPTION 'move-ownership refused: run it as the master login (agrisync_admin), not as %.', current_user;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_app') THEN
        RAISE EXCEPTION 'move-ownership refused: role agrisync_app does not exist.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_owner') THEN
        CREATE ROLE agrisync_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
        RAISE NOTICE 'created role agrisync_owner (NOLOGIN)';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_owner' AND (rolcanlogin OR rolsuper OR rolbypassrls)) THEN
        RAISE EXCEPTION 'move-ownership refused: agrisync_owner must be NOLOGIN, not superuser and not BYPASSRLS.';
    END IF;
    IF NOT pg_has_role(current_user, 'agrisync_owner', 'MEMBER') THEN
        EXECUTE format('GRANT agrisync_owner TO %I', current_user);
    END IF;
    IF NOT pg_has_role(current_user, 'agrisync_app', 'MEMBER') THEN
        EXECUTE format('GRANT agrisync_app TO %I', current_user);
    END IF;
END
$pre$;

-- 1. Measure, before anything moves ----------------------------------------------------------------------------------------------
-- What agrisync_app holds DIRECTLY on each object it owns (an owner with no explicit ACL holds the owner default).
CREATE TEMP TABLE r17_app_privs ON COMMIT DROP AS
WITH app AS (SELECT oid FROM pg_roles WHERE rolname = 'agrisync_app')
SELECT 'rel'::text AS kind, c.oid, 0::int2 AS attnum, c.relkind::text AS sub, a.privilege_type
  FROM pg_class c CROSS JOIN app
 CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault(CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END::"char", c.relowner))) a
 WHERE c.relowner = app.oid AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f') AND a.grantee = app.oid
UNION ALL
SELECT 'col', c.oid, att.attnum, c.relkind::text, a.privilege_type
  FROM pg_class c JOIN pg_attribute att ON att.attrelid = c.oid CROSS JOIN app
 CROSS JOIN LATERAL aclexplode(att.attacl) a
 WHERE c.relowner = app.oid AND att.attacl IS NOT NULL AND NOT att.attisdropped AND a.grantee = app.oid
UNION ALL
SELECT 'fn', p.oid, 0, p.prokind::text, a.privilege_type
  FROM pg_proc p CROSS JOIN app
 CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
 WHERE p.proowner = app.oid AND a.grantee = app.oid
UNION ALL
SELECT 'schema', n.oid, 0, '', a.privilege_type
  FROM pg_namespace n CROSS JOIN app
 CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a
 WHERE n.nspowner = app.oid AND a.grantee = app.oid
UNION ALL
SELECT 'db', d.oid, 0, '', a.privilege_type
  FROM pg_database d CROSS JOIN app
 CROSS JOIN LATERAL aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) a
 WHERE d.datname = current_database() AND d.datdba = app.oid AND a.grantee = app.oid
UNION ALL
SELECT 'type', t.oid, 0, t.typtype::text, a.privilege_type
  FROM pg_type t CROSS JOIN app
 CROSS JOIN LATERAL aclexplode(COALESCE(t.typacl, acldefault('T', t.typowner))) a
 WHERE t.typowner = app.oid AND a.grantee = app.oid
   AND t.typrelid = 0 AND t.typtype IN ('b', 'd', 'e', 'r')
   AND NOT EXISTS (SELECT 1 FROM pg_type e WHERE e.typarray = t.oid);

-- The part of it the running API needs. Everything else (TRUNCATE, REFERENCES, TRIGGER, CREATE, MAINTAIN) is an owner's power.
CREATE TEMP TABLE r17_app_keep ON COMMIT DROP AS
SELECT * FROM r17_app_privs p
 WHERE (p.kind = 'rel' AND p.sub <> 'S' AND p.privilege_type IN ('SELECT', 'INSERT', 'UPDATE', 'DELETE'))
    OR (p.kind = 'rel' AND p.sub = 'S' AND p.privilege_type IN ('USAGE', 'SELECT', 'UPDATE'))
    OR (p.kind = 'col' AND p.privilege_type IN ('SELECT', 'INSERT', 'UPDATE'))
    OR (p.kind = 'fn' AND p.privilege_type = 'EXECUTE')
    OR (p.kind = 'schema' AND p.privilege_type = 'USAGE')
    OR (p.kind = 'db' AND p.privilege_type IN ('CONNECT', 'TEMPORARY'))
    OR (p.kind = 'type' AND p.privilege_type = 'USAGE');

CREATE TEMP TABLE r17_rls_before ON COMMIT DROP AS
SELECT c.oid, c.relrowsecurity, c.relforcerowsecurity
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis') AND c.relkind IN ('r', 'p');

-- The tables row-level security filters for THIS login. It is the login of the API's privileged connection
-- (ConnectionStrings__ShramSafalDb_Migration, ShramSafalAdminDbContextFactory): account erasure (ErasureWorker, WorkerPersonErasure),
-- the retention sweep (RetentionSweepWorker, PersonalInvitationPeople), the data export and the control room read and write every
-- farm through it with no tenant setting, the privacy workers under SET LOCAL row_security = off, which makes a filtered statement
-- fail ("query would be affected by row-level security policy"). On production this login is neither superuser nor BYPASSRLS,
-- and the tables are FORCE ROW LEVEL SECURITY, yet it was MEASURED unfiltered (Gate P, 2026-08-25: row_security_active() false,
-- SET row_security = off succeeds). Why is not established (RDS's rds_superuser carries neither attribute), so it is measured
-- here, before the move (the live server today) and again after it (check 5h), never assumed.
CREATE TEMP TABLE r17_login_filtered_before ON COMMIT DROP AS
SELECT c.oid
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis') AND c.relkind IN ('r', 'p')
   AND c.relrowsecurity AND row_security_active(c.oid);

DO $report$
DECLARE r record;
BEGIN
    FOR r IN SELECT kind, count(DISTINCT oid) AS objects, count(*) AS privileges FROM r17_app_privs GROUP BY kind ORDER BY kind LOOP
        RAISE NOTICE 'before: agrisync_app owns % % object(s) and holds % direct privilege(s) on them', r.objects, r.kind, r.privileges;
    END LOOP;
    RAISE NOTICE 'before: % of them kept for the running API', (SELECT count(*) FROM r17_app_keep);
    RAISE NOTICE 'before: row-level security filters this login (%) on % of % table(s) that have it (first: %)',
        current_user, (SELECT count(*) FROM r17_login_filtered_before), (SELECT count(*) FROM r17_rls_before WHERE relrowsecurity),
        COALESCE((SELECT min(oid::regclass::text) FROM r17_login_filtered_before), 'none');
END
$report$;

-- 2. Move ownership -------------------------------------------------------------------------------------------------------------
REASSIGN OWNED BY agrisync_app TO agrisync_owner;

-- Anything else in the app schemas that does not belong to agrisync_owner (an object made by hand as another login): move it too,
-- or stop. Extension members stay with their extension.
DO $sweep$
DECLARE
    r record;
    v_moved int := 0;
BEGIN
    FOR r IN
        SELECT c.oid, n.nspname, c.relname, c.relkind, pg_get_userbyid(c.relowner) AS owner
          FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis')
           AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
           AND c.relowner <> 'agrisync_owner'::regrole
           AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
           -- a sequence owned by a table column moves with its table
           AND NOT (c.relkind = 'S' AND EXISTS (SELECT 1 FROM pg_depend d
                     WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.refclassid = 'pg_class'::regclass AND d.deptype IN ('a', 'i')))
           -- a partition's parent moves first; ALTER TABLE on a parent does not recurse, so each one is listed
         ORDER BY c.relkind DESC, n.nspname, c.relname
    LOOP
        IF NOT pg_has_role(current_user, r.owner, 'USAGE') THEN
            RAISE EXCEPTION 'move-ownership refused: %.% belongs to %, a role this login cannot act for. Move it by hand first.', r.nspname, r.relname, r.owner;
        END IF;
        EXECUTE format('ALTER %s %I.%I OWNER TO agrisync_owner',
            CASE r.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' WHEN 'f' THEN 'FOREIGN TABLE' ELSE 'TABLE' END,
            r.nspname, r.relname);
        v_moved := v_moved + 1;
        RAISE NOTICE 'moved %.% from % to agrisync_owner', r.nspname, r.relname, r.owner;
    END LOOP;
    RAISE NOTICE 'sweep: % object(s) not owned by agrisync_app moved to agrisync_owner', v_moved;
END
$sweep$;

-- The DBA-prep grant (2026-05-24) made agrisync_app a member of agrisync_owner: with it the API's role would inherit everything
-- the owner holds. Nothing at runtime needs it.
DO $member$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_auth_members m
                WHERE m.roleid = 'agrisync_owner'::regrole AND m.member = 'agrisync_app'::regrole) THEN
        REVOKE agrisync_owner FROM agrisync_app;
        RAISE NOTICE 'revoked membership of agrisync_app in agrisync_owner';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_readonly')
       AND EXISTS (SELECT 1 FROM pg_auth_members m
                    WHERE m.roleid = 'agrisync_owner'::regrole AND m.member = 'agrisync_readonly'::regrole) THEN
        REVOKE agrisync_owner FROM agrisync_readonly;
        RAISE NOTICE 'revoked membership of agrisync_readonly in agrisync_owner';
    END IF;
END
$member$;

-- 3. Give the running API back exactly its runtime part, as the new owner ----------------------------------------------------------
-- The statements are built first (the measurement tables belong to this login), then issued under SET ROLE agrisync_owner so the
-- owner is recorded as the grantor whatever this login's membership options are.
DO $regrant$
DECLARE
    r record;
    v_statements text[] := ARRAY[]::text[];
    v_statement text;
BEGIN
    FOR r IN
        SELECT k.kind, k.oid, k.sub, string_agg(k.privilege_type, ', ' ORDER BY k.privilege_type) AS privs
          FROM r17_app_keep k WHERE k.kind <> 'col' GROUP BY k.kind, k.oid, k.sub
    LOOP
        v_statements := v_statements || CASE r.kind
            WHEN 'rel' THEN format('GRANT %s ON %s %s TO agrisync_app', r.privs, CASE WHEN r.sub = 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, r.oid::regclass)
            WHEN 'fn' THEN format('GRANT %s ON ROUTINE %s TO agrisync_app', r.privs, r.oid::regprocedure)
            WHEN 'schema' THEN format('GRANT %s ON SCHEMA %I TO agrisync_app', r.privs, (SELECT nspname FROM pg_namespace WHERE oid = r.oid))
            WHEN 'db' THEN format('GRANT %s ON DATABASE %I TO agrisync_app', r.privs, current_database())
            WHEN 'type' THEN format('GRANT %s ON TYPE %s TO agrisync_app', r.privs, r.oid::regtype)
        END;
    END LOOP;
    FOR r IN
        SELECT k.oid, k.privilege_type, string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) AS cols
          FROM r17_app_keep k JOIN pg_attribute a ON a.attrelid = k.oid AND a.attnum = k.attnum
         WHERE k.kind = 'col' GROUP BY k.oid, k.privilege_type
    LOOP
        v_statements := v_statements || format('GRANT %s (%s) ON TABLE %s TO agrisync_app', r.privilege_type, r.cols, r.oid::regclass);
    END LOOP;

    SET LOCAL ROLE agrisync_owner;
    FOREACH v_statement IN ARRAY v_statements LOOP
        EXECUTE v_statement;
    END LOOP;
    RESET ROLE;
    RAISE NOTICE 'regrant: % GRANT statement(s) issued as agrisync_owner', cardinality(v_statements);
END
$regrant$;

-- 4. Default privileges for what later migrations make (they now run as agrisync_owner) --------------------------------------------
DO $defaults$
DECLARE
    s text;
    r record;
BEGIN
    FOREACH s IN ARRAY ARRAY['public', 'ssf', 'accounts', 'analytics', 'mis'] LOOP
        IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = s) THEN
            EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE agrisync_owner IN SCHEMA %I GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO agrisync_app', s);
            EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE agrisync_owner IN SCHEMA %I GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO agrisync_app', s);
        END IF;
    END LOOP;

    -- Every other grantee's default agrisync_app had (agrisync_readonly in ssf, mis_reader in mis and analytics), for the new owner.
    FOR r IN
        SELECT d.defaclnamespace, d.defaclobjtype, a.grantee, string_agg(a.privilege_type, ', ' ORDER BY a.privilege_type) AS privs
          FROM pg_default_acl d CROSS JOIN LATERAL aclexplode(d.defaclacl) a
         WHERE d.defaclrole = 'agrisync_app'::regrole AND a.grantee <> 'agrisync_app'::regrole
         GROUP BY d.defaclnamespace, d.defaclobjtype, a.grantee
    LOOP
        EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE agrisync_owner %s GRANT %s ON %s TO %s',
            CASE WHEN r.defaclnamespace = 0 THEN '' ELSE format('IN SCHEMA %I', (SELECT nspname FROM pg_namespace WHERE oid = r.defaclnamespace)) END,
            r.privs,
            CASE r.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES' WHEN 'f' THEN 'FUNCTIONS' WHEN 'T' THEN 'TYPES' WHEN 'n' THEN 'SCHEMAS' END,
            CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(r.grantee)) END);
        RAISE NOTICE 'default copied for agrisync_owner: % on % to %', r.privs, r.defaclobjtype,
            CASE WHEN r.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r.grantee) END;
    END LOOP;
END
$defaults$;

-- 5. Checks: every one RAISES (and so rolls everything back) when it does not hold --------------------------------------------------
DO $check$
DECLARE
    v_left bigint;
    v_first text;
BEGIN
    -- 5a. agrisync_app owns nothing in this database any more.
    SELECT count(*) INTO v_left FROM pg_shdepend
     WHERE refobjid = 'agrisync_app'::regrole AND deptype = 'o'
       AND dbid IN (0, (SELECT oid FROM pg_database WHERE datname = current_database()))
       AND classid <> 'pg_default_acl'::regclass;
    IF v_left <> 0 THEN
        RAISE EXCEPTION 'check 5a failed: agrisync_app still owns % object(s).', v_left;
    END IF;

    -- 5b. every relation in the app schemas belongs to agrisync_owner (what StartupMigrations checks before it migrates).
    SELECT count(*), min(n.nspname || '.' || c.relname || ' (' || pg_get_userbyid(c.relowner) || ')') INTO v_left, v_first
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis') AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f', 'i', 'I')
       AND c.relowner <> 'agrisync_owner'::regrole
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e');
    IF v_left <> 0 THEN
        RAISE EXCEPTION 'check 5b failed: % relation(s) in the app schemas do not belong to agrisync_owner (first: %).', v_left, v_first;
    END IF;
    IF (SELECT datdba FROM pg_database WHERE datname = current_database()) <> 'agrisync_owner'::regrole THEN
        RAISE EXCEPTION 'check 5b failed: the database does not belong to agrisync_owner.';
    END IF;

    -- 5c. the API's role (and the read-only role) do not belong to the owner role.
    IF pg_has_role('agrisync_app', 'agrisync_owner', 'MEMBER') THEN
        RAISE EXCEPTION 'check 5c failed: agrisync_app is still a member of agrisync_owner.';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agrisync_readonly') AND pg_has_role('agrisync_readonly', 'agrisync_owner', 'MEMBER') THEN
        RAISE EXCEPTION 'check 5c failed: agrisync_readonly is a member of agrisync_owner.';
    END IF;

    -- 5d. agrisync_app now holds exactly the kept part on every object it owned: nothing lost, nothing regained.
    CREATE TEMP TABLE r17_app_after ON COMMIT DROP AS
    WITH app AS (SELECT oid FROM pg_roles WHERE rolname = 'agrisync_app'),
         objs AS (SELECT DISTINCT kind, oid, attnum, sub FROM r17_app_privs)
    SELECT o.kind, o.oid, o.attnum, o.sub, a.privilege_type
      FROM objs o CROSS JOIN app
      JOIN LATERAL (
            SELECT x.grantee, x.privilege_type FROM pg_class c, aclexplode(COALESCE(c.relacl,
                   acldefault(CASE WHEN c.relkind = 'S' THEN 's' ELSE 'r' END::"char", c.relowner))) x
             WHERE o.kind = 'rel' AND c.oid = o.oid
            UNION ALL
            SELECT x.grantee, x.privilege_type FROM pg_attribute att, aclexplode(att.attacl) x
             WHERE o.kind = 'col' AND att.attrelid = o.oid AND att.attnum = o.attnum AND att.attacl IS NOT NULL
            UNION ALL
            SELECT x.grantee, x.privilege_type FROM pg_proc p, aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) x
             WHERE o.kind = 'fn' AND p.oid = o.oid
            UNION ALL
            SELECT x.grantee, x.privilege_type FROM pg_namespace n, aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) x
             WHERE o.kind = 'schema' AND n.oid = o.oid
            UNION ALL
            SELECT x.grantee, x.privilege_type FROM pg_database d, aclexplode(COALESCE(d.datacl, acldefault('d', d.datdba))) x
             WHERE o.kind = 'db' AND d.oid = o.oid
            UNION ALL
            SELECT x.grantee, x.privilege_type FROM pg_type t, aclexplode(COALESCE(t.typacl, acldefault('T', t.typowner))) x
             WHERE o.kind = 'type' AND t.oid = o.oid
      ) a ON a.grantee = app.oid;

    SELECT count(*), min(kind || ' ' || oid || ' ' || privilege_type) INTO v_left, v_first
      FROM ((SELECT kind, oid, attnum, privilege_type FROM r17_app_keep EXCEPT SELECT kind, oid, attnum, privilege_type FROM r17_app_after)
            UNION ALL
            (SELECT kind, oid, attnum, privilege_type FROM r17_app_after EXCEPT SELECT kind, oid, attnum, privilege_type FROM r17_app_keep)) diff;
    IF v_left <> 0 THEN
        RAISE EXCEPTION 'check 5d failed: % privilege(s) of agrisync_app differ from the kept set (first: %).', v_left, v_first;
    END IF;

    -- 5e. effective, inheritance included: no table the API could not UPDATE/DELETE before can be updated or deleted now, and
    --     nothing can be truncated.
    SELECT count(*), min(c.oid::regclass::text) INTO v_left, v_first
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis') AND c.relkind IN ('r', 'p')
       AND (has_table_privilege('agrisync_app', c.oid, 'TRUNCATE')
            OR (has_table_privilege('agrisync_app', c.oid, 'UPDATE')
                AND EXISTS (SELECT 1 FROM r17_app_privs p WHERE p.kind = 'rel' AND p.oid = c.oid)
                AND NOT EXISTS (SELECT 1 FROM r17_app_privs p WHERE p.kind = 'rel' AND p.oid = c.oid AND p.privilege_type = 'UPDATE'))
            OR (has_table_privilege('agrisync_app', c.oid, 'DELETE')
                AND EXISTS (SELECT 1 FROM r17_app_privs p WHERE p.kind = 'rel' AND p.oid = c.oid)
                AND NOT EXISTS (SELECT 1 FROM r17_app_privs p WHERE p.kind = 'rel' AND p.oid = c.oid AND p.privilege_type = 'DELETE')));
    IF v_left <> 0 THEN
        RAISE EXCEPTION 'check 5e failed: agrisync_app gained TRUNCATE, or an UPDATE/DELETE it did not hold, on % table(s) (first: %).', v_left, v_first;
    END IF;

    -- 5f. the API's role can create nothing in the app schemas or the database.
    SELECT count(*), min(nspname) INTO v_left, v_first FROM pg_namespace
     WHERE nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis') AND has_schema_privilege('agrisync_app', oid, 'CREATE');
    IF v_left <> 0 THEN
        RAISE EXCEPTION 'check 5f failed: agrisync_app may still CREATE in schema % (and % more).', v_first, v_left - 1;
    END IF;
    IF has_database_privilege('agrisync_app', current_database(), 'CREATE') THEN
        RAISE EXCEPTION 'check 5f failed: agrisync_app may still CREATE in the database.';
    END IF;

    -- 5g. row security flags did not move.
    SELECT count(*) INTO v_left FROM r17_rls_before b JOIN pg_class c ON c.oid = b.oid
     WHERE c.relrowsecurity <> b.relrowsecurity OR c.relforcerowsecurity <> b.relforcerowsecurity;
    IF v_left <> 0 THEN
        RAISE EXCEPTION 'check 5g failed: row security changed on % table(s).', v_left;
    END IF;

    -- 5h. this login (the API's privileged connection, see step 1) still reads past row-level security on every table that
    --     has it, after the move. Filtered, account erasure and the retention sweep fail on every pass, and the data export
    --     and the control room see nothing.
    SELECT count(*), min(c.oid::regclass::text) INTO v_left, v_first
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis') AND c.relkind IN ('r', 'p')
       AND c.relrowsecurity AND row_security_active(c.oid);
    IF v_left <> 0 THEN
        RAISE EXCEPTION 'check 5h failed: row-level security filters this login (%) on % table(s) after the move (first: %); before the move it filtered %.',
            current_user, v_left, v_first, (SELECT count(*) FROM r17_login_filtered_before)
            USING HINT = 'This login is ConnectionStrings__ShramSafalDb_Migration, the API''s privileged connection: filtered, account '
                || 'erasure and the retention sweep fail and the export and control room see nothing. Do not deploy. Production '
                || 'measured it unfiltered on 2026-08-25 (Gate P); find out what changed. A rehearsal on plain Postgres stands in '
                || 'for that measured property with BYPASSRLS on its agrisync_admin.';
    END IF;

    RAISE NOTICE 'checks 5a-5h hold';
END
$check$;

-- 6. Report: tables with row security ENABLED but not FORCED. As their owner agrisync_app skipped their policies; now it does not.
SELECT c.oid::regclass AS enabled_not_forced_now_applies_to_agrisync_app,
       (SELECT count(*) FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('public', 'ssf', 'accounts', 'analytics', 'mis') AND c.relkind IN ('r', 'p')
   AND c.relrowsecurity AND NOT c.relforcerowsecurity
 ORDER BY 1;

\if :dry_run
\echo 'dry_run=1: every check held; ROLLING BACK, nothing was changed.'
ROLLBACK;
\else
COMMIT;
\echo 'committed: agrisync_owner owns the schema; agrisync_app holds only its runtime privileges.'
\endif
