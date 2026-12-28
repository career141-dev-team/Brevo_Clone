import { test } from "node:test";
import assert from "node:assert/strict";
import { combineTemplatesHtml, extractInnerEmailParts, parseTemplateIds, parseTestRecipients } from "./template-bundle.js";

test("parseTestRecipients cleans, deduplicates, separates invalid addresses, and caps at 5", () => {
  const res = parseTestRecipients("  Alice@Career141.com; <bob@x.com>, bad@@x.com\nalice@career141.com c@x.com d@x.com e@x.com f@x.com ");
  assert.deepEqual(res.emails, ["alice@career141.com", "bob@x.com", "c@x.com", "d@x.com", "e@x.com"]);
  assert.deepEqual(res.invalid, ["bad@@x.com"]);
});

test("parseTemplateIds keeps unique positive integers only", () => {
  assert.deepEqual(parseTemplateIds([1, "2", 2, -5, 0, "abc", 3]), [1, 2, 3]);
});

test("extractInnerEmailParts pulls style blocks and inner body without nested wrappers", () => {
  const html = `<!DOCTYPE html><html><head><style>.a{color:red;}</style></head><body><div class="a">Hi</div></body></html>`;
  const parts = extractInnerEmailParts(html);
  assert.deepEqual(parts.styles, [".a{color:red;}"]);
  assert.equal(parts.bodyHtml, `<div class="a">Hi</div>`);
});

test("combineTemplatesHtml merges multiple templates with a single unified unsubscribe link", () => {
  const combinedTest = combineTemplatesHtml(
    [
      { id: 1, name: "HR", subject: "HR Jobs", html: `<html><head><style>.x{color:#111;}</style></head><body><p>HR Body</p><a href="{{unsubscribe_url}}">Unsub</a></body></html>`, status: "ok", sizeKb: 10 },
      { id: 2, name: "Finance", subject: "Finance Jobs", html: `<html><head><style>.x{color:#111;}</style></head><body><p>Finance Body</p><a href="{{unsubscribe_url}}">Unsub</a></body></html>`, status: "warning", sizeKb: 12.5 },
    ],
    { mode: "test" },
  );
  assert.match(combinedTest, /Combined Template Test \(2 templates attached\)/);
  assert.match(combinedTest, /Template 1 of 2/);
  assert.match(combinedTest, /Template 2 of 2/);
  assert.match(combinedTest, /HR Body/);
  assert.match(combinedTest, /Finance Body/);
  assert.equal((combinedTest.match(/\{\{unsubscribe_url\}\}/g) ?? []).length, 1, "should keep only one unified unsubscribe link");
  assert.equal((combinedTest.match(/\.x\{color:#111;\}/g) ?? []).length, 1, "should deduplicate identical style blocks");

  const combinedCampaign = combineTemplatesHtml(
    [
      { id: 1, name: "HR", html: `<body><p>One</p></body>` },
      { id: 2, name: "Finance", html: `<body><p>Two</p></body>` },
    ],
    { mode: "campaign" },
  );
  assert.doesNotMatch(combinedCampaign, /Combined Template Test/);
  assert.match(combinedCampaign, /One/);
  assert.match(combinedCampaign, /Two/);
  assert.equal((combinedCampaign.match(/\{\{unsubscribe_url\}\}/g) ?? []).length, 1);
});
