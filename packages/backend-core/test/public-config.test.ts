import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { publicConfigRouter } from "../src/routes/public-config.js";

test("public config exposes the configured delivery fee without other server settings", async () => {
  const app = Fastify();
  await app.register(publicConfigRouter(85), { prefix: "/api/v1" });

  try {
    const response = await app.inject({ method: "GET", url: "/api/v1/config" });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { deliveryFee: 85 });
    assert.equal(response.headers["cache-control"], "public, max-age=300");
  } finally {
    await app.close();
  }
});
