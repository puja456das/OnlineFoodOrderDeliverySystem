import type { FastifyReply, FastifyRequest } from "fastify";
import type { UserRole } from "@food/shared";

export interface JwtClaims {
  sub: string;
  role: UserRole;
  restaurantId: string | null;
  tokenUse?: "phone-verification";
  phone?: string;
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: JwtClaims;
    user: JwtClaims;
  }
}

export function requireRole(role: UserRole, restaurantId?: string) {
  return async function verifyRole(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    try {
      await request.jwtVerify();
    } catch {
      await reply.status(401).send({ error: "Authentication required" });
      return;
    }

    if (request.user.tokenUse === "phone-verification") {
      await reply.status(401).send({ error: "Authentication required" });
      return;
    }

    if (
      request.user.role !== role ||
      (role === "owner" && (!restaurantId || request.user.restaurantId !== restaurantId))
    ) {
      await reply.status(403).send({ error: "Forbidden" });
    }
  };
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}
