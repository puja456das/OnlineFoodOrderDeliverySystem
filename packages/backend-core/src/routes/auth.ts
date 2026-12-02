import bcrypt from "bcryptjs";
import type { FastifyPluginAsync } from "fastify";
import { eq } from "drizzle-orm";
import { z } from "zod";
import {
  customerRegisterSchema,
  loginSchema,
  phoneOtpSendSchema,
  phoneOtpVerifySchema,
  type AuthResponse,
  type UserRole,
} from "@food/shared";
import { db, schema } from "@food/database";
import { passwordCost } from "../auth.js";
import { requireRole, type JwtClaims } from "../security.js";
import {
  getTwilioVerifyProvider,
  SmsConfigurationError,
  SmsProviderError,
  type PhoneOtpProvider,
} from "../phone-otp.js";

const dummyPasswordHash = bcrypt.hash("invalid-login-placeholder", passwordCost);
const accessTokenLifetimeSeconds = 8 * 60 * 60;

export interface AuthRoutesOptions {
  role: UserRole;
  allowCustomerRegistration?: boolean;
  phoneOtpProvider?: PhoneOtpProvider;
}

export function authRouter(options: AuthRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.post("/auth/login", {
      config: { rateLimit: { max: 5, timeWindow: 15 * 60_000 } },
      handler: async (request, reply) => {
        const input = loginSchema.safeParse(request.body);
        if (!input.success) return reply.status(400).send({ error: "Enter a valid email and password" });

        const user = await db.query.users.findFirst({
          where: eq(schema.users.email, input.data.email),
        });
        const expectedHash = user?.passwordHash ?? await dummyPasswordHash;
        const passwordMatches = await bcrypt.compare(input.data.password, expectedHash);
        if (!user || user.role !== options.role || !passwordMatches) {
          return reply.status(401).send({ error: "Invalid email or password" });
        }

        const accessToken = app.jwt.sign({
          sub: user.id,
          role: user.role,
          restaurantId: user.restaurantId,
        });
        reply.header("cache-control", "no-store");
        const body: AuthResponse = {
          accessToken,
          tokenType: "Bearer",
          expiresIn: accessTokenLifetimeSeconds,
          user: {
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            role: user.role,
            restaurantId: user.restaurantId,
          },
        };
        return reply.send(body);
      },
    });

    if (options.allowCustomerRegistration) {
      const phoneOtpProvider = options.phoneOtpProvider;

      app.post("/auth/otp/send", {
        config: { rateLimit: { max: 3, timeWindow: 15 * 60_000 } },
        handler: async (request, reply) => {
          const input = phoneOtpSendSchema.safeParse(request.body);
          if (!input.success) return reply.status(400).send({ error: "Enter a valid phone number in international format." });
          try {
            const provider = phoneOtpProvider ?? getTwilioVerifyProvider();
            await provider.send(input.data.phone);
            reply.header("cache-control", "no-store");
            return reply.status(202).send({ message: "If eligible, a verification code has been sent." });
          } catch (cause) {
            if (cause instanceof SmsConfigurationError) {
              return reply.status(503).send({ error: "Phone verification is temporarily unavailable." });
            }
            if (cause instanceof SmsProviderError && cause.status === 429) {
              return reply.status(429).send({ error: "Too many verification requests. Please retry later." });
            }
            request.log.error(
              { providerStatus: cause instanceof SmsProviderError ? cause.status : undefined },
              "Phone verification SMS failed",
            );
            return reply.status(502).send({ error: "Could not send a verification code. Please retry later." });
          }
        },
      });

      app.post("/auth/otp/verify", {
        config: { rateLimit: { max: 5, timeWindow: 15 * 60_000 } },
        handler: async (request, reply) => {
          const input = phoneOtpVerifySchema.safeParse(request.body);
          if (!input.success) return reply.status(400).send({ error: "Enter a valid phone number and 6-digit code." });
          try {
            const provider = phoneOtpProvider ?? getTwilioVerifyProvider();
            const approved = await provider.verify(input.data.phone, input.data.code);
            if (!approved) return reply.status(400).send({ error: "The code is invalid or expired." });
            const verificationToken = request.server.jwt.sign(
              {
                sub: "phone-verification",
                role: "customer",
                restaurantId: null,
                tokenUse: "phone-verification",
                phone: input.data.phone,
              },
              { expiresIn: "10m" },
            );
            reply.header("cache-control", "no-store");
            return reply.send({ verificationToken, expiresIn: 600 });
          } catch (cause) {
            if (cause instanceof SmsConfigurationError) {
              return reply.status(503).send({ error: "Phone verification is temporarily unavailable." });
            }
            if (cause instanceof SmsProviderError && cause.status === 429) {
              return reply.status(429).send({ error: "Too many verification attempts. Please retry later." });
            }
            request.log.error(
              { providerStatus: cause instanceof SmsProviderError ? cause.status : undefined },
              "Phone verification check failed",
            );
            return reply.status(502).send({ error: "Could not verify the code. Please retry later." });
          }
        },
      });

      app.post("/auth/register", {
        config: { rateLimit: { max: 5, timeWindow: 15 * 60_000 } },
        handler: async (request, reply) => {
          const input = customerRegisterSchema.safeParse(request.body);
          if (!input.success) {
            return reply.status(400).send({
              error: "Invalid account details",
              details: input.error.flatten(),
            });
          }

          let phoneProof: JwtClaims;
          try {
            phoneProof = request.server.jwt.verify<JwtClaims>(input.data.phoneVerificationToken);
          } catch {
            return reply.status(400).send({ error: "Verify your phone number before creating an account." });
          }
          if (
            phoneProof.tokenUse !== "phone-verification" ||
            phoneProof.phone !== input.data.phone
          ) {
            return reply.status(400).send({ error: "Verify your phone number before creating an account." });
          }

          const [user] = await db
            .insert(schema.users)
            .values({
              name: input.data.name,
              email: input.data.email,
              phone: input.data.phone,
              phoneVerifiedAt: new Date(),
              passwordHash: await bcrypt.hash(input.data.password, passwordCost),
              role: "customer",
              restaurantId: null,
            })
            .onConflictDoNothing()
            .returning();
          if (!user) return reply.status(409).send({ error: "An account with this email or phone number already exists." });

          const accessToken = app.jwt.sign({
            sub: user.id,
            role: user.role,
            restaurantId: user.restaurantId,
          });
          reply.header("cache-control", "no-store");
          const body: AuthResponse = {
            accessToken,
            tokenType: "Bearer",
            expiresIn: accessTokenLifetimeSeconds,
            user: {
              id: user.id,
              name: user.name,
              email: user.email,
              phone: user.phone,
              role: user.role,
              restaurantId: user.restaurantId,
            },
          };
          return reply.status(201).send(body);
        },
      });
    }

    app.get("/auth/me", {
      preHandler: requireRole(options.role),
      handler: async (request, reply) => {
        const user = await db.query.users.findFirst({
          where: eq(schema.users.id, request.user.sub),
          columns: { id: true, name: true, email: true, phone: true, role: true, restaurantId: true },
        });
        if (!user || user.role !== options.role) {
          return reply.status(401).send({ error: "Authentication required" });
        }
        reply.header("cache-control", "no-store");
        return user;
      },
    });
  };
}
