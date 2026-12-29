import { Router } from "express";
import { SendEmailCommand as SendEmailV2Command } from "@aws-sdk/client-sesv2";
import { prisma } from "../prisma.js";
import { sesv2Client } from "../lib/ses.js";
import { injectTracking, makeUnsubscribeUrl } from "../lib/tracking.js";
import { dispatchCampaign, formatEmailWithDisplayName, normalizeEmailHtml, personalize, currentWait, sendEstimate, sendPlan, sendTiming } from "../lib/campaign-sender.js";
import { getCached, setCache, invalidateAnalyticsCache } from "../lib/analytics-cache.js";
import { hostEmbeddedImages } from "../lib/embedded-images.js";
import { checkEmailContent, plainTextOf } from "../lib/content-check.js";
import { DAILY_SEND_LIMIT, MONTHLY_SEND_LIMIT, remainingSends, reputationAlarm, sendUsage } from "../lib/send-limits.js";
import { combineTemplatesHtml, parseTemplateIds, parseTestRecipients } from "../lib/template-bundle.js";

export const campaignsRouter = Router();
const router = campaignsRouter;

// ── Campaigns ────────────────────────────────────────────────────────

// GET campaign stats
router.get("/api/campaigns/stats", async (req, res) => {
  try {
    const cacheKey = 'campaigns:stats:global';
    const cached = getCached(cacheKey);
    if (cached) return res.json(cached);

    const [total, sent, draft, scheduled, sending] = await Promise.all([
      prisma.campaign.count(),
      prisma.campaign.count({ where: { status: "sent" } }),
      prisma.campaign.count({ where: { status: "draft" } }),
      prisma.campaign.count({ where: { status: "scheduled" } }),
      prisma.campaign.count({ where: { status: "sending" } }),
    ]);
    const result = { total, sent, draft, scheduled, sending };
    setCache(cacheKey, result, 15 * 1000);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch campaign stats" });
  }
});

// GET all campaigns. Read-only on purpose: the old "self-healing" here flipped live "sending" campaigns to "sent",
// which made the background sender stop mid-send whenever someone opened this page. Stuck sends are resumed by the
// sender sweep (resumeSendingCampaigns) instead.
router.get("/api/campaigns", async (req, res) => {
  try {
    const campaigns = await prisma.campaign.findMany({
      orderBy: { createdAt: "desc" },
    });
    res.json(campaigns);
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch campaigns" });
  }
});

// GET /api/campaigns/live-monitor — real-time overview of all active, paused, scheduled, and recent campaigns.
// Built for running 6+ sector campaigns at once so nobody has to wait blindly or dig through logs.
router.get("/api/campaigns/live-monitor", async (_req, res) => {
  try {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [campaigns, plan, usage, alarm] = await Promise.all([
      prisma.campaign.findMany({
        where: {
          OR: [
            { status: { in: ["sending", "paused", "scheduled"] } },
            { status: "sent", sentAt: { gte: since } },
          ],
        },
        orderBy: [{ createdAt: "desc" }],
        select: {
          id: true,
          name: true,
          subject: true,
          status: true,
          totalRecipients: true,
          scheduledAt: true,
          sentAt: true,
          createdAt: true,
        },
      }),
      sendPlan(),
      sendUsage(),
      reputationAlarm(),
    ]);

    const ids = campaigns.map((c: any) => c.id);
    const countMap = new Map<number, { queued: number; sent: number; failed: number; skipped: number }>();
    const errMap = new Map<number, string>();
    const stopMap = new Map<number, string>();

    if (ids.length > 0) {
      const [groups, failedRows, stopRows] = await Promise.all([
        prisma.campaignRecipient.groupBy({
          by: ["campaignId", "status"],
          where: { campaignId: { in: ids } },
          _count: { _all: true },
        }),
        prisma.campaignRecipient.findMany({
          where: { campaignId: { in: ids }, status: "failed", error: { not: null } },
          select: { campaignId: true, error: true },
          distinct: ["campaignId"],
        }),
        prisma.campaignRecipient.findMany({
          where: { campaignId: { in: ids }, status: "queued", error: { not: null } },
          select: { campaignId: true, error: true },
          distinct: ["campaignId"],
        }),
      ]);
      for (const g of groups as any[]) {
        const entry = countMap.get(g.campaignId) ?? { queued: 0, sent: 0, failed: 0, skipped: 0 };
        if (g.status in entry) (entry as any)[g.status] = g._count._all;
        countMap.set(g.campaignId, entry);
      }
      for (const f of failedRows as any[]) if (f.error) errMap.set(f.campaignId, f.error);
      for (const s of stopRows as any[]) if (s.error) stopMap.set(s.campaignId, s.error);
    }

    const activeSending = campaigns.filter((c: any) => c.status === "sending").length;
    const items = await Promise.all(
      campaigns.map(async (c: any) => {
        const counts = countMap.get(c.id) ?? { queued: 0, sent: 0, failed: 0, skipped: 0 };
        const trackedTotal = counts.queued + counts.sent + counts.failed + counts.skipped;
        const total = trackedTotal > 0 ? trackedTotal : c.totalRecipients || 0;
        const pct = total > 0 ? Math.min(100, Math.floor((counts.sent / total) * 100)) : 0;
        const timing = c.status === "sending" && counts.queued > 0 ? await sendTiming(counts.queued, c.id) : null;
        const wait = c.status === "sending" ? currentWait(c.id) : null;
        let pauseReason: string | null = null;
        if (c.status === "paused") {
          const stopErr = stopMap.get(c.id);
          if (stopErr) pauseReason = `AWS stopped the send: ${stopErr}`;
          else if (counts.queued + counts.sent === 0 && c.scheduledAt) pauseReason = "Scheduled send didn't start.";
          else pauseReason = alarm ?? (plan.monthlyLeft === 0 ? "Monthly send limit reached." : "Paused — press Resume to continue.");
        }
        return {
          id: c.id,
          name: c.name,
          subject: c.subject,
          status: c.status,
          scheduledAt: c.scheduledAt,
          sentAt: c.sentAt,
          createdAt: c.createdAt,
          ...counts,
          total,
          pct,
          lastError: errMap.get(c.id) ?? null,
          pauseReason,
          waiting: wait ? { reason: wait.reason, inSeconds: Math.max(0, Math.ceil((wait.until.getTime() - Date.now()) / 1000)) } : null,
          timing,
        };
      }),
    );

    // Order: sending -> paused -> scheduled -> sent
    const rank: Record<string, number> = { sending: 0, paused: 1, scheduled: 2, sent: 3 };
    items.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9));

    const own = remainingSends(usage);
    const totalSentLive = items.reduce((s, x) => s + x.sent, 0);
    const totalQueuedLive = items.reduce((s, x) => s + x.queued, 0);
    const totalFailedLive = items.reduce((s, x) => s + x.failed, 0);

    res.json({
      updatedAt: new Date().toISOString(),
      summary: {
        activeSending,
        paused: items.filter((x) => x.status === "paused").length,
        scheduled: items.filter((x) => x.status === "scheduled").length,
        finishedToday: items.filter((x) => x.status === "sent").length,
        totalSentLive,
        totalQueuedLive,
        totalFailedLive,
        reputationAlert: alarm,
        dailyLimit: DAILY_SEND_LIMIT,
        dailyUsed: usage.lastDay,
        dailyLeft: own.daily,
        monthlyLimit: MONTHLY_SEND_LIMIT,
        monthlyUsed: usage.thisMonth,
        monthlyLeft: own.monthly,
        effectiveRoomToday: plan.room,
        ratePerSecond: plan.rate,
        sweepEnabled: process.env.ENABLE_SENDER_SWEEP === "on",
      },
      campaigns: items,
    });
  } catch (err) {
    console.error("Live monitor error:", err);
    res.status(500).json({ error: "Failed to load live campaign monitor" });
  }
});

// GET single campaign by ID
router.get("/api/campaigns/:id", async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid campaign ID" });

    const campaign = await prisma.campaign.findUnique({
      where: { id },
    });
    if (!campaign) return res.status(404).json({ error: "Campaign not found" });

    res.json(campaign);
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ error: "Failed to fetch campaign" });
  }
});

// POST create campaign draft
// The Individual Contacts tab sends "individual", but the database only stores list or segment. Individual campaigns are// identified by individualEmails, which the sender checks first.const dbAudienceType = (t?: string) => (!t || t === "individual" ? "list" : t);
// The Individual Contacts tab sends "individual", but the database only stores list or segment. Individual campaigns are
// identified by individualEmails, which the sender checks first.
const dbAudienceType = (t?: string) => (!t || t === "individual" ? "list" : t);

router.post("/api/campaigns", async (req, res) => {
  try {
    const {
      name,
      subject,
      previewText,
      fromName,
      fromEmail,
      replyToName,
      replyToEmail,
      replyToListId,
      templateHtml,
      audienceType,
      audienceId,
      audienceListIds,
      excludeListIds,
      individualEmails,
      skipUnengaged,
    } = req.body;

    if (!name || !subject || !fromName || !fromEmail) {
      return res.status(400).json({ error: "name, subject, fromName, fromEmail required" });
    }

    const formattedListIds = Array.isArray(audienceListIds) ? audienceListIds.join(",") : (audienceListIds || null);
    const formattedExcludeIds = Array.isArray(excludeListIds) ? excludeListIds.join(",") : (excludeListIds || null);

    const campaign = await prisma.campaign.create({
      data: {
        name,
        subject,
        previewText: previewText || null,
        fromName,
        fromEmail,
        replyToName: replyToName || null,
        replyToEmail: replyToEmail || null,
        replyToListId: replyToListId ? Number(replyToListId) : null,
        templateHtml: templateHtml || "",
        audienceType: dbAudienceType(audienceType),
        audienceId: audienceId ? Number(audienceId) : 0,
        audienceListIds: formattedListIds,
        excludeListIds: formattedExcludeIds,
        individualEmails: individualEmails || null,
        skipUnengaged: Boolean(skipUnengaged),
        status: "draft",
      },
    });
    res.status(201).json(campaign);
  } catch (err: any) {
    console.error("Failed to create campaign draft:", err);
    res.status(500).json({ error: "Failed to create campaign draft" });
  }
});

// PUT update campaign
router.put("/api/campaigns/:id", async (req, res) => {
  try {
    const {
      name,
      subject,
      previewText,
      fromName,
      fromEmail,
      replyToName,
      replyToEmail,
      replyToListId,
      templateHtml,
      audienceType,
      audienceId,
      audienceListIds,
      excludeListIds,
      individualEmails,
      skipUnengaged,
      status,
    } = req.body;
    
    const updateData: any = {};
    if (name !== undefined) updateData.name = name;
    if (subject !== undefined) updateData.subject = subject;
    if (previewText !== undefined) updateData.previewText = previewText;
    if (fromName !== undefined) updateData.fromName = fromName;
    if (fromEmail !== undefined) updateData.fromEmail = fromEmail;
    if (replyToName !== undefined) updateData.replyToName = replyToName;
    if (replyToEmail !== undefined) updateData.replyToEmail = replyToEmail;
    if (replyToListId !== undefined) updateData.replyToListId = replyToListId ? Number(replyToListId) : null;
    if (templateHtml !== undefined) updateData.templateHtml = templateHtml;
    if (audienceType !== undefined) updateData.audienceType = dbAudienceType(audienceType);
    if (audienceId !== undefined) updateData.audienceId = Number(audienceId) || 0;
    if (audienceListIds !== undefined) {
      updateData.audienceListIds = Array.isArray(audienceListIds) ? audienceListIds.join(",") : audienceListIds;
    }
    if (excludeListIds !== undefined) {
      updateData.excludeListIds = Array.isArray(excludeListIds) ? excludeListIds.join(",") : excludeListIds;
    }
    if (individualEmails !== undefined) updateData.individualEmails = individualEmails;
    if (skipUnengaged !== undefined) updateData.skipUnengaged = Boolean(skipUnengaged);

    // A live send reads the subject, template, sender and audience as it goes, so an edit mid-send gave part of the
    // list different content, and Save as Draft's status "draft" stopped the worker and stranded the queue (QA report
    // 8 Nov, finding 3). Nothing is edited while sending - Pause first. The only status change here is back to draft,
    // from a draft or a scheduled campaign (that unschedules it); sent stays sent, and Pause/Resume/Send/Schedule
    // have their own routes. One guarded write, so a campaign that starts sending meanwhile is never touched.
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: "Invalid campaign ID" });
    const changesStatus = status !== undefined;
    if (changesStatus && status !== "draft") return res.status(400).json({ error: "Use Send, Schedule, Pause or Resume to change a campaign's status." });
    if (changesStatus) updateData.status = "draft";
    const editable = changesStatus ? ["draft", "scheduled"] : ["draft", "scheduled", "paused", "sent"];
    const { count } = await prisma.campaign.updateMany({ where: { id, status: { in: editable } }, data: updateData });
    if (count === 0) {
      const current = await prisma.campaign.findUnique({ where: { id }, select: { status: true } });
      if (!current) return res.status(404).json({ error: "Campaign not found" });
      return res.status(409).json({
        error: current.status === "sending"
          ? "This campaign is sending. Pause it first, then edit it."
          : `A ${current.status} campaign can't be turned back into a draft.`,
      });
    }
    res.json(await prisma.campaign.findUnique({ where: { id } }));
  } catch (err: any) {
    console.error("Failed to update campaign:", err);
    res.status(500).json({ error: "Failed to update campaign" });
  }
});

// Events a deleted campaign must not take with it: "sent" is what the daily/monthly limits count, and the other three
// are why an address is never mailed again.
const KEPT_EVENTS = ["sent", "bounced", "complained", "unsubscribed"] as const;

// DELETE bulk campaigns
router.delete("/api/campaigns/bulk", async (req, res) => {
  try {
    const { campaignIds } = req.body;
    if (!Array.isArray(campaignIds) || campaignIds.length === 0) {
      return res.status(400).json({ error: "campaignIds array is required" });
    }
    if (campaignIds.length > 100) {
      return res.status(400).json({ error: "Cannot delete more than 100 campaigns at once" });
    }
    if (!campaignIds.every((id) => Number.isInteger(id) && id > 0)) return res.status(400).json({ error: "campaignIds must be campaign ids" });
    const live = await prisma.campaign.count({ where: { id: { in: campaignIds }, status: "sending" } });
    if (live > 0) return res.status(409).json({ error: `${live} of the selected campaigns ${live === 1 ? "is" : "are"} sending. Pause ${live === 1 ? "it" : "them"} first, then delete.` });
    
    // Some rows outlive the campaign, detached from it (KEPT_EVENTS). Everything else goes.
    await prisma.emailEvent.updateMany({ where: { campaignId: { in: campaignIds }, eventType: { in: [...KEPT_EVENTS] } }, data: { campaignId: null } });
    await prisma.emailEvent.deleteMany({
      where: { campaignId: { in: campaignIds } },
    });
    await prisma.campaignRecipient.deleteMany({ where: { campaignId: { in: campaignIds } } });
    
    // Then delete campaigns
    const result = await prisma.campaign.deleteMany({
      where: { id: { in: campaignIds } },
    });
    
    res.json({ success: true, affected: result.count });
  } catch (err) {
    console.error("Bulk delete campaigns error:", err);
    res.status(500).json({ error: "Failed to delete campaigns" });
  }
});

// DELETE campaign
router.delete("/api/campaigns/:id", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) return res.status(404).json({ error: "Campaign not found" });
    if (campaign.status === "sending") return res.status(409).json({ error: "This campaign is sending. Pause it first, then delete it." });
    await prisma.emailEvent.updateMany({ where: { campaignId, eventType: { in: [...KEPT_EVENTS] } }, data: { campaignId: null } });
    await prisma.emailEvent.deleteMany({
      where: { campaignId: campaignId },
    });
    await prisma.campaignRecipient.deleteMany({ where: { campaignId } });
    
    // Then delete the campaign
    await prisma.campaign.delete({
      where: { id: campaignId },
    });
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: "Failed to delete campaign" });
  }
});

// POST duplicate campaign
router.post("/api/campaigns/:id/duplicate", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign) return res.status(404).json({ error: "Campaign not found" });
    const copy = await prisma.campaign.create({
      data: {
        name: `${campaign.name} (Copy)`,
        subject: campaign.subject,
        fromName: campaign.fromName,
        fromEmail: campaign.fromEmail,
        replyToEmail: campaign.replyToEmail,
        replyToName: campaign.replyToName,
        replyToListId: campaign.replyToListId,
        previewText: campaign.previewText,
        templateHtml: campaign.templateHtml,
        audienceType: campaign.audienceType,
        audienceId: campaign.audienceId,
        audienceListIds: (campaign as any).audienceListIds,
        excludeListIds: (campaign as any).excludeListIds,
        individualEmails: (campaign as any).individualEmails,
        skipUnengaged: (campaign as any).skipUnengaged,
        status: "draft",
      },
    });
    res.status(201).json(copy);
  } catch (err) {
    res.status(500).json({ error: "Failed to duplicate campaign" });
  }
});

async function extractAttachmentsFromHtml(html: string): Promise<{ filename: string; content: Buffer; contentType: string }[]> {
  // With Cloudflare R2 & Custom Developed Attachment Cards, documents are hosted on CDN
  // and delivered via the interactive viewer card in the email body.
  // We skip raw MIME physical attachments to eliminate 700GB+ data transfer costs and bypass corporate 10MB spam filters.
  return [];
}

function createRawMimeEmail({
  from,
  to,
  replyTo,
  subject,
  html,
  unsubscribeUrl,
  attachments = [],
}: {
  from: string;
  to: string;
  replyTo?: string;
  subject: string;
  html: string;
  unsubscribeUrl?: string;
  attachments?: { filename: string; content: Buffer; contentType: string }[];
}): Buffer {
  const boundary = `----=_Part_${Date.now()}_${Math.random().toString(36).substring(2)}`;

  let raw = "";
  raw += `From: ${from}\r\n`;
  raw += `To: ${to}\r\n`;
  if (replyTo && replyTo.trim()) {
    raw += `Reply-To: ${replyTo.trim()}\r\n`;
  }
  raw += `Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=\r\n`;
  raw += `MIME-Version: 1.0\r\n`;
  if (unsubscribeUrl) {
    raw += `List-Unsubscribe: <${unsubscribeUrl}>\r\n`;
    raw += `List-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n`;
  }

  if (attachments.length > 0) {
    raw += `Content-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n`;
    raw += `--${boundary}\r\n`;
    raw += `Content-Type: text/html; charset=UTF-8\r\n`;
    raw += `Content-Transfer-Encoding: base64\r\n\r\n`;
    raw += Buffer.from(html).toString("base64") + "\r\n\r\n";

    for (const att of attachments) {
      raw += `--${boundary}\r\n`;
      raw += `Content-Type: ${att.contentType}; name="${att.filename}"\r\n`;
      raw += `Content-Disposition: attachment; filename="${att.filename}"\r\n`;
      raw += `Content-Transfer-Encoding: base64\r\n\r\n`;
      raw += att.content.toString("base64") + "\r\n\r\n";
    }
    raw += `--${boundary}--\r\n`;
  } else {
    raw += `Content-Type: text/html; charset=UTF-8\r\n`;
    raw += `Content-Transfer-Encoding: base64\r\n\r\n`;
    raw += Buffer.from(html).toString("base64") + "\r\n";
  }

  return Buffer.from(raw);
}

// POST /api/campaigns/:id/send — snapshots the audience into campaign_recipients and hands it to the background
// sender (server/lib/campaign-sender.ts). Responds immediately; progress is live in /progress and totalRecipients.
router.post("/api/campaigns/:id/send", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return res.status(400).json({ error: "Invalid campaign ID" });

    const result = await dispatchCampaign(campaignId, "send");
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, ...(result.details ? { details: result.details } : {}) });
    }

    // Invalidate caches so UI immediately shows sending status
    invalidateAnalyticsCache(campaignId);

    res.json({
      success: true,
      message: `Campaign dispatch started for ${result.queued} contacts.`,
      campaignId,
      recipientCount: result.queued,
      status: "sending",
      warnings: result.warnings ?? [],
    });
  } catch (err: any) {
    console.error("Send campaign error:", err);
    res.status(500).json({ error: "Failed to send campaign" });
  }
});

// POST /api/campaigns/:id/schedule { scheduledAt } — sends by itself at that time (the 60s sweep in server/index.ts).
// The content check runs now as well, so a problem shows today rather than in the log at send time.
router.post("/api/campaigns/:id/schedule", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    const when = new Date(req.body?.scheduledAt);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return res.status(400).json({ error: "Invalid campaign ID" });
    if (isNaN(when.getTime())) return res.status(400).json({ error: "Pick a date and time." });
    if (when.getTime() < Date.now() + 60_000) return res.status(400).json({ error: "Pick a time at least a minute from now." });
    if (when.getTime() > Date.now() + 90 * 86400_000) return res.status(400).json({ error: "Pick a time within the next 90 days." });

    const campaign = await prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!campaign) return res.status(404).json({ error: "Campaign not found" });
    if (!["draft", "scheduled"].includes(campaign.status)) return res.status(400).json({ error: `A ${campaign.status} campaign can't be scheduled.` });
    if (!campaign.templateHtml) return res.status(400).json({ error: "No template selected" });
    const hosted = await hostEmbeddedImages(campaign.templateHtml);
    const check = checkEmailContent(campaign.subject, normalizeEmailHtml(hosted));
    if (check.problems.length > 0) return res.status(400).json({ error: "Fix this before scheduling", details: check.problems.join(" ") });

    await prisma.campaign.update({ where: { id: campaignId }, data: { status: "scheduled", scheduledAt: when, templateHtml: hosted } });
    res.json({ success: true, scheduledAt: when.toISOString(), warnings: check.warnings });
  } catch (err: any) {
    console.error("Schedule campaign error:", err);
    res.status(500).json({ error: "Failed to schedule campaign" });
  }
});

// GET /api/campaigns/:id/progress — live send progress (cheap COUNT ... GROUP BY on campaign_recipients), plus the
// expected finish while sending. Times are seconds from now, so the browser's clock can't skew them.
router.get("/api/campaigns/:id/progress", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return res.status(400).json({ error: "Invalid campaign ID" });
    const [campaign, groups, lastFailure, stopReason] = await Promise.all([
      prisma.campaign.findUnique({ where: { id: campaignId }, select: { name: true, subject: true, status: true, scheduledAt: true, sentAt: true } }),
      prisma.campaignRecipient.groupBy({ by: ["status"], where: { campaignId }, _count: { _all: true } }),
      prisma.campaignRecipient.findFirst({ where: { campaignId, status: "failed" }, select: { error: true } }),
      // AWS's reason, left on still-queued rows when an account-level error paused the send (campaign-sender.ts).
      prisma.campaignRecipient.findFirst({ where: { campaignId, status: "queued", error: { not: null } }, select: { error: true } }),
    ]);
    if (!campaign) return res.status(404).json({ error: "Campaign not found" });
    const counts: Record<string, number> = { queued: 0, sent: 0, failed: 0, skipped: 0 };
    for (const g of groups) counts[g.status] = g._count._all;

    const timing = campaign.status === "sending" && counts.queued > 0 ? await sendTiming(counts.queued, campaignId) : null;
    // Why a campaign is paused: the worker pauses on its own for these, and used to leave only a log line.
    let pauseReason: string | null = null;
    if (campaign.status === "paused") {
      if (stopReason?.error) pauseReason = `AWS stopped the send: ${stopReason.error}. Fix it in AWS, then press Resume.`;
      else if (counts.queued + counts.sent === 0 && campaign.scheduledAt) pauseReason = "The scheduled send couldn't start. Open the campaign and press Send to see why.";
      else pauseReason = (await reputationAlarm(new Date(), campaign.id))
        ?? ((await sendPlan()).monthlyLeft === 0 ? "This month's send limit is used up. Press Resume after the 1st." : "Paused by a person. Press Resume to continue.");
    }
    const wait = campaign.status === "sending" ? currentWait(campaignId) : null;
    res.json({
      pauseReason,
      waiting: wait ? { reason: wait.reason, inSeconds: Math.max(0, Math.ceil((wait.until.getTime() - Date.now()) / 1000)) } : null,
      ...campaign,
      ...counts,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
      lastError: lastFailure?.error ?? null,
      timing,
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch progress" });
  }
});

// GET /api/campaigns/:id/estimate — before Send: how many it would reach and how long it would take.
router.get("/api/campaigns/:id/estimate", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return res.status(400).json({ error: "Invalid campaign ID" });
    const estimate = await sendEstimate(campaignId);
    if (!estimate) return res.status(404).json({ error: "Campaign not found" });
    res.json(estimate);
  } catch (err) {
    console.error("Send estimate error:", err);
    res.status(500).json({ error: "Failed to estimate the send" });
  }
});

// POST /api/campaigns/:id/pause — stops a send; the worker notices within about a second (its lease renews per chunk).
// Everyone not yet sent stays queued, and /resume continues from there.
router.post("/api/campaigns/:id/pause", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return res.status(400).json({ error: "Invalid campaign ID" });
    const { count } = await prisma.campaign.updateMany({ where: { id: campaignId, status: "sending" }, data: { status: "paused" } });
    if (count === 0) return res.status(400).json({ error: "This campaign isn't sending, so there is nothing to pause." });
    const waiting = await prisma.campaignRecipient.count({ where: { campaignId, status: "queued" } });
    invalidateAnalyticsCache(campaignId);
    res.json({ success: true, status: "paused", waiting });
  } catch (err) {
    console.error("Pause campaign error:", err);
    res.status(500).json({ error: "Failed to pause campaign" });
  }
});

// POST /api/campaigns/:id/reset — Reset stuck campaign status
router.post("/api/campaigns/:id/reset", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return res.status(400).json({ error: "Invalid campaign ID" });

    const sentEventsCount = await prisma.emailEvent.count({
      where: { campaignId, eventType: "sent" },
    });

    const targetStatus = req.body?.targetStatus || (sentEventsCount > 0 ? "sent" : "draft");
    if (!["draft", "sent", "paused"].includes(targetStatus)) return res.status(400).json({ error: "targetStatus must be draft, sent or paused" });

    const campaign = await prisma.campaign.update({
      where: { id: campaignId },
      data: {
        status: targetStatus,
        ...(sentEventsCount > 0 ? { totalRecipients: sentEventsCount } : {}),
      },
    });

    res.json({ success: true, campaign });
  } catch (err: any) {
    console.error(err);
    res.status(500).json({ error: "Failed to reset campaign status" });
  }
});

// POST /api/campaigns/:id/resume — send to contacts that have not yet received this campaign (also for campaigns
// already marked "sent": new subscribers, or recipients cut off by the daily SES quota cap).
router.post("/api/campaigns/:id/resume", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) return res.status(400).json({ error: "Invalid campaign ID" });

    const result = await dispatchCampaign(campaignId, "resume");
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, ...(result.details ? { details: result.details } : {}) });
    }

    invalidateAnalyticsCache(campaignId);

    res.json({
      success: true,
      message: `Campaign resume started. Sending to ${result.queued} remaining contacts.`,
      campaignId,
      alreadySent: result.alreadySent,
      remainingToSend: result.queued,
      status: "sending",
      warnings: result.warnings ?? [],
    });
  } catch (err: any) {
    console.error("Resume campaign error:", err);
    res.status(500).json({ error: "Failed to resume campaign" });
  }
});

// POST /api/campaigns/:id/send-test
router.post("/api/campaigns/:id/send-test", async (req, res) => {
  try {
    const campaignId = Number(req.params.id);
    const {
      testEmail,
      subject: reqSubject,
      fromName: reqFromName,
      fromEmail: reqFromEmail,
      replyToEmail: reqReplyToEmail,
      replyToListId: reqReplyToListId,
      templateHtml: reqTemplateHtml,
    } = req.body || {};

    if (!testEmail || !testEmail.trim() || !testEmail.includes("@")) {
      return res.status(400).json({ error: "Please provide a valid test email address." });
    }

    const cleanTestEmail = testEmail.trim().toLowerCase();

    // Fetch campaign if campaignId is valid
    let campaign: any = null;
    if (campaignId && campaignId > 0) {
      campaign = await prisma.campaign.findUnique({
        where: { id: campaignId },
      });
    }

    const subject = (reqSubject && String(reqSubject).trim()) || (campaign?.subject && String(campaign.subject).trim()) || "(No subject)";
    let fromName = (reqFromName && String(reqFromName).trim()) || (campaign?.fromName && String(campaign.fromName).trim()) || "";
    let fromEmail = (reqFromEmail && String(reqFromEmail).trim()) || (campaign?.fromEmail && String(campaign.fromEmail).trim()) || "";
    const templateHtml = (reqTemplateHtml && String(reqTemplateHtml).trim()) || (campaign?.templateHtml && String(campaign.templateHtml).trim()) || "";
    const replyToEmail = reqReplyToEmail !== undefined ? reqReplyToEmail : (campaign?.replyToEmail ?? null);
    const replyToListId = reqReplyToListId !== undefined ? reqReplyToListId : (campaign?.replyToListId ?? null);

    // If fromEmail is missing or invalid, lookup configured senders in database
    if (!fromEmail || !fromEmail.includes("@")) {
      const dbSender = await prisma.sender.findFirst();

      if (dbSender && dbSender.email && dbSender.email.includes("@")) {
        fromEmail = dbSender.email.trim();
        if (!fromName) fromName = dbSender.name?.trim() || "Default Sender";
      }
    }

    if (!fromEmail || !fromEmail.includes("@")) fromEmail = process.env.SES_FROM_EMAIL ?? "";
    if (!fromEmail) return res.status(400).json({ error: "No sender address configured." });
    if (!fromName) fromName = process.env.SES_FROM_NAME ?? "Career141";
    if (!templateHtml || !templateHtml.trim()) {
      return res.status(400).json({ error: "No email template selected to test." });
    }

    // Check if testEmail matches a contact in the database
    const dbContact = await prisma.contact.findFirst({
      where: { email: cleanTestEmail },
    });

    // Prepare template HTML with placeholders, normalize relative document/image URLs & fallback unsubscribe URL
    let template = normalizeEmailHtml(await hostEmbeddedImages(templateHtml));
    // Same check as a real send, so a test shows what would block or hurt the campaign.
    const check = checkEmailContent(subject === "(No subject)" ? "" : subject, template);
    if (check.problems.length > 0) return res.status(400).json({ error: "Fix this before sending", details: check.problems.join(" ") });
    if (!template.includes("{{unsubscribe_url}}")) {
      const fallbackUnsubHtml = `<div style="margin-top: 30px; border-top: 1px solid #eee; padding-top: 20px; text-align: center; font-family: sans-serif; font-size: 12px; color: #666;"><p>This is a test email. <a href="{{unsubscribe_url}}" style="color: #0070f3; text-decoration: underline;">Unsubscribe link test</a></p></div>`;
      if (/<\/body>/i.test(template)) {
        template = template.replace(/<\/body>/i, `${fallbackUnsubHtml}</body>`);
      } else {
        template += fallbackUnsubHtml;
      }
    }

    // A test send is not part of the campaign: tracked and tagged under no campaign, its delivery, open and click
    // counted against the campaign (delivered could exceed sent), and the tester's later real events were then
    // deduplicated away (QA report 8 Nov, finding 7).
    const unsubUrl = makeUnsubscribeUrl(cleanTestEmail, null);

    let html = personalize(
      template,
      { ...dbContact, email: cleanTestEmail, company: dbContact?.company || "Test Company", designation: dbContact?.designation || "Tester" },
      unsubUrl,
    );

    // Inject tracking pixel & link rewrite
    html = injectTracking(html, cleanTestEmail, null);

    // Resolve Reply-To addresses
    const replyToEmailsSet = new Set<string>();
    if (replyToEmail) {
      String(replyToEmail)
        .split(",")
        .map((e: string) => e.trim())
        .filter((e: string) => e.includes("@"))
        .forEach((e) => replyToEmailsSet.add(e.toLowerCase()));
    }
    if (replyToListId) {
      try {
        const listContacts = await prisma.contact.findMany({
          where: {
            status: "subscribed",
            contactLists: { some: { listId: Number(replyToListId) } },
          },
          select: { email: true },
        });
        listContacts.forEach((c) => {
          if (c.email && c.email.includes("@")) replyToEmailsSet.add(c.email.trim().toLowerCase());
        });
      } catch (err) {
        console.error("Failed to fetch replyToListId contacts for test email:", err);
      }
    }
    const replyToAddresses = Array.from(replyToEmailsSet);
    const replyToHeader = replyToAddresses.join(", ");
    const fromHeader = formatEmailWithDisplayName(fromName, fromEmail);
    const campaignAttachments = await extractAttachmentsFromHtml(html);

    const testSubject = `[TEST] ${personalize(subject, { ...dbContact, email: cleanTestEmail }, unsubUrl, true)}`;

    if (campaignAttachments.length > 0) {
      const rawMimeBuffer = createRawMimeEmail({
        from: fromHeader,
        to: cleanTestEmail,
        replyTo: replyToHeader,
        subject: testSubject,
        html,
        unsubscribeUrl: unsubUrl,
        attachments: campaignAttachments,
      });

      await sesv2Client.send(new SendEmailV2Command({
        FromEmailAddress: fromHeader,
        Destination: { ToAddresses: [cleanTestEmail] },
        ReplyToAddresses: replyToAddresses.length > 0 ? replyToAddresses : undefined,
        Content: { Raw: { Data: rawMimeBuffer } },
        EmailTags: [{ Name: "test", Value: "1" }], // events.ts files this under no campaign
      }));
    } else {
      const sesParams: any = {
        FromEmailAddress: fromHeader,
        Destination: { ToAddresses: [cleanTestEmail] },
        ReplyToAddresses: replyToAddresses.length > 0 ? replyToAddresses : undefined,
        ConfigurationSetName: "career141-tracking",
        Content: {
          Simple: {
            Subject: { Data: testSubject, Charset: "UTF-8" },
            Body: { Html: { Data: html, Charset: "UTF-8" } },
            Headers: [
              { Name: "List-Unsubscribe", Value: `<${unsubUrl}>` },
              { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
            ],
          },
        },
        EmailTags: [{ Name: "test", Value: "1" }], // events.ts files this under no campaign
      };

      await sesv2Client.send(new SendEmailV2Command(sesParams));
    }

    return res.json({
      success: true,
      message: `Test email successfully sent to ${cleanTestEmail}`,
      testEmail: cleanTestEmail,
      warnings: check.warnings,
    });
  } catch (err: any) {
    console.error("Send test campaign error:", err);
    return res.status(500).json({
      error: "Failed to send test email",
      details: err.message || "An unexpected error occurred while sending test email via SES.",
    });
  }
});

// ── Multi-Template Batch Check, Combine & Test Send ─────────────────

// POST /api/templates/check-batch — read-only pre-flight QA check on 1..25 templates (sends zero emails).
router.post("/api/templates/check-batch", async (req, res) => {
  try {
    const ids = parseTemplateIds(req.body?.templateIds);
    if (ids.length === 0) return res.status(400).json({ error: "Select at least one template to check." });

    const rows = await prisma.template.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, subject: true, previewText: true, contentHtml: true },
    });
    const byId = new Map<number, any>(rows.map((r: any) => [r.id, r]));

    const results = ids
      .map((id) => byId.get(id))
      .filter((t): t is any => Boolean(t))
      .map((t: any) => {
        const html = normalizeEmailHtml(t.contentHtml || "");
        const check = checkEmailContent(t.subject || "", html);
        const rawBytes = Buffer.byteLength(html, "utf8");
        const linkCount = (html.match(/(?<![\w-])href=/gi) ?? []).length;
        // Match real compact HMAC short-link size (~62 chars total): long URLs don't inflate size.
        let linkDelta = 0;
        for (const m of html.matchAll(/(?<![\w-])href\s*=\s*(?:"(https?:\/\/[^"]+)"|'(https?:\/\/[^']+)')/gi)) {
          const u = m[1] ?? m[2] ?? "";
          if (/\/api\/(track|unsubscribe|download)\b|\/uploads\/|fonts\.google|fonts\.gstatic/i.test(u)) continue;
          linkDelta += Math.max(0, 62 - u.length);
        }
        const trackedBytes = rawBytes + linkDelta + 400;
        const status: "ok" | "warning" | "blocked" =
          check.problems.length > 0 ? "blocked" : check.warnings.length > 0 ? "warning" : "ok";
        return {
          id: t.id,
          name: t.name,
          subject: t.subject || "",
          sizeKb: Number((rawBytes / 1024).toFixed(1)),
          trackedSizeKb: Number((trackedBytes / 1024).toFixed(1)),
          linkCount,
          hasUnsubscribe: /\{\{\s*unsubscribe_url\s*\}\}/i.test(html),
          status,
          problems: check.problems,
          warnings: check.warnings,
        };
      });

    const summary = {
      total: results.length,
      ok: results.filter((r) => r.status === "ok").length,
      warning: results.filter((r) => r.status === "warning").length,
      blocked: results.filter((r) => r.status === "blocked").length,
    };
    res.json({ results, summary });
  } catch (err) {
    console.error("Batch check templates error:", err);
    res.status(500).json({ error: "Failed to check templates." });
  }
});

// POST /api/templates/combine — combines 2..25 saved templates into one campaign HTML email (no email sent).
router.post("/api/templates/combine", async (req, res) => {
  try {
    const ids = parseTemplateIds(req.body?.templateIds);
    if (ids.length < 2) return res.status(400).json({ error: "Select at least 2 templates to combine." });

    const rows = await prisma.template.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, subject: true, contentHtml: true },
    });
    const byId = new Map<number, any>(rows.map((r: any) => [r.id, r]));
    const ordered: any[] = ids
      .map((id) => byId.get(id))
      .filter((t): t is any => Boolean(t));
    if (ordered.length < 2) return res.status(404).json({ error: "Could not find at least 2 selected templates." });

    const combinedHtml = combineTemplatesHtml(
      ordered.map((t: any) => ({ id: t.id, name: t.name, subject: t.subject, html: normalizeEmailHtml(t.contentHtml || "") })),
      { mode: "campaign" },
    );
    const check = checkEmailContent(ordered[0].subject || ordered[0].name, combinedHtml);
    res.json({
      html: combinedHtml,
      totalSizeKb: Number((Buffer.byteLength(combinedHtml, "utf8") / 1024).toFixed(1)),
      problems: check.problems,
      warnings: check.warnings,
      templates: ordered.map((t) => ({ id: t.id, name: t.name, subject: t.subject || "" })),
    });
  } catch (err) {
    console.error("Combine templates error:", err);
    res.status(500).json({ error: "Failed to combine templates." });
  }
});

// POST /api/templates/send-test-batch — sends 1..25 templates to 1..5 test addresses (separate or combined in 1 email).
// Always tagged test=1 so analytics never counts test sends against any campaign.
router.post("/api/templates/send-test-batch", async (req, res) => {
  try {
    const ids = parseTemplateIds(req.body?.templateIds);
    if (ids.length === 0) return res.status(400).json({ error: "Select at least one template to test." });

    const mode: "separate" | "combined" = req.body?.mode === "combined" ? "combined" : "separate";
    const { emails: recipients, invalid } = parseTestRecipients(req.body?.testEmail);
    if (invalid.length > 0 && recipients.length === 0) {
      return res.status(400).json({ error: `Invalid test email address: ${invalid[0]}` });
    }
    if (recipients.length === 0) {
      return res.status(400).json({ error: "Please provide at least one valid test email address." });
    }

    let fromEmail = typeof req.body?.fromEmail === "string" ? req.body.fromEmail.trim() : "";
    let fromName = typeof req.body?.fromName === "string" ? req.body.fromName.trim() : "";
    if (!fromEmail || !fromEmail.includes("@")) {
      const dbSender =
        (await prisma.sender.findFirst({ where: { email: { contains: "talentpulse" } } })) ??
        (await prisma.sender.findFirst());
      if (dbSender?.email?.includes("@")) {
        fromEmail = dbSender.email.trim();
        if (!fromName) fromName = dbSender.name?.trim() || "Career141";
      }
    }
    if (!fromEmail || !fromEmail.includes("@")) fromEmail = process.env.SES_FROM_EMAIL ?? "";
    if (!fromEmail) return res.status(400).json({ error: "No verified sender address configured." });
    if (!fromName) fromName = process.env.SES_FROM_NAME ?? "Career141";

    const replyToAddresses = String(req.body?.replyToEmail ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.includes("@"));
    const fromHeader = formatEmailWithDisplayName(fromName, fromEmail);

    const rows = await prisma.template.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, subject: true, contentHtml: true },
    });
    const byId = new Map<number, any>(rows.map((r: any) => [r.id, r]));
    const ordered: any[] = ids
      .map((id) => byId.get(id))
      .filter((t): t is any => Boolean(t));
    if (ordered.length === 0) return res.status(404).json({ error: "No matching templates found." });

    const sendOne = async (toEmail: string, subj: string, htmlRaw: string) => {
      const unsubUrl = makeUnsubscribeUrl(toEmail, null);
      const personalHtml = personalize(
        htmlRaw,
        { email: toEmail, firstName: "Tester", fullName: "Test Recipient", company: "Career141", designation: "QA Tester" },
        unsubUrl,
      );
      const trackedHtml = injectTracking(personalHtml, toEmail, null);
      const textBody = plainTextOf(personalHtml, unsubUrl);
      await sesv2Client.send(
        new SendEmailV2Command({
          FromEmailAddress: fromHeader,
          Destination: { ToAddresses: [toEmail] },
          ReplyToAddresses: replyToAddresses.length > 0 ? replyToAddresses : undefined,
          ConfigurationSetName: "career141-tracking",
          Content: {
            Simple: {
              Subject: { Data: subj, Charset: "UTF-8" },
              Body: { Html: { Data: trackedHtml, Charset: "UTF-8" }, Text: { Data: textBody, Charset: "UTF-8" } },
              Headers: [
                { Name: "List-Unsubscribe", Value: `<${unsubUrl}>` },
                { Name: "List-Unsubscribe-Post", Value: "List-Unsubscribe=One-Click" },
                { Name: "Precedence", Value: "bulk" },
                { Name: "Auto-Submitted", Value: "auto-generated" },
              ],
            },
          },
          EmailTags: [{ Name: "test", Value: "1" }],
        }),
      );
    };

    const ensureUnsub = (html: string) => {
      if (/\{\{\s*unsubscribe_url\s*\}\}/i.test(html)) return html;
      const fallback = `<div style="margin-top:24px;border-top:1px solid #eee;padding-top:16px;text-align:center;font-family:sans-serif;font-size:12px;color:#666;"><p>Test email. <a href="{{unsubscribe_url}}">Unsubscribe link test</a></p></div>`;
      return /<\/body>/i.test(html) ? html.replace(/<\/body>/i, `${fallback}</body>`) : html + fallback;
    };

    if (mode === "combined") {
      const checked: {
        id: number;
        name: string;
        subject: string;
        html: string;
        sizeKb: number;
        status: "ok" | "warning" | "blocked";
        problems: string[];
        warnings: string[];
      }[] = [];
      for (const t of ordered) {
        const html = normalizeEmailHtml(await hostEmbeddedImages(t.contentHtml || ""));
        const check = checkEmailContent(t.subject || t.name, html);
        checked.push({
          id: t.id,
          name: t.name,
          subject: t.subject || t.name,
          html,
          sizeKb: Number((Buffer.byteLength(html, "utf8") / 1024).toFixed(1)),
          status: (check.problems.length > 0 ? "blocked" : check.warnings.length > 0 ? "warning" : "ok") as "ok" | "warning" | "blocked",
          problems: check.problems,
          warnings: check.warnings,
        });
      }
      const blocked = checked.filter((t) => t.status === "blocked");
      const combinedHtml = ensureUnsub(combineTemplatesHtml(checked, { mode: "test" }));
      const combinedSizeKb = Number((Buffer.byteLength(combinedHtml, "utf8") / 1024).toFixed(1));
      const subject = `[TEST BUNDLE] ${checked.length} Templates Attached`;

      const warnings: string[] = [];
      if (combinedSizeKb > 102) {
        warnings.push(`Combined preview is ${combinedSizeKb} KB (over Gmail's 102 KB clip limit). Use "Separate emails" mode to inspect each template unclipped.`);
      }
      if (blocked.length > 0) {
        warnings.push(`${blocked.length} template(s) have blocking QA issues marked in the email summary.`);
      }
      for (const toEmail of recipients) {
        await sendOne(toEmail, subject, combinedHtml);
      }
      return res.json({
        success: true,
        mode: "combined",
        recipients,
        emailsSent: recipients.length,
        combinedSizeKb,
        warnings,
        results: checked.map((t) => ({
          id: t.id,
          name: t.name,
          status: t.status === "blocked" ? "blocked" : "sent",
          problems: t.problems,
          warnings: t.warnings,
        })),
      });
    }

    // mode === "separate": send 1 email per template, paced gently (~4/sec) so even 12+ templates never throttle SES.
    const results: { id: number; name: string; status: "sent" | "blocked" | "failed"; problems?: string[]; warnings?: string[]; error?: string }[] = [];
    let emailsSent = 0;

    for (let i = 0; i < ordered.length; i++) {
      const t = ordered[i];
      try {
        const html = ensureUnsub(normalizeEmailHtml(await hostEmbeddedImages(t.contentHtml || "")));
        const subjBase = (t.subject || t.name || "Untitled Template").trim();
        const check = checkEmailContent(subjBase, html);
        if (check.problems.length > 0) {
          results.push({ id: t.id, name: t.name, status: "blocked", problems: check.problems, warnings: check.warnings });
          continue;
        }
        const testSubj = `[TEST ${i + 1}/${ordered.length}] ${subjBase}`;
        for (const toEmail of recipients) {
          await sendOne(toEmail, testSubj, html);
          emailsSent++;
          await new Promise((r) => setTimeout(r, 250));
        }
        results.push({ id: t.id, name: t.name, status: "sent", warnings: check.warnings });
      } catch (err: any) {
        results.push({ id: t.id, name: t.name, status: "failed", error: String(err?.message ?? err).slice(0, 300) });
      }
    }

    res.json({
      success: true,
      mode: "separate",
      recipients,
      emailsSent,
      results,
      warnings: invalid.length > 0 ? [`Skipped invalid address(es): ${invalid.join(", ")}`] : [],
    });
  } catch (err: any) {
    console.error("Send test batch error:", err);
    res.status(500).json({ error: "Failed to send test templates.", details: String(err?.message ?? err) });
  }
});
