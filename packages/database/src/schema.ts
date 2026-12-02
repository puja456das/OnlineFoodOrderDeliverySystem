import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  uniqueIndex,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export const orderStatusEnum = pgEnum("order_status", [
  "placed",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
]);

export const userRoleEnum = pgEnum("user_role", ["customer", "owner", "admin"]);

export const restaurants = pgTable(
  "restaurants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 140 }).notNull(),
    slug: varchar("slug", { length: 160 }).notNull().unique(),
    description: text("description").notNull().default(""),
    cuisine: varchar("cuisine", { length: 80 }).notNull(),
    deliveryMinutes: integer("delivery_minutes").notNull().default(35),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("restaurants_delivery_minutes_positive", sql`${table.deliveryMinutes} > 0`)],
);

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: varchar("name", { length: 100 }).notNull(),
    email: varchar("email", { length: 254 }).notNull().unique(),
    phone: varchar("phone", { length: 16 }),
    phoneVerifiedAt: timestamp("phone_verified_at", { withTimezone: true }),
    passwordHash: varchar("password_hash", { length: 100 }).notNull(),
    role: userRoleEnum("role").notNull(),
    restaurantId: uuid("restaurant_id").references(() => restaurants.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("users_role_idx").on(table.role),
    index("users_restaurant_idx").on(table.restaurantId),
    uniqueIndex("users_phone_unique").on(table.phone),
    check(
      "users_restaurant_scope_check",
      sql`(${table.role} = 'owner' AND ${table.restaurantId} IS NOT NULL) OR (${table.role} <> 'owner' AND ${table.restaurantId} IS NULL)`,
    ),
    check("users_phone_verified_requires_phone", sql`${table.phoneVerifiedAt} IS NULL OR ${table.phone} IS NOT NULL`),
  ],
);

export const menuCategories = pgTable(
  "menu_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("menu_categories_restaurant_idx").on(table.restaurantId),
    uniqueIndex("menu_categories_restaurant_name_unique").on(table.restaurantId, table.name),
  ],
);

export const menuItems = pgTable(
  "menu_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => menuCategories.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 140 }).notNull(),
    description: text("description").notNull().default(""),
    price: numeric("price", { precision: 10, scale: 2 }).notNull(),
    isAvailable: boolean("is_available").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("menu_items_restaurant_idx").on(table.restaurantId),
    check("menu_items_price_positive", sql`${table.price} > 0`),
  ],
);

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    restaurantId: uuid("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "restrict" }),
    customerId: uuid("customer_id").references(() => users.id, { onDelete: "set null" }),
    customerName: varchar("customer_name", { length: 100 }).notNull(),
    customerPhone: varchar("customer_phone", { length: 24 }).notNull(),
    deliveryAddress: text("delivery_address").notNull(),
    status: orderStatusEnum("status").notNull().default("placed"),
    subtotal: numeric("subtotal", { precision: 10, scale: 2 }).notNull(),
    deliveryFee: numeric("delivery_fee", { precision: 10, scale: 2 }).notNull(),
    total: numeric("total", { precision: 10, scale: 2 }).notNull(),
    paymentMethod: varchar("payment_method", { length: 30 }).notNull().default("cash_on_delivery"),
    idempotencyKey: uuid("idempotency_key"),
    requestHash: varchar("request_hash", { length: 64 }),
    trackingTokenHash: varchar("tracking_token_hash", { length: 64 }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("orders_status_created_idx").on(table.status, table.createdAt),
    index("orders_restaurant_idx").on(table.restaurantId),
    index("orders_customer_created_idx").on(table.customerId, table.createdAt),
    uniqueIndex("orders_idempotency_key_unique").on(table.idempotencyKey),
    check("orders_subtotal_nonnegative", sql`${table.subtotal} >= 0`),
    check("orders_delivery_fee_nonnegative", sql`${table.deliveryFee} >= 0`),
    check("orders_total_nonnegative", sql`${table.total} >= 0`),
  ],
);

export const orderItems = pgTable(
  "order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    menuItemId: uuid("menu_item_id")
      .notNull()
      .references(() => menuItems.id, { onDelete: "restrict" }),
    itemName: varchar("item_name", { length: 140 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 10, scale: 2 }).notNull(),
    quantity: integer("quantity").notNull(),
    lineTotal: numeric("line_total", { precision: 10, scale: 2 }).notNull(),
  },
  (table) => [
    index("order_items_order_idx").on(table.orderId),
    check("order_items_quantity_positive", sql`${table.quantity} > 0`),
  ],
);
