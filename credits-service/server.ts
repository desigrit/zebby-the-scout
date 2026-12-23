import { createServer } from "node:http";
import { serviceConfig } from "./config.ts";
import { createService, ServiceError } from "./service.ts";
import { ZodError } from "zod";
import { clientAddress } from "./client-address.ts";
import { OnlineAnalysisError } from "../desktop/online-response.ts";
import { boardEmailService, resendDelivery } from "./board-email.ts";
import { unsubscribePath, unsubscribeResponse } from "./board-unsubscribe.ts";
import type { Artwork } from "./board-email-template.ts";
declare const ZEBBY_EMAIL_ART: Artwork;

function openMail(publicUrl: string) {
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key?.startsWith("re_")) return;
  try {
    return boardEmailService({ publicUrl, art: ZEBBY_EMAIL_ART, deliver: resendDelivery(key),
      file: process.env.ZEBBY_BOARD_MAIL_DB || "/var/lib/zebby-board-mail/delivery.sqlite" });
  } catch { console.error("Could not open Boards email storage."); }
}
const config = serviceConfig(), service = createService(config);
const mail = openMail(config.publicUrl);
// Public release identifiers only. Never expose the rest of the host environment.
const version = /^\d+\.\d+\.\d+$/.test(process.env.ZEBBY_SERVICE_VERSION || "") ? process.env.ZEBBY_SERVICE_VERSION : "development";
const hostCommit = process.env.ZEBBY_BUILD_COMMIT || process.env.ZEBBY_SERVICE_COMMIT || process.env.RENDER_GIT_COMMIT || "";
const commit = /^[\da-f]{40}$/i.test(hostCommit) ? hostCommit : undefined;
const server = createServer(async (request, response) => {
  response.setHeader("Cache-Control", "no-store"); response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  const controller = new AbortController();
  response.on("close", () => { if (!response.writableEnded) controller.abort(); });
  try {
    const url = new URL(request.url || "/", config.publicUrl);
    const path = url.pathname;
    if (request.headers.origin && request.headers.origin !== config.publicUrl) throw new ServiceError("Origin not allowed.", 403);
    if (request.method === "GET" && ["/checkout/return", "/checkout/cancel"].includes(path)) {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
      response.end(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Zebby</title><style>body{margin:12vh auto;padding:24px;max-width:540px;font:16px system-ui;background:#f8f6f3;color:#302c29}h1{color:#a64a34}</style><h1>Return to Zebby</h1><p>${path.endsWith("cancel") ? "Checkout was cancelled. Your credits have not changed." : "Zebby will show your credits once payment is confirmed."}</p><p>You can close this tab.</p></html>`); return;
    }
    let size = 0; const chunks: Buffer[] = [];
    const bodyLimit = path === unsubscribePath ? 8192 : ["/v1/quotes", "/v1/analysis"].includes(path) ? 2_000_000 : 512000;
    for await (const chunk of request) { size += chunk.length; if (size > bodyLimit) throw new ServiceError("Request is too large.", 413); chunks.push(chunk); }
    const raw = Buffer.concat(chunks);
    if (path === unsubscribePath) {
      if (!mail) throw new ServiceError("Unsubscribe is temporarily unavailable. Try again shortly.", 503);
      const html = await unsubscribeResponse(url, request.method || "GET", request.headers["content-type"] || "", raw, mail.unsubscribe);
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.setHeader("Content-Security-Policy", "default-src 'none'; form-action 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
      response.end(html);
      return;
    }
    const ip = clientAddress(request.socket.remoteAddress, request.headers["x-forwarded-for"], config.trustedProxyHops);
    const token = String(request.headers.authorization || "").replace(/^Bearer /, "");
    const method = request.method || "GET";
    const json = () => raw.length ? JSON.parse(raw.toString("utf8")) : undefined;
    const result = path.startsWith("/v1/board-email/")
      ? mail ? await mail.handle(method, path, json(), token, ip)
        : method === "GET" && path === "/v1/board-email/status" ? { available: false }
        : await Promise.reject(new ServiceError("Email delivery is temporarily unavailable.", 503))
      : path === "/v1/stripe/webhook" && request.method === "POST"
      ? await service.webhook(raw, String(request.headers["stripe-signature"] || ""))
      : await service.handle(method, path, json(), token, controller.signal, ip);
    const payload = path === "/health" && request.method === "GET" ? { ...(result as Record<string, unknown>), version, ...(commit ? { commit } : {}) } : result;
    response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify(payload));
  } catch (error) {
    if (response.destroyed) return;
    response.statusCode = error instanceof ServiceError ? error.status : error instanceof ZodError || error instanceof SyntaxError ? 400 : 503;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify({ error: error instanceof ServiceError || error instanceof OnlineAnalysisError ? error.message : response.statusCode === 400
      ? "Check the supplied information and try again." : "Analysis or payment is temporarily unavailable. Try again shortly." }));
    // Never log request bodies, resumes, auth codes, tokens, or provider responses.
    if (response.statusCode === 503) console.error("Credits request failed", { path: request.url?.split("?")[0], type: error instanceof Error ? error.name : "unknown",
      ...(error instanceof OnlineAnalysisError ? { diagnostic: error.diagnostic } : {}) });
  }
});
server.requestTimeout = 30000; server.headersTimeout = 15000;
server.listen(config.port, config.bindAddress, () => console.info(`Zebby credits service listening on ${config.port}, ${config.live ? "live" : "test"} mode`));
const cleanup = setInterval(() => {
  try { mail?.cleanup(); } catch { console.error("Boards email cleanup failed"); }
  void service.cleanup().catch(() => console.error("Credit hold cleanup failed")); }, 60000);
cleanup.unref(); void service.cleanup().catch(() => console.error("Credit hold cleanup failed"));
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { clearInterval(cleanup); server.close(() => mail?.close()); });
