import type { FastifyPluginAsync } from "fastify";

export function publicConfigRouter(deliveryFee: number): FastifyPluginAsync {
  return async (app) => {
    app.get("/config", async (_request, reply) => {
      reply.header("cache-control", "public, max-age=300");
      return { deliveryFee };
    });
  };
}
