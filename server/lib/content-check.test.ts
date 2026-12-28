import { test } from "node:test";
import assert from "node:assert/strict";
import { checkEmailContent, plainTextOf } from "./content-check.js";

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

test("many long job links do not trigger false 102 KB warning under compact short-link tracking", () => {
  const links = Array.from({ length: 95 }, (_, i) => `<a href="https://career141.com/premium-jobs/senior-executive-role-number-${i}">Job ${i}</a>`).join("");
  const html = `<p>${words}</p>${links}${"x".repeat(72 * 1024)}`;
  const r = checkEmailContent("Talent Pulse | Apparel – Local", html);
  assert.deepEqual(r.problems, []);
  assert.equal(r.warnings.filter((w) => /102 KB/i.test(w)).length, 0);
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
  assert.match(ok('<a href="https://career141.com/win">https://paypal.com/login</a>').problems.join(), /shows one address but opens another/);
  assert.match(ok('<a href="https://career141.com/win"><b>www.linkedin.com/company/x</b></a>').problems.join(), /goes to career141\.com/);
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

test("an unapproved website cannot hide behind unusual ways of writing a link", () => {
  for (const html of [
    "<a href=https://evil.example.org/x>x</a>",
    '<a href = "https://evil.example.org/x">x</a>',
    "<div style=\"background:url('https://evil.example.org/b.png')\">x</div>",
    '<table background="https://evil.example.org/b.png"><tr><td>x</td></tr></table>',
    '<img srcset="https://evil.example.org/a.png 2x" src="https://career141.com/a.png">',
    "<p>Visit https://evil.example.org/offer today</p>",
  ]) {
    assert.match(ok(html).problems.join(), /evil\.example\.org/, html);
  }
});

test("standard namespace addresses in an email template are not links", () => {
  assert.deepEqual(ok('<html xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="http://schemas.microsoft.com/office/2004/12/omml"><body><a href="https://career141.com">x</a></body></html>').problems, []);
});

test("only the unsubscribe link may be filled in from a merge tag", () => {
  assert.deepEqual(ok('<a href="{{unsubscribe_url}}">u</a>').problems, []);
  assert.match(ok('<a href="{{company}}">x</a>').problems[0], /filled in from a contact field/);
  assert.match(ok('<img src="{{designation}}">').problems[0], /filled in from a contact field/);
});

test('the wizard placeholder "(No subject)" counts as an empty subject', () => {
  assert.match(checkEmailContent("(No subject)", `<p>${words}</p>`).problems[0], /subject line is empty/);
});

test("the plain-text version keeps the words, every real link, and ends with the unsubscribe address", () => {
  const text = plainTextOf('<style>p{color:red}</style><h1>Hello&nbsp;Ann</h1><p>Join us &amp; apply.</p><a href="https://career141.com/apply">Apply now</a><a href="https://career141.com/apply">again</a><a href="https://x.test/u?t=1">Unsubscribe</a>', "https://x.test/u?t=1");
  assert.match(text, /^Hello Ann\nJoin us & apply\./);
  assert.ok(!text.includes("color:red"));
  assert.match(text, /Links:\nhttps:\/\/career141\.com\/apply\n\nUnsubscribe: https:\/\/x\.test\/u\?t=1$/);
  assert.equal((text.match(/career141\.com\/apply/g) ?? []).length, 1, "a repeated link is listed once");
});

test("a template may keep its Google Font; look-alikes of the font hosts still block", () => {
  const font = '<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;600&display=swap" rel="stylesheet"><style>@import url(\'https://fonts.googleapis.com/css2?family=Poppins\');@font-face{font-family:P;src:url(https://fonts.gstatic.com/s/poppins/v20/a.woff2)}</style>';
  assert.deepEqual(ok(font).problems, []);
  assert.match(ok('<link href="https://fonts.googleapis.com.evil.test/css" rel="stylesheet">').problems.join(), /evil\.test/);
  assert.match(ok('<link href="https://fonts.example-fonts.test/css" rel="stylesheet">').problems.join(), /example-fonts\.test/);
});

test("draft and preview pages are blocked, published ones pass", () => {
  const draft = "https://www.linkedin.com/pulse/draft/preview/7527716493539733504/?companyAuthorUrn=urn%3Ali%3Afsd_company%3A3580386";
  assert.match(ok(`<a href="${draft}">Read more</a>`).problems.join(), /draft or preview page/);
  assert.match(ok(`<p>${draft}</p>`).problems.join(), /draft or preview page/);
  assert.match(ok('<a href="https://career141.com/preview/job-1">x</a>').problems.join(), /draft or preview page/);
  assert.deepEqual(ok('<a href="https://www.linkedin.com/pulse/hiring-trends-career141-abc12/">Read more</a><a href="https://career141.com/previewing-roles">x</a>').problems, []);
});
