import { z } from "zod";

import { canEditContent } from "../../auth/permissions.js";
import type { PrismaClient } from "../../db/client.js";
import type { OrderStatus } from "../../generated/prisma/enums.js";
import { conflict } from "../../errors.js";
import { recordAudit } from "../../utils/audit.js";
import type { AuthUserAdmin } from "./auth-admin.js";

/** Palabra que el cliente escribe para confirmar: una llamada accidental no basta para borrar. */
export const DELETE_ACCOUNT_CONFIRMATION = "ELIMINAR";

export const deleteAccountSchema = z
  .object({ confirm: z.literal(DELETE_ACCOUNT_CONFIRMATION) })
  .strict();

/** Mientras haya un pedido en uno de estos estados la cuenta no se puede eliminar. */
export const ACTIVE_ORDER_STATUSES: OrderStatus[] = [
  "PENDING_PAYMENT",
  "NEW",
  "ACCEPTED",
  "PREPARING",
  "READY",
  "OUT_FOR_DELIVERY",
];

export const DELETED_NAME = "Cliente eliminado";
const DELETED_PROFILE_NAME = "Cuenta eliminada";
const DELETED_ADDRESS = "Dirección eliminada";
export const DELETED_EMAIL_DOMAIN = "deleted.invalid";

/** Correo anónimo y único que sustituye al real: libera el correo para una cuenta nueva. */
export function anonymousEmail(userId: string): string {
  return `deleted-${userId}@${DELETED_EMAIL_DOMAIN}`;
}

/**
 * Elimina la cuenta del cliente. No se borran filas que la ley obliga a conservar (pedidos, tickets,
 * facturas, pagos, libro de puntos): se anonimizan. Las facturas guardan su propia copia de los datos
 * del cliente y no se tocan. Se borran direcciones, carrito y claves de idempotencia, se cancelan las
 * recompensas sin usar y el perfil queda desactivado (`deletedAt`), lo que bloquea cualquier token
 * que siga vivo.
 *
 * Después se borra el usuario de Supabase Auth. Si eso falla, la cuenta ya está desactivada y
 * anonimizada; `npm run accounts:purge-auth` lo reintenta. Devuelve si el usuario de Supabase se
 * borró.
 */
export async function deleteAccount(
  prisma: PrismaClient,
  authAdmin: AuthUserAdmin,
  userId: string,
  ownerEmail?: string,
): Promise<{ authUserDeleted: boolean }> {
  await prisma.$transaction(async (tx) => {
    const profile = await tx.profile.findUniqueOrThrow({
      where: { id: userId },
      include: { roles: true },
    });
    // Las cuentas del personal se gestionan en el panel: borrarlas dejaría el local sin acceso.
    const isOwner = Boolean(ownerEmail) && canEditContent(profile.email, ownerEmail);
    if (profile.roles.length > 0 || isOwner) {
      throw conflict("STAFF_ACCOUNT", "Staff accounts cannot be deleted from the account page");
    }
    const activeOrders = await tx.order.count({
      where: { userId, status: { in: ACTIVE_ORDER_STATUSES } },
    });
    if (activeOrders > 0) {
      throw conflict("ACTIVE_ORDERS", "The account has orders in progress");
    }

    const now = new Date();
    const email = anonymousEmail(userId);

    await tx.address.deleteMany({ where: { userId } });
    await tx.cart.deleteMany({ where: { userId } });
    await tx.idempotencyRecord.deleteMany({ where: { userId } });
    await tx.rewardRedemption.updateMany({
      where: { userId, status: "AVAILABLE" },
      data: { status: "CANCELLED", cancelledAt: now },
    });

    // Copia del cliente en sus pedidos. Se conservan importes, productos, estados, código postal y
    // ciudad (contabilidad y estadística). Los pedidos a domicilio exigen nombre y dirección.
    await tx.order.updateMany({
      where: { userId },
      data: {
        customerName: DELETED_NAME,
        customerEmail: email,
        customerPhone: null,
        notes: null,
        deliveryLine2: null,
        deliveryNotes: null,
      },
    });
    await tx.order.updateMany({
      where: { userId, type: "DELIVERY" },
      data: { deliveryName: DELETED_NAME, deliveryLine1: DELETED_ADDRESS },
    });

    // Correos al cliente: los pendientes no se envían y en todos se borra el contenido. Cada uno
    // recibe un destinatario anónimo distinto (hay una clave única por pedido, plantilla y
    // destinatario). Los avisos al personal sobre sus pedidos no se tocan.
    const customerEmails = [
      profile.email,
      ...(
        await tx.order.findMany({
          where: { userId },
          distinct: ["customerEmail"],
          select: { customerEmail: true },
        })
      ).map((order) => order.customerEmail),
    ];
    await tx.$executeRaw`
      UPDATE "NotificationLog" AS n
      SET "recipient" = 'deleted-' || n."id" || ${"@" + DELETED_EMAIL_DOMAIN},
          "subject" = NULL, "bodyText" = NULL, "bodyHtml" = NULL,
          "status" = CASE WHEN n."status" = 'PENDING' THEN 'FAILED'::"NotificationStatus" ELSE n."status" END,
          "lastError" = CASE WHEN n."status" = 'PENDING' THEN 'Account deleted' ELSE n."lastError" END,
          "nextAttemptAt" = NULL,
          "updatedAt" = now()
      WHERE n."userId" = ${userId}::uuid
         OR (n."recipient" = ANY(${customerEmails})
             AND n."orderId" IN (SELECT o."id" FROM "Order" o WHERE o."userId" = ${userId}::uuid))`;

    await tx.profile.update({
      where: { id: userId },
      data: {
        email,
        fullName: DELETED_PROFILE_NAME,
        username: null,
        phone: null,
        taxId: null,
        marketingConsent: false,
        marketingConsentAt: null,
        deletedAt: now,
      },
    });

    // Sin datos personales: solo quién (el id, ya anónimo) y qué.
    await recordAudit(tx, {
      actorId: userId,
      action: "account.delete",
      entityType: "Profile",
      entityId: userId,
    });
  });

  try {
    await authAdmin.deleteUser(userId);
    return { authUserDeleted: true };
  } catch {
    // La cuenta ya no se puede usar: el reintento lo hace `npm run accounts:purge-auth`.
    return { authUserDeleted: false };
  }
}

/**
 * Reintenta borrar en Supabase Auth los usuarios de las cuentas eliminadas. Es seguro repetirlo:
 * un usuario que ya no existe cuenta como borrado.
 */
export async function purgeDeletedAuthUsers(
  prisma: PrismaClient,
  authAdmin: AuthUserAdmin,
): Promise<{ deleted: number; failed: number }> {
  const profiles = await prisma.profile.findMany({
    where: { deletedAt: { not: null }, email: { endsWith: `@${DELETED_EMAIL_DOMAIN}` } },
    select: { id: true },
  });
  let failed = 0;
  for (const { id } of profiles) {
    try {
      await authAdmin.deleteUser(id);
    } catch {
      failed += 1;
    }
  }
  return { deleted: profiles.length - failed, failed };
}
