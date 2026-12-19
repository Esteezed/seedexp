// Photographie de tout ce qui décide d'un accès, pour les tables de db/acces.sql.
// Prise une fois juste après db/acces.sql, puis comparée à la base complète :
// db/schema.sql ne doit rien y avoir changé (règle 2 de CLAUDE.md).
import type { Sql } from 'postgres';

export type AccessSnapshot = {
  tables: string[];
  tableFlags: unknown[];
  tableGrants: unknown[];
  columnGrants: unknown[];
  policies: unknown[];
  authzFunctions: unknown[];
  roles: unknown[];
  memberships: unknown[];
  schemaGrants: unknown[];
  defaultPrivileges: unknown[];
};

/** Tables présentes dans le schéma public, triées. */
export async function publicTables(sql: Sql): Promise<string[]> {
  const rows = await sql<{ relname: string }[]>`
    SELECT relname FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
    ORDER BY relname`;
  return rows.map((r) => r.relname);
}

export async function accessSnapshot(sql: Sql, tables: string[]): Promise<AccessSnapshot> {
  const tableFlags = await sql`
    SELECT relname, relrowsecurity, relforcerowsecurity, pg_get_userbyid(relowner) AS owner
    FROM pg_class
    WHERE relnamespace = 'public'::regnamespace AND relname IN ${sql(tables)}
    ORDER BY relname`;
  const tableGrants = await sql`
    SELECT c.relname, x.grantee::regrole::text AS grantee, x.privilege_type, x.is_grantable
    FROM pg_class c, aclexplode(c.relacl) x
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ${sql(tables)}
    ORDER BY 1, 2, 3`;
  const columnGrants = await sql`
    SELECT c.relname, a.attname, x.grantee::regrole::text AS grantee, x.privilege_type, x.is_grantable
    FROM pg_class c
    JOIN pg_attribute a ON a.attrelid = c.oid
    CROSS JOIN aclexplode(a.attacl) x
    WHERE c.relnamespace = 'public'::regnamespace AND c.relname IN ${sql(tables)}
    ORDER BY 1, 2, 3, 4`;
  const policies = await sql`
    SELECT tablename, policyname, permissive, roles::text AS roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public' AND tablename IN ${sql(tables)}
    ORDER BY 1, 2`;
  const authzFunctions = await sql`
    SELECT p.oid::regprocedure::text AS signature, pg_get_functiondef(p.oid) AS definition,
           p.proacl::text AS acl
    FROM pg_proc p
    WHERE p.pronamespace = 'authz'::regnamespace
    ORDER BY 1`;
  const roles = await sql`
    SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin,
           rolreplication, rolbypassrls
    FROM pg_roles WHERE rolname LIKE 'app\_%'
    ORDER BY 1`;
  const memberships = await sql`
    SELECT r.rolname AS role, m.rolname AS member, am.admin_option, am.inherit_option, am.set_option
    FROM pg_auth_members am
    JOIN pg_roles r ON r.oid = am.roleid
    JOIN pg_roles m ON m.oid = am.member
    WHERE r.rolname LIKE 'app\_%' OR m.rolname LIKE 'app\_%'
    ORDER BY 1, 2`;
  const schemaGrants = await sql`
    SELECT n.nspname, x.grantee::regrole::text AS grantee, x.privilege_type
    FROM pg_namespace n, aclexplode(n.nspacl) x
    WHERE n.nspname IN ('public', 'authz')
    ORDER BY 1, 2, 3`;
  const defaultPrivileges = await sql`
    SELECT defaclrole::regrole::text AS role, defaclnamespace, defaclobjtype, defaclacl::text AS acl
    FROM pg_default_acl
    ORDER BY 1, 2, 3`;

  // JSON pour comparer des valeurs simples, quel que soit le type renvoyé par le pilote
  const plain = (rows: unknown[]) => JSON.parse(JSON.stringify(rows)) as unknown[];
  return {
    tables,
    tableFlags: plain(tableFlags),
    tableGrants: plain(tableGrants),
    columnGrants: plain(columnGrants),
    policies: plain(policies),
    authzFunctions: plain(authzFunctions),
    roles: plain(roles),
    memberships: plain(memberships),
    schemaGrants: plain(schemaGrants),
    defaultPrivileges: plain(defaultPrivileges),
  };
}
