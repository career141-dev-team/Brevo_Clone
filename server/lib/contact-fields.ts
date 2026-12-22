// Prisma maps plain `String` to VARCHAR(191) on MySQL/TiDB: longer values made the insert fail with a bare 500.
export const CONTACT_TEXT_MAX = 191;
const NOTES_MAX = 5000;
const NAME_FIELDS = new Set(["firstName", "lastName", "fullName"]);
const LABELS: Record<string, string> = {
  firstName: "First name", lastName: "Last name", fullName: "Full name", email: "Email", phone: "Phone",
  sms: "SMS", whatsapp: "WhatsApp", tags: "Tags", company: "Company", designation: "Designation",
};

/** First problem with a contact create/update body, as a message fit for the user; null when it's fine. */
export function contactFieldError(body: Record<string, unknown>): string | null {
  for (const [field, value] of Object.entries(body ?? {})) {
    if (typeof value !== "string") continue;
    const label = LABELS[field] ?? field;
    const max = field === "notes" ? NOTES_MAX : CONTACT_TEXT_MAX;
    if (value.trim().length > max) return `${label} must be ${max} characters or fewer.`;
    // Names are merged into email subjects and bodies; markup in them is never a real name.
    if (NAME_FIELDS.has(field) && /[<>]/.test(value)) return `${label} can't contain < or >.`;
  }
  return null;
}
