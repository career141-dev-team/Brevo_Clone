// Run: node --experimental-test-module-mocks --import tsx --test server/lib/campaign-sender.test.ts
import assert from "node:assert/strict";
import { mock, test } from "node:test";

process.env.JWT_SECRET = "test-secret";
process.env.SEND_QUOTA_WAIT_MS = "50";

type Rec = { id: number; campaignId: number; contactId: number | null; email: string; status: string; error: string | null };
type Opts = { failEmails?: string[]; unsubscribed?: string[]; blocked?: string[]; failAll?: boolean; audience?: string[]; sentBefore?: string[]; quotaRemaining?: number; suppressed?: string[]; missingLists?: boolean; openCampaigns?: any[] };

function setup(emails: string[], opts: Opts = {}) {
  const campaign: any = {
    id: 1, status: "sending", subject: "Hi", fromName: "Me", fromEmail: "me@x.com",
    templateHtml: "<body>Hello {{first_name}} <a href=\"https://career141.com\">x</a></body>",
    replyToEmail: null, replyToListId: null, audienceType: "list", audienceListIds: "5", audienceId: 0, individualEmails: null, skipUnengaged: false,
  };
  const recs: Rec[] = [];
  let nextId = 1;
  const addRecs = (list: string[]) => list.forEach((email, i) => recs.push({ id: nextId++, campaignId: 1, contactId: i + 1, email, status: "queued", error: null }));
  addRecs(emails);
  const contacts = (opts.audience ?? emails).map((email, i) => ({ id: i + 1, email, firstName: "N" + i, status: opts.unsubscribed?.includes(email) ? "unsubscribed" : "subscribed", blocked: !!opts.blocked?.includes(email) }));
  const events: any[] = (opts.sentBefore ?? []).map((email) => ({ email, campaignId: 1, eventType: "sent" }));
  const sendTimes: number[] = [];
  const sentTo: string[] = [];
  const sent: { subject: string; html: string; text: string; headers: { Name: string; Value: string }[] }[] = [];
  const links: { id: number; campaignId: number; urlHash: string; url: string }[] = [];
  let nextLinkId = 1;

  const match = (r: Rec, w: any) =>
    (w.campaignId === undefined || r.campaignId === w.campaignId) && (w.status ? (w.status.in ? w.status.in.includes(r.status) : r.status === w.status) : true) && (w.id?.in ? w.id.in.includes(r.id) : true);
  const prisma = {
    campaign: {
      findMany: async () => opts.openCampaigns ?? [],
      findUnique: async () => ({ ...campaign }),
      update: async ({ data }: any) => Object.assign(campaign, data),
      updateMany: async ({ where, data }: any) => {
        if (where.status && !(where.status.in ?? [where.status]).includes(campaign.status)) return { count: 0 };
        if (where.leaseOwner && campaign.leaseOwner !== where.leaseOwner) return { count: 0 };
        if (where.OR && campaign.leaseOwner && campaign.leaseOwner !== data.leaseOwner && campaign.leaseUntil > new Date()) return { count: 0 };
        Object.assign(campaign, data);
        return { count: 1 };
      },
    },
    list: { findMany: async () => [], count: async ({ where }: any) => (opts.missingLists ? where.id.in.length - 1 : where.id.in.length) },
    contact: {
      findMany: async ({ where }: any) => contacts.filter((c) => {
        if (where.id?.in) return where.id.in.includes(c.id);
        if (where.email?.in) return where.email.in.includes(c.email);
        return c.status === "subscribed" && (where.blocked === undefined || c.blocked === where.blocked);
      }),
    },
    campaignRecipient: {
      findMany: async ({ where, take }: any) => recs.filter((r) => match(r, where)).slice(0, take),
      updateMany: async ({ where, data }: any) => recs.filter((r) => match(r, where)).forEach((r) => Object.assign(r, data)),
      count: async ({ where }: any) => recs.filter((r) => match(r, where)).length,
      deleteMany: async ({ where }: any) => {
        const gone = recs.filter((r) => match(r, where));
        for (const r of gone) recs.splice(recs.indexOf(r), 1);
        return { count: gone.length };
      },
      createMany: async ({ data }: any) => {
        for (const d of data) if (!recs.some((r) => r.email === d.email)) recs.push({ id: nextId++, campaignId: d.campaignId, contactId: d.contactId, email: d.email, status: d.status ?? "queued", error: d.error ?? null });
      },
    },
    campaignLink: {
      createMany: async ({ data }: any) => {
        for (const d of data) {
          if (!links.some((l) => l.campaignId === d.campaignId && l.urlHash === d.urlHash)) {
            links.push({ id: nextLinkId++, campaignId: d.campaignId, urlHash: d.urlHash, url: d.url });
          }
        }
      },
      findMany: async ({ where }: any) =>
        links.filter((l) => l.campaignId === where.campaignId && (!where.urlHash?.in || where.urlHash.in.includes(l.urlHash))),
    },
    emailEvent: {
      createMany: async ({ data }: any) => events.push(...data),
      findMany: async ({ where }: any) =>
        where.eventType?.in ? (opts.suppressed ?? []).map((email) => ({ email })) : events.filter((e) => e.eventType === "sent"),
      count: async ({ where }: any) => events.filter((e) => e.eventType === (where?.eventType ?? "sent")).length,
    },
  };
  const sesClient = {
    send: async () => ({ MaxSendRate: 10, Max24HourSend: 100, SentLast24Hours: 100 - (opts.quotaRemaining ?? 100) }),
  };
  const sesv2Client = {
    send: async (cmd: any) => {
      sendTimes.push(Date.now());
      const to = cmd.input.Destination.ToAddresses[0];
      if (opts.failAll || opts.failEmails?.includes(to)) throw Object.assign(new Error("rejected"), { name: "MessageRejected" });
      sentTo.push(to);
      const simple = cmd.input.Content.Simple;
      sent.push({ subject: simple.Subject.Data, html: simple.Body.Html.Data, text: simple.Body.Text?.Data ?? "", headers: simple.Headers ?? [] });
      return {};
    },
  };
  return { campaign, recs, events, sendTimes, sentTo, sent, prisma, sesClient, sesv2Client };
}

let cur: ReturnType<typeof setup>;
const proxy = (pick: (s: ReturnType<typeof setup>) => any) => new Proxy({}, { get: (_t, k) => pick(cur)[k] });
mock.module("../prisma.js", { exports: { prisma: proxy((s) => s.prisma) } });
mock.module("./ses.js", { exports: { sesClient: proxy((s) => s.sesClient), sesv2Client: proxy((s) => s.sesv2Client) } });
const { runCampaign, dispatchCampaign, isRunning, personalize, takeSendSlot, effectiveSendRate } = await import("./campaign-sender.js");
const { reputationProblem } = await import("./send-limits.js");
const { listUsage } = await import("./list-usage.js");
const { setMxResolverForTests } = await import("./email-hygiene.js");

setMxResolverForTests(async (domain) => ({ ok: domain !== "dead.invalid", cacheable: true }));

const idle = async () => { while (isRunning(1)) await new Promise((r) => setTimeout(r, 20)); };

test("sends in rate-limited chunks, records outcomes in batches, suppresses at send time", async () => {
  const emails = Array.from({ length: 25 }, (_, i) => `u${i}@x.com`);
  const s = setup(emails, { failEmails: ["u3@x.com", "u4@x.com"], unsubscribed: ["u10@x.com"] });
  cur = s;
  const t0 = Date.now();
  await runCampaign(1);

  const by = (st: string) => s.recs.filter((r) => r.status === st).length;
  assert.equal(by("sent"), 22);
  assert.equal(by("failed"), 2);
  assert.equal(by("skipped"), 1);
  assert.equal(s.sendTimes.length, 24, "the unsubscribed contact must never reach SES");
  assert.equal(s.events.filter((e) => e.dedupKey).length, 22);
  assert.equal(s.campaign.status, "sent");
  assert.equal(s.campaign.totalRecipients, 22);
  // MaxSendRate 10 => 9/sec: 25 recipients = 3 chunks, so at least 2 one-second pauses
  assert.ok(Date.now() - t0 >= 2000, "chunks must be paced to the SES rate");
  for (const t of s.sendTimes) assert.ok(s.sendTimes.filter((x) => x >= t && x < t + 1000).length <= 9 + 1);
});

test("aborts when the whole first chunk fails (bad sender config), not after burning the list", async () => {
  const s = setup(Array.from({ length: 30 }, (_, i) => `u${i}@x.com`), { failAll: true });
  cur = s;
  await runCampaign(1);
  assert.equal(s.campaign.status, "draft");
  assert.equal(s.sendTimes.length, 9, "only the first chunk was attempted");
});

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("dispatch skips recipients who already got it, queues everyone, and waits for the SES daily quota instead of stranding the rest", async () => {
  const all = ["a@x.com", "b@x.com", "c@x.com", "d@x.com", "e@x.com"];
  const s = setup([], { audience: all, sentBefore: ["a@x.com"], quotaRemaining: 3 });
  s.campaign.status = "draft";
  cur = s;

  const first = await dispatchCampaign(1, "send");
  assert.deepEqual(first.ok && [first.queued, first.alreadySent], [4, 1], "a already received it; everyone else is queued");
  while (s.sentTo.length < 3) await wait(20);
  await wait(200);
  assert.equal(s.sentTo.length, 3, "only the 3 emails left in the daily quota go out");
  assert.equal(s.campaign.status, "sending", "the campaign keeps waiting for quota instead of being marked sent");

  cur.sesClient.send = async () => ({ MaxSendRate: 10, Max24HourSend: 100, SentLast24Hours: 0 }) as any; // quota refills
  await idle();
  assert.deepEqual(s.sentTo.sort(), ["b@x.com", "c@x.com", "d@x.com", "e@x.com"], "the rest goes out automatically, no /resume");
  assert.equal(s.campaign.status, "sent");
  assert.equal(s.campaign.totalRecipients, 5);

  const again = await dispatchCampaign(1, "send");
  assert.equal(again.ok, false, "a sent campaign cannot be re-sent");
});

test("an SES daily-quota error leaves recipients queued and retries them, never marking them failed", async () => {
  const s = setup(["a@x.com", "b@x.com"]);
  cur = s;
  let quotaErrors = 2;
  const realSend = s.sesv2Client.send;
  s.sesv2Client.send = async (cmd: any) => {
    if (quotaErrors-- > 0) throw Object.assign(new Error("Daily message quota exceeded"), { name: "LimitExceededException" });
    return realSend(cmd);
  };
  await runCampaign(1);
  assert.equal(s.recs.filter((r) => r.status === "failed").length, 0);
  assert.deepEqual(s.sentTo.sort(), ["a@x.com", "b@x.com"]);
  assert.equal(s.campaign.status, "sent");
});

test("a 200ms database does not slow sending below the SES rate, and nobody is sent twice across pages", async () => {
  const emails = Array.from({ length: 100 }, (_, i) => `u${i}@x.com`);
  const s = setup(emails);
  cur = s;
  const slow = (o: any) => Object.fromEntries(Object.entries(o).map(([k, f]: any) => [k, async (...a: any[]) => { await wait(200); return f(...a); }]));
  for (const model of ["campaignRecipient", "emailEvent", "campaign", "contact"] as const) (s.prisma as any)[model] = slow(s.prisma[model]);

  await runCampaign(1);

  assert.equal(s.sentTo.length, 100);
  assert.equal(new Set(s.sentTo).size, 100, "rows must be saved before they are re-read, or they go out twice");
  assert.equal(s.campaign.status, "sent");
  const span = (s.sendTimes.at(-1)! - s.sendTimes[0]) / 1000;
  // 100 emails at 9/sec = 11 chunks, 10 gaps. A DB-paced loop would need 1.4s+ per chunk (14s+).
  assert.ok(span < 12.5, `took ${span}s`);
});

test("a campaign leased by another process is left alone until the lease expires, and the lease is released when done", async () => {
  const s = setup(["a@x.com", "b@x.com"]);
  cur = s;
  s.campaign.leaseOwner = "other-container";
  s.campaign.leaseUntil = new Date(Date.now() + 60_000);
  await runCampaign(1);
  assert.equal(s.sentTo.length, 0, "must not send while another process holds the lease");
  assert.equal(s.campaign.leaseOwner, "other-container", "must not clear someone else's lease");

  s.campaign.leaseUntil = new Date(Date.now() - 1000); // that process died
  await runCampaign(1);
  assert.deepEqual(s.sentTo.sort(), ["a@x.com", "b@x.com"]);
  assert.equal(s.campaign.status, "sent");
  assert.equal(s.campaign.leaseOwner, null);
});

test("personalize escapes contact fields but leaves the unsubscribe link usable", () => {
  const html = personalize('<p>{{first_name}} {{company}}</p><a href="{{unsubscribe_url}}">x</a>', { email: "a@x.com", firstName: "<b>Bob</b>", company: `A&B "Co"` }, "https://x.com/u?a=1&b=2");
  assert.equal(html, '<p>&lt;b&gt;Bob&lt;/b&gt; A&amp;B &quot;Co&quot;</p><a href="https://x.com/u?a=1&b=2">x</a>');
});

test("individual emails skip addresses that bounced or complained before, even with no contact row", async () => {
  const s = setup([], { audience: [], suppressed: ["bad@x.com"] });
  s.campaign.status = "draft";
  s.campaign.audienceType = "individual";
  s.campaign.individualEmails = "bad@x.com, good@x.com";
  cur = s;
  const r = await dispatchCampaign(1, "send");
  assert.equal(r.ok && r.queued, 1);
  await idle();
  assert.deepEqual(s.sentTo, ["good@x.com"]);
});

test("blocked contacts are left out of list and individual audiences", async () => {
  for (const individual of [false, true]) {
    const s = setup([], { audience: ["ok@x.com", "blocked@x.com"], blocked: ["blocked@x.com"] });
    s.campaign.status = "draft";
    if (individual) {
      s.campaign.audienceType = "individual";
      s.campaign.individualEmails = "ok@x.com, blocked@x.com";
    }
    cur = s;
    const r = await dispatchCampaign(1, "send");
    assert.equal(r.ok && r.queued, 1);
    await idle();
    assert.deepEqual(s.sentTo, ["ok@x.com"]);
  }
});

test("a contact blocked after the campaign was queued is skipped at send time", async () => {
  const s = setup(["ok@x.com", "blocked@x.com"], { blocked: ["blocked@x.com"] });
  cur = s;
  await runCampaign(1);
  assert.deepEqual(s.sentTo, ["ok@x.com"]);
  const rec = s.recs.find((r) => r.email === "blocked@x.com");
  assert.deepEqual([rec?.status, rec?.error], ["skipped", "contact is blocked"]);
});

test("Pause stops the send within a chunk and stays paused; Resume would continue from the queue", async () => {
  const s = setup(Array.from({ length: 30 }, (_, i) => `p${i}@x.com`));
  cur = s;
  const run = runCampaign(1);
  while (s.sentTo.length < 9) await wait(10); // the first chunk (9 a second) has gone
  s.campaign.status = "paused"; // what POST /pause does
  await run;
  assert.ok(s.sentTo.length <= 18, `at most the chunk already in flight goes after Pause, not the whole page (${s.sentTo.length})`);
  assert.equal(s.campaign.status, "paused", "finishing must not turn a paused campaign back into sent");
  assert.equal(s.recs.filter((r) => r.status === "queued").length, 30 - s.sentTo.length, "everyone not sent is still queued");
});

test("an AWS account-level stop pauses the campaign and keeps AWS's reason on the queued rows", async () => {
  const s = setup(["a@x.com", "b@x.com", "c@x.com"]);
  cur = s;
  cur.sesv2Client.send = async () => { throw Object.assign(new Error("Sending is paused for this account"), { name: "SendingPausedException" }); };
  await runCampaign(1);
  assert.equal(s.campaign.status, "paused");
  assert.ok(s.recs.every((r) => r.status === "queued"), "nobody is marked failed; Resume sends them");
  assert.match(String(s.recs[0].error), /SendingPausedException/, "the progress page reads this as the pause reason");
});

test("after the list is changed while paused, the people taken off it are not sent to", async () => {
  // Paused with a, b, c still queued; Step 2 now has only c and d.
  const s = setup(["a@x.com", "b@x.com", "c@x.com"], { audience: ["c@x.com", "d@x.com"] });
  s.campaign.status = "paused";
  cur = s;
  const r = await dispatchCampaign(1, "resume");
  assert.deepEqual(r.ok && r.queued, 2);
  await idle();
  assert.deepEqual(s.sentTo.sort(), ["c@x.com", "d@x.com"], "a and b were removed from the audience");
});

test("a Pause that lands after the last chunk leaves the campaign sent, not paused with nobody waiting", async () => {
  const s = setup(Array.from({ length: 9 }, (_, i) => `z${i}@x.com`)); // exactly one chunk
  cur = s;
  const send = cur.sesv2Client.send;
  cur.sesv2Client.send = async (cmd: any) => { s.campaign.status = "paused"; return send(cmd); }; // Pause pressed mid-chunk
  await runCampaign(1);
  assert.equal(s.sentTo.length, 9);
  assert.equal(s.campaign.status, "sent");
});

test("campaigns sending at once share one speed: a chunk slot per second for the whole process", async () => {
  // Three chunks from different campaigns asking at the same moment go one second apart, not together.
  const t0 = Date.now();
  const at = await Promise.all([1, 2, 3].map(async () => { await takeSendSlot(); return Date.now() - t0; }));
  at.sort((a, b) => a - b);
  assert.ok(at[1] - at[0] >= 950 && at[2] - at[1] >= 950, `slots one second apart (${at.join(", ")} ms)`);
});

test("too many bounces or spam reports in the last day stop the send before anything more goes out", async () => {
  assert.equal(reputationProblem({ sent: 199, bounced: 50, complained: 0 }), null, "too few sends to judge bounces");
  assert.equal(reputationProblem({ sent: 1000, bounced: 40, complained: 1 }), null);
  assert.match(String(reputationProblem({ sent: 1000, bounced: 41, complained: 0 })), /bounced/);
  assert.match(String(reputationProblem({ sent: 2000, bounced: 0, complained: 3 })), /spam/);

  const s = setup(["a@x.com", "b@x.com"]);
  for (let i = 0; i < 200; i++) s.events.push({ email: `o${i}@x.com`, campaignId: 9, eventType: "sent" });
  for (let i = 0; i < 20; i++) s.events.push({ email: `o${i}@x.com`, campaignId: 9, eventType: "bounced" });
  cur = s;
  await runCampaign(1);
  assert.equal(s.sentTo.length, 0);
  assert.equal(s.campaign.status, "paused");
});

test("SES refusing everyone part-way pauses and keeps the rest queued, instead of marking them failed", async () => {
  const s = setup(Array.from({ length: 30 }, (_, i) => `r${i}@x.com`));
  cur = s;
  const send = cur.sesv2Client.send;
  cur.sesv2Client.send = async (cmd: any) => {
    if (s.sentTo.length >= 9) throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { name: "Error" });
    return send(cmd);
  };
  await runCampaign(1);
  assert.equal(s.campaign.status, "paused");
  assert.equal(s.recs.filter((r) => r.status === "failed").length, 0);
  assert.equal(s.recs.filter((r) => r.status === "queued").length, 21);
});

test("someone who unsubscribed before is left out of a list send even if the contact row says subscribed", async () => {
  const s = setup([], { audience: ["ok@x.com", "gone@x.com"], suppressed: ["gone@x.com"] });
  s.campaign.status = "draft";
  cur = s;
  const r = await dispatchCampaign(1, "send");
  assert.equal(r.ok && r.queued, 1);
  await idle();
  assert.deepEqual(s.sentTo, ["ok@x.com"]);
});

test("the subject is personalised, as plain text", async () => {
  const s = setup(["a@x.com"]);
  s.campaign.subject = "Hi {{first_name}}";
  cur = s;
  let subject = "";
  const send = cur.sesv2Client.send;
  cur.sesv2Client.send = async (cmd: any) => { subject = cmd.input.Content.Simple.Subject.Data; return send(cmd); };
  await runCampaign(1);
  assert.equal(subject, "Hi N0");
  assert.equal(personalize("{{company}}", { email: "a@x.com", company: "A&B\r\nCo" }, "", true), "A&B Co");
});

test("every email carries a plain-text part with its links and the unsubscribe address", async () => {
  const s = setup(["a@x.com"]);
  cur = s;
  await runCampaign(1);
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].text, /Hello N0/);
  assert.match(s.sent[0].text, /Links:\nhttps:\/\/career141\.com/);
  assert.match(s.sent[0].text, /Unsubscribe: https?:\/\/\S+\/api\/unsubscribe\?token=/);
});

test("a worker asleep in a daily-limit wait sends the FIXED email after it wakes, not the one it started with", async () => {
  const s = setup(["a@x.com"], { quotaRemaining: 0 });
  cur = s;
  const run = runCampaign(1);
  await wait(120);
  s.campaign.templateHtml = '<body>FIXED {{first_name}} <a href="https://career141.com">x</a></body>';
  s.campaign.subject = "Fixed subject";
  cur.sesClient.send = async () => ({ MaxSendRate: 10, Max24HourSend: 100, SentLast24Hours: 0 }) as any; // quota refills
  await run;
  assert.equal(s.sent.length, 1);
  assert.match(s.sent[0].html, /FIXED/);
  assert.equal(s.sent[0].subject, "Fixed subject");
});

test("if the email became unsendable while the worker slept, the campaign pauses and nothing goes out", async () => {
  const s = setup(["a@x.com"], { quotaRemaining: 0 });
  cur = s;
  const run = runCampaign(1);
  await wait(120);
  s.campaign.templateHtml = '<body>Hello <a href="https://pub-1.r2.dev/deck.pdf">deck</a></body>';
  cur.sesClient.send = async () => ({ MaxSendRate: 10, Max24HourSend: 100, SentLast24Hours: 0 }) as any;
  await run;
  assert.equal(s.campaign.status, "paused");
  assert.equal(s.sent.length, 0);
});

test("a send is refused when a list it uses has been deleted (an exclusion list that is gone excludes nobody)", async () => {
  const s = setup([], { audience: ["a@x.com"], missingLists: true });
  s.campaign.status = "draft";
  s.campaign.excludeListIds = "9";
  cur = s;
  const r = await dispatchCampaign(1, "send");
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.error : "", /list this campaign uses was deleted/);
  assert.equal(s.sentTo.length, 0);
});

test("individual addresses are split on commas, semicolons, spaces and lines, and cleaned; broken ones are dropped", async () => {
  const s = setup([], { audience: [] });
  s.campaign.status = "draft";
  s.campaign.audienceType = "individual";
  s.campaign.individualEmails = "A@x.com; <b@x.com>,\nbad@@x.com c@x.c  d@x.com, a@x.com, e@x..com mailto:f@x.com.";
  cur = s;
  const r = await dispatchCampaign(1, "send");
  assert.deepEqual(r.ok && r.queued, 4);
  await idle();
  assert.deepEqual([...s.sentTo].sort(), ["a@x.com", "b@x.com", "d@x.com", "f@x.com"]);
});

test("a list is reported as in use by every unfinished campaign that audiences or excludes it", async () => {
  cur = setup([], {
    openCampaigns: [
      { name: "A", audienceListIds: "5,6", excludeListIds: null, audienceId: 0 },
      { name: "B", audienceListIds: "7", excludeListIds: "5", audienceId: 0 },
      { name: "C", audienceListIds: null, excludeListIds: null, audienceId: 5 },
      { name: "D", audienceListIds: "8", excludeListIds: null, audienceId: 5 },
    ],
  });
  assert.deepEqual(await listUsage(5), ["A", "B", "C"]);
  assert.deepEqual(await listUsage(99), []);
});

test("sends Feedback-ID, Precedence: bulk, Auto-Submitted headers and compact /api/track/c short links", async () => {
  const s = setup(["a@x.com"]);
  s.campaign.templateHtml = '<body>Static newsletter <a href="https://career141.com/jobs/1">Apply</a></body>';
  cur = s;
  await runCampaign(1);
  assert.equal(s.sent.length, 1);
  const hdrs = Object.fromEntries(s.sent[0].headers.map((h) => [h.Name, h.Value]));
  assert.equal(hdrs["Feedback-ID"], "1:campaign:career141:ses");
  assert.equal(hdrs["Precedence"], "bulk");
  assert.equal(hdrs["Auto-Submitted"], "auto-generated");
  assert.equal(hdrs["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(s.sent[0].html, /\/api\/track\/c\//);
  assert.doesNotMatch(s.sent[0].html, /display\s*:\s*none/i);
  assert.match(s.sent[0].text, /Static newsletter/);
  assert.match(s.sent[0].text, /Unsubscribe: https?:\/\/\S+\/api\/unsubscribe\?token=/);
});

test("dispatch skips typo domains, system roles, and dead-MX domains before queueing for SES", async () => {
  const s = setup([], { audience: ["good@x.com", "typo@gamil.com", "noreply@x.com", "old@dead.invalid"] });
  s.campaign.status = "draft";
  cur = s;
  const r = await dispatchCampaign(1, "send");
  assert.equal(r.ok, true);
  assert.equal(r.ok && r.queued, 1);
  await idle();
  assert.deepEqual(s.sentTo, ["good@x.com"]);
  const skipped = s.recs.filter((rec) => rec.status === "skipped").map((rec) => [rec.email, rec.error]).sort();
  assert.deepEqual(skipped, [
    ["noreply@x.com", "hygiene:system_role"],
    ["old@dead.invalid", "hygiene:dead_domain_no_mx"],
    ["typo@gamil.com", "hygiene:typo_domain"],
  ]);
});

test("effectiveSendRate caps SES speed via MAX_SEND_RATE without exceeding SES quota", () => {
  assert.equal(effectiveSendRate(14, {}), 12);
  assert.equal(effectiveSendRate(14, { MAX_SEND_RATE: "2" }), 2);
  assert.equal(effectiveSendRate(14, { MAX_SEND_RATE: "0" }), 12);
  assert.equal(effectiveSendRate(14, { MAX_SEND_RATE: "50" }), 12);
  assert.equal(effectiveSendRate(14, { MAX_SEND_RATE: "abc" }), 12);
  assert.equal(effectiveSendRate(null, { MAX_SEND_RATE: "3" }), 3);
  assert.equal(effectiveSendRate(null, {}), 10);
});
