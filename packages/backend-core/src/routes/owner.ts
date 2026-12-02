import type { FastifyPluginAsync } from "fastify";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@food/database";
import {
  listOrdersQuerySchema,
  menuCategoryCreateSchema,
  menuItemCreateSchema,
  menuItemUpdateSchema,
  updateOrderStatusSchema,
} from "@food/shared";
import { isAllowedOwnerTransition } from "../domain.js";
import { requireRole } from "../security.js";

const uuidSchema = z.string().uuid();

export interface OwnerRoutesOptions {
  restaurantId: string;
}

export function ownerRouter(options: OwnerRoutesOptions): FastifyPluginAsync {
  return async (app) => {
    app.addHook("preHandler", requireRole("owner", options.restaurantId));

    app.get<{ Querystring: { limit?: string; status?: string } }>("/owner/orders", async (request, reply) => {
      const query = listOrdersQuerySchema.safeParse(request.query);
      if (!query.success) return reply.status(400).send({ error: "Invalid order query" });

      const orders = await db.query.orders.findMany({
        where: and(
          eq(schema.orders.restaurantId, options.restaurantId),
          query.data.status ? eq(schema.orders.status, query.data.status) : undefined,
        ),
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
        id: order.id,
        customerName: order.customerName,
        customerPhone: order.customerPhone,
        deliveryAddress: order.deliveryAddress,
        status: order.status,
        total: Number(order.total),
        createdAt: order.createdAt.toISOString(),
        items: linesByOrder.get(order.id) ?? [],
      }));
    });

    app.patch<{ Params: { orderId: string } }>("/owner/orders/:orderId/status", async (request, reply) => {
      const orderId = uuidSchema.safeParse(request.params.orderId);
      const input = updateOrderStatusSchema.safeParse(request.body);
      if (!orderId.success || !input.success) {
        return reply.status(400).send({ error: "Invalid order id or status" });
      }

      const currentOrder = await db.query.orders.findFirst({
        where: and(
          eq(schema.orders.id, orderId.data),
          eq(schema.orders.restaurantId, options.restaurantId),
        ),
      });
      if (!currentOrder) return reply.status(404).send({ error: "Order not found" });
      if (!isAllowedOwnerTransition(currentOrder.status, input.data.status)) {
        return reply.status(409).send({ error: "This order cannot move to the requested status" });
      }

      const [updatedOrder] = await db
        .update(schema.orders)
        .set({ status: input.data.status, updatedAt: new Date() })
        .where(
          and(
            eq(schema.orders.id, currentOrder.id),
            eq(schema.orders.restaurantId, options.restaurantId),
            eq(schema.orders.status, currentOrder.status),
          ),
        )
        .returning({ id: schema.orders.id, status: schema.orders.status });

      if (!updatedOrder) {
        return reply.status(409).send({ error: "Order status changed; refresh and try again" });
      }
      return updatedOrder;
    });

    app.get("/owner/menu", async () => {
      const menuItems = await db.query.menuItems.findMany({
        where: eq(schema.menuItems.restaurantId, options.restaurantId),
        orderBy: desc(schema.menuItems.createdAt),
      });
      return menuItems.map((item) => ({ ...item, price: Number(item.price) }));
    });

    app.get("/owner/categories", async () =>
      db.query.menuCategories.findMany({
        where: eq(schema.menuCategories.restaurantId, options.restaurantId),
        orderBy: asc(schema.menuCategories.sortOrder),
      }),
    );

    app.post("/owner/categories", async (request, reply) => {
      const input = menuCategoryCreateSchema.safeParse(request.body);
      if (!input.success) {
        return reply.status(400).send({ error: "Invalid category", details: input.error.flatten() });
      }
      try {
        const [category] = await db
          .insert(schema.menuCategories)
          .values({ ...input.data, restaurantId: options.restaurantId })
          .returning();
        return reply.status(201).send(category);
      } catch (error) {
        if (error && typeof error === "object" && "code" in error && error.code === "23505") {
          return reply.status(409).send({ error: "A category with this name already exists" });
        }
        throw error;
      }
    });

    app.post("/owner/menu", async (request, reply) => {
      const input = menuItemCreateSchema.safeParse(request.body);
      if (!input.success) {
        return reply.status(400).send({ error: "Invalid menu item", details: input.error.flatten() });
      }
      const category = await db.query.menuCategories.findFirst({
        where: and(
          eq(schema.menuCategories.id, input.data.categoryId),
          eq(schema.menuCategories.restaurantId, options.restaurantId),
        ),
      });
      if (!category) return reply.status(400).send({ error: "Category does not belong to this restaurant" });

      const [item] = await db
        .insert(schema.menuItems)
        .values({
          restaurantId: options.restaurantId,
          categoryId: category.id,
          name: input.data.name,
          description: input.data.description,
          price: input.data.price.toFixed(2),
          isAvailable: input.data.isAvailable,
        })
        .returning();
      return reply.status(201).send({ ...item, price: Number(item.price) });
    });

    app.patch<{ Params: { menuItemId: string } }>("/owner/menu/:menuItemId", async (request, reply) => {
      const menuItemId = uuidSchema.safeParse(request.params.menuItemId);
      const input = menuItemUpdateSchema.safeParse(request.body);
      if (!menuItemId.success || !input.success) {
        return reply.status(400).send({ error: "Invalid menu item id or update", details: input.success ? undefined : input.error.flatten() });
      }
      if (input.data.categoryId) {
        const category = await db.query.menuCategories.findFirst({
          where: and(
            eq(schema.menuCategories.id, input.data.categoryId),
            eq(schema.menuCategories.restaurantId, options.restaurantId),
          ),
        });
        if (!category) return reply.status(400).send({ error: "Category does not belong to this restaurant" });
      }

      const [item] = await db
        .update(schema.menuItems)
        .set({
          ...input.data,
          price: input.data.price?.toFixed(2),
        })
        .where(
          and(
            eq(schema.menuItems.id, menuItemId.data),
            eq(schema.menuItems.restaurantId, options.restaurantId),
          ),
        )
        .returning();
      if (!item) return reply.status(404).send({ error: "Menu item not found" });
      return { ...item, price: Number(item.price) };
    });
  };
}
