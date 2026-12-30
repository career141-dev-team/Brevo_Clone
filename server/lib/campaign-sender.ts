import { randomUUID } from "node:crypto";
import { SendEmailCommand } from "@aws-sdk/client-sesv2";
import { GetSendQuotaCommand } from "@aws-sdk/client-ses";
import { prisma } from "../prisma.js";
import { sesClient, sesv2Client } from "./ses.js";
import { extractTrackableUrls, hashTrackUrl, injectTracking, makeUnsubscribeUrl } from "./tracking.js";
import { hostEmbeddedImages } from "./embedded-images.js";
import { checkEmailContent, plainTextOf } from "./content-check.js";
import { preserveEmailFonts } from "./email-fonts.js";
import { isValidEmail, tidyEmail } from "./candidates.js";
import { filterRecipientsByHygiene } from "./email-hygiene.js";
import { parseIds } from "./list-usage.js";
import { DAILY_SEND_LIMIT, MONTHLY_SEND_LIMIT, estimateFinish, remainingSends, reputationAlarm, sendUsage } from "./send-limits.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const THROTTLE_ERRORS = ["TooManyRequestsException", "ThrottlingException", "Throttling"];
// Nothing about the recipient: AWS is refusing us (paused, lost permission, bad keys, missing configuration set).
const ACCOUNT_ERRORS = [
  "SendingPausedException", "AccountSuspendedException", "MailFromDomainNotVerifiedException",
  "AccessDeniedException", "UnrecognizedClientException", "InvalidSignatureException", "NotFoundException",
];
const QUOTA_WAIT_MS = Number(process.env.SEND_QUOTA_WAIT_MS) || 10 * 60_000;
const PAGE_SECONDS = 10; // how much sending one recipient read covers; also how quickly a pause is noticed
// SES v2 reports the rolling-24h cap as LimitExceededException ("Daily message quota exceeded"); v1 used Throttling.
const isQuotaError = (e: any) => e?.name === "LimitExceededException" || /daily message quota|quota exceeded/i.test(String(e?.message ?? ""));

// "Unengaged" = got >= UNENGAGED_MIN_SENDS emails in the last UNENGAGED_DAYS days and never opened/clicked.
const UNENGAGED_MIN_SENDS = 3;
const UNENGAGED_DAYS = 90;

const getAppBaseUrl = () => {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return `https://${process.env.RAILWAY_PUBLIC_DOMAIN}`;
  return "https://email.career141.com";
};

export function normalizeEmailHtml(html: string): string {
  if (!html) return "";
  const baseUrl = getAppBaseUrl();

  // Rewrite relative /uploads/ links and src attributes to absolute public URLs
  let normalized = html.replace(/(src|href)=(["'])\/uploads\/([^"'\s>?#]+)\2/g, (_match, p1, p2, p3) => {
    return `${p1}=${p2}${baseUrl}/uploads/${p3}${p2}`;
  });

  // Rewrite any localhost / 127.0.0.1 upload URLs to production domain
  normalized = normalized.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/uploads\//g, `${baseUrl}/uploads/`);

  // Rewrite relative or localhost /api/download URLs to production domain
  normalized = normalized.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/api\/download/g, `${baseUrl}/api/download`);
  normalized = normalized.replace(/href=(["'])\/api\/download/g, `href=$1${baseUrl}/api/download`);

  // Convert legacy <font> tags to inline CSS stacks and ensure Google Fonts load in <head>
  normalized = preserveEmailFonts(normalized);

  return normalized;
}

export function formatEmailWithDisplayName(name: string | null | undefined, email: string): string {
  const cleanEmail = email.trim();
  if (!name?.trim()) return cleanEmail;
  return `"${name.trim().replace(/"/g, "")}" <${cleanEmail}>`;
}

const UNSUB_FALLBACK = `<div style="margin-top: 30px; border-top: 1px solid #eee; padding-top: 20px; text-align: center; font-family: sans-serif; font-size: 12px; color: #666;"><p>If you wish to unsubscribe, you can <a href="{{unsubscribe_url}}" style="color: #0070f3; text-decoration: underline;">unsubscribe here</a>.</p></div>`;

type Person = {
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  fullName?: string | null;
  company?: string | null;
  designation?: string | null;
};

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** `plain` is for the subject line: no HTML escaping, and no line breaks from imported values. */
export function personalize(template: string, c: Person, unsubUrl: string, plain = false): string {
  const rawFirst = (c.firstName || "").trim();
  const rawLast = (c.lastName || "").trim();
  const rawFull = (c.fullName || "").trim();
  const emailPrefix = c.email.split("@")[0].replace(/[._-]/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  const vars: Record<string, string> = {
    first_name: rawFirst || (rawFull ? rawFull.split(" ")[0] : emailPrefix),
    last_name: rawLast || (rawFull.includes(" ") ? rawFull.split(" ").slice(1).join(" ") : ""),
    full_name: rawFull || (rawFirst ? `${rawFirst} ${rawLast}`.trim() : emailPrefix),
    company: (c.company || "").trim(),
    designation: (c.designation || "").trim(),
    email: c.email,
    unsubscribe_url: unsubUrl,
  };
  // Single pass with a function replacer: contact values containing "$&" etc. can't be misread as patterns.
  // Contact fields come from imports, so they're escaped: a row can't inject links or markup into mail from our domain.
  return template.replace(/{{(first_name|last_name|full_name|company|designation|email|unsubscribe_url)}}/g, (_m, k) =>
    k === "unsubscribe_url" ? vars[k] : plain ? vars[k].replace(/\s+/g, " ") : escapeHtml(vars[k]),
  );
}



/** Subscribed contacts of the selected audience, deduplicated by lowercase email. */
async function resolveAudience(campaign: any): Promise<{ contactId: number | null; email: string }[]> {
  const out = new Map<string, { contactId: number | null; email: string }>();

  if (campaign.audienceType === "individual" || campaign.individualEmails) {
    const wanted = [...new Set<string>(String(campaign.individualEmails || "").split(/[\s,;]+/).map(tidyEmail).filter(isValidEmail))];
    if (wanted.length > 0) {
      // Look up contacts of ANY status so unsubscribed/bounced addresses stay suppressed instead of being treated as "unknown".
      const known = await prisma.contact.findMany({ where: { email: { in: wanted } }, select: { id: true, email: true, status: true, blocked: true } });
      const byEmail = new Map<string, { id: number; status: string; blocked: boolean }>(known.map((c: any) => [c.email.toLowerCase(), c]));
      for (const email of wanted) {
        const c = byEmail.get(email);
        if (c && (c.status !== "subscribed" || c.blocked)) continue;
        out.set(email, { contactId: c?.id ?? null, email });
      }
    }
  } else {
    // Internal list ids only. Also matching brevoId pulled in unrelated lists: 120 lists have a brevoId equal to
    // another list's internal id (e.g. one past campaign would have gained 17 extra lists / 11k contacts).
    const targetIds = campaign.audienceListIds ? parseIds(campaign.audienceListIds) : campaign.audienceId ? [campaign.audienceId] : [];
    const excludeIds = parseIds(campaign.excludeListIds);
    const contacts = await prisma.contact.findMany({
      where: {
        status: "subscribed",
        blocked: false,
        contactLists: {
          some: { listId: { in: targetIds } },
          ...(excludeIds.length > 0 ? { none: { listId: { in: excludeIds } } } : {}),
        },
      },
      select: { id: true, email: true },
    });
    for (const c of contacts) out.set(c.email.toLowerCase(), { contactId: c.id, email: c.email.toLowerCase() });
  }

  // Past unsubscribes, bounces and complaints count even when the contact row now says subscribed: deleting a contact
  // and importing it again made it "subscribed", and addresses with no row have no status at all.
  if (out.size > 0) {
    const suppressed = await prisma.emailEvent.findMany({
      where: { eventType: { in: ["bounced", "complained", "unsubscribed"] } },
      select: { email: true },
    });
    for (const r of suppressed) out.delete(r.email.toLowerCase());
  }

  if (campaign.skipUnengaged && out.size > 0) {
    const since = new Date(Date.now() - UNENGAGED_DAYS * 86400_000);
    const rows = await prisma.$queryRaw<{ email: string }[]>`
      SELECT email FROM email_events WHERE timestamp >= ${since}
      GROUP BY email
      HAVING SUM(eventType = 'sent') >= ${UNENGAGED_MIN_SENDS} AND SUM(eventType IN ('opened', 'clicked')) = 0`;
    for (const r of rows) out.delete(r.email.toLowerCase());
  }

  return [...out.values()];
}

/** Remaining SES rolling-24h quota, or null if unlimited/unreadable (e.g. missing ses:GetSendQuota permission). */
async function sesQuotaRemaining(): Promise<number | null> {
  try {
    const q = await sesClient.send(new GetSendQuotaCommand({}));
    if (q.Max24HourSend === undefined || q.Max24HourSend < 0) return null;
    return Math.max(0, q.Max24HourSend - (q.SentLast24Hours ?? 0));
  } catch {
    return null;
  }
}

/** Emails the worker may send now: the least of SES's 24h room and our own daily and monthly caps (null = no limit). */
async function sendBudget(): Promise<{ budget: number | null; monthFull: boolean; dailyLeft: number | null }> {
  const [ses, usage] = await Promise.all([sesQuotaRemaining(), sendUsage()]);
  const own = remainingSends(usage);
  const caps = [ses, own.daily, own.monthly].filter((v): v is number => v !== null);
  return { budget: caps.length > 0 ? Math.min(...caps) : null, monthFull: own.monthly === 0, dailyLeft: own.daily };
}

export function effectiveSendRate(sesMaxRate: number | null | undefined, env: Record<string, string | undefined> = process.env): number {
  const sesRate = sesMaxRate != null ? Math.max(1, Math.min(100, Math.floor(sesMaxRate * 0.9))) : 10;
  const raw = (env.MAX_SEND_RATE ?? "").trim();
  if (!raw) return sesRate;
  const cap = Number(raw);
  if (!Number.isInteger(cap) || cap <= 0) return sesRate;
  return Math.min(sesRate, cap);
}

async function sendRate(): Promise<number> {
  try {
    const q = await sesClient.send(new GetSendQuotaCommand({}));
    return effectiveSendRate(q.MaxSendRate ?? 14);
  } catch {
    return effectiveSendRate(null);
  }
}

export type SendPlan = { rate: number; room: number | null; perDay: number | null; monthlyLeft: number | null; resumesAt: Date };
let planCache: { at: number; plan: SendPlan } | null = null;

/**
 * What the progress screen needs to predict a finish: the same rate and caps the worker uses. Cached 15s so several
 * open progress screens polling every few seconds don't add SES or DB load on top of the worker's own reads.
 */
export async function sendPlan(): Promise<SendPlan> {
  if (planCache && Date.now() - planCache.at < 15_000) return planCache.plan;
  const dayAgo = new Date(Date.now() - 86_400_000);
  const [q, usage, oldest] = await Promise.all([
    sesClient.send(new GetSendQuotaCommand({})).catch(() => null),
    sendUsage(),
    prisma.emailEvent.findFirst({ where: { eventType: "sent", timestamp: { gte: dayAgo } }, orderBy: { timestamp: "asc" }, select: { timestamp: true } }),
  ]);
  const own = remainingSends(usage);
  const least = (...v: (number | null)[]) => {
    const n = v.filter((x): x is number => x !== null);
    return n.length > 0 ? Math.min(...n) : null;
  };
  const sesDay = q && q.Max24HourSend !== undefined && q.Max24HourSend > 0 ? q.Max24HourSend : null;
  const sesLeft = sesDay === null ? null : Math.max(0, sesDay - (q?.SentLast24Hours ?? 0));
  const plan: SendPlan = {
    rate: effectiveSendRate(q ? (q.MaxSendRate ?? 14) : null), // as sendRate()
    room: least(sesLeft, own.daily),
    perDay: least(sesDay, DAILY_SEND_LIMIT > 0 ? DAILY_SEND_LIMIT : null),
    monthlyLeft: own.monthly,
    // The rolling 24h window frees when its oldest send ages out; nothing sent yet means the first one goes now.
    resumesAt: new Date((oldest?.timestamp.getTime() ?? Date.now()) + 86_400_000),
  };
  planCache = { at: Date.now(), plan };
  return plan;
}

/** How long `queued` emails take from now under the worker's own rate and caps; shared by /progress and /estimate. */
export async function sendTiming(queued: number, campaignId: number) {
  const [plan, othersSending] = await Promise.all([
    sendPlan(),
    prisma.campaign.count({ where: { status: "sending", id: { not: campaignId } } }),
  ]);
  const resumesInSeconds = Math.max(0, Math.ceil((plan.resumesAt.getTime() - Date.now()) / 1000));
  // Campaigns sending at once take turns at the one speed (takeSendSlot), so each gets its share.
  const rate = Math.max(1, Math.floor(plan.rate / (othersSending + 1)));
  return {
    rate,
    perDay: plan.perDay,
    room: plan.room,
    ...estimateFinish({ queued, rate, room: plan.room, perDay: plan.perDay, resumesInSeconds }),
    // The worker pauses the campaign when this month's cap runs out; Resume continues it next month.
    pausesAtMonthlyLimit: plan.monthlyLeft !== null && queued > plan.monthlyLeft,
    monthlyLeft: plan.monthlyLeft,
    // The estimate assumes this campaign has the whole rate and day to itself; others sending share both (N6).
    othersSending,
  };
}

/**
 * Who pressing Send (or Resume) would reach right now, by the same rules dispatch uses: subscribed, not blocked, minus
 * excluded lists, skipped-unengaged and anyone who already got this campaign. The wizard counted list members only,
 * so Individual-contacts campaigns read 0 and could not be sent (QA report 8 Nov, finding 4).
 */
export async function sendEstimate(campaignId: number) {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return null;
  const sentRows = await prisma.emailEvent.findMany({ where: { campaignId, eventType: "sent" }, select: { email: true } });
  const alreadySent = new Set<string>(sentRows.map((e: any) => e.email.toLowerCase()));
  const recipients = (await resolveAudience(campaign)).filter((r) => !alreadySent.has(r.email)).length;
  return { recipients, alreadySent: alreadySent.size, timing: recipients > 0 ? await sendTiming(recipients, campaignId) : null };
}

export type DispatchResult =
  | { ok: true; total: number; queued: number; alreadySent: number; alreadyRunning?: boolean; warnings?: string[] }
  | { ok: false; status: number; error: string; details?: string };

/**
 * Snapshots the audience into campaign_recipients (skipping anyone who already got this campaign), caps it to the
 * remaining SES daily quota, flips the campaign to "sending" and starts the background worker.
 * mode "resume" additionally allows campaigns already marked "sent" (sends to contacts added/capped since).
 */
export async function dispatchCampaign(campaignId: number, mode: "send" | "resume"): Promise<DispatchResult> {
  const fail = (status: number, error: string, details?: string): DispatchResult => ({ ok: false, status, error, details });

  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!campaign) return fail(404, "Campaign not found");
  if (mode === "send" && campaign.status === "sent") return fail(400, "Campaign already sent");
  // Only a campaign that is really sending is "already running". A paused one can still have its worker alive, asleep
  // in a daily-limit wait; Resume/Send then refused it ("already actively sending") or did nothing and the worker
  // exited on waking (QA re-check 8 Nov, N2). It goes through the normal path below: the status flips back to sending
  // and that same worker carries on when it wakes (runCampaign is a no-op while it is alive).
  if (running.has(campaignId) && campaign.status === "sending") {
    return mode === "resume"
      ? fail(400, "Campaign is already actively sending")
      : { ok: true, total: 0, queued: 0, alreadySent: 0, alreadyRunning: true };
  }

  const hasListAudience = parseIds(campaign.audienceListIds).length > 0 || Boolean(campaign.audienceId);
  if (campaign.audienceType !== "individual" && !hasListAudience && !campaign.individualEmails) return fail(400, "No audience selected");
  if (!campaign.templateHtml) return fail(400, "No template selected");

  // Saved back so the worker (and any resume) sends the hosted version, and the pictures are uploaded only once.
  let hosted: string;
  try {
    hosted = await hostEmbeddedImages(campaign.templateHtml);
    if (hosted !== campaign.templateHtml) await prisma.campaign.update({ where: { id: campaignId }, data: { templateHtml: hosted } });
  } catch (err: any) {
    return fail(502, "Could not upload the email's images", String(err?.message ?? err));
  }
  const check = checkEmailContent(campaign.subject, normalizeEmailHtml(hosted));
  if (check.problems.length > 0) return fail(400, "Fix this before sending", check.problems.join(" "));
  // A deleted list must not quietly widen the send: an exclusion list that is gone excludes nobody, so the people it
  // protected would get the email.
  const usedListIds = [...new Set<number>([...(campaign.audienceListIds ? parseIds(campaign.audienceListIds) : campaign.audienceId ? [campaign.audienceId] : []), ...parseIds(campaign.excludeListIds)])];
  if (campaign.audienceType !== "individual" && !campaign.individualEmails && usedListIds.length > 0) {
    const found = await prisma.list.count({ where: { id: { in: usedListIds } } });
    if (found < usedListIds.length) return fail(400, "A list this campaign uses was deleted", "Open the campaign's audience and choose the lists again before sending.");
  }
  const caps = await sendBudget();
  if (caps.monthFull) {
    return fail(400, "This month's send limit is used up", `MONTHLY_SEND_LIMIT is ${MONTHLY_SEND_LIMIT}. Ask the admin to raise it in /opt/brevo/.env on the server, or send after the 1st.`);
  }

  const sentRows = await prisma.emailEvent.findMany({ where: { campaignId, eventType: "sent" }, select: { email: true } });
  const alreadySentSet = new Set<string>(sentRows.map((e: any) => e.email.toLowerCase()));

  // Everyone is queued after passing free email hygiene (typo/role/DNS MX check). Dead domains are recorded as
  // skipped instead of queued so SES never attempts delivery or absorbs hard bounces.
  const rawRecipients = (await resolveAudience(campaign)).filter((r) => !alreadySentSet.has(r.email));
  const { clean: recipients, skipped: hygieneSkipped } = await filterRecipientsByHygiene(rawRecipients);

  // Rows still queued (or failed) from an earlier run whose address has since left the audience - the list was changed
  // while the campaign was paused, or after a failed start - must not go out: the snapshot below only adds, so the
  // people removed in Step 2 still got it (QA re-check 8 Nov, N1). Deleted by id, in chunks, to keep queries small.
  const wanted = new Set(recipients.map((r) => r.email));
  const pending = await prisma.campaignRecipient.findMany({ where: { campaignId, status: { in: ["queued", "failed"] } }, select: { id: true, email: true } });
  const stale = pending.filter((r: any) => !wanted.has(String(r.email).toLowerCase())).map((r: any) => r.id);
  for (let i = 0; i < stale.length; i += 5000) {
    await prisma.campaignRecipient.deleteMany({ where: { id: { in: stale.slice(i, i + 5000) } } });
  }

  // Record hygiene-skipped rows explicitly so campaign analytics/progress shows why they were excluded.
  for (let i = 0; i < hygieneSkipped.length; i += 5000) {
    const chunk = hygieneSkipped.slice(i, i + 5000);
    await prisma.campaignRecipient.createMany({
      data: chunk.map(({ recipient, reason }) => ({
        campaignId,
        contactId: recipient.contactId,
        email: recipient.email,
        status: "skipped",
        error: `hygiene:${reason}`,
      })),
      skipDuplicates: true,
    });
  }

  // Snapshot first (idempotent) so a failure here can never leave a half-built audience being sent.
  // 5000-row chunks, 4 at a time, instead of ~90 sequential round trips for a 90k audience.
  const chunks: (typeof recipients)[] = [];
  for (let i = 0; i < recipients.length; i += 5000) chunks.push(recipients.slice(i, i + 5000));
  for (let i = 0; i < chunks.length; i += 4) {
    await Promise.all(
      chunks.slice(i, i + 4).map((chunk) =>
        prisma.campaignRecipient.createMany({
          data: chunk.map((r) => ({ campaignId, contactId: r.contactId, email: r.email })),
          skipDuplicates: true,
        }),
      ),
    );
  }
  // Also clears the reason an account-level stop left on still-queued rows (processCampaign), so it isn't shown again.
  await prisma.campaignRecipient.updateMany({ where: { campaignId, status: { in: ["failed", "queued"] } }, data: { status: "queued", error: null } });

  const queued = await prisma.campaignRecipient.count({ where: { campaignId, status: "queued" } });
  if (queued === 0) {
    return alreadySentSet.size > 0
      ? fail(400, "No remaining contacts to send to — all contacts in the audience have already received this campaign.")
      : fail(
          400,
          "No target contacts found",
          "No subscribed recipient emails were found in the selected audience list or individual contacts. Please edit the campaign, add recipient emails, and try sending again.",
        );
  }

  const flipped = await prisma.campaign.updateMany({
    where: { id: campaignId, status: { in: mode === "resume" ? ["draft", "scheduled", "paused", "sending", "sent"] : ["draft", "scheduled", "paused", "sending"] } },
    data: { status: "sending" },
  });
  if (flipped.count === 0) return fail(400, "Campaign is already sending or sent");

  void runCampaign(campaignId);
  const total = await prisma.campaignRecipient.count({ where: { campaignId } });
  const warnings = [...check.warnings];
  if (hygieneSkipped.length > 0) {
    warnings.push(`Skipped ${hygieneSkipped.length} risky/dead email address${hygieneSkipped.length === 1 ? "" : "es"} before sending (typo, system role, or dead domain).`);
  }
  if (caps.dailyLeft !== null && queued > caps.dailyLeft) {
    warnings.push(`Your daily limit lets ${caps.dailyLeft} go today. The other ${queued - caps.dailyLeft} go out by themselves over the next days.`);
  }
  return { ok: true, total, queued, alreadySent: alreadySentSet.size, warnings };
}

const running = new Set<number>();
let stopping = false;

// Why and until when a worker is asleep, for /progress: during these waits the time-left countdown passed zero with no
// word of why. In memory, like `running`: the progress poll is answered by the process that holds the lease.
const waits = new Map<number, { until: Date; reason: "daily_limit" | "aws_quota" }>();
export const currentWait = (campaignId: number) => waits.get(campaignId) ?? null;
async function waitFor(campaignId: number, reason: "daily_limit" | "aws_quota") {
  waits.set(campaignId, { until: new Date(Date.now() + QUOTA_WAIT_MS), reason });
  try {
    await sleep(QUOTA_WAIT_MS);
  } finally {
    waits.delete(campaignId);
  }
}

// One sending speed for the whole process. Each campaign's worker used to send a full `rate` every second on its
// own, so two at once asked SES for double and got throttled (QA re-check 8 Nov, N6). Every chunk now takes the next
// free one-second slot, so all campaigns together stay at one chunk a second and share it in turn.
// Check-and-take on wake (JS runs one thing at a time, so it can't race): a timer that fires a millisecond early just
// sleeps again. The second is counted from when the chunk has finished firing (the returned `fired`), not from the
// grant: building each email signs its links, so a chunk's sends spread over tens of milliseconds.
let nextSlot = 0;
export async function takeSendSlot(): Promise<() => void> {
  for (;;) {
    const now = Date.now();
    if (now >= nextSlot) {
      nextSlot = now + 1000;
      return () => {
        nextSlot = Math.max(nextSlot, Date.now() + 1000);
      };
    }
    await sleep(nextSlot - now);
  }
}

// During a Railway deploy two containers overlap, and the in-memory `running` set can't see across them. A short lease
// on the campaign row lets only one process send it; if that process dies, the lease expires and the sweep takes over.
const WORKER_ID = randomUUID();
const LEASE_MS = 60_000;

/** Takes or renews the lease. False when the campaign isn't "sending" (paused/deleted) or another process holds it. */
async function claimLease(campaignId: number): Promise<boolean> {
  const now = new Date();
  const { count } = await prisma.campaign.updateMany({
    where: { id: campaignId, status: "sending", OR: [{ leaseOwner: null }, { leaseOwner: WORKER_ID }, { leaseUntil: { lt: now } }] },
    data: { leaseOwner: WORKER_ID, leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  return count === 1;
}

/** Graceful shutdown: workers finish their current chunk and saves, so a redeploy cannot lose or re-send it. */
export async function stopSending(maxWaitMs = 8000) {
  stopping = true;
  const deadline = Date.now() + maxWaitMs;
  while (running.size > 0 && Date.now() < deadline) await sleep(100);
}

export async function runCampaign(campaignId: number) {
  if (stopping || running.has(campaignId)) return;
  running.add(campaignId);
  try {
    await processCampaign(campaignId);
  } catch (err) {
    // Campaign stays "sending"; the periodic sweep in resumeSendingCampaigns() picks it up again.
    console.error(`[SEND][Campaign ${campaignId}] worker error:`, err);
  } finally {
    await prisma.campaign.updateMany({ where: { id: campaignId, leaseOwner: WORKER_ID }, data: { leaseOwner: null, leaseUntil: null } }).catch(() => {});
    running.delete(campaignId);
  }
}

/**
 * Starts scheduled campaigns whose time has come; runs from the same 60s sweep. A container stopped mid-dispatch
 * leaves it "scheduled", so the next sweep simply tries again.
 */
export async function sendDueScheduledCampaigns() {
  const due = await prisma.campaign.findMany({ where: { status: "scheduled", scheduledAt: { lte: new Date() } }, select: { id: true } });
  for (const { id } of due) {
    // Dispatched straight from "scheduled": its own flip to "sending" is guarded, so a second container that loses the
    // race gets a refusal and changes nothing. A refused send becomes "paused" (only if still scheduled), not a plain
    // draft, so the list shows it never went; pressing Send again shows the reason.
    const result = await dispatchCampaign(id, "send");
    if (result.ok) {
      if (!result.alreadyRunning) console.log(`[SCHEDULE][Campaign ${id}] started, ${result.queued} queued`);
      continue;
    }
    const { count } = await prisma.campaign.updateMany({ where: { id, status: "scheduled" }, data: { status: "paused" } });
    if (count === 1) console.error(`[SCHEDULE][Campaign ${id}] not sent, paused: ${result.error}${result.details ? ` - ${result.details}` : ""}`);
  }
}

export async function resumeSendingCampaigns() {
  const stuck = await prisma.campaign.findMany({ where: { status: "sending" }, select: { id: true } });
  for (const c of stuck) void runCampaign(c.id);
}

const PERSONAL_MERGE_RE = /{{(first_name|last_name|full_name|company|designation|email)}}/;
const UNSUB_SENTINEL = "__UNSUB_URL_SENTINEL__";

/** Pre-registers a campaign's unique destination URLs in campaign_links for compact ~60-char click links. */
async function registerCampaignLinks(campaignId: number, html: string): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!prisma.campaignLink) return map;
  const urls = extractTrackableUrls(html).filter((u) => u.length <= 2000);
  if (urls.length === 0) return map;
  try {
    await prisma.campaignLink.createMany({
      data: urls.map((url) => ({ campaignId, urlHash: hashTrackUrl(url), url })),
      skipDuplicates: true,
    });
    const rows = await prisma.campaignLink.findMany({
      where: { campaignId, urlHash: { in: urls.map(hashTrackUrl) } },
      select: { id: true, url: true },
    });
    for (const row of rows) map.set(row.url, row.id);
  } catch (err) {
    // Non-fatal fallback: injectTracking falls back to legacy JWT links if campaign_links is unavailable.
    console.warn(`[SEND][Campaign ${campaignId}] short link registration failed, falling back to JWT links:`, err);
  }
  return map;
}

function buildEmailHeaders(campaignId: number, unsubUrl: string) {
  const mailto = (process.env.UNSUBSCRIBE_MAILTO ?? "").trim();
  const listUnsubValue = mailto
    ? `<${unsubUrl}>, <mailto:${mailto}?subject=Unsubscribe>`
    : `<${unsubUrl}>`;
  return [
    { Name: "List-Unsubscribe", Value: listUnsubValue },
    { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
    // Required by Google Postmaster Tools for per-campaign spam-rate reporting.
    { Name: "Feedback-ID", Value: `${campaignId}:campaign:career141:ses` },
    { Name: "Precedence", Value: "bulk" },
    { Name: "Auto-Submitted", Value: "auto-generated" },
  ];
}

async function processCampaign(campaignId: number) {
  const first = await prisma.campaign.findUnique({ where: { id: campaignId } });
  if (!first || first.status !== "sending") return;
  if (!(await claimLease(campaignId))) return;

  let campaign = first;
  let template = "";
  let replyToAddresses: string[] = [];
  let fromHeader = "";
  let linkMap = new Map<string, number>();
  let staticPlainTemplate: string | null = null;
  let staticSubject: string | null = null;
  // Reads the email's own settings (body, subject, sender, reply-to) and checks them again. Runs at the start and after
  // every long wait: a worker asleep in a daily-limit wait used to wake and keep sending the OLD email after it was
  // paused, fixed and resumed, because it read the campaign only once. A problem pauses the campaign instead.
  const loadEmail = async (): Promise<boolean> => {
    const c = await prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!c || c.status !== "sending") return false;
    let html: string = normalizeEmailHtml(c.templateHtml);
    const problems = checkEmailContent(c.subject, html).problems;
    if (problems.length > 0) {
      console.error(`[SEND][Campaign ${campaignId}] paused, the email has a problem: ${problems.join(" ")}`);
      await prisma.campaign.updateMany({ where: { id: campaignId, status: "sending" }, data: { status: "paused" } });
      return false;
    }
    if (!html.includes("{{unsubscribe_url}}")) {
      html = /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${UNSUB_FALLBACK}</body>`) : html + UNSUB_FALLBACK;
    }
    const replyTo = new Set<string>();
    String(c.replyToEmail ?? "").split(",").map((e) => e.trim()).filter((e) => e.includes("@")).forEach((e) => replyTo.add(e.toLowerCase()));
    if (c.replyToListId) {
      const rows = await prisma.contact.findMany({
        where: { status: "subscribed", contactLists: { some: { listId: Number(c.replyToListId) } } },
        select: { email: true },
      });
      rows.forEach((row: any) => row.email?.includes("@") && replyTo.add(row.email.trim().toLowerCase()));
    }
    campaign = c;
    template = html;
    replyToAddresses = [...replyTo];
    fromHeader = formatEmailWithDisplayName(c.fromName, c.fromEmail);
    linkMap = await registerCampaignLinks(campaignId, html);
    // Precompute plain-text once for static templates (e.g. Talent Pulse) so we don't parse 80 KB HTML per recipient.
    staticPlainTemplate = PERSONAL_MERGE_RE.test(html)
      ? null
      : plainTextOf(html.replace(/{{unsubscribe_url}}/g, UNSUB_SENTINEL), UNSUB_SENTINEL);
    staticSubject = PERSONAL_MERGE_RE.test(c.subject ?? "") || (c.subject ?? "").includes("{{unsubscribe_url}}")
      ? null
      : String(c.subject ?? "").replace(/\s+/g, " ");
    return true;
  };
  if (!(await loadEmail())) return;

  const rate = await sendRate();
  const baseSent = await prisma.emailEvent.count({ where: { campaignId, eventType: "sent" } });
  const endStatus = () => (baseSent > 0 ? "sent" : "draft");
  console.log(`[SEND][Campaign ${campaignId}] starting, ${rate} emails/sec, reply-to: ${replyToAddresses.join(", ") || "none"}`);

  let sentTotal = 0;
  let backoff = 0;
  // Emails left under SES's rolling-24h quota and our own caps; null = unlimited/unreadable (then SES errors are the only signal).
  let budget: number | null = null; // read at the top of every loop
  // The latest background write. It must finish before recipients are re-read, otherwise rows already sent would still
  // look "queued" and go out twice. Only one runs at a time, so a slow DB slows sending instead of building a backlog.
  let writes: Promise<void> = Promise.resolve();
  let writeError: unknown = null;
  const settleWrites = async () => {
    await writes;
    if (writeError) throw writeError; // campaign stays "sending"; the sweep restarts it from the database state
  };

  while (!stopping) {
    await settleWrites();
    if (!(await claimLease(campaignId))) return void (await finishIfNoneLeft(campaignId)); // paused, reset, deleted, or taken over

    // Re-read before every page, not only when this worker's own count runs out: two campaigns sending at once each
    // started with the whole daily budget and together sent double the limit (6 Nov 2026 review).
    {
      const now = await sendBudget();
      budget = now.budget;
      if (now.monthFull) {
        // Waiting weeks in "sending" would hide it; paused says what happened, and Resume continues next month.
        await settleWrites();
        console.warn(`[SEND][Campaign ${campaignId}] monthly send limit (MONTHLY_SEND_LIMIT=${MONTHLY_SEND_LIMIT}) reached, pausing`);
        await prisma.campaign.update({ where: { id: campaignId }, data: { status: "paused" } });
        return;
      }
      if (budget !== null && budget <= 0) {
        // ponytail: fixed re-check interval; a pause/delete is noticed only after the wait ends.
        console.warn(`[SEND][Campaign ${campaignId}] daily send limit or SES quota used up, re-checking in ${QUOTA_WAIT_MS / 60_000} min`);
        await waitFor(campaignId, "daily_limit");
        if (!(await loadEmail())) return;
        continue;
      }
    }

    // Read several seconds of recipients at once: the DB is ~200ms away, so reading per chunk would set the send speed.
    const pageSize = rate * PAGE_SECONDS;
    const page = await prisma.campaignRecipient.findMany({
      where: { campaignId, status: "queued" },
      orderBy: { id: "asc" },
      take: budget === null ? pageSize : Math.min(pageSize, budget),
    });
    if (page.length === 0) break;

    const alarm = await reputationAlarm(new Date(), campaignId);
    if (alarm) {
      console.error(`[SEND][Campaign ${campaignId}] ${alarm}`);
      await prisma.campaign.update({ where: { id: campaignId }, data: { status: "paused" } });
      return;
    }

    const contactIds = page.map((r: any) => r.contactId).filter(Boolean);
    const contacts = contactIds.length
      ? await prisma.contact.findMany({
          where: { id: { in: contactIds } },
          select: { id: true, firstName: true, lastName: true, fullName: true, company: true, designation: true, status: true, blocked: true },
        })
      : [];
    const contactById = new Map<number, any>(contacts.map((c: any) => [c.id, c]));

    for (let i = 0; i < page.length && !stopping; i += rate) {
      const batch = page.slice(i, i + rate);
      const fired = await takeSendSlot();
      type Result = { r: any; outcome: "sent" | "skipped" | "quota" | "throttled" | "account" | "failed"; error?: string };
      const sends = batch.map(async (r: any): Promise<Result> => {
        const contact = r.contactId ? contactById.get(r.contactId) : null;
        // Suppression is re-checked close to send time (at most PAGE_SECONDS old): the contact may have unsubscribed or been blocked since the snapshot.
        if (contact?.blocked) return { r, outcome: "skipped" as const, error: "contact is blocked" };
        if (contact && contact.status !== "subscribed") return { r, outcome: "skipped" as const, error: `contact is ${contact.status}` };

        const unsubUrl = makeUnsubscribeUrl(r.email, campaignId);
        const personalHtml = staticPlainTemplate !== null
          ? template.replace(/{{unsubscribe_url}}/g, unsubUrl)
          : personalize(template, { ...contact, email: r.email }, unsubUrl);
        const html = injectTracking(personalHtml, r.email, campaignId, { linkMap, contactId: r.contactId });
        const textBody = staticPlainTemplate !== null
          ? staticPlainTemplate.replaceAll(UNSUB_SENTINEL, unsubUrl)
          : plainTextOf(personalHtml, unsubUrl);
        const subjectLine = staticSubject ?? personalize(campaign.subject, { ...contact, email: r.email }, unsubUrl, true);
        try {
          await sesv2Client.send(
            new SendEmailCommand({
              FromEmailAddress: fromHeader,
              Destination: { ToAddresses: [r.email] },
              ReplyToAddresses: replyToAddresses.length > 0 ? replyToAddresses : undefined,
              ConfigurationSetName: "career141-tracking",
              Content: {
                Simple: {
                  Subject: { Data: subjectLine, Charset: "UTF-8" },
                  Body: { Html: { Data: html, Charset: "UTF-8" }, Text: { Data: textBody, Charset: "UTF-8" } },
                  Headers: buildEmailHeaders(campaignId, unsubUrl),
                },
              },
              EmailTags: [{ Name: "campaign_id", Value: String(campaignId) }],
            }),
          );
          return { r, outcome: "sent" as const };
        } catch (e: any) {
          const name = e?.name ?? "";
          if (isQuotaError(e)) return { r, outcome: "quota" as const, error: e.message };
          if (THROTTLE_ERRORS.includes(name)) return { r, outcome: "throttled" as const, error: e.message };
          if (ACCOUNT_ERRORS.includes(name)) return { r, outcome: "account" as const, error: `${name}: ${e.message}` };
          return { r, outcome: "failed" as const, error: String(e?.message ?? e).slice(0, 500) };
        }
      });
      fired(); // every send of this chunk has fired: the next chunk is a full second after the last one
      const results = await Promise.all(sends);
      // Everything asked of SES in this chunk failed after mail had been going out: an outage or lost access, not the
      // addresses. Handled like an account stop, so the rows stay queued instead of the rest of the list being burnt.
      const refused = results.filter((x) => x.outcome === "failed");
      if (baseSent + sentTotal > 0 && refused.length >= Math.min(rate, 5) && refused.length + results.filter((x) => x.outcome === "skipped").length === results.length) {
        for (const x of refused) x.outcome = "account";
      }

      const sent = results.filter((x) => x.outcome === "sent");
      const failed = results.filter((x) => x.outcome === "failed");
      const skipped = results.filter((x) => x.outcome === "skipped");
      const throttled = results.some((x) => x.outcome === "throttled");
      const quotaHit = results.some((x) => x.outcome === "quota");
      const accountError = results.find((x) => x.outcome === "account");
      if (budget !== null) budget -= sent.length;
      sentTotal += sent.length;
      const liveTotal = baseSent + sentTotal;

      const byReason = new Map<string, { status: "failed" | "skipped"; error: string; ids: number[] }>();
      for (const x of [...failed, ...skipped]) {
        const key = `${x.outcome}|${x.error}`;
        const g = byReason.get(key) ?? { status: x.outcome as "failed" | "skipped", error: x.error!, ids: [] as number[] };
        g.ids.push(x.r.id);
        byReason.set(key, g);
      }

      // Results are saved in the background while the next chunk goes out, so DB latency doesn't eat the 1s window.
      // Lease renewal runs concurrently with SES sends on the chunk, and totalRecipients updates every 5 chunks
      // (plus on end of page / finish) to avoid write-locking the campaign row on every single second.
      const isLastChunkOfPage = i + rate >= page.length;
      const chunkIdx = Math.floor(i / rate);
      const shouldSyncCounter = sent.length > 0 && (isLastChunkOfPage || chunkIdx % 5 === 4);
      const leasePromise = claimLease(campaignId).catch(() => false);
      await settleWrites();
      writes = Promise.all([
        ...(sent.length > 0
          ? [
              prisma.campaignRecipient.updateMany({ where: { id: { in: sent.map((x) => x.r.id) } }, data: { status: "sent", sentAt: new Date() } }),
              prisma.emailEvent.createMany({
                data: sent.map((x) => ({ email: x.r.email, campaignId, eventType: "sent", dedupKey: `sent:${campaignId}:${x.r.email}` })),
                skipDuplicates: true,
              }),
              ...(shouldSyncCounter
                ? [prisma.campaign.update({ where: { id: campaignId }, data: { totalRecipients: liveTotal } }).catch(() => {})]
                : []),
            ]
          : []),
        ...[...byReason.values()].map((g) => prisma.campaignRecipient.updateMany({ where: { id: { in: g.ids } }, data: { status: g.status, error: g.error } })),
      ]).then(
        () => {},
        (e) => { writeError = e; },
      );

      if (accountError) {
        await settleWrites();
        console.error(`[SEND][Campaign ${campaignId}] SES account-level error, pausing campaign: ${accountError.error}`);
        // The rows stay queued for Resume, carrying AWS's reason so the progress page can say why it paused.
        const ids = results.filter((x) => x.outcome === "account").map((x) => x.r.id);
        await prisma.campaignRecipient.updateMany({ where: { id: { in: ids } }, data: { error: String(accountError.error).slice(0, 500) } });
        await prisma.campaign.update({ where: { id: campaignId }, data: { status: "paused" } });
        return;
      }

      // Every recipient of the first chunk failed => configuration problem (unverified sender etc.); don't burn the whole list.
      if (sentTotal === 0 && failed.length === batch.length && batch.length >= Math.min(rate, 5)) {
        await settleWrites();
        console.error(`[SEND][Campaign ${campaignId}] first chunk failed entirely, aborting: ${failed[0].error}`);
        await prisma.campaign.update({ where: { id: campaignId }, data: { status: endStatus() } });
        return;
      }

      if (quotaHit) {
        // Quota rows stay "queued". Wait here: the re-check at the top of the loop reads GetSendQuota, which can still
        // show room (or be unreadable) while SES refuses, and then fired the next chunk at once, round after round.
        await settleWrites();
        console.warn(`[SEND][Campaign ${campaignId}] SES daily quota refused, waiting ${QUOTA_WAIT_MS / 60_000} min`);
        await waitFor(campaignId, "aws_quota");
        if (!(await loadEmail())) return;
        break;
      }

      if (throttled) {
        // Throttled rows stay "queued"; the SDK already retried with adaptive backoff, so slow the whole loop down.
        backoff = Math.min(60_000, (backoff || 2_000) * 2);
        console.warn(`[SEND][Campaign ${campaignId}] SES throttling, backing off ${backoff}ms`);
        await sleep(backoff);
        break;
      }
      backoff = 0;

      const stillOurs = await leasePromise;
      if (!stillOurs) {
        await settleWrites();
        await finishIfNoneLeft(campaignId);
        console.log(`[SEND][Campaign ${campaignId}] stopped: paused, deleted or taken over`);
        return;
      }
    }
  }

  await settleWrites();
  if (stopping) return; // shutting down mid-campaign: it stays "sending" and the next process continues it

  const finalSent = await prisma.emailEvent.count({ where: { campaignId, eventType: "sent" } });
  // Only from "sending": a Pause pressed during the last page must not be turned back into "sent".
  await prisma.campaign.updateMany({
    where: { id: campaignId, status: "sending" },
    data: finalSent > 0 ? { status: "sent", sentAt: new Date(), totalRecipients: finalSent } : { status: "draft" },
  });
  console.log(`[SEND][Campaign ${campaignId}] finished, ${sentTotal} sent this run, ${finalSent} total`);
}

/**
 * A Pause pressed while the last chunk was going out left a "paused" campaign with nobody waiting, no Resume button and
 * no sent date (QA re-check 8 Nov, N3): if nothing is queued any more, it is simply sent.
 */
async function finishIfNoneLeft(campaignId: number) {
  if ((await prisma.campaignRecipient.count({ where: { campaignId, status: "queued" } })) > 0) return;
  const sent = await prisma.emailEvent.count({ where: { campaignId, eventType: "sent" } });
  if (sent === 0) return;
  await prisma.campaign.updateMany({ where: { id: campaignId, status: "paused" }, data: { status: "sent", sentAt: new Date(), totalRecipients: sent } });
}

export const isRunning = (campaignId: number) => running.has(campaignId);
