import { test } from "node:test";
import assert from "node:assert/strict";
import { checkEmailContent } from "./content-check.js";

const words = "Join us at The Talent Suite 2026, Southern Chapter. ".repeat(6);

test("a normal email passes with nothing to fix", () => {
  const r = checkEmailContent("Meet Southern Sri Lanka's hospitality leaders", `<p>${words}</p><a href="https://career141.com">Site</a><a href="{{unsubscribe_url}}">Unsubscribe</a><a href="mailto:a@b.com">Mail</a>`);
  assert.deepEqual(r, { problems: [], warnings: [] });
});

test("broken mail is blocked", () => {
  const r = checkEmailContent("  ", `<img src="data:image/png;base64,AAAA"><a href="/api/download?x=1">File</a><a href="http://localhost:3001/uploads/a.pdf">A</a>`);
  assert.equal(r.problems.length, 3);
  assert.match(r.problems[0], /subject/);
  assert.match(r.problems[1], /pasted into the email/);
  assert.match(r.problems[2], /\/api\/download\?x=1, http:\/\/localhost:3001/);
});

test("lazy-loading data-src is not mistaken for a link", () => {
  const r = checkEmailContent("Hello there", `<p>${words}</p><img data-src="img/a.png" src="https://career141.com/a.png">`);
  assert.deepEqual(r.problems, []);
});

test("crafted HTML that never closes a tag is checked in linear time", () => {
  for (const unit of ["<", "<style", 'href="', "<a href='", "<a ", '<a href="https://career141.com">']) {
    const html = unit.repeat(Math.ceil(400_000 / unit.length));
    const started = performance.now();
    checkEmailContent("Hi", html);
    assert.ok(performance.now() - started < 500, `${unit} x400KB took too long`);
  }
  assert.match(checkEmailContent("Hi", "x".repeat(2_000_001)).problems[0], /far too large/);
});

test("spam signals are warnings, not blocks", () => {
  const r = checkEmailContent("FREE EVENT TICKETS!!", `<img src="https://career141.com/a.png"><a href="http://career141.com">x</a>${"x".repeat(105 * 1024)}`);
  assert.equal(r.problems.length, 0);
  assert.equal(r.warnings.length, 4);
});

const ok = (html: string) => checkEmailContent("Meet our hiring team", `<p>${words}</p>${html}`);

test("Cloudflare's temporary r2.dev address blocks the send, for links and images", () => {
  assert.match(ok('<a href="https://pub-1.r2.dev/deck.pdf">Deck</a>').problems[0], /r2\.dev/);
  assert.match(ok('<img src="https://pub-1.r2.dev/a.png">').problems[0], /r2\.dev/);
});

test("links to websites we have not approved are blocked, ours and LinkedIn pass", () => {
  assert.deepEqual(ok('<a href="https://careers.career141.com/apply">Apply</a><a href="https://www.linkedin.com/company/career141">LinkedIn</a><a href="https://premiumroles.com/x">x</a>').problems, []);
  const r = ok('<a href="https://random-site.com/x">x</a><a href="https://other.org">y</a>');
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /random-site\.com, other\.org/);
});

test("look-alike and disguised addresses do not pass as ours", () => {
  for (const url of ["https://career141.com.evil.com/a", "https://evilcareer141.com/a", "https://career141.com@evil.com/a", "https://career141.company/a"]) {
    assert.equal(ok(`<a href="${url}">x</a>`).problems.length, 1, url);
  }
});

test("link shorteners and bare number addresses are blocked", () => {
  assert.match(ok('<a href="https://bit.ly/abc">x</a><a href="https://lnkd.in/x">y</a>').problems[0], /shorteners.*bit\.ly, lnkd\.in/);
  assert.match(ok('<a href="http://203.0.113.9/a">x</a>').problems.join(), /number address/);
});

test("images must come from our own domain", () => {
  assert.match(ok('<img src="https://i.imgur.com/a.png">').problems[0], /images are loaded from other websites: i\.imgur\.com/);
  process.env.R2_PUBLIC_URL = "https://files.example-cdn.test";
  try {
    assert.deepEqual(ok('<img src="https://files.example-cdn.test/logo.png">').problems, []);
  } finally {
    delete process.env.R2_PUBLIC_URL;
  }
});

test("a link that shows one website but opens another is blocked", () => {
  assert.match(ok('<a href="https://career141.com/win">https://paypal.com/login</a>').problems[0], /shows one address but opens another/);
  assert.match(ok('<a href="https://career141.com/win"><b>www.linkedin.com/company/x</b></a>').problems[0], /goes to career141\.com/);
  // same website, with or without www / a path, and ordinary words, are fine
  assert.deepEqual(ok('<a href="https://career141.com/apply?x=1">www.career141.com/apply</a><a href="https://career141.com">Apply now</a>').problems, []);
});

test("LINK_ALLOWED_DOMAINS approves a client's website without a code change", () => {
  process.env.LINK_ALLOWED_DOMAINS = "client-careers.test, *.partner.test";
  try {
    assert.deepEqual(ok('<a href="https://client-careers.test/job">x</a><a href="https://jobs.partner.test/a">y</a>').problems, []);
    assert.equal(ok('<a href="https://notpartner.test/a">x</a>').problems.length, 1);
  } finally {
    delete process.env.LINK_ALLOWED_DOMAINS;
  }
});

test("the unsubscribe and name merge links are never treated as outside websites", () => {
  assert.deepEqual(ok('<a href="{{unsubscribe_url}}">Unsubscribe</a><a href="mailto:hr@career141.com">Mail</a>').problems, []);
});
