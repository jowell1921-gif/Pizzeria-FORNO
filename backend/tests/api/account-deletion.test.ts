import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  anonymousEmail,
  purgeDeletedAuthUsers,
} from "../../src/modules/me/account-deletion.service.js";
import type { AuthUserAdmin } from "../../src/modules/me/auth-admin.js";
import {
  buildOrder,
  createLoyaltyAccount,
  createProduct,
  createTestClient,
  Prisma,
  resetDatabase,
  type PrismaClient,
} from "../db/helpers.js";
import { createTestApp } from "../helpers/app.js";

const OWNER = "owner@example.test";

/** Supabase Auth falso: guarda a quién se ha borrado y puede simular una caída. */
function fakeAuthAdmin() {
  const deleted: string[] = [];
  const state = { failing: false };
  const admin: AuthUserAdmin = {
    async deleteUser(userId) {
      if (state.failing) throw new Error("Supabase is down");
      deleted.push(userId);
    },
  };
  return { admin, deleted, state };
}

let prisma: PrismaClient;
let auth: ReturnType<typeof fakeAuthAdmin>;
let ctx: Awaited<ReturnType<typeof createTestApp>>;

beforeAll(async () => {
  prisma = createTestClient();
  auth = fakeAuthAdmin();
  ctx = await createTestApp(prisma, { authAdmin: auth.admin }, { OWNER_EMAIL: OWNER });
});

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  auth.deleted.length = 0;
  auth.state.failing = false;
});

const remove = (headers: Record<string, string>, body: unknown = { confirm: "ELIMINAR" }) =>
  request(ctx.app)
    .delete("/api/v1/me")
    .set(headers)
    .send(body as object);

/** Cliente con datos en todas las tablas que toca la eliminación. */
async function customerWithHistory() {
  const { user, headers } = await ctx.userWithToken({
    email: "ana@example.test",
    fullName: "Ana López",
    username: "ana",
    phone: "+34 600 000 000",
    taxId: "12345678Z",
    marketingConsent: true,
    marketingConsentAt: new Date(),
  });
  const product = await createProduct(prisma);
  await createLoyaltyAccount(prisma, user.id);
  const order = await prisma.order.create({
    data: {
      ...buildOrder({
        userId: user.id,
        productId: product.id,
        type: "DELIVERY",
        status: "COMPLETED",
      }),
      completedAt: new Date(),
      customerName: "Ana López",
      customerEmail: "ana@example.test",
      customerPhone: "+34 600 000 000",
      notes: "Sin cebolla",
      deliveryName: "Ana López",
      deliveryLine1: "Calle Mayor 1",
      deliveryLine2: "3º B",
      deliveryNotes: "Timbre roto",
    },
  });
  const invoice = await prisma.invoice.create({
    data: {
      orderId: order.id,
      type: "INVOICE",
      series: "F",
      year: 2026,
      number: 1,
      invoiceNumber: "F-2026-000001",
      customerName: "Ana López",
      customerTaxId: "12345678Z",
      customerAddress: "Calle Mayor 1, 28001 Madrid",
      netTotal: new Prisma.Decimal("20.45"),
      taxTotal: new Prisma.Decimal("2.05"),
      total: new Prisma.Decimal("22.50"),
      taxBreakdown: [{ rate: 10, base: 20.45, tax: 2.05 }] as Prisma.InputJsonValue,
    },
  });
  await prisma.address.create({
    data: {
      userId: user.id,
      recipientName: "Ana López",
      line1: "Calle Mayor 1",
      postalCode: "28001",
      city: "Madrid",
    },
  });
  await prisma.cart.create({ data: { userId: user.id } });
  const reward = await prisma.reward.create({
    data: { name: "Bebida", pointsCost: 50, freeProductId: product.id },
  });
  const redemption = await prisma.rewardRedemption.create({
    data: { userId: user.id, rewardId: reward.id, rewardName: "Bebida", pointsSpent: 50 },
  });
  const notification = (status: "PENDING" | "SENT", template: string) =>
    prisma.notificationLog.create({
      data: {
        orderId: order.id,
        userId: user.id,
        template,
        recipient: "ana@example.test",
        subject: "Tu pedido",
        bodyText: "Hola Ana",
        status,
      },
    });
  const sent = await notification("SENT", "order-confirmed");
  const pending = await notification("PENDING", "order-ready");
  const staffNotice = await prisma.notificationLog.create({
    data: {
      orderId: order.id,
      template: "staff-new-order",
      recipient: "cocina@example.test",
      subject: "Nuevo pedido",
      bodyText: "Pedido de Ana",
      status: "SENT",
    },
  });
  return { user, headers, order, invoice, redemption, sent, pending, staffNotice };
}

describe("DELETE /me", () => {
  it("anonymizes the account and keeps what the law requires", async () => {
    const data = await customerWithHistory();
    const response = await remove(data.headers);
    expect(response.status).toBe(204);

    const email = anonymousEmail(data.user.id);
    const profile = await prisma.profile.findUniqueOrThrow({ where: { id: data.user.id } });
    expect(profile).toMatchObject({
      email,
      fullName: "Cuenta eliminada",
      username: null,
      phone: null,
      taxId: null,
      marketingConsent: false,
      marketingConsentAt: null,
    });
    expect(profile.deletedAt).not.toBeNull();

    const order = await prisma.order.findUniqueOrThrow({ where: { id: data.order.id } });
    expect(order).toMatchObject({
      customerName: "Cliente eliminado",
      customerEmail: email,
      customerPhone: null,
      notes: null,
      deliveryName: "Cliente eliminado",
      deliveryLine1: "Dirección eliminada",
      deliveryLine2: null,
      deliveryNotes: null,
      // Se conservan para la contabilidad.
      deliveryPostalCode: "28001",
      deliveryCity: "Madrid",
      status: "COMPLETED",
    });
    expect(order.total.toString()).toBe(data.order.total.toString());

    // La factura no se toca.
    expect(await prisma.invoice.findUniqueOrThrow({ where: { id: data.invoice.id } })).toEqual(
      data.invoice,
    );

    expect(await prisma.address.count({ where: { userId: data.user.id } })).toBe(0);
    expect(await prisma.cart.count({ where: { userId: data.user.id } })).toBe(0);
    expect(await prisma.loyaltyAccount.count({ where: { userId: data.user.id } })).toBe(1);
    const redemption = await prisma.rewardRedemption.findUniqueOrThrow({
      where: { id: data.redemption.id },
    });
    expect(redemption.status).toBe("CANCELLED");
    expect(redemption.cancelledAt).not.toBeNull();

    const sent = await prisma.notificationLog.findUniqueOrThrow({ where: { id: data.sent.id } });
    expect(sent).toMatchObject({ status: "SENT", subject: null, bodyText: null, bodyHtml: null });
    expect(sent.recipient).not.toContain("ana");
    const pending = await prisma.notificationLog.findUniqueOrThrow({
      where: { id: data.pending.id },
    });
    expect(pending).toMatchObject({ status: "FAILED", bodyText: null, nextAttemptAt: null });
    // El aviso a la cocina no es del cliente.
    expect(
      await prisma.notificationLog.findUniqueOrThrow({ where: { id: data.staffNotice.id } }),
    ).toEqual(data.staffNotice);

    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "account.delete" } });
    expect(audit).toMatchObject({ actorId: data.user.id, entityId: data.user.id, before: null });
    expect(auth.deleted).toEqual([data.user.id]);
  });

  it("blocks the old token and frees the e-mail for a new account", async () => {
    const { user, headers } = await ctx.userWithToken({ email: "luis@example.test" });
    expect((await remove(headers)).status).toBe(204);

    const again = await request(ctx.app).get("/api/v1/me").set(headers);
    expect(again.status).toBe(403);
    expect(again.body.error.code).toBe("ACCOUNT_DISABLED");

    const fresh = await ctx.userWithToken({ email: "luis@example.test" });
    expect(fresh.user.id).not.toBe(user.id);
  });

  it("requires the confirmation word", async () => {
    const { user, headers } = await ctx.userWithToken();
    for (const body of [{}, { confirm: "eliminar" }, { confirm: "ELIMINAR", extra: 1 }]) {
      const response = await remove(headers, body);
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(response.body.error.code).toBe("VALIDATION_ERROR");
    }
    const profile = await prisma.profile.findUniqueOrThrow({ where: { id: user.id } });
    expect(profile.deletedAt).toBeNull();
    expect(auth.deleted).toEqual([]);
  });

  it("refuses while an order is in progress", async () => {
    const { user, headers } = await ctx.userWithToken();
    const product = await createProduct(prisma);
    await prisma.order.create({
      data: buildOrder({ userId: user.id, productId: product.id, status: "NEW" }),
    });

    const response = await remove(headers);
    expect(response.status).toBe(409);
    expect(response.body.error.code).toBe("ACTIVE_ORDERS");
    const profile = await prisma.profile.findUniqueOrThrow({ where: { id: user.id } });
    expect(profile.deletedAt).toBeNull();
  });

  it("refuses staff accounts and the owner", async () => {
    const staff = await ctx.userWithToken();
    await prisma.userRole.create({ data: { userId: staff.user.id, role: "KITCHEN" } });
    const owner = await ctx.userWithToken({ email: OWNER });

    for (const { headers } of [staff, owner]) {
      const response = await remove(headers);
      expect(response.status).toBe(409);
      expect(response.body.error.code).toBe("STAFF_ACCOUNT");
    }
    expect(await prisma.profile.count({ where: { deletedAt: { not: null } } })).toBe(0);
  });

  it("still disables the account if Supabase fails, and the purge retries it", async () => {
    const { user, headers } = await ctx.userWithToken();
    auth.state.failing = true;

    expect((await remove(headers)).status).toBe(204);
    const profile = await prisma.profile.findUniqueOrThrow({ where: { id: user.id } });
    expect(profile.deletedAt).not.toBeNull();
    expect(auth.deleted).toEqual([]);

    expect(await purgeDeletedAuthUsers(prisma, auth.admin)).toEqual({ deleted: 0, failed: 1 });
    auth.state.failing = false;
    expect(await purgeDeletedAuthUsers(prisma, auth.admin)).toEqual({ deleted: 1, failed: 0 });
    expect(auth.deleted).toEqual([user.id]);
  });

  it("answers 503 when the server cannot delete identity users", async () => {
    const withoutAdmin = await createTestApp(prisma);
    const { user, headers } = await withoutAdmin.userWithToken();
    const response = await request(withoutAdmin.app)
      .delete("/api/v1/me")
      .set(headers)
      .send({ confirm: "ELIMINAR" });
    expect(response.status).toBe(503);
    expect(response.body.error.code).toBe("ACCOUNT_DELETION_UNAVAILABLE");
    const profile = await prisma.profile.findUniqueOrThrow({ where: { id: user.id } });
    expect(profile.deletedAt).toBeNull();
  });
});
