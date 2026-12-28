import assert from "node:assert/strict";
import test from "node:test";
import { convertLegacyFontTags, ensureWebFontsInHtml, getFontStack, preserveEmailFonts } from "./email-fonts.js";

test("getFontStack adds email-safe fallbacks", () => {
  assert.equal(getFontStack("Poppins"), "'Poppins', Arial, Helvetica, sans-serif");
  assert.equal(getFontStack("Georgia"), "Georgia, 'Times New Roman', serif");
  assert.equal(getFontStack("Custom Sans"), "'Custom Sans', Arial, Helvetica, sans-serif");
  assert.equal(getFontStack("Inter, Arial, sans-serif"), "Inter, Arial, sans-serif");
});

test("convertLegacyFontTags handles face, size, color and nested <font> tags", () => {
  const input = `<p><font face="Poppins" color="#01099c"><font size="4">Hello</font> World</font></p>`;
  const out = convertLegacyFontTags(input);
  assert.doesNotMatch(out, /<font\b/i);
  assert.match(out, /font-family: 'Poppins', Arial, Helvetica, sans-serif;/);
  assert.match(out, /color: #01099c;/);
  assert.match(out, /font-size: 18px;/);
  assert.match(out, /Hello/);
  assert.match(out, /World/);
});

test("ensureWebFontsInHtml adds <link> and mso-font-alt when only @import exists, idempotently", () => {
  const html = `<!DOCTYPE html><html><head><!--[if !mso]><!--><style>@import url("https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap");</style><!--<![endif]--></head><body><p style="font-family:Poppins,Arial,sans-serif;">Hi</p></body></html>`;
  const once = ensureWebFontsInHtml(html);
  assert.match(once, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Poppins/);
  assert.match(once, /mso-font-alt:Arial;/);

  const twice = ensureWebFontsInHtml(once);
  assert.equal(twice, once, "must be idempotent and not duplicate tags");
});

test("ensureWebFontsInHtml wraps plain HTML snippet when a Google Font is selected", () => {
  const snippet = `<p><font face="Roboto">Welcome</font></p>`;
  const out = preserveEmailFonts(snippet);
  assert.match(out, /<!DOCTYPE html>/i);
  assert.match(out, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Roboto/);
  assert.match(out, /@import url\("https:\/\/fonts\.googleapis\.com\/css2\?family=Roboto/);
  assert.match(out, /font-family: 'Roboto', Arial, Helvetica, sans-serif;/);
  assert.doesNotMatch(out, /<font\b/i);
});

test("preserveEmailFonts leaves email-safe Arial HTML compact with no web font tags", () => {
  const safe = `<p style="font-family: Arial, Helvetica, sans-serif;">Plain email</p>`;
  assert.equal(preserveEmailFonts(safe), safe);
});

test("preserveEmailFonts lifts stripped head nodes cleanly into <head> and keeps exact Poppins weights", () => {
  const stripped = `<meta charset="utf-8"><meta name="viewport" content="width=960">
<title>Talent Pulse</title>
<!--[if !mso]><!--><style>@import url("https://fonts.googleapis.com/css2?family=Poppins:wght@200;400;500;700;800;900&display=swap");</style><!--<![endif]-->
<table width="960"><tr><td style="font-family:Poppins,Arial,sans-serif;font-weight:900;">Hero</td></tr></table>`;
  const out = preserveEmailFonts(stripped);
  const headEnd = out.indexOf("</head>");
  const bodyStart = out.indexOf("<body");
  assert.ok(headEnd > 0 && bodyStart > headEnd);
  const head = out.slice(0, headEnd);
  const body = out.slice(bodyStart);
  assert.match(head, /width=960/);
  assert.doesNotMatch(head, /width=device-width/);
  assert.match(head, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Poppins:wght@200;400;500;700;800;900&display=swap">/);
  assert.match(head, /@import url\("https:\/\/fonts\.googleapis\.com\/css2\?family=Poppins:wght@200;400;500;700;800;900&display=swap"\)/);
  assert.doesNotMatch(body, /<meta\b/i);
  assert.doesNotMatch(body, /@import/i);
  assert.match(body, /<table width="960">/);
});
