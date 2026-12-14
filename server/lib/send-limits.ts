import { prisma } from "../prisma.js";

// Our own caps, well under AWS's 50,000 a day. The monthly default matches the $5 AWS budget at $0.10 per 1,000
// emails, so a runaway send stops in the app before the AWS cost alarm has to. 0 turns a cap off.
function readLimit(name: string, fallback: number): number {
  const raw = process.env[name];
  const n = Number(raw);
  return raw !== undefined && raw.trim() !== "" && Number.isInteger(n) && n >= 0 ? n : fallback;
}
// 10,000 a day (owner, 6 Nov 2026): one campaign to the ~50,000 list goes out over about five days.
export const DAILY_SEND_LIMIT = readLimit("DAILY_SEND_LIMIT", 10000);
export const MONTHLY_SEND_LIMIT = readLimit("MONTHLY_SEND_LIMIT", 50000);

// SES reviews an account at 5% bounces or 0.1% complaints and pauses it at 10% / 0.5%, so the app stops itself first.
// The minimum counts keep one bad address in a small send from stopping everything.
export function reputationProblem(c: { sent: number; bounced: number; complained: number }): string | null {
  const pct = (n: number) => `${((n / c.sent) * 100).toFixed(1)}%`;
  if (c.sent >= 200 && c.bounced / c.sent > 0.04) {
    return `Stopped to protect the sending account: ${c.bounced} of the last ${c.sent} emails bounced (${pct(c.bounced)}). Check the list, then Resume after 24 hours.`;
  }
  if (c.complained >= 3 && c.complained / Math.max(c.sent, 1) > 0.001) {
    return `Stopped to protect the sending account: ${c.complained} people marked the last ${c.sent} emails as spam (${pct(c.complained)}). Check the list, then Resume after 24 hours.`;
  }
  return null;
}

/** The last 24 hours across all campaigns, as SES judges the account and not one campaign. */
export async function reputationAlarm(now = new Date()): Promise<string | null> {
  const since = new Date(now.getTime() - 86_400_000);
  const count = (eventType: "sent" | "bounced" | "complained") => prisma.emailEvent.count({ where: { eventType, timestamp: { gte: since } } });
  const [sent, bounced, complained] = await Promise.all([count("sent"), count("bounced"), count("complained")]);
  return reputationProblem({ sent, bounced, complained });
}

export type SendUsage = { lastDay: number; thisMonth: number };

// The team works in Colombo (UTC+05:30, no daylight saving); Railway's clock is UTC, which started the month 5.5h late.
const COLOMBO_OFFSET_MS = 5.5 * 3_600_000;
export function colomboMonthStart(now: Date): Date {
  const local = new Date(now.getTime() + COLOMBO_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - COLOMBO_OFFSET_MS);
}

/** Campaign emails sent in the rolling last 24 hours and since the 1st of this month in Colombo. */
export async function sendUsage(now = new Date()): Promise<SendUsage> {
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const monthStart = colomboMonthStart(now);
  const [lastDay, thisMonth] = await Promise.all([
    prisma.emailEvent.count({ where: { eventType: "sent", timestamp: { gte: dayAgo } } }),
    prisma.emailEvent.count({ where: { eventType: "sent", timestamp: { gte: monthStart } } }),
  ]);
  return { lastDay, thisMonth };
}

/** How many more may go under each cap; null = that cap is off. */
export function remainingSends(usage: SendUsage, daily = DAILY_SEND_LIMIT, monthly = MONTHLY_SEND_LIMIT) {
  return {
    daily: daily > 0 ? Math.max(0, daily - usage.lastDay) : null,
    monthly: monthly > 0 ? Math.max(0, monthly - usage.thisMonth) : null,
  };
}

/**
 * When a send of `queued` emails should end. `room` of them go now at `rate` a second; past that the rolling 24h window
 * frees at `resumesAt` and `perDay` go each day after it. room null = no cap today. Times are seconds from now.
 * ponytail: assumes yesterday's sends freed up as fast as they went out; sends spread over yesterday make it optimistic.
 */
export function estimateFinish(o: { queued: number; rate: number; room: number | null; perDay: number | null; resumesInSeconds: number }) {
  const { queued, rate, room, perDay, resumesInSeconds } = o;
  const secs = (n: number) => Math.ceil(n / rate);
  if (room === null || queued <= room) return { finishInSeconds: secs(queued), resumesInSeconds: null };
  if (!perDay) return { finishInSeconds: null, resumesInSeconds };
  const rest = queued - room;
  const days = Math.ceil(rest / perDay);
  return { finishInSeconds: resumesInSeconds + (days - 1) * 86_400 + secs(rest - (days - 1) * perDay), resumesInSeconds };
}
