import { prisma } from "../prisma.js";

export const parseIds = (s: string | null | undefined) =>
  String(s ?? "").split(",").map((x) => Number(x.trim())).filter((n) => !isNaN(n) && n > 0);

/** Names of the campaigns that are not finished and still use this list as their audience or their exclusion list. */
export async function listUsage(listId: number): Promise<string[]> {
  const open = await prisma.campaign.findMany({
    where: { status: { in: ["draft", "scheduled", "sending", "paused"] } },
    select: { name: true, audienceId: true, audienceListIds: true, excludeListIds: true },
  });
  return open
    .filter((c: any) => parseIds(c.audienceListIds).includes(listId) || parseIds(c.excludeListIds).includes(listId) || (!c.audienceListIds && c.audienceId === listId))
    .map((c: any) => c.name);
}
