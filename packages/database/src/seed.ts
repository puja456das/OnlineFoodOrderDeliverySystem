import { config } from "dotenv";
import { resolve } from "node:path";
import { db } from "./index.js";
import { menuCategories, menuItems, restaurants } from "./schema.js";

config({ path: resolve(process.cwd(), "../../.env") });

const restaurantId = "9ac6a235-bae9-4f5c-b737-05c3f56c6024";
const categoryIds = {
  burgers: "db8b9972-49e3-48a5-b79c-0dfd62bde4f1",
  sides: "c04f27bc-6a13-4154-9f63-c85d0990642d",
  drinks: "676a1666-a4b4-4a87-ac3b-927dd7132bd3",
};

await db
  .insert(restaurants)
  .values({
    id: restaurantId,
    name: "Dhaka Bites",
    slug: "dhaka-bites",
    description: "Freshly made comfort food, delivered to your door.",
    cuisine: "Burgers & more",
    deliveryMinutes: 30,
  })
  .onConflictDoNothing();

await db
  .insert(menuCategories)
  .values([
    { id: categoryIds.burgers, restaurantId, name: "Burgers", sortOrder: 1 },
    { id: categoryIds.sides, restaurantId, name: "Sides", sortOrder: 2 },
    { id: categoryIds.drinks, restaurantId, name: "Drinks", sortOrder: 3 },
  ])
  .onConflictDoNothing();

await db
  .insert(menuItems)
  .values([
    {
      id: "24ed5517-a251-469d-aa98-ccfedb28e172",
      restaurantId,
      categoryId: categoryIds.burgers,
      name: "Classic Smash Burger",
      description: "Juicy grilled patty, cheddar, lettuce and house sauce.",
      price: "390.00",
    },
    {
      id: "de67f8c7-8ba7-4e56-a14b-2e5ad729a69e",
      restaurantId,
      categoryId: categoryIds.burgers,
      name: "Spicy Chicken Burger",
      description: "Crispy chicken, fresh slaw and a spicy mayo.",
      price: "340.00",
    },
    {
      id: "44ff6681-8c88-4d3e-83ee-2ca2f191bc5d",
      restaurantId,
      categoryId: categoryIds.sides,
      name: "Seasoned Fries",
      description: "Golden fries with our signature seasoning.",
      price: "150.00",
    },
    {
      id: "502b59a9-df9b-4373-bc37-08c3249bd0b5",
      restaurantId,
      categoryId: categoryIds.drinks,
      name: "Lemon Mint Cooler",
      description: "Fresh lime, mint and sparkling water.",
      price: "120.00",
    },
  ])
  .onConflictDoNothing();

console.log("Seed data is ready.");
process.exit(0);
