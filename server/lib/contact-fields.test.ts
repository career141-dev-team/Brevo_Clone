import { test } from "node:test";
import assert from "node:assert/strict";
import { contactFieldError } from "./contact-fields.js";

test("accepts a normal contact", () => {
  assert.equal(contactFieldError({ firstName: "Ann", email: "ann@x.com", tags: "a,b", status: "subscribed" }), null);
});

test("rejects markup in names with a clear message", () => {
  assert.equal(contactFieldError({ firstName: "<script>alert(1)</script>" }), "First name can't contain < or >.");
});

test("rejects over-long fields instead of failing in the database", () => {
  assert.equal(contactFieldError({ firstName: "a".repeat(5000) }), "First name must be 191 characters or fewer.");
  assert.equal(contactFieldError({ firstName: "a".repeat(191) }), null);
  assert.equal(contactFieldError({ notes: "a".repeat(4000) }), null);
});
