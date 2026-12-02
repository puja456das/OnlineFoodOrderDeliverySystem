import type { FastifyPluginAsync } from "fastify";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@food/database";
import { createOrderSchema } from "@food/shared";
import {
  createTrackingToken,
  hashOrderRequest,
  hashTrackingToken,
  hashesEqual,
} from "../domain.js";
import { requireRole } from "../security.js";

const trackingTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const storedMoneyMaxCents = 9_999_999_999;

function toCents(value: string | number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new Error("Stored menu price is invalid");
  return Math.round(parsed * 100);
}

export function customerOrdersRouter(deliveryFee: number): FastifyPluginAsync {
  return async (app) => {
    app.post("/orders", {
      preHandler: requireRole("customer"),
      config: { rateLimit: { max: 6, timeWindow: 60_000 } },
      handler: async (request, reply) => {
        const input = createOrderSchema.safeParse(request.body);
        if (!input.success) {
          return reply.status(400).send({
            error: "Invalid order details",
            details: input.error.flatten(),
          });
        }

        const idempotencyKey = z.string().uuid().safeParse(request.headers["idempotency-key"]);
        if (!idempotencyKey.success) {
          return reply.status(400).send({ error: "A valid Idempotency-Key UUID header is required" });
        }

        const customerId = request.user.sub;
        const requestHash = hashOrderRequest(input.data, customerId);
        const tracking = createTrackingToken();
        const result = await db.transaction(async (tx) => {
          const [existingOrder] = await tx
            .select()
            .from(schema.orders)
            .where(eq(schema.orders.idempotencyKey, idempotencyKey.data))
            .limit(1);

          if (existingOrder) {
            if (!existingOrder.requestHash || !hashesEqual(existingOrder.requestHash, requestHash)) {
              return { kind: "key_conflict" as const };
            }
            const [replayOrder] = await tx
              .update(schema.orders)
              .set({ trackingTokenHash: tracking.hash })
              .where(eq(schema.orders.id, existingOrder.id))
              .returning();
            return { kind: "replay" as const, order: replayOrder };
          }

          const [restaurant] = await tx
            .select()
            .from(schema.restaurants)
            .where(
              and(
                eq(schema.restaurants.id, input.data.restaurantId),
                eq(schema.restaurants.isActive, true),
              ),
            )
            .limit(1)
            .for("share");
          if (!restaurant) return { kind: "restaurant_missing" as const };

          const itemIds = input.data.items.map((item) => item.menuItemId);
          const menuItems = await tx
            .select()
            .from(schema.menuItems)
            .where(
              and(
                eq(schema.menuItems.restaurantId, restaurant.id),
                eq(schema.menuItems.isAvailable, true),
                inArray(schema.menuItems.id, itemIds),
              ),
            )
            .for("share");
          if (menuItems.length !== itemIds.length) return { kind: "menu_unavailable" as const };

          const menuById = new Map(menuItems.map((item) => [item.id, item]));
          const lines = input.data.items.map((requested) => {
            const menuItem = menuById.get(requested.menuItemId);
            if (!menuItem) throw new Error("Validated menu item was not found");
            const unitPriceCents = toCents(menuItem.price);
            return {
              menuItemId: menuItem.id,
              itemName: menuItem.name,
              unitPriceCents,
              quantity: requested.quantity,
              lineTotalCents: unitPriceCents * requested.quantity,
            };
          });
          const subtotalCents = lines.reduce((total, line) => total + line.lineTotalCents, 0);
          const deliveryFeeCents = Math.round(deliveryFee * 100);
          if (subtotalCents > storedMoneyMaxCents - deliveryFeeCents) {
            return { kind: "amount_too_large" as const };
          }

          const [order] = await tx
            .insert(schema.orders)
            .values({
              restaurantId: restaurant.id,
              customerId,
              customerName: input.data.customerName,
              customerPhone: input.data.customerPhone,
              deliveryAddress: input.data.deliveryAddress,
              subtotal: (subtotalCents / 100).toFixed(2),
              deliveryFee: (deliveryFeeCents / 100).toFixed(2),
              total: ((subtotalCents + deliveryFeeCents) / 100).toFixed(2),
              idempotencyKey: idempotencyKey.data,
              requestHash,
              trackingTokenHash: tracking.hash,
            })
            .onConflictDoNothing({ target: schema.orders.idempotencyKey })
            .returning();

          if (!order) return { kind: "idempotency_race" as const };

          await tx.insert(schema.orderItems).values(
            lines.map((line) => ({
              orderId: order.id,
              menuItemId: line.menuItemId,
              itemName: line.itemName,
              unitPrice: (line.unitPriceCents / 100).toFixed(2),
              quantity: line.quantity,
              lineTotal: (line.lineTotalCents / 100).toFixed(2),
            })),
          );
          return { kind: "created" as const, order };
        });

        if (result.kind === "restaurant_missing") {
          return reply.status(404).send({ error: "Restaurant is not available" });
        }
        if (result.kind === "menu_unavailable") {
          return reply.status(409).send({ error: "One or more items are unavailable; refresh the menu" });
        }
        if (result.kind === "amount_too_large") {
          return reply.status(422).send({ error: "Order total exceeds the supported amount" });
        }
        if (result.kind === "idempotency_race") {
          return reply.status(409).send({ error: "Order request is already being processed; retry with the same key" });
        }
        if (result.kind === "key_conflict") {
          return reply.status(409).send({ error: "Idempotency key was already used for a different order" });
        }

        reply.header("cache-control", "no-store");
        return reply.status(result.kind === "created" ? 201 : 200).send({
          id: result.order.id,
          status: result.order.status,
          subtotal: Number(result.order.subtotal),
          deliveryFee: Number(result.order.deliveryFee),
          total: Number(result.order.total),
          createdAt: result.order.createdAt.toISOString(),
          trackingToken: tracking.token,
        });
      },
    });

    app.get("/customer/orders", {
      preHandler: requireRole("customer"),
      handler: async (request) => {
        const orders = await db.query.orders.findMany({
          where: eq(schema.orders.customerId, request.user.sub),
          orderBy: (table, { desc }) => [desc(table.createdAt)],
          limit: 50,
        });
        const orderIds = orders.map((order) => order.id);
        const lines = orderIds.length
          ? await db.query.orderItems.findMany({
              where: inArray(schema.orderItems.orderId, orderIds),
            })
          : [];
        const linesByOrder = new Map<string, { name: string; quantity: number }[]>();
        for (const line of lines) {
          const orderLines = linesByOrder.get(line.orderId) ?? [];
          orderLines.push({ name: line.itemName, quantity: line.quantity });
          linesByOrder.set(line.orderId, orderLines);
        }
        return orders.map((order) => ({
          id: order.id,
          status: order.status,
          subtotal: Number(order.subtotal),
          deliveryFee: Number(order.deliveryFee),
          total: Number(order.total),
          createdAt: order.createdAt.toISOString(),
          items: linesByOrder.get(order.id) ?? [],
        }));
      },
    });

    app.get<{ Params: { orderId: string } }>("/orders/:orderId/tracking", {
      config: { rateLimit: { max: 20, timeWindow: 60_000 } },
      handler: async (request, reply) => {
        const orderId = z.string().uuid().safeParse(request.params.orderId);
        const token = trackingTokenSchema.safeParse(request.headers["x-order-token"]);
        if (!orderId.success || !token.success) {
          return reply.status(404).send({ error: "Order not found" });
        }

        const [order] = await db
          .select({
            id: schema.orders.id,
            status: schema.orders.status,
            createdAt: schema.orders.createdAt,
            trackingTokenHash: schema.orders.trackingTokenHash,
          })
          .from(schema.orders)
          .where(eq(schema.orders.id, orderId.data))
          .limit(1);
        if (
          !order ||
          !order.trackingTokenHash ||
          !hashesEqual(order.trackingTokenHash, hashTrackingToken(token.data))
        ) {
          return reply.status(404).send({ error: "Order not found" });
        }

        reply.header("cache-control", "no-store");
        return {
          id: order.id,
          status: order.status,
          createdAt: order.createdAt.toISOString(),
        };
      },
    });
  };
}
