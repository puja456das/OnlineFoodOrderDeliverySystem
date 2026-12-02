import { config } from "dotenv";
import { resolve } from "node:path";
import { z } from "zod";

config({ path: resolve(process.cwd(), "../../.env") });

const portSchema = z.coerce.number().int().min(1024).max(65535);
const secretSchema = z
  .string()
  .min(32, "must be at least 32 characters")
  .refine((value) => !value.toLowerCase().includes("replace-with"), "must not be a placeholder");

export function readPort(variable: string, defaultPort: number): number {
  const parsed = portSchema.safeParse(process.env[variable] ?? defaultPort);
  if (!parsed.success) {
    throw new Error(`${variable} must be a valid TCP port between 1024 and 65535.`);
  }
  return parsed.data;
}

export function readSecret(variable: string): string {
  const parsed = secretSchema.safeParse(process.env[variable]);
  if (!parsed.success) {
    throw new Error(`${variable} is required and ${parsed.error.issues[0]?.message ?? "invalid"}.`);
  }
  return parsed.data;
}

export function readJwtSecret(): string {
  return readSecret("JWT_SECRET");
}

export function readBootstrapAccount(prefix: "ADMIN" | "OWNER"): {
  email: string;
  password: string;
} {
  const emailVariable = `${prefix}_BOOTSTRAP_EMAIL`;
  const passwordVariable = `${prefix}_BOOTSTRAP_PASSWORD`;
  const email = z.string().trim().email().max(254).safeParse(process.env[emailVariable]);
  const password = z
    .string()
    .min(12, "must be at least 12 characters")
    .max(128, "must be at most 128 characters")
    .refine((value) => !value.toLowerCase().includes("replace-with"), "must not be a placeholder")
    .safeParse(process.env[passwordVariable]);
  if (!email.success || !password.success) {
    throw new Error(`${emailVariable} and ${passwordVariable} must be valid; passwords must be 12-128 characters.`);
  }
  return { email: email.data.toLowerCase(), password: password.data };
}

export function readRestaurantId(): string {
  const parsed = z.string().uuid().safeParse(process.env.OWNER_RESTAURANT_ID);
  if (!parsed.success) {
    throw new Error("OWNER_RESTAURANT_ID must be a valid UUID for the restaurant served by this owner API.");
  }
  return parsed.data;
}

export function readDeliveryFee(): number {
  const parsed = z.coerce.number().finite().min(0).max(999_999.99).safeParse(
    process.env.DELIVERY_FEE_TAKA ?? "60",
  );
  if (!parsed.success) {
    throw new Error("DELIVERY_FEE_TAKA must be a number between 0 and 999999.99.");
  }
  return parsed.data;
}

export function readCorsOrigins(): string[] | true {
  const configured = process.env.CORS_ORIGINS ?? "http://localhost:3000,http://localhost:3001";
  const origins = configured.split(",").map((origin) => origin.trim()).filter(Boolean);
  if (origins.includes("*")) return true;
  const parsed = z.array(z.string().url()).safeParse(origins);
  if (!parsed.success) {
    throw new Error("CORS_ORIGINS must be a comma-separated list of valid origin URLs.");
  }
  return parsed.data;
}
