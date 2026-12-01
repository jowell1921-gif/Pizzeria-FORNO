import { randomUUID } from "node:crypto";

import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";

import { createAuthenticate, createOptionalAuthenticate } from "./auth/authenticate.js";
import type { TokenVerifier } from "./auth/token-verifier.js";
import { docsEnabled, type Env } from "./config/env.js";
import type { PrismaClient } from "./db/client.js";
import { createDocsRouter } from "./docs/docs.routes.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { createLogger, httpLogger } from "./middleware/http-logger.js";
import {
  DEFAULT_RATE_LIMITS,
  ipRateLimit,
  userRateLimits,
  type RateLimitConfig,
} from "./middleware/rate-limit.js";
import { createAdminRouter } from "./modules/admin/admin.routes.js";
import type { ImageStorage } from "./modules/admin/storage.js";
import { createAddressesRouter } from "./modules/addresses/addresses.routes.js";
import { createCartRouter } from "./modules/cart/cart.routes.js";
import { createCatalogRouter } from "./modules/catalog/catalog.routes.js";
import { createCheckoutRouter } from "./modules/checkout/checkout.routes.js";
import { createDeliveryRouter } from "./modules/delivery/delivery.routes.js";
import { createKitchenRouter } from "./modules/kitchen/kitchen.routes.js";
import {
  createLoyaltyProgramRouter,
  createLoyaltyRouter,
} from "./modules/loyalty/loyalty.routes.js";
import type { AuthUserAdmin } from "./modules/me/auth-admin.js";
import { createMeRouter } from "./modules/me/me.routes.js";
import { createAssistantRouter } from "./modules/assistant/assistant.routes.js";
import type { AssistantService } from "./modules/assistant/assistant.service.js";
import type { PaymentGateway } from "./modules/payments/gateway.js";
import { createWebhookRouter } from "./modules/payments/webhook.routes.js";
import { createOrdersRouter } from "./modules/orders/orders.routes.js";
import { createPromotionsRouter } from "./modules/promotions/promotions.routes.js";
import { createStoreRouter } from "./modules/store/store.routes.js";
import { createReadinessRouter, healthRouter } from "./routes/health.js";

/** Servicios externos que necesitan las rutas con base de datos. */
export interface AppDependencies {
  prisma: PrismaClient;
  verifyToken: TokenVerifier;
  /** Almacén de imágenes (Supabase Storage). Sin él, la subida de fotos responde 503. */
  storage?: ImageStorage;
  /** Pasarela de pago (Stripe). Sin ella no hay pago online ni webhook. */
  payments?: PaymentGateway;
  /** Administración de usuarios de Supabase Auth. Sin ella, eliminar la cuenta responde 503. */
  authAdmin?: AuthUserAdmin;
  /** Asistente con IA (PizzAI). Sin él, `/assistant/chat` responde 503 y la web usa el modo de demostración. */
  assistant?: AssistantService;
}

export interface AppOptions extends Pick<Env, "CORS_ORIGINS"> {
  NODE_ENV?: Env["NODE_ENV"];
  LOG_LEVEL?: Env["LOG_LEVEL"];
  /** Registros legibles en la terminal (solo desarrollo). */
  LOG_PRETTY?: boolean;
  TRUST_PROXY?: Env["TRUST_PROXY"];
  API_DOCS_ENABLED?: Env["API_DOCS_ENABLED"];
  /** Si los usuarios pueden hacerse administradores desde su cuenta (solo demo). Por defecto, no. */
  SELF_ADMIN_ENABLED?: boolean;
  /** Único correo que puede modificar carta, promociones, FORNEA CLUB y local. Sin él, sin restricción. */
  OWNER_EMAIL?: string | undefined;
  /** URL pública de la web, a donde vuelve el cliente tras pagar. */
  FRONTEND_URL?: string;
  /** Límites de peticiones; por defecto los de producción (las pruebas pasan los suyos). */
  rateLimits?: RateLimitConfig;
}

export function createApp(options: AppOptions, deps?: AppDependencies): Express {
  const app = express();
  const limits = options.rateLimits ?? DEFAULT_RATE_LIMITS;

  app.disable("x-powered-by");
  // Detrás de un proxy (Railway) la IP real viene en X-Forwarded-For; solo se confía si se indica.
  app.set("trust proxy", options.TRUST_PROXY ?? 0);

  app.use((_req, res, next) => {
    const requestId = randomUUID();
    res.locals["requestId"] = requestId;
    res.setHeader("X-Request-Id", requestId);
    next();
  });
  app.use(helmet());
  app.use(
    cors({
      origin: options.CORS_ORIGINS,
      methods: ["GET", "POST", "PATCH", "PUT", "DELETE"],
      allowedHeaders: ["Authorization", "Content-Type", "Idempotency-Key"],
      exposedHeaders: ["X-Request-Id", "RateLimit", "RateLimit-Policy", "Retry-After"],
      maxAge: 600,
    }),
  );
  app.use(httpLogger(createLogger(options.LOG_LEVEL ?? "silent", options.LOG_PRETTY)));

  // La comprobación de salud no cuenta para el límite (la usan monitores y el despliegue).
  app.use("/api/v1/health", healthRouter);
  if (deps) app.use("/api/v1/health", createReadinessRouter(deps.prisma));
  app.use("/api/v1", ipRateLimit(limits));
  // El webhook de pago necesita el cuerpo en bruto (para verificar la firma): no pasa por el lector de JSON.
  const jsonBody = express.json({ limit: "100kb" });
  app.use((req, res, next) =>
    req.path.startsWith("/api/v1/webhooks/") ? next() : jsonBody(req, res, next),
  );

  if (
    docsEnabled({
      NODE_ENV: options.NODE_ENV ?? "development",
      API_DOCS_ENABLED: options.API_DOCS_ENABLED,
    })
  ) {
    app.use("/api/v1", createDocsRouter());
  }

  if (deps) {
    const { prisma } = deps;
    if (deps.payments) {
      app.use("/api/v1/webhooks", createWebhookRouter(prisma, deps.payments));
    }
    app.use("/api/v1", createCatalogRouter(prisma));
    app.use("/api/v1/promotions", createPromotionsRouter(prisma));
    app.use("/api/v1/store", createStoreRouter(prisma, Boolean(deps.payments)));
    app.use("/api/v1/delivery-zones", createDeliveryRouter(prisma));

    app.use("/api/v1/assistant", createAssistantRouter(deps.assistant));

    const authDeps = { ...deps, ownerEmail: options.OWNER_EMAIL };
    const authenticate = createAuthenticate(authDeps);
    app.use("/api/v1/checkout", createOptionalAuthenticate(authDeps), createCheckoutRouter(prisma));
    const userLimits = userRateLimits(limits);
    app.use("/api/v1/me/addresses", authenticate, ...userLimits, createAddressesRouter(prisma));
    app.use(
      "/api/v1/me",
      authenticate,
      ...userLimits,
      createMeRouter(
        prisma,
        options.SELF_ADMIN_ENABLED ?? false,
        options.OWNER_EMAIL,
        deps.authAdmin,
      ),
    );
    app.use(
      "/api/v1/admin",
      authenticate,
      ...userLimits,
      createAdminRouter(prisma, deps.storage, deps.payments),
    );
    app.use("/api/v1/kitchen", authenticate, ...userLimits, createKitchenRouter(prisma));
    app.use("/api/v1/cart", authenticate, ...userLimits, createCartRouter(prisma));
    app.use("/api/v1/loyalty/program", createLoyaltyProgramRouter(prisma));
    app.use("/api/v1/loyalty", authenticate, ...userLimits, createLoyaltyRouter(prisma));
    app.use(
      "/api/v1/orders",
      authenticate,
      ...userLimits,
      createOrdersRouter(prisma, {
        gateway: deps.payments,
        frontendUrl: options.FRONTEND_URL ?? options.CORS_ORIGINS[0] ?? "http://localhost:3000",
      }),
    );
  }

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
