import { Router } from "express";

import { requirePermission } from "../../auth/authenticate.js";
import type { PrismaClient } from "../../db/client.js";
import { forbidden, HttpError, unauthorized } from "../../errors.js";
import { deleteAccount, deleteAccountSchema } from "./account-deletion.service.js";
import type { AuthUserAdmin } from "./auth-admin.js";
import { getProfile, setOwnAdminRole, updateProfile, updateProfileSchema } from "./me.service.js";

const selfAdminDisabled = () =>
  forbidden(
    "SELF_ADMIN_DISABLED",
    "Becoming an administrator is not available in this environment",
  );

/**
 * Rutas del usuario autenticado. Deben montarse detrás del middleware `authenticate`.
 * `selfAdminAvailable` activa la función de demostración «hazte administrador». Sin `authAdmin`
 * (falta la clave secreta de Supabase) no se puede eliminar la cuenta: responde 503.
 */
export function createMeRouter(
  prisma: PrismaClient,
  selfAdminAvailable = false,
  ownerEmail?: string,
  authAdmin?: AuthUserAdmin,
): Router {
  const router = Router();

  router.get("/", requirePermission("profile:read:own"), async (req, res) => {
    if (!req.auth) throw unauthorized();
    res.json({ data: await getProfile(prisma, req.auth.userId, selfAdminAvailable, ownerEmail) });
  });

  router.patch("/", requirePermission("profile:update:own"), async (req, res) => {
    if (!req.auth) throw unauthorized();
    const input = updateProfileSchema.parse(req.body);
    res.json({
      data: await updateProfile(prisma, req.auth.userId, input, selfAdminAvailable, ownerEmail),
    });
  });

  router.delete("/", requirePermission("profile:update:own"), async (req, res) => {
    if (!req.auth) throw unauthorized();
    deleteAccountSchema.parse(req.body);
    if (!authAdmin) {
      throw new HttpError(
        503,
        "ACCOUNT_DELETION_UNAVAILABLE",
        "Account deletion is not available right now",
      );
    }
    const { authUserDeleted } = await deleteAccount(prisma, authAdmin, req.auth.userId, ownerEmail);
    if (!authUserDeleted) {
      req.log.warn(
        "Account deleted but the identity provider user remains (run accounts:purge-auth)",
      );
    }
    res.status(204).end();
  });

  router.put("/admin-role", requirePermission("profile:update:own"), async (req, res) => {
    if (!req.auth) throw unauthorized();
    if (!selfAdminAvailable) throw selfAdminDisabled();
    res.json({ data: await setOwnAdminRole(prisma, req.auth.userId, true, ownerEmail) });
  });

  router.delete("/admin-role", requirePermission("profile:update:own"), async (req, res) => {
    if (!req.auth) throw unauthorized();
    if (!selfAdminAvailable) throw selfAdminDisabled();
    res.json({ data: await setOwnAdminRole(prisma, req.auth.userId, false, ownerEmail) });
  });

  return router;
}
