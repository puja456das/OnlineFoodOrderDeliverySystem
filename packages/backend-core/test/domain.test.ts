import assert from "node:assert/strict";
import test from "node:test";
import { createOrderSchema } from "@food/shared";
import {
  createTrackingToken,
  hashOrderRequest,
  hashTrackingToken,
  hashesEqual,
  isAllowedOwnerTransition,
} from "../src/domain.js";

const restaurantId = "9ac6a235-bae9-4f5c-b737-05c3f56c6024";
const firstItemId = "24ed5517-a251-469d-aa98-ccfedb28e172";
const secondItemId = "de67f8c7-8ba7-4e56-a14b-2e5ad729a69e";
const customerId = "4885fd24-8b12-4aa3-93fd-dc35e1798d76";

test("order input rejects duplicate items, empty carts, and quantities outside bounds", () => {
  const valid = {
    restaurantId,
    customerName: "Ada Lovelace",
    customerPhone: "+8801712345678",
    deliveryAddress: "House 12, Road 5, Dhaka",
  };
  assert.equal(createOrderSchema.safeParse({ ...valid, items: [] }).success, false);
  assert.equal(
    createOrderSchema.safeParse({
      ...valid,
      items: [
        { menuItemId: firstItemId, quantity: 1 },
        { menuItemId: firstItemId, quantity: 2 },
      ],
    }).success,
    false,
  );
  assert.equal(
    createOrderSchema.safeParse({
      ...valid,
      items: [{ menuItemId: firstItemId, quantity: 51 }],
    }).success,
    false,
  );
});

test("idempotency request hashing ignores item order but catches changed order content", () => {
  const base = {
    restaurantId,
    customerName: "Ada Lovelace",
    customerPhone: "+8801712345678",
    deliveryAddress: "House 12, Road 5, Dhaka",
  };
  const first = createOrderSchema.parse({
    ...base,
    items: [
      { menuItemId: firstItemId, quantity: 1 },
      { menuItemId: secondItemId, quantity: 2 },
    ],
  });
  const reordered = createOrderSchema.parse({
    ...base,
    items: [
      { menuItemId: secondItemId, quantity: 2 },
      { menuItemId: firstItemId, quantity: 1 },
    ],
  });
  const changed = createOrderSchema.parse({
    ...base,
    items: [
      { menuItemId: firstItemId, quantity: 2 },
      { menuItemId: secondItemId, quantity: 2 },
    ],
  });

  assert.equal(hashOrderRequest(first, customerId), hashOrderRequest(reordered, customerId));
  assert.notEqual(hashOrderRequest(first, customerId), hashOrderRequest(changed, customerId));
  assert.notEqual(hashOrderRequest(first, customerId), hashOrderRequest(first, restaurantId));
});

test("tracking tokens are unguessable format and only their hash is comparable", () => {
  const { token, hash } = createTrackingToken();
  assert.match(token, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(hash, hashTrackingToken(token));
  assert.equal(hashesEqual(hash, hashTrackingToken(token)), true);
  assert.equal(hashesEqual(hash, hashTrackingToken(`${token}x`)), false);
  assert.equal(hashesEqual("not-a-hash", hash), false);
});

test("owner order transitions reject skipped or terminal-state changes", () => {
  assert.equal(isAllowedOwnerTransition("placed", "confirmed"), true);
  assert.equal(isAllowedOwnerTransition("placed", "delivered"), false);
  assert.equal(isAllowedOwnerTransition("delivered", "cancelled"), false);
  assert.equal(isAllowedOwnerTransition("cancelled", "confirmed"), false);
});
