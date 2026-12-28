import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";
process.env.APP_URL = "https://app.test";
const { injectTracking, extractTrackableUrls, makeShortClickUrl, verifyShortClickToken } = await import("./tracking.js");

const destinations = (html: string) =>
  [...html.matchAll(/href="https:\/\/app\.test\/api\/track\/click\?t=([^"]+)"/g)].map((m) => (jwt.verify(m[1], "test-secret") as { url: string }).url);

test("rewrites double-quoted, single-quoted and spaced links through the click tracker", () => {
  const html = `<a href="https://a.com/x">a</a> <a href='https://b.com/y'>b</a> <a HREF = "https://c.com/?p=1&amp;q=2">c</a>`;
  assert.deepEqual(destinations(injectTracking(html, "r@x.com", 7)), ["https://a.com/x", "https://b.com/y", "https://c.com/?p=1&q=2"]);
});

test("leaves unsubscribe, attachment and non-http links alone", () => {
  const html = `<a href="https://app.test/api/unsubscribe?token=1">u</a><a href='https://app.test/uploads/f.pdf'>f</a><a href="mailto:a@b.com">m</a>`;
  const out = injectTracking(html, "r@x.com", 7);
  assert.ok(out.includes(`href="https://app.test/api/unsubscribe?token=1"`));
  assert.ok(out.includes(`href='https://app.test/uploads/f.pdf'`));
  assert.ok(out.includes(`href="mailto:a@b.com"`));
  assert.equal(destinations(out).length, 0);
});

test("open pixel does not use display:none (spam filter trigger)", () => {
  const out = injectTracking("<body><p>Hello</p></body>", "r@x.com", 7);
  assert.match(out, /\/api\/track\/open\?t=/);
  assert.doesNotMatch(out, /display\s*:\s*none/i);
});

test("short HMAC click links are compact, verifiable, and reject tampering", () => {
  const urls = extractTrackableUrls(`<a href="https://career141.com/jobs/123?a=1&amp;b=2">Apply</a> <a href="https://app.test/api/unsubscribe?token=1">Unsub</a>`);
  assert.deepEqual(urls, ["https://career141.com/jobs/123?a=1&b=2"]);

  const linkMap = new Map([[urls[0], 42]]);
  const out = injectTracking(`<body><a href="https://career141.com/jobs/123?a=1&amp;b=2">Apply</a></body>`, "r@x.com", 7, { linkMap, contactId: 98765 });
  const m = out.match(/href="https:\/\/app\.test\/api\/track\/c\/([^"]+)"/);
  assert.ok(m, "should emit compact /api/track/c/<token> link");
  assert.ok(m[0].length < 85, `short link should be compact, got ${m[0].length} chars`);

  const parsed = verifyShortClickToken(m[1]);
  assert.deepEqual(parsed, { linkId: 42, contactId: 98765, email: null });

  // Tampered signature must be rejected
  const tampered = m[1].slice(0, -1) + (m[1].endsWith("A") ? "B" : "A");
  assert.equal(verifyShortClickToken(tampered), null);

  // Fallback without contactId encodes email cleanly
  const emailUrl = makeShortClickUrl(42, "User@Example.com", null);
  const emToken = emailUrl.split("/api/track/c/")[1];
  assert.deepEqual(verifyShortClickToken(emToken), { linkId: 42, contactId: null, email: "user@example.com" });
});

test("never rewrites <link> stylesheet / Google Fonts URLs into click trackers", () => {
  const html = `<html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap"><link rel="preconnect" href="https://fonts.gstatic.com"></head><body><a href="https://career141.com/apply">Apply</a></body></html>`;
  const urls = extractTrackableUrls(html);
  assert.deepEqual(urls, ["https://career141.com/apply"]);
  const out = injectTracking(html, "r@x.com", 7);
  assert.ok(out.includes(`href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap"`));
  assert.ok(out.includes(`href="https://fonts.gstatic.com"`));
  assert.equal(destinations(out).length, 1);
});
