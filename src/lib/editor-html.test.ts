import assert from "node:assert/strict";
import test from "node:test";
import {
  splitHtmlDocument,
  joinHtmlDocument,
  detectTemplateWidth,
  normalizeLinkUrl,
  utf8ByteLength,
  formatKb,
  convertLegacyFontTags,
  ensureWebFontsInHtml,
} from "./editor-html.ts";

test("splitHtmlDocument & joinHtmlDocument preserve full email wrapper verbatim", () => {
  const original = `<!DOCTYPE html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=960">
<title>Talent Pulse</title>
<!--[if !mso]><!--><style>@import url("https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap");</style><!--<![endif]-->
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
</head>
<body class="b0" style="margin:0;padding:0;background-color:#f5f7fa;">
<table width="960" style="width:960px;"><tr><td>Hello</td></tr></table>
</body>
</html>`;

  const { shell, bodyInner } = splitHtmlDocument(original);
  assert.equal(shell.isFullDoc, true);
  assert.equal(shell.detectedWidth, 960);
  assert.equal(shell.bodyBackgroundColor, "#f5f7fa");
  assert.equal(shell.bodyClassName, "b0");
  assert.deepEqual(shell.fontImports, [
    "https://fonts.googleapis.com/css2?family=Poppins:wght@400;700&display=swap",
  ]);
  assert.ok(bodyInner.includes("<table width=\"960\""));

  const rejoined = joinHtmlDocument(shell, bodyInner);
  assert.equal(rejoined, original);
});

test("splitHtmlDocument marks stripped table-based emails as isEmailLayout so no p-8 padding clips them", () => {
  const stripped = `<table role="presentation" width="960" style="width:960px;min-width:960px;"><tr><td>Hero</td></tr></table>`;
  const { shell } = splitHtmlDocument(stripped);
  assert.equal(shell.isFullDoc, false);
  assert.equal(shell.isEmailLayout, true);
  assert.equal(shell.detectedWidth, 960);

  const plain = `<p>Just a note</p>`;
  assert.equal(splitHtmlDocument(plain).shell.isEmailLayout, false);
});

test("splitHtmlDocument extracts fontImports even when <head>/<body> were stripped", () => {
  const stripped = `<style>@import url("https://fonts.googleapis.com/css2?family=Poppins:wght@200;400;700&display=swap");</style><table width="960"><tr><td>Hi</td></tr></table>`;
  const { shell } = splitHtmlDocument(stripped);
  assert.equal(shell.isFullDoc, false);
  assert.deepEqual(shell.fontImports, [
    "https://fonts.googleapis.com/css2?family=Poppins:wght@200;400;700&display=swap",
  ]);
});

test("splitHtmlDocument leaves plain HTML snippets untouched", () => {
  const snippet = `<p>Hello <strong>World</strong></p>`;
  const { shell, bodyInner } = splitHtmlDocument(snippet);
  assert.equal(shell.isFullDoc, false);
  assert.equal(shell.detectedWidth, 800);
  assert.equal(bodyInner, snippet);
  assert.equal(joinHtmlDocument(shell, "<p>Edited</p>"), "<p>Edited</p>");
});

test("detectTemplateWidth detects table width and max-width styles", () => {
  assert.equal(detectTemplateWidth(`<table width="640"><tr><td>x</td></tr></table>`), 640);
  assert.equal(detectTemplateWidth(`<table style="max-width:600px;width:100%;"></table>`), 600);
  assert.equal(detectTemplateWidth(`<div style="max-width: 720px; margin: 0 auto;"></div>`), 720);
  assert.equal(detectTemplateWidth(`<table width="100%"><tr><td>plain</td></tr></table>`), 800);
});

test("normalizeLinkUrl prepends https only when needed", () => {
  assert.equal(normalizeLinkUrl("career141.com"), "https://career141.com");
  assert.equal(normalizeLinkUrl("https://career141.com"), "https://career141.com");
  assert.equal(normalizeLinkUrl("mailto:hello@career141.com"), "mailto:hello@career141.com");
  assert.equal(normalizeLinkUrl("{{unsubscribe_url}}"), "{{unsubscribe_url}}");
  assert.equal(normalizeLinkUrl("#section"), "#section");
  assert.equal(normalizeLinkUrl("  "), "");
});

test("utf8ByteLength & formatKb handle unicode", () => {
  assert.equal(utf8ByteLength("abc"), 3);
  assert.equal(utf8ByteLength("–"), 3);
  assert.equal(formatKb(1024), "1.0 KB");
});

test("convertLegacyFontTags & ensureWebFontsInHtml preserve Google Fonts cleanly", () => {
  const html = `<p><font face="Poppins" size="5" color="#01099c">Headline</font></p>`;
  const converted = convertLegacyFontTags(html);
  assert.doesNotMatch(converted, /<font\b/i);
  assert.match(converted, /font-family: 'Poppins', Arial, Helvetica, sans-serif;/);
  assert.match(converted, /font-size: 24px;/);
  assert.match(converted, /color: #01099c;/);

  const wrapped = ensureWebFontsInHtml(converted);
  assert.match(wrapped, /<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Poppins/);
  const { shell } = splitHtmlDocument(wrapped);
  assert.ok(shell.fontImports.some((u) => u.includes("family=Poppins")));
});
