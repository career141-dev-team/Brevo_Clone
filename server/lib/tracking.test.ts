import { test } from "node:test";
import assert from "node:assert/strict";
import jwt from "jsonwebtoken";

process.env.JWT_SECRET = "test-secret";
process.env.APP_URL = "https://app.test";
const { injectTracking } = await import("./tracking.js");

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
