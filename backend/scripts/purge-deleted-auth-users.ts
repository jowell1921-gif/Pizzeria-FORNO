/**
 * Borra de Supabase Auth los usuarios de las cuentas que los clientes han eliminado. Normalmente lo
 * hace el propio servidor al eliminar la cuenta; esto lo reintenta si Supabase falló en ese momento.
 * Se puede repetir sin riesgo: un usuario que ya no existe cuenta como borrado.
 *
 *   npm run accounts:purge-auth
 *
 * Necesita DATABASE_URL, SUPABASE_URL y SUPABASE_SECRET_KEY.
 */
import { createPrismaClient } from "../src/db/client.js";
import { purgeDeletedAuthUsers } from "../src/modules/me/account-deletion.service.js";
import { createSupabaseAuthAdmin } from "../src/modules/me/auth-admin.js";

const databaseUrl = process.env["DATABASE_URL"];
const supabaseUrl = process.env["SUPABASE_URL"]?.replace(/\/+$/, "");
const secretKey = process.env["SUPABASE_SECRET_KEY"];
if (!databaseUrl || !supabaseUrl || !secretKey) {
  console.error("Faltan DATABASE_URL, SUPABASE_URL o SUPABASE_SECRET_KEY.");
  process.exit(1);
}

const prisma = createPrismaClient(databaseUrl);
try {
  const result = await purgeDeletedAuthUsers(
    prisma,
    createSupabaseAuthAdmin({ url: supabaseUrl, secretKey }),
  );
  console.log(
    `Cuentas eliminadas revisadas: ${result.deleted} borradas, ${result.failed} con error.`,
  );
  if (result.failed > 0) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
