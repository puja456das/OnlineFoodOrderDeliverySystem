import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { CreateOrderInput, OrderStatus } from "@food/shared";

export const ownerStatusTransitions: Partial<Record<OrderStatus, readonly OrderStatus[]>> = {
  placed: ["confirmed", "cancelled"],
  confirmed: ["preparing", "cancelled"],
  preparing: ["out_for_delivery", "cancelled"],
  out_for_delivery: ["delivered"],
};

export function isAllowedOwnerTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ownerStatusTransitions[from]?.includes(to) ?? false;
}

export function createTrackingToken(): { token: string; hash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashTrackingToken(token) };
}

export function hashTrackingToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function hashesEqual(left: string, right: string): boolean {
  if (!/^[a-f0-9]{64}$/i.test(left) || !/^[a-f0-9]{64}$/i.test(right)) return false;
  return timingSafeEqual(Buffer.from(left, "hex"), Buffer.from(right, "hex"));
}

export function hashOrderRequest(input: CreateOrderInput, customerId: string): string {
  const canonicalInput = {
    ...input,
    customerId,
    items: [...input.items].sort((a, b) => a.menuItemId.localeCompare(b.menuItemId)),
  };
  return createHash("sha256").update(JSON.stringify(canonicalInput)).digest("hex");
}
