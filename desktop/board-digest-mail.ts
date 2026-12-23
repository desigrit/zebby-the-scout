import { z } from "zod";
import type { BoardDigest, BoardSchedule } from "../shared/board-digest.ts";

const nonce = z.string().regex(/^[a-f0-9]{64}$/);
export class DeliveryError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

async function post(action: string, data: unknown, token?: string) {
  const origin = process.env.ZEBBY_CREDITS_SERVICE_URL;
  if (!origin || !origin.startsWith("https://")) throw new Error("Email delivery isn’t configured for this build.");
  const response = await fetch(new URL("/v1/board-email/" + action, origin), {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(25_000),
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer " + token } : {}) },
    body: JSON.stringify(data),
  }).catch(() => { throw new Error("Couldn’t reach Zebby. Check your connection and try again."); });
  if (!response.ok) {
    const detail = await response.json().catch(() => null);
    const fallback = "Email delivery is temporarily unavailable. Try again later.";
    throw new DeliveryError(response.status, response.status < 500 && typeof detail?.error === "string"
      ? detail.error.slice(0, 140) : fallback);
  }
  return response.json();
}

export async function requestCode(email: string) {
  return nonce.parse((await post("request", { email })).challenge);
}
export async function verifyCode(email: string, challenge: string, code: string) {
  return nonce.parse((await post("verify", { email, challenge, code })).token);
}
export async function revokeDelivery(token: string) {
  await post("remove", {}, token);
}
export async function checkSubscription(token: string) {
  const result = await post("subscription", {}, token);
  if (result.active !== true) throw new Error("Couldn’t confirm the email schedule.");
}
export async function sendDigest(token: string, schedule: BoardSchedule, digest: BoardDigest) {
  const listings = digest.listings.map(({ company, title, location, url }) => ({
    company: clean(company), title: clean(title), location: clean(location), url: new URL(url).href,
  }));
  const result = await post("send", { schedule, digest: { ...digest, listings } }, token);
  if (result.sent !== true) throw new Error("Delivery could not be confirmed.");
}
function clean(value: string) {
  return value.replace(/[\s\0]+/g, " ").trim().slice(0, 1024);
}
