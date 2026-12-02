import type { FastifyPluginAsync } from "fastify";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@food/database";
import {
  createRestaurantSchema,
  listOrdersQuerySchema,
  menuItemUpdateSchema,
  restaurantUpdateSchema,
  updateOrderStatusSchema,
} from "@food/shared";
import { isAllowedOwnerTransition } from "../domain.js";
import { isUniqueViolation, requireRole } from "../security.js";

const uuidSchema = z.string().uuid();

export function adminRouter(): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireRole("admin"));

    app.get<{ Querystring: { limit?: string; status?: string } }>("/admin/orders", async (request, reply) => {
      const query = listOrdersQuerySchema.safeParse(request.query);
      if (!query.success) return reply.status(400).send({ error: "Invalid order query" });

      const orders = await db.query.orders.findMany({
        where: query.data.status ? eq(schema.orders.status, query.data.status) : undefined,
        orderBy: desc(schema.orders.createdAt),
        limit: query.data.limit,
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
        ...order,
        total: Number(order.total),
        createdAt: order.createdAt.toISOString(),
        items: linesByOrder.get(order.id) ?? [],
      }));
    });

    app.patch<{ Params: { orderId: string } }>("/admin/orders/:orderId/status", async (request, reply) => {
      const orderId = uuidSchema.safeParse(request.params.orderId);
      const input = updateOrderStatusSchema.safeParse(request.body);
      if (!orderId.success || !input.success) {
        return reply.status(400).send({ error: "Invalid order id or status" });
      }
      const currentOrder = await db.query.orders.findFirst({
        where: eq(schema.orders.id, orderId.data),
      });
      if (!currentOrder) return reply.status(404).send({ error: "Order not found" });
      if (!isAllowedOwnerTransition(currentOrder.status, input.data.status)) {
        return reply.status(409).send({ error: "This order cannot move to the requested status" });
      }
      const [updatedOrder] = await db
        .update(schema.orders)
        .set({ status: input.data.status, updatedAt: new Date() })
        .where(and(eq(schema.orders.id, orderId.data), eq(schema.orders.status, currentOrder.status)))
        .returning({ id: schema.orders.id, status: schema.orders.status });
      if (!updatedOrder) {
        return reply.status(409).send({ error: "Order status changed; refresh and try again" });
      }
      return updatedOrder;
    });

    app.get("/admin/restaurants", async () =>
      db.select().from(schema.restaurants).orderBy(desc(schema.restaurants.createdAt)).limit(100),
    );

    app.post("/admin/restaurants", async (request, reply) => {
      const input = createRestaurantSchema.safeParse(request.body);
      if (!input.success) {
        return reply.status(400).send({ error: "Invalid restaurant", details: input.error.flatten() });
      }
      try {
        const [restaurant] = await db.insert(schema.restaurants).values(input.data).returning();
        return reply.status(201).send(restaurant);
      } catch (error) {
        if (isUniqueViolation(error)) return reply.status(409).send({ error: "Restaurant slug already exists" });
        throw error;
      }
    });

    app.patch<{ Params: { restaurantId: string } }>("/admin/restaurants/:restaurantId", async (request, reply) => {
      const restaurantId = uuidSchema.safeParse(request.params.restaurantId);
      const input = restaurantUpdateSchema.safeParse(request.body);
      if (!restaurantId.success || !input.success) {
        return reply.status(400).send({ error: "Invalid restaurant id or update" });
      }
      const [restaurant] = await db
        .update(schema.restaurants)
        .set(input.data)
        .where(eq(schema.restaurants.id, restaurantId.data))
        .returning();
      if (!restaurant) return reply.status(404).send({ error: "Restaurant not found" });
      return restaurant;
    });

    app.get<{ Querystring: { restaurantId?: string } }>("/admin/menu", async (request, reply) => {
      const restaurantId = uuidSchema.safeParse(request.query.restaurantId);
      if (!restaurantId.success) return reply.status(400).send({ error: "A valid restaurantId is required" });
      const menuItems = await db.query.menuItems.findMany({
        where: eq(schema.menuItems.restaurantId, restaurantId.data),
        orderBy: desc(schema.menuItems.createdAt),
        limit: 500,
      });
      return menuItems.map((item) => ({ ...item, price: Number(item.price) }));
    });

    app.patch<{ Params: { menuItemId: string } }>("/admin/menu/:menuItemId", async (request, reply) => {
      const menuItemId = uuidSchema.safeParse(request.params.menuItemId);
      const input = menuItemUpdateSchema.safeParse(request.body);
      if (!menuItemId.success || !input.success) {
        return reply.status(400).send({ error: "Invalid menu item id or update" });
      }
      const currentItem = await db.query.menuItems.findFirst({
        where: eq(schema.menuItems.id, menuItemId.data),
      });
      if (!currentItem) return reply.status(404).send({ error: "Menu item not found" });
      if (input.data.categoryId) {
        const category = await db.query.menuCategories.findFirst({
          where: and(
            eq(schema.menuCategories.id, input.data.categoryId),
            eq(schema.menuCategories.restaurantId, currentItem.restaurantId),
          ),
        });
        if (!category) return reply.status(400).send({ error: "Category does not belong to the menu item's restaurant" });
      }
      const [item] = await db
        .update(schema.menuItems)
        .set({
          ...input.data,
          price: input.data.price?.toFixed(2),
        })
        .where(eq(schema.menuItems.id, menuItemId.data))
        .returning();
      if (!item) return reply.status(404).send({ error: "Menu item not found" });
      return { ...item, price: Number(item.price) };
    });
  };
}
