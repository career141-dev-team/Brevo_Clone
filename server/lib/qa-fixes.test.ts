// QA fixes (Dec 2026), run through the real routes with a fake database. No mock.module: prisma.ts reuses
// globalThis.prisma when it is set, so the fake goes there before the routes are imported.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import express from "express";
import type { AddressInfo } from "node:net";

process.env.JWT_SECRET = "test-secret";
process.env.APP_URL = "https://app.test";
process.env.DATABASE_URL ??= "mysql://u:p@127.0.0.1:3306/fake";

type Call = { op: string; args: any };
const calls: Call[] = [];
const log = (op: string) => async (args: any) => {
  calls.push({ op, args });
  return { id: 1, ...(args?.data ?? {}) };
};
const events: any[] = [];

(globalThis as any).prisma = {
  contact: {
    create: log("contact.create"),
    update: log("contact.update"),
    count: async (args: any) => {
      calls.push({ op: "contact.count", args });
      return args?.where?.blocked === false ? 3 : 4; // 4 subscribed, one of them blocklisted
    },
  },
  list: { findMany: async () => [{ id: 1 }], findFirst: async () => ({ id: 1 }) },
  template: { create: log("template.create"), update: log("template.update") },
  emailEvent: {
    create: async ({ data }: any) => {
      if (data.dedupKey && events.some((e) => e.dedupKey === data.dedupKey)) throw Object.assign(new Error("dup"), { code: "P2002" });
      events.push(data);
      return data;
    },
    findFirst: async () => null,
  },
};

const { crmRouter } = await import("../routes/crm.js");
const { eventsRouter } = await import("../routes/events.js");
const { injectTracking } = await import("./tracking.js");

const app = express();
app.use(express.json());
app.use(crmRouter);
app.use(eventsRouter);
const server = app.listen(0);
after(() => server.close());
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

const send = async (method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* redirect or plain text */ }
  return { status: res.status, json, text, location: res.headers.get("location") };
};
const last = (op: string) => [...calls].reverse().find((c) => c.op === op);

test("#3 create saves phone and tags", async () => {
  const r = await send("POST", "/api/contacts", { email: "A@X.com", firstName: "Ann", phone: "0771234567", tags: "vip, lead" });
  assert.equal(r.status, 201);
  const data = last("contact.create")!.args.data;
  assert.equal(data.email, "a@x.com");
  assert.equal(data.phone, "0771234567");
  assert.equal(data.tags, "vip, lead");
});

test("#8 markup and over-long names get a clear 400, nothing saved", async () => {
  const before = calls.filter((c) => c.op === "contact.create").length;
  const xss = await send("POST", "/api/contacts", { email: "b@x.com", firstName: "<script>alert(1)</script>" });
  assert.equal(xss.status, 400);
  assert.equal(xss.json.error, "First name can't contain < or >.");
  const long = await send("POST", "/api/contacts", { email: "b@x.com", firstName: "a".repeat(5000) });
  assert.equal(long.status, 400);
  assert.equal(long.json.error, "First name must be 191 characters or fewer.");
  assert.equal(calls.filter((c) => c.op === "contact.create").length, before);
});

test("#11 a contact without email says just that", async () => {
  const r = await send("POST", "/api/contacts", { sms: "+94771234567" });
  assert.equal(r.status, 400);
  assert.equal(r.json.error, "Email is required");
});

test("#4 edit saves SMS and WhatsApp, and edit is validated too", async () => {
  const ok = await send("PUT", "/api/contacts/1", { sms: "+94771111111", whatsapp: "+94772222222" });
  assert.equal(ok.status, 200);
  const data = last("contact.update")!.args.data;
  assert.equal(data.sms, "+94771111111");
  assert.equal(data.whatsapp, "+94772222222");
  const bad = await send("PUT", "/api/contacts/1", { lastName: "x".repeat(300) });
  assert.equal(bad.status, 400);
  assert.equal(bad.json.error, "Last name must be 191 characters or fewer.");
});

test("#5/#11 templates: readable messages, and an empty body never overwrites a template", async () => {
  const noName = await send("POST", "/api/templates", { contentHtml: "<p>x</p>" });
  assert.equal(noName.json.error, "Please give the template a name.");
  const noBody = await send("POST", "/api/templates", { name: "T" });
  assert.equal(noBody.json.error, "The template has no content yet. Add some before saving.");

  const updatesBefore = calls.filter((c) => c.op === "template.update").length;
  const blank = await send("PUT", "/api/templates/1", { name: "T", contentHtml: "   " });
  assert.equal(blank.status, 400);
  assert.equal(calls.filter((c) => c.op === "template.update").length, updatesBefore, "no update reached the database");
  const ok = await send("PUT", "/api/templates/1", { name: "T", contentHtml: "<p>hi</p>" });
  assert.equal(ok.status, 200);
});

test("#10 stats give a sendable count that leaves out blocklisted contacts", async () => {
  const r = await send("GET", "/api/contacts/stats?listIds=1");
  assert.equal(r.status, 200);
  assert.equal(r.json.subscribed, 4);
  assert.equal(r.json.sendable, 3);
});

test("#7 a single-quoted link in an email is tracked: the click redirects and is counted with its URL", async () => {
  const html = injectTracking(`<a href='https://career141.com/jobs?a=1&amp;b=2'>Jobs</a>`, "r@x.com", 9);
  const link = html.match(/href="([^"]+)"/)![1];
  assert.ok(link.startsWith("https://app.test/api/track/click?t="), "link was rewritten");
  const r = await send("GET", link.replace("https://app.test", ""));
  assert.equal(r.status, 302);
  assert.equal(r.location, "https://career141.com/jobs?a=1&b=2");
  const click = events.find((e) => e.eventType === "clicked");
  assert.ok(click, "a click event was recorded");
  assert.equal(click.campaignId, 9);
  assert.equal(click.url, "https://career141.com/jobs?a=1&b=2");
});
