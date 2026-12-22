// A real mailbox: plain letters, digits and . _ % + ' - before the @, a domain with a 2+ letter ending after it.
// Everything looser (a@b.c, a@b..com, <a@b.com>, a@b.com,) bounced or never arrived, and a list over 4% dead addresses
// pauses the whole send.
const EMAIL_RE = /^[a-z0-9._%+'-]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/;

/** Takes off the wrapping people paste in: "mailto:", <angle brackets>, quotes, and a trailing comma, semicolon or dot. */
export function tidyEmail(value: unknown): string {
  return typeof value === "string"
    ? value.trim().toLowerCase().replace(/^mailto:/, "").replace(/^[<"'\s]+|[>"',;.\s]+$/g, "")
    : "";
}

export function isValidEmail(value: unknown): boolean {
  const e = tidyEmail(value);
  return e.length <= 191 && EMAIL_RE.test(e) && !e.includes("..") && !e.startsWith(".") && !e.includes(".@");
}
// String columns are varchar(191): one longer value would fail the whole insert.
const MAX_LEN = 191;

/** Clean + de-dupe by lowercase email; bad rows are skipped, not fatal. */
export function cleanCandidates(contacts: any[]) {
  const byEmail = new Map<string, { email: string; fullName: string | null; firstName: string | null; lastName: string | null }>();
  for (const c of contacts) {
    const email = tidyEmail(c?.email);
    if (email.length > MAX_LEN || !isValidEmail(email) || byEmail.has(email)) continue;
    const fullName = typeof c.name === "string" ? c.name.trim().replace(/\s+/g, " ").slice(0, MAX_LEN).trim() : "";
    const [first, ...rest] = fullName.split(" ");
    byEmail.set(email, {
      email,
      fullName: fullName || null,
      firstName: first || null,
      lastName: rest.join(" ") || null,
    });
  }
  return [...byEmail.values()];
}
