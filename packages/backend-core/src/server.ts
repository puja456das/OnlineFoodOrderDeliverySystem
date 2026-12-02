import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import jwt from "@fastify/jwt";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { closeDatabase, db } from "@food/database";

export interface ServerOptions {
  serviceName: string;
  port: number;
  origins: string[] | true;
  jwtSecret: string;
  registerRoutes: (app: FastifyInstance) => Promise<void>;
}

export async function createServer(options: ServerOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      redact: {
        paths: ["req.headers.x-api-key", "req.headers.x-order-token", "req.headers.authorization"],
        censor: "[REDACTED]",
      },
    },
    bodyLimit: 256 * 1024,
    requestTimeout: 30_000,
  });

  await app.register(helmet);
  await app.register(jwt, {
    secret: options.jwtSecret,
    sign: { expiresIn: "8h" },
  });
  await app.register(cors, {
    origin: options.origins,
    methods: ["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["content-type", "authorization", "x-order-token", "idempotency-key"],
  });
  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: 60_000,
    errorResponseBuilder: () => ({ error: "Too many requests. Please retry later." }),
  });

  app.get("/health", async () => ({ status: "ok", service: options.serviceName }));
  app.get("/ready", async () => {
    await db.execute(sql`select 1`);
    return { status: "ready", service: options.serviceName };
  });

  await options.registerRoutes(app);

  app.setNotFoundHandler((_request, reply) => reply.status(404).send({ error: "Route not found" }));
  app.setErrorHandler((error, request, reply) => {
    request.log.error({ err: error }, "Request failed");
    const candidateStatus =
      error instanceof Error && "statusCode" in error ? error.statusCode : undefined;
    const statusCode =
      typeof candidateStatus === "number" && candidateStatus >= 400 && candidateStatus < 500
        ? candidateStatus
        : 500;
    return reply.status(statusCode).send({
      error:
        statusCode < 500 && error instanceof Error ? error.message : "Internal server error",
    });
  });

  app.addHook("onClose", async () => closeDatabase());
  return app;
}

export async function startServer(app: FastifyInstance, port: number): Promise<void> {
  await app.listen({ port, host: "0.0.0.0" });

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    try {
      await app.close();
    } catch (error) {
      app.log.error({ err: error }, "Graceful shutdown failed");
      process.exitCode = 1;
    }
  };

  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
}
