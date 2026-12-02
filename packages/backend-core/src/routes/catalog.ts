import type { FastifyPluginAsync } from "fastify";
import { and, asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { db, schema } from "@food/database";

const listRestaurantsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
const idSchema = z.string().uuid();

export const catalogRouter: FastifyPluginAsync = async (app) => {
  app.get<{ Querystring: { limit?: string } }>("/restaurants", async (request, reply) => {
    const query = listRestaurantsQuery.safeParse(request.query);
    if (!query.success) return reply.status(400).send({ error: "Invalid restaurant query" });

    const activeRestaurants = await db
      .select()
      .from(schema.restaurants)
      .where(eq(schema.restaurants.isActive, true))
      .orderBy(asc(schema.restaurants.name))
      .limit(query.data.limit);

    if (activeRestaurants.length === 0) return [];

    const restaurantIds = activeRestaurants.map((restaurant) => restaurant.id);
    const items = await db
      .select()
      .from(schema.menuItems)
      .where(
        and(
          inArray(schema.menuItems.restaurantId, restaurantIds),
          eq(schema.menuItems.isAvailable, true),
        ),
      )
      .orderBy(asc(schema.menuItems.name));

    return activeRestaurants.map((restaurant) => ({
      ...restaurant,
      menuItems: items
        .filter((item) => item.restaurantId === restaurant.id)
        .map((item) => ({ ...item, price: Number(item.price) })),
    }));
  });

  app.get<{ Params: { restaurantId: string } }>(
    "/restaurants/:restaurantId/menu",
    async (request, reply) => {
      const parsedId = idSchema.safeParse(request.params.restaurantId);
      if (!parsedId.success) return reply.status(400).send({ error: "Invalid restaurant id" });

      const restaurant = await db.query.restaurants.findFirst({
        where: and(
          eq(schema.restaurants.id, parsedId.data),
          eq(schema.restaurants.isActive, true),
        ),
      });
      if (!restaurant) return reply.status(404).send({ error: "Restaurant not found" });

      const menuItems = await db.query.menuItems.findMany({
        where: and(
          eq(schema.menuItems.restaurantId, restaurant.id),
          eq(schema.menuItems.isAvailable, true),
        ),
        orderBy: asc(schema.menuItems.name),
      });

      return menuItems.map((item) => ({ ...item, price: Number(item.price) }));
    },
  );
};
