import { test } from "node:test";
import assert from "node:assert/strict";
import { checkEmailHygieneSync, checkDomainsMx, filterRecipientsByHygiene, clearMxCache } from "./email-hygiene.js";

test("checkEmailHygieneSync catches typo domains, system roles, and invalid syntax", () => {
  assert.equal(checkEmailHygieneSync("sanjeev@career141.com"), null);
  assert.equal(checkEmailHygieneSync("user@gamil.com"), "typo_domain");
  assert.equal(checkEmailHygieneSync("user@gmail.con"), "typo_domain");
  assert.equal(checkEmailHygieneSync("user@hotmal.com"), "typo_domain");
  assert.equal(checkEmailHygieneSync("noreply@company.com"), "system_role");
  assert.equal(checkEmailHygieneSync("no-reply@company.com"), "system_role");
  assert.equal(checkEmailHygieneSync("mailer-daemon@company.com"), "system_role");
  assert.equal(checkEmailHygieneSync("not-an-email"), "invalid_syntax");
});

test("checkDomainsMx caches cacheable answers and fails open without caching transient errors", async () => {
  clearMxCache();
  let calls = 0;
  const resolver = async (domain: string) => {
    calls++;
    if (domain === "dead.example") return { ok: false, cacheable: true };
    if (domain === "flaky.example") return { ok: true, cacheable: false };
    return { ok: true, cacheable: true };
  };

  const r1 = await checkDomainsMx(["good.example", "dead.example", "flaky.example", "good.example"], { resolver });
  assert.equal(r1.get("good.example"), true);
  assert.equal(r1.get("dead.example"), false);
  assert.equal(r1.get("flaky.example"), true);
  assert.equal(calls, 3);

  // Second call hits cache for good/dead, re-queries flaky
  const r2 = await checkDomainsMx(["good.example", "dead.example", "flaky.example"], { resolver });
  assert.equal(r2.get("good.example"), true);
  assert.equal(r2.get("dead.example"), false);
  assert.equal(calls, 4);
});

test("filterRecipientsByHygiene separates clean recipients from typo, role, and dead-MX addresses", async () => {
  clearMxCache();
  const resolver = async (domain: string) => ({ ok: domain !== "expired-co.lk", cacheable: true });
  const input = [
    { email: "alice@career141.com" },
    { email: "bob@gamil.com" },
    { email: "noreply@career141.com" },
    { email: "old@expired-co.lk" },
  ];
  const { clean, skipped } = await filterRecipientsByHygiene(input, { skipMxCheck: false, resolver });
  assert.deepEqual(clean.map((r) => r.email), ["alice@career141.com"]);
  assert.deepEqual(
    skipped.map((s) => [s.recipient.email, s.reason]),
    [
      ["bob@gamil.com", "typo_domain"],
      ["noreply@career141.com", "system_role"],
      ["old@expired-co.lk", "dead_domain_no_mx"],
    ],
  );
});
