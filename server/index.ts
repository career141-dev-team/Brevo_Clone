import "dotenv/config";
import { fileURLToPath } from "node:url";
import path from "node:path";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { clerkMiddleware, createClerkClient, getAuth, verifyToken } from "@clerk/express";
import { prisma } from "./prisma.js";
import { ALLOWED_EMAIL_DOMAINS, isAllowedUser, type EmailRecord } from "./lib/access.js";
import { resumeSendingCampaigns, sendDueScheduledCampaigns, stopSending } from "./lib/campaign-sender.js";
import { analyticsRouter } from "./routes/analytics.js";
import { billingRouter } from "./routes/billing.js";
import { career141Router } from "./routes/career141.js";
import { brevoRouter } from "./routes/brevo.js";
import { campaignsRouter } from "./routes/campaigns.js";
import { crmRouter } from "./routes/crm.js";
import { eventsRouter } from "./routes/events.js";
import { downloadRouter, uploadRouter, uploadsDir } from "./routes/files.js";
import { sendersRouter } from "./routes/senders.js";

const app = express();
const PORT = process.env.PORT ?? 3001;

// Required for Railway / reverse proxy environments — trusts the first proxy hop
// This allows express-rate-limit to correctly read X-Forwarded-For headers
app.set("trust proxy", 1);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: process.env.FRONTEND_URL || "http://localhost:5173",
  credentials: true
}));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
app.use("/uploads", express.static(uploadsDir, {
  setHeaders: (res, filePath) => {
    if (!/\.(png|jpe?g|gif|webp)$/i.test(filePath)) res.setHeader("Content-Disposition", "attachment");
  },
}));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5000,
  // Tracking pixels/links, unsubscribe and SNS webhooks come from recipients' (often shared) IPs and AWS —
  // limiting them silently drops opens/clicks/bounces. The progress poll is also exempt.
  skip: (req) => /^\/api\/(track|webhooks|unsubscribe)(\/|\?|$)/.test(req.originalUrl) || /^\/api\/campaigns\/\d+\/progress/.test(req.originalUrl),
  message: "Too many requests from this IP, please try again after 15 minutes",
  standardHeaders: true,
  legacyHeaders: false,
});

app.use("/api/", apiLimiter);

// Sending and file routes are expensive or abusable, so they get a much lower limit than ordinary reads.
const sensitiveLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  message: "Too many requests, please slow down.",
  standardHeaders: true,
  legacyHeaders: false,
});
app.use(/^\/api\/(upload|download|templates\/send-test-batch|campaigns\/\d+\/(send|resume|send-test|schedule))/, sensitiveLimiter);

// Public on purpose: recipients open attachment links from emails. Mounted after the limiters so they apply.
app.use(downloadRouter);
// Auth: set CLERK_SECRET_KEY + CLERK_PUBLISHABLE_KEY to require a signed-in Clerk user on every /api route except
// tracking/unsubscribe/webhooks (those are public by design). Optional ALLOWED_USER_IDS=id1,id2 restricts who may use
// the app (otherwise anyone who can sign up on your Clerk instance can see all data and send via SES).
// Every signed-in user works in the one shared team workspace.
// Without the keys the API runs unauthenticated in that same workspace.
// Quotes/whitespace are stripped because Railway's form editor keeps them literally when pasted from a .env line.
const cleanEnv = (v?: string) => (v ?? "").replace(/["']/g, "").trim();
const CLERK_SECRET_KEY = cleanEnv(process.env.CLERK_SECRET_KEY);
const CLERK_PUBLISHABLE_KEY = cleanEnv(process.env.CLERK_PUBLISHABLE_KEY || process.env.VITE_CLERK_PUBLISHABLE_KEY);
const CLERK_ENABLED = Boolean(CLERK_SECRET_KEY);
const PUBLIC_API = /^\/api\/(track|unsubscribe|webhooks)(\/|\?|$)/;
// Anyone with a verified company email (server/lib/access.ts) may use the app; ALLOWED_USER_IDS adds named exceptions.
// The data is shared in one workspace (WORKSPACE_USER_ID in prisma.ts) whoever signs in, so no one's data moves.
const ALLOWED_USER_IDS = cleanEnv(process.env.ALLOWED_USER_IDS).split(",").map((s) => s.trim()).filter(Boolean);
const IS_DEPLOYED = process.env.NODE_ENV === "production" || Boolean(process.env.RAILWAY_ENVIRONMENT_NAME);
if (!CLERK_ENABLED && IS_DEPLOYED) throw new Error("CLERK_SECRET_KEY is required in production: refusing to start with an open API.");
if (!CLERK_ENABLED) console.warn("[AUTH] CLERK_SECRET_KEY not set: API is running UNAUTHENTICATED as a single fixed user.");
else console.log(`[AUTH] Clerk enabled, allowed: verified @${ALLOWED_EMAIL_DOMAINS.join(", @")} emails${ALLOWED_USER_IDS.length ? ` plus ${ALLOWED_USER_IDS.join(", ")}` : ""}`);
const clerkApi = CLERK_ENABLED ? createClerkClient({ secretKey: CLERK_SECRET_KEY, publishableKey: CLERK_PUBLISHABLE_KEY }) : null;
const loadEmails = async (userId: string) => ((await clerkApi!.users.getUser(userId)).emailAddresses ?? []) as EmailRecord[];
// Only sessions started on this app's own pages count: the Clerk instance could also sign people in to another app.
const toOrigin = (u?: string) => { try { return u ? new URL(u.includes("://") ? u : `https://${u}`).origin : ""; } catch { return ""; } };
const AUTHORIZED_PARTIES = [...new Set([
  "https://email.career141.com",
  toOrigin(process.env.APP_URL),
  toOrigin(process.env.FRONTEND_URL),
  toOrigin(process.env.RAILWAY_PUBLIC_DOMAIN),
  ...(IS_DEPLOYED ? [] : ["http://localhost:5173", "http://localhost:3001"]),
].filter(Boolean))];
if (CLERK_ENABLED) {
  const clerkAuth = clerkMiddleware({ secretKey: CLERK_SECRET_KEY, publishableKey: CLERK_PUBLISHABLE_KEY, authorizedParties: AUTHORIZED_PARTIES });
  // Never on the public routes: with a development Clerk instance it answers a browser's click on an unsubscribe or
  // tracked link with a redirect through *.clerk.accounts.dev.
  app.use("/api/", (req: any, res: any, next: any) => (PUBLIC_API.test(req.originalUrl) ? next() : clerkAuth(req, res, next)));
}
app.use("/api/", async (req: any, res: any, next: any) => {
  if (!CLERK_ENABLED) return next();
  if (PUBLIC_API.test(req.originalUrl)) return next();
  const userId = getAuth(req).userId;
  if (!userId) {
    // Re-run verification only to log Clerk's real error (server logs only; the token itself is never logged).
    const bearer = String(req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    if (bearer) {
      const detail = await verifyToken(bearer, { secretKey: CLERK_SECRET_KEY }).then(
        (r: any) => r?.errors?.[0]?.message ?? "token verified but middleware saw no user",
        (e: any) => e?.message ?? String(e),
      );
      console.warn(`[AUTH] 401 invalid token: ${detail}`);
    }
    return res.status(401).json({ error: "Unauthorized", reason: "not signed in" });
  }
  let allowed = false;
  try {
    allowed = await isAllowedUser(userId, ALLOWED_USER_IDS, loadEmails);
  } catch (err: any) {
    console.error(`[AUTH] could not read ${userId} from Clerk:`, err?.message ?? err);
    return res.status(503).json({ error: "Sign-in check failed", reason: "could not reach the sign-in service, try again" });
  }
  if (!allowed) {
    console.warn(`[AUTH] rejected ${userId}: no verified @${ALLOWED_EMAIL_DOMAINS.join("/@")} email`);
    return res.status(403).json({ error: "Forbidden", reason: `only verified @${ALLOWED_EMAIL_DOMAINS[0]} accounts can use the app` });
  }
  next();
});

// Body parsing runs after auth so anonymous callers can't force 50MB parses. Public routes bring their own small parsers.
const parseJson = express.json({ limit: "50mb" });
const parseForm = express.urlencoded({ limit: "50mb", extended: true });
app.use((req: any, res: any, next: any) => (PUBLIC_API.test(req.originalUrl) ? next() : parseJson(req, res, next)));
app.use((req: any, res: any, next: any) => (PUBLIC_API.test(req.originalUrl) ? next() : parseForm(req, res, next)));

app.use(uploadRouter);
app.use(crmRouter);
app.use(campaignsRouter);
app.use(analyticsRouter);
app.use(brevoRouter);
app.use(eventsRouter);
app.use(sendersRouter);
app.use(billingRouter);

// Find in CAREER141: anyone the sign-in check above lets in may use it, with no list of its own (owner, 9 Nov 2026).
// Who asked is sent to CAREER141 with every search, read from the sign-in. Without sign-in (a local machine only:
// deployed instances refuse to start) CAREER141_DEV_REQUESTED_BY stands in.
app.use(career141Router({
  requesterEmail: async (req) => {
    if (!CLERK_ENABLED) return cleanEnv(process.env.CAREER141_DEV_REQUESTED_BY) || null;
    const user = await clerkApi!.users.getUser(getAuth(req).userId!);
    const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId) ?? user.emailAddresses[0];
    return primary?.emailAddress ?? null;
  },
}));

// Public health check for uptime monitors and Railway: outside /api so sign-in doesn't apply; says nothing private.
app.get("/health", async (_req, res) => {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: "ok", database_ms: Date.now() - started, uptime_s: Math.round(process.uptime()) });
  } catch {
    res.status(503).json({ status: "error", database: "unreachable" });
  }
});

// ── Static frontend (production) ────────────────────────────────────

const distPath = path.resolve(__dirname, "../../dist");

app.use(express.static(distPath));

// All non-API routes return the React app so client-side routing works
app.get(/^(?!\/api).*/, (_req, res) => {
  res.sendFile(path.join(distPath, "index.html"));
});

// Last resort: never send stack traces or internal details to the browser.
app.use((err: any, _req: any, res: any, next: any) => {
  if (res.headersSent) return next(err);
  console.error("[API ERROR]", err);
  res.status(err?.status ?? 500).json({ error: err?.status === 413 ? "Request is too large." : "Something went wrong." });
});

// ── Start ───────────────────────────────────────────────────────────

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});

// Resume campaigns left in "sending" by a crash/redeploy (replaces the old startup reset). Only on deployed instances:
// a dev machine pointed at the production DB must never start sending someone else's campaign. The campaign lease in
// campaign-sender.ts keeps overlapping instances from sending the same campaign.
// ENABLE_SENDER_SWEEP=off runs the app but starts no send by itself (used while moving hosts).
const SWEEP = process.env.ENABLE_SENDER_SWEEP;
if (SWEEP === "off") console.warn("[SENDER] off: scheduled and half-sent campaigns will not send.");
if (SWEEP !== "off" && (IS_DEPLOYED || SWEEP)) {
  const sweep = () =>
    Promise.all([
      resumeSendingCampaigns().catch((e) => console.error("Sender sweep failed:", e)),
      sendDueScheduledCampaigns().catch((e) => console.error("Schedule sweep failed:", e)),
    ]);
  void sweep();
  setInterval(sweep, 60_000);
}

// Railway sends SIGTERM on redeploy: let in-flight email chunks finish and save before exiting.
process.on("SIGTERM", () => {
  void stopSending().finally(() => process.exit(0));
});
