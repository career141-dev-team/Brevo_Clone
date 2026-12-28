/**
 * The checks run before any campaign or test send. `problems` block the send (the mail would be broken for everyone);
 * `warnings` go back to the person sending, because each one makes Gmail or Outlook more likely to file it as spam.
 */
export type ContentCheck = { problems: string[]; warnings: string[] };

const GMAIL_CLIP_BYTES = 102 * 1024; // Gmail cuts the mail off here and hides the rest, unsubscribe link included
const MIN_TEXT_CHARS = 200;
// Far past anything sendable. Checked first, because this runs synchronously on the server's one thread.
const MAX_HTML_CHARS = 2_000_000;

// Linear on purpose: /<style[\s\S]*?<\/style>/ and /<[^>]+>/ took quadratic time on HTML that never closes a tag
// (6 Nov 2026 review: 40 KB of "<" took 0.75 s, so a few hundred KB would freeze every request and the sender).
function stripStyleBlocks(html: string): string {
  const lower = html.toLowerCase();
  let out = "";
  let at = 0;
  for (;;) {
    const open = lower.indexOf("<style", at);
    const close = open < 0 ? -1 : lower.indexOf("</style>", open);
    if (close < 0) return out + html.slice(at);
    out += html.slice(at, open) + " ";
    at = close + "</style>".length;
  }
}

// Websites a campaign may link to or load images from. Everything else blocks the send: in the August 2026 campaign the
// links went to Cloudflare's temporary r2.dev address, mail providers flagged the mail as spam after people had opened
// it, and it moved to the spam folder. Our own domains are always allowed; LINK_ALLOWED_DOMAINS (comma separated)
// adds approved websites such as a client's careers page, with no code change.
// fonts.googleapis.com / fonts.gstatic.com only serve the stylesheet and font files a template asks for (nobody clicks
// them), so a template can keep its Google Font. Mail apps that ignore web fonts show the fallback in font-family.
const ALWAYS_ALLOWED = ["career141.com", "premiumroles.com", "linkedin.com", "fonts.googleapis.com", "fonts.gstatic.com"];
const SHORTENERS = new Set(["bit.ly", "tinyurl.com", "t.co", "goo.gl", "ow.ly", "buff.ly", "is.gd", "rebrand.ly", "lnkd.in", "cutt.ly", "tiny.cc", "shorturl.at", "rb.gy", "t.ly", "s.id"]);
// Web addresses that only name a standard (xmlns="http://www.w3.org/1999/xhtml", Outlook's VML); nobody opens them.
const SCHEMA_HOSTS = new Set(["www.w3.org", "schemas.microsoft.com"]);
const MAX_ANCHORS_CHECKED = 1000; // keeps the link-text check linear on hostile HTML

function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

function pathOf(value: string): string {
  try {
    return new URL(value).pathname;
  } catch {
    return "";
  }
}

function allowedDomains(): string[] {
  const own = [process.env.APP_URL, process.env.R2_PUBLIC_URL].map((u) => (u ? hostOf(u) : null)).filter((h): h is string => !!h && h !== "localhost");
  const extra = (process.env.LINK_ALLOWED_DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase().replace(/^\*?\./, "")).filter(Boolean);
  return [...ALWAYS_ALLOWED, ...own, ...extra];
}

const onList = (host: string, list: string[]) => list.some((d) => host === d || host.endsWith(`.${d}`));
const isIpHost = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(":");

// "example.co.uk" -> "example.co.uk", "mail.example.com" -> "example.com": enough to tell two websites apart.
function siteOf(host: string): string {
  const parts = host.split(".");
  const keep = parts.length >= 3 && /^(co|com|org|net|gov|ac|edu)$/.test(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-keep).join(".");
}

/** Links whose visible words are a web address that is a different website from where the link really goes. */
function misleadingLinks(body: string): string[] {
  const lower = body.toLowerCase();
  const found = new Set<string>();
  let at = 0;
  for (let n = 0; n < MAX_ANCHORS_CHECKED; n++) {
    const a = lower.indexOf("<a ", at);
    if (a < 0) break;
    at = a + 3;
    const head = body.slice(a, a + 2000);
    const gt = head.indexOf(">");
    if (gt < 0) continue;
    const href = /href\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(head.slice(0, gt));
    const target = href ? hostOf((href[1] ?? href[2] ?? "").trim()) : null;
    if (!target) continue;
    const rest = body.slice(a + gt + 1, a + gt + 601);
    const close = rest.toLowerCase().indexOf("</a");
    if (close < 0) continue;
    const shown = rest.slice(0, close).replace(/<[^<>]*>/g, "").trim();
    if (!/^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(shown)) continue;
    const shownHost = hostOf(/^https?:\/\//i.test(shown) ? shown : `https://${shown}`);
    if (shownHost && siteOf(shownHost) !== siteOf(target)) found.add(`${shown.slice(0, 40)} goes to ${target}`);
  }
  return [...found];
}

export function checkEmailContent(subject: string | null | undefined, html: string | null | undefined): ContentCheck {
  const problems: string[] = [];
  const warnings: string[] = [];
  const body = html ?? "";
  const subj = (subject ?? "").trim();

  if (body.length > MAX_HTML_CHARS) return { problems: ["The email is far too large to send. Remove pasted images or long copied content."], warnings };
  if (!subj || /^\(no subject\)$/i.test(subj)) problems.push("The subject line is empty.");
  const text = stripStyleBlocks(body).replace(/<[^<>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
  if (!text && !/<img\b/i.test(body)) problems.push("The email has no content.");

  if (/src=(["'])data:/i.test(body)) problems.push("An image is pasted into the email instead of uploaded. Upload it with the image button.");

  const broken = new Set<string>();
  const offSiteLinks = new Set<string>();
  const offSiteImages = new Set<string>();
  const shorteners = new Set<string>();
  const ipLinks = new Set<string>();
  const allowed = allowedDomains();
  let insecure = false;
  let tempFileLink = false;
  let mergeLink = false;
  const privateLinks = new Set<string>();

  /** Sorts one absolute web address into the problems it causes; false when it is not an address we can judge. */
  const classify = (url: string, isImage: boolean) => {
    if (/^http:\/\//i.test(url)) insecure = true;
    const host = hostOf(url);
    if (!host) return;
    // Drafts and previews (LinkedIn /pulse/draft/preview/..., a site's /preview/...) open only for a signed-in admin.
    // Everyone else gets a sign-in page or an error, which is what turns a campaign into a spam complaint.
    if (/\/(draft|drafts|preview|previews)(\/|$)/i.test(pathOf(url))) privateLinks.add(host);
    if (host.endsWith(".r2.dev") || host === "r2.dev") tempFileLink = true;
    else if (SHORTENERS.has(host)) shorteners.add(host);
    else if (isIpHost(host)) ipLinks.add(host);
    else if (!onList(host, allowed) && !SCHEMA_HOSTS.has(host)) (isImage ? offSiteImages : offSiteLinks).add(host);
  };

  // Pass 1: quoted href / src. Not after "-" or a letter: data-src / data-href (lazy-loading attributes) are not links the reader follows.
  const seen = new Set<string>();
  for (const m of body.matchAll(/(?<![\w-])(href|src)=(?:"([^"]*)"|'([^']*)')/gi)) {
    const isImage = m[1].toLowerCase() === "src";
    const url = (m[2] ?? m[3] ?? "").trim();
    if (url.startsWith("{{")) {
      // Only our own unsubscribe link may be filled in; a link taken from a contact's field could point anywhere.
      if (!/^\{\{\s*unsubscribe_url\s*\}\}/.test(url)) mergeLink = true;
      continue;
    }
    if (!url || url.startsWith("#") || /^(mailto|tel|data):/i.test(url)) continue;
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url) || !/^https?:\/\//i.test(url)) {
      broken.add(url.slice(0, 80));
      seen.add(url);
      continue;
    }
    seen.add(url);
    classify(url, isImage);
  }
  // Pass 2: every other web address anywhere in the mail: unquoted or spaced attributes, CSS url(...), srcset,
  // background="", and plain words. Pass 1 alone let all of these carry an unapproved link through.
  for (const m of body.matchAll(/https?:\/\/[^\s"'<>()\\]+/gi)) {
    if (!seen.has(m[0])) classify(m[0], false);
  }
  if (broken.size > 0) problems.push(`These links only work inside the app, not in someone's inbox: ${[...broken].slice(0, 3).join(", ")}`);
  if (tempFileLink) problems.push("A link or image uses Cloudflare's temporary r2.dev address. Cloudflare has flagged these as phishing and mail providers send them to spam. Upload the file or image with the upload button so it gets our own domain.");
  if (shorteners.size > 0) problems.push(`Link shorteners are filed as spam by mail providers: ${[...shorteners].slice(0, 3).join(", ")}. Use the full address.`);
  if (ipLinks.size > 0) problems.push(`A link goes to a bare number address (${[...ipLinks].slice(0, 2).join(", ")}), which spam filters block. Use a website name.`);
  if (offSiteLinks.size > 0) problems.push(`These links go to websites that are not approved for sending: ${[...offSiteLinks].slice(0, 4).join(", ")}. Use our own domain or LinkedIn, or ask for the website to be added to the approved list.`);
  if (offSiteImages.size > 0) problems.push(`These images are loaded from other websites: ${[...offSiteImages].slice(0, 4).join(", ")}. Upload them with the image button so they come from our own domain.`);
  if (mergeLink) problems.push("A link address is filled in from a contact field ({{...}}). Only the unsubscribe link may be filled in; write the real address.");
  if (privateLinks.size > 0) problems.push(`A link goes to a draft or preview page that only a signed-in admin can open (${[...privateLinks].slice(0, 2).join(", ")}). Publish it first and use the public link.`);
  const misleading = misleadingLinks(body);
  if (misleading.length > 0) problems.push(`A link shows one address but opens another, which looks like phishing: ${misleading.slice(0, 2).join("; ")}.`);

  // Measured as sent with compact HMAC short links (/api/track/c/<id>.<ck>.<sig>, ~62 chars):
  // URLs shorter than ~62 chars grow slightly; long job portal URLs actually stay flat or shrink slightly.
  // Plus ~400 bytes for the 1x1 open-tracking pixel and extra header/tag markup.
  const SHORT_LINK_BYTES = 62;
  let linkDeltaBytes = 0;
  for (const m of body.matchAll(/(?<![\w-])href\s*=\s*(?:"(https?:\/\/[^"]+)"|'(https?:\/\/[^']+)')/gi)) {
    const rawUrl = m[1] ?? m[2] ?? "";
    if (/\/api\/(track|unsubscribe|download)\b|\/uploads\/|fonts\.google|fonts\.gstatic/i.test(rawUrl)) continue;
    linkDeltaBytes += Math.max(0, SHORT_LINK_BYTES - rawUrl.length);
  }
  if (Buffer.byteLength(body, "utf8") + linkDeltaBytes + 400 > GMAIL_CLIP_BYTES) warnings.push("The email is over 102 KB. Gmail will cut it off and hide the rest, including the unsubscribe link.");
  if (/<img\b/i.test(body) && text.length < MIN_TEXT_CHARS) warnings.push("The email is mostly pictures with very little text. Spam filters distrust that; add a few sentences.");
  if (insecure) warnings.push("Some links start with http:// instead of https://.");
  const letters = subj.replace(/[^A-Za-z]/g, "");
  if (letters.length >= 8 && letters === letters.toUpperCase()) warnings.push("The subject is all capital letters, which spam filters penalise.");
  if ((subj.match(/!/g) ?? []).length >= 2) warnings.push("The subject has several exclamation marks, which spam filters penalise.");

  return { problems, warnings };
}

/**
 * The plain-text half of a two-part email. HTML-only mail is one of the signals spam filters weigh, and some readers
 * show only the text. Breaks at paragraphs and rows, the real address of every link, and the unsubscribe link last.
 */
export function plainTextOf(html: string, unsubscribeUrl: string): string {
  const links: string[] = [];
  for (const m of html.matchAll(/(?<![\w-])href=(?:"([^"]*)"|'([^']*)')/gi)) {
    const url = (m[1] ?? m[2] ?? "").trim();
    if (/^https?:\/\//i.test(url) && url !== unsubscribeUrl && !links.includes(url) && links.length < 20) links.push(url);
  }
  const text = stripStyleBlocks(html)
    .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/li)\b[^<>]*>/gi, "\n")
    .replace(/<[^<>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;|&#39;/gi, "'")
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return [text, links.length > 0 ? `Links:\n${links.join("\n")}` : "", `Unsubscribe: ${unsubscribeUrl}`].filter(Boolean).join("\n\n");
}
