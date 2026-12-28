import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import jwt from "jsonwebtoken";

if (!process.env.JWT_SECRET) {
  throw new Error("JWT_SECRET environment variable is required.");
}
export const JWT_SECRET = process.env.JWT_SECRET;
// Same fallback as the sender: a missing APP_URL must never put localhost links into real mail.
const APP_URL = () =>
  (process.env.APP_URL ?? (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "http://localhost:3001")).replace(/\/$/, "");

export function makeUnsubscribeUrl(email: string, campaignId: number | null): string {
  // No expiry on unsubscribe links — recipients must always be able to unsubscribe (CAN-SPAM / GDPR compliance)
  const token = jwt.sign({ email, campaignId }, JWT_SECRET);
  return `${APP_URL()}/api/unsubscribe?token=${token}`;
}

/** Returns a URL that logs an open event then serves a 1×1 transparent pixel */
function makeOpenPixelUrl(email: string, campaignId: number | null): string {
  const token = jwt.sign({ email, campaignId }, JWT_SECRET, { expiresIn: "2y" });
  return `${APP_URL()}/api/track/open?t=${token}`;
}

/** Legacy JWT click-redirect URL (kept for test sends and callers without pre-registered CampaignLink rows). */
function makeClickUrl(email: string, campaignId: number | null, destinationUrl: string): string {
  const token = jwt.sign({ email, campaignId, url: destinationUrl }, JWT_SECRET, { expiresIn: "2y" });
  return `${APP_URL()}/api/track/click?t=${token}`;
}

/** Deterministic 32-char hex hash of a destination URL (used for unique indexing in campaign_links). */
export function hashTrackUrl(url: string): string {
  return createHash("md5").update(url).digest("hex");
}

function signShortPayload(payload: string): string {
  return createHmac("sha256", JWT_SECRET).update(payload).digest().subarray(0, 9).toString("base64url");
}

/**
 * Compact HMAC-signed click-redirect URL (~60 chars vs ~400 chars for JWT).
 * Format: <APP_URL>/api/track/c/<linkIdBase36>.<recipientKey>.<hmac12>
 */
export function makeShortClickUrl(linkId: number, email: string, contactId?: number | null): string {
  const recipientKey =
    typeof contactId === "number" && Number.isInteger(contactId) && contactId > 0
      ? `c${contactId.toString(36)}`
      : `e${Buffer.from(email.trim().toLowerCase(), "utf8").toString("base64url")}`;
  const payload = `${linkId.toString(36)}.${recipientKey}`;
  const sig = signShortPayload(payload);
  return `${APP_URL()}/api/track/c/${payload}.${sig}`;
}

export function verifyShortClickToken(
  token: string,
): { linkId: number; contactId: number | null; email: string | null } | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [linkPart, recipientKey, sig] = parts;
  if (!linkPart || !recipientKey || !sig) return null;
  const expected = signShortPayload(`${linkPart}.${recipientKey}`);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  const linkId = Number.parseInt(linkPart, 36);
  if (!Number.isInteger(linkId) || linkId <= 0) return null;

  if (recipientKey.startsWith("c")) {
    const contactId = Number.parseInt(recipientKey.slice(1), 36);
    if (!Number.isInteger(contactId) || contactId <= 0) return null;
    return { linkId, contactId, email: null };
  }
  if (recipientKey.startsWith("e")) {
    try {
      const email = Buffer.from(recipientKey.slice(1), "base64url").toString("utf8").trim().toLowerCase();
      if (!email || !email.includes("@")) return null;
      return { linkId, contactId: null, email };
    } catch {
      return null;
    }
  }
  return null;
}

const HREF_RE = /href\s*=\s*(["'])\s*(https?:\/\/[^"']+?)\s*\1/gi;

function shouldSkipTracking(url: string): boolean {
  return (
    url.includes("/api/track/") ||
    url.includes("/api/unsubscribe") ||
    url.includes("/api/download") ||
    url.includes("/uploads/") ||
    url.includes("r2.dev") ||
    url.includes("r2.cloudflarestorage.com") ||
    url.includes("fonts.googleapis.com") ||
    url.includes("fonts.gstatic.com")
  );
}

/** Returns true if the match offset sits inside a <link ...> stylesheet/font tag (never a clickable link). */
function isInsideLinkTag(html: string, matchOffset: number): boolean {
  const lt = html.lastIndexOf("<", matchOffset);
  if (lt < 0) return false;
  const gt = html.indexOf(">", lt);
  if (gt >= 0 && gt < matchOffset) return false;
  return /^<link\b/i.test(html.slice(lt, lt + 6));
}

/** Collects every unique destination URL in an HTML template that injectTracking will rewrite. */
export function extractTrackableUrls(html: string): string[] {
  const urls = new Set<string>();
  for (const m of html.matchAll(HREF_RE)) {
    const url = m[2];
    const offset = m.index ?? 0;
    if (!shouldSkipTracking(url) && !isInsideLinkTag(html, offset)) {
      urls.add(url.replace(/&amp;/g, "&"));
    }
  }
  return [...urls];
}

// 1×1 transparent GIF (35 bytes)
export const PIXEL_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

export type TrackingOptions = {
  linkMap?: Map<string, number>;
  contactId?: number | null;
};

/**
 * Rewrites every <a href="..."> in the HTML through the click-tracker,
 * then appends the open-tracking pixel just before </body>.
 * When `opts.linkMap` provides pre-registered CampaignLink ids, emits compact HMAC URLs (/api/track/c/...).
 */
export function injectTracking(
  html: string,
  email: string,
  campaignId: number | null,
  opts?: TrackingOptions,
): string {
  const linkMap = opts?.linkMap;
  const contactId = opts?.contactId ?? null;
  // Single quotes and spaces around "=" are matched too: templates pasted or imported with href='...' sent untracked links.
  const tracked = html.replace(HREF_RE, (match, _q: string, url: string, offset: number) => {
    if (shouldSkipTracking(url) || isInsideLinkTag(html, offset)) return match;
    // Attribute values are HTML-escaped (&amp;): the redirect must go to the real URL.
    const cleanUrl = url.replace(/&amp;/g, "&");
    const linkId = linkMap?.get(cleanUrl);
    if (linkId !== undefined) {
      return `href="${makeShortClickUrl(linkId, email, contactId)}"`;
    }
    return `href="${makeClickUrl(email, campaignId, cleanUrl)}"`;
  });

  // No `display:none`: spam filters (SpamAssassin/Outlook) flag display:none 1x1 tracking pixels.
  const pixelTag = `<img src="${makeOpenPixelUrl(email, campaignId)}" width="1" height="1" border="0" alt="" style="width:1px;height:1px;border:0;outline:none;text-decoration:none;" />`;
  if (/<\/body>/i.test(tracked)) {
    return tracked.replace(/<\/body>/i, `${pixelTag}</body>`);
  }
  return tracked + pixelTag;
}
