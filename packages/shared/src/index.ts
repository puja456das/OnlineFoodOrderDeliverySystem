import { z } from "zod";

export const userRoleSchema = z.enum(["customer", "owner", "admin"]);
const emailSchema = z.string().trim().email().max(254).transform((email) => email.toLowerCase());
const passwordSchema = z.string().min(12).max(128);
const phoneSchema = z
  .string()
  .trim()
  .transform((value) => value.replace(/[\s()-]/g, ""))
  .transform((value) => value.startsWith("01") && /^\d{11}$/.test(value) ? `+88${value}` : value)
  .transform((value) => value.startsWith("8801") ? `+${value}` : value)
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, "Enter a valid phone number with country code, such as +8801XXXXXXXXX."));

export const phoneOtpSendSchema = z.object({ phone: phoneSchema });
export const phoneOtpVerifySchema = z.object({
  phone: phoneSchema,
  code: z.string().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
});

export const customerRegisterSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: passwordSchema,
  phone: phoneSchema,
  phoneVerificationToken: z.string().min(1).max(2048),
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
});

export const orderStatusSchema = z.enum([
  "placed",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
  "cancelled",
]);
export const updateOrderStatusSchema = z.object({ status: orderStatusSchema });

export const createOrderSchema = z.object({
  restaurantId: z.string().uuid(),
  customerName: z.string().trim().min(2).max(100),
  customerPhone: z.string().trim().min(7).max(24),
  deliveryAddress: z.string().trim().min(8).max(500),
  items: z
    .array(
      z.object({
        menuItemId: z.string().uuid(),
        quantity: z.number().int().min(1).max(50),
      }),
    )
    .min(1)
    .max(40),
}).superRefine((input, context) => {
  const ids = input.items.map((item) => item.menuItemId);
  if (new Set(ids).size !== ids.length) {
    context.addIssue({
      code: "custom",
      path: ["items"],
      message: "Each menu item may appear only once; use quantity instead.",
    });
  }
});

export const menuItemCreateSchema = z.object({
  categoryId: z.string().uuid(),
  name: z.string().trim().min(2).max(140),
  description: z.string().trim().max(1000).default(""),
  price: z.number().finite().positive().max(999_999.99),
  isAvailable: z.boolean().default(true),
});

export const menuCategoryCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  sortOrder: z.number().int().min(0).max(1000).default(0),
});

export const createRestaurantSchema = z.object({
  name: z.string().trim().min(2).max(140),
  slug: z.string().trim().min(2).max(160).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
  description: z.string().trim().max(2000).default(""),
  cuisine: z.string().trim().min(2).max(80),
  deliveryMinutes: z.number().int().min(5).max(240).default(35),
});

export const menuItemUpdateSchema = menuItemCreateSchema
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");

export const restaurantUpdateSchema = z
  .object({
    name: z.string().trim().min(2).max(140),
    description: z.string().trim().max(2000),
    cuisine: z.string().trim().min(2).max(80),
    deliveryMinutes: z.number().int().min(5).max(240),
    isActive: z.boolean(),
  })
  .partial()
  .refine((value) => Object.keys(value).length > 0, "Provide at least one field to update.");

export const listOrdersQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  status: z.enum(["placed", "confirmed", "preparing", "out_for_delivery", "delivered", "cancelled"]).optional(),
});

export type OrderStatus = z.infer<typeof orderStatusSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type UserRole = z.infer<typeof userRoleSchema>;

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  restaurantId: string | null;
}

export interface AuthResponse {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  user: AuthUser;
}

export interface MenuItem {
  id: string;
  name: string;
  description: string;
  price: number;
  category: string;
  isAvailable: boolean;
}

export interface Restaurant {
  id: string;
  name: string;
  description: string;
  cuisine: string;
  deliveryMinutes: number;
  menuItems: MenuItem[];
}

export interface OrderSummary {
  id: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  status: OrderStatus;
  total: number;
  createdAt: string;
}
