import { isValidEmail, tidyEmail } from "./candidates.js";

export type BundledTemplateInput = {
  id: number;
  name: string;
  subject?: string | null;
  html: string;
  status?: "ok" | "warning" | "blocked";
  sizeKb?: number;
  problems?: string[];
  warnings?: string[];
};

const MAX_TEST_RECIPIENTS = 5;
export const MAX_BATCH_TEMPLATES = 25;

const escapeHtml = (v: string) =>
  v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Linear extraction of all <style>...</style> inner CSS blocks and body inner HTML from a full email document. */
export function extractInnerEmailParts(html: string): { styles: string[]; bodyHtml: string } {
  const input = html ?? "";
  const styles: string[] = [];
  const lower = input.toLowerCase();

  let cursor = 0;
  let withoutStyles = "";
  for (;;) {
    const open = lower.indexOf("<style", cursor);
    if (open < 0) {
      withoutStyles += input.slice(cursor);
      break;
    }
    const openEnd = lower.indexOf(">", open);
    const close = openEnd < 0 ? -1 : lower.indexOf("</style>", openEnd);
    if (openEnd < 0 || close < 0) {
      withoutStyles += input.slice(cursor);
      break;
    }
    withoutStyles += input.slice(cursor, open);
    const css = input.slice(openEnd + 1, close).trim();
    if (css) styles.push(css);
    cursor = close + "</style>".length;
  }

  // Extract inner <body>...</body> if present, otherwise strip document wrappers linearly.
  const bodyMatch = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(withoutStyles);
  let bodyHtml = bodyMatch ? bodyMatch[1] : withoutStyles;
  if (!bodyMatch) {
    bodyHtml = bodyHtml
      .replace(/<!doctype[^>]*>/gi, "")
      .replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, "")
      .replace(/<\/?(html|body)\b[^>]*>/gi, "");
  }

  return { styles, bodyHtml: bodyHtml.trim() };
}

/** Parses 1..5 comma/semicolon/whitespace separated recipient emails for test sends only. */
export function parseTestRecipients(raw: unknown): { emails: string[]; invalid: string[] } {
  const text = typeof raw === "string" ? raw : "";
  const parts = text.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean);
  const emails: string[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const part of parts) {
    const cleaned = tidyEmail(part);
    if (!isValidEmail(cleaned)) {
      invalid.push(part);
      continue;
    }
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      emails.push(cleaned);
    }
  }
  return { emails: emails.slice(0, MAX_TEST_RECIPIENTS), invalid };
}

/** Validates an array of template IDs for batch check / combine / test send. */
export function parseTemplateIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  const seen = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (!Number.isInteger(n) || n <= 0 || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
    if (out.length >= MAX_BATCH_TEMPLATES) break;
  }
  return out;
}

/**
 * Combines 2 or more templates into one clean HTML email document (safe wrappers, shared header styles,
 * clear dividers, and one unified unsubscribe footer at the bottom).
 * In `test` mode, adds a compact QA summary table at the top listing each attached template.
 */
export function combineTemplatesHtml(
  templates: BundledTemplateInput[],
  opts?: { mode?: "test" | "campaign" },
): string {
  const mode = opts?.mode ?? "test";
  if (templates.length === 0) return "";
  if (templates.length === 1) return templates[0].html;

  const uniqueStyles: string[] = [];
  const seenCss = new Set<string>();
  const sections: string[] = [];

  for (let i = 0; i < templates.length; i++) {
    const t = templates[i];
    const { styles, bodyHtml } = extractInnerEmailParts(t.html);
    for (const css of styles) {
      if (!seenCss.has(css)) {
        seenCss.add(css);
        uniqueStyles.push(css);
      }
    }
    // Replace individual section unsubscribe URLs with a harmless anchor so only the single unified footer link handles opt-out.
    const cleanBody = bodyHtml.replace(/\{\{\s*unsubscribe_url\s*\}\}/g, "#combined-unsubscribe-footer");
    if (mode === "test") {
      const statusBadge =
        t.status === "blocked"
          ? `<span style="background:#fee2e2;color:#991b1b;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">BLOCKED</span>`
          : t.status === "warning"
            ? `<span style="background:#fef3c7;color:#92400e;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">WARNING</span>`
            : `<span style="background:#dcfce7;color:#166534;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;">PASS</span>`;
      sections.push(`
<div style="margin:24px auto;max-width:660px;border:1px solid #cbd5e1;border-radius:10px;overflow:hidden;background:#ffffff;">
  <div style="background:#0f172a;color:#f8fafc;padding:12px 16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
    <div style="font-size:11px;letter-spacing:0.06em;text-transform:uppercase;color:#94a3b8;margin-bottom:4px;">Template ${i + 1} of ${templates.length} &nbsp;•&nbsp; ID #${t.id}${t.sizeKb !== undefined ? ` &nbsp;•&nbsp; ${t.sizeKb.toFixed(1)} KB` : ""}</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>
      <td style="font-size:15px;font-weight:700;color:#ffffff;">${escapeHtml(t.name)}</td>
      <td align="right" style="white-space:nowrap;">${statusBadge}</td>
    </tr></table>
    ${t.subject ? `<div style="font-size:12px;color:#cbd5e1;margin-top:4px;">Subject: ${escapeHtml(t.subject)}</div>` : ""}
  </div>
  <div style="padding:0;">${cleanBody}</div>
</div>`);
    } else {
      sections.push(
        i === 0
          ? cleanBody
          : `<div style="border-top:1px solid #e2e8f0;margin:24px auto;max-width:640px;"></div>\n${cleanBody}`,
      );
    }
  }

  const summaryBlock =
    mode === "test"
      ? `
<div style="max-width:660px;margin:16px auto 20px;padding:16px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;color:#0f172a;">
  <div style="font-size:16px;font-weight:700;margin-bottom:4px;">Combined Template Test (${templates.length} templates attached)</div>
  <div style="font-size:12px;color:#475569;margin-bottom:12px;">For full unclipped Gmail &amp; mobile layout verification of every template, use <strong>Separate emails (1 per template)</strong> mode.</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="6" border="0" style="border-collapse:collapse;font-size:12px;">
    <thead>
      <tr style="border-bottom:1px solid #cbd5e1;text-align:left;color:#475569;">
        <th style="padding:6px 4px;">#</th>
        <th style="padding:6px 4px;">Template</th>
        <th style="padding:6px 4px;text-align:right;">Size</th>
        <th style="padding:6px 4px;text-align:right;">Check</th>
      </tr>
    </thead>
    <tbody>
      ${templates
        .map((t, idx) => {
          const label = t.status === "blocked" ? "BLOCKED" : t.status === "warning" ? "WARN" : "PASS";
          const color = t.status === "blocked" ? "#b91c1c" : t.status === "warning" ? "#b45309" : "#15803d";
          return `<tr style="border-bottom:1px solid #e2e8f0;">
        <td style="padding:6px 4px;color:#64748b;">${idx + 1}</td>
        <td style="padding:6px 4px;font-weight:600;">${escapeHtml(t.name)}</td>
        <td style="padding:6px 4px;text-align:right;color:#475569;">${t.sizeKb !== undefined ? `${t.sizeKb.toFixed(1)} KB` : "—"}</td>
        <td style="padding:6px 4px;text-align:right;font-weight:700;color:${color};">${label}</td>
      </tr>`;
        })
        .join("\n")}
    </tbody>
  </table>
</div>`
      : "";

  const footer = `
<div id="combined-unsubscribe-footer" style="max-width:640px;margin:24px auto 12px;padding:16px;border-top:1px solid #e2e8f0;text-align:center;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-size:12px;color:#64748b;">
  <p style="margin:0;">You are receiving this email from Career141. <a href="{{unsubscribe_url}}" style="color:#0284c7;text-decoration:underline;">Unsubscribe</a></p>
</div>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${mode === "test" ? `Combined Test (${templates.length} Templates)` : escapeHtml(templates[0].subject || templates[0].name)}</title>
${uniqueStyles.length > 0 ? `<style>\n${uniqueStyles.join("\n")}\n</style>` : ""}
</head>
<body style="margin:0;padding:0;background:#f1f5f9;">
${summaryBlock}
${sections.join("\n")}
${footer}
</body>
</html>`;
}
