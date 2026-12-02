import assert from "node:assert/strict";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import test from "node:test";
import { requireRole } from "../src/security.js";

const restaurantId = "9ac6a235-bae9-4f5c-b737-05c3f56c6024";
const otherRestaurantId = "d3fc547e-551f-41d9-b553-8ee1c8939ad4";
const userId = "4885fd24-8b12-4aa3-93fd-dc35e1798d76";
const jwtSecret = "a".repeat(48);

test("JWT role guard rejects missing, wrong-role, and wrong-restaurant tokens", async () => {
  const app = Fastify();
  await app.register(jwt, { secret: jwtSecret });
  app.get("/owner", {
    preHandler: requireRole("owner", restaurantId),
    handler: async () => ({ ok: true }),
  });
  await app.ready();

  try {
    const unauthenticated = await app.inject({ method: "GET", url: "/owner" });
    assert.equal(unauthenticated.statusCode, 401);

    const customerToken = app.jwt.sign({
      sub: userId,
      role: "customer",
      restaurantId: null,
    });
    const wrongRole = await app.inject({
      method: "GET",
      url: "/owner",
      headers: { authorization: `Bearer ${customerToken}` },
    });
    assert.equal(wrongRole.statusCode, 403);

    const otherOwnerToken = app.jwt.sign({
      sub: userId,
      role: "owner",
      restaurantId: otherRestaurantId,
    });
    const wrongRestaurant = await app.inject({
      method: "GET",
      url: "/owner",
      headers: { authorization: `Bearer ${otherOwnerToken}` },
    });
    assert.equal(wrongRestaurant.statusCode, 403);

    const ownerToken = app.jwt.sign({
      sub: userId,
      role: "owner",
      restaurantId,
    });
    const allowed = await app.inject({
      method: "GET",
      url: "/owner",
      headers: { authorization: `Bearer ${ownerToken}` },
    });
    assert.equal(allowed.statusCode, 200);
  } finally {
    await app.close();
  }
});
