import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { db, schema } from "@food/database";
import type { UserRole } from "@food/shared";

const passwordCost = 12;

export async function ensureBootstrapUser(input: {
  email: string;
  password: string;
  role: "owner" | "admin";
  restaurantId?: string;
}): Promise<void> {
  const email = input.email.trim().toLowerCase();
  const restaurantId = input.role === "owner" ? input.restaurantId : undefined;
  if (input.role === "owner" && !restaurantId) {
    throw new Error("An owner bootstrap account must have a restaurant scope.");
  }

  const existing = await db.query.users.findFirst({
    where: eq(schema.users.email, email),
    columns: { role: true, restaurantId: true },
  });
  if (existing) {
    if (existing.role !== input.role || existing.restaurantId !== (restaurantId ?? null)) {
      throw new Error(`Bootstrap account ${email} already exists with a different role or restaurant scope.`);
    }
    return;
  }

  await db.insert(schema.users).values({
    name: input.role === "owner" ? "Restaurant Owner" : "Administrator",
    email,
    passwordHash: await bcrypt.hash(input.password, passwordCost),
    role: input.role,
    restaurantId: restaurantId ?? null,
  }).onConflictDoNothing({ target: schema.users.email });

  const created = await db.query.users.findFirst({
    where: eq(schema.users.email, email),
    columns: { role: true, restaurantId: true },
  });
  if (!created || created.role !== input.role || created.restaurantId !== (restaurantId ?? null)) {
    throw new Error(`Bootstrap account ${email} could not be created with the configured scope.`);
  }
}

export function isUserRole(role: string): role is UserRole {
  return role === "customer" || role === "owner" || role === "admin";
}

export { passwordCost };
