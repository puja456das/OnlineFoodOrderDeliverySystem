export const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4103";

export async function readResponse<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = result && typeof result.error === "string" ? result.error : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return result as T;
}

export function createIdempotencyKey(): string {
  return crypto.randomUUID();
}

export const statusLabels = {
  placed: "Order received",
  confirmed: "Confirmed",
  preparing: "Preparing",
  out_for_delivery: "Out for delivery",
  delivered: "Delivered",
  cancelled: "Cancelled",
} as const;
