/**
 * Email-safe font preservation for sent emails:
 * 1. Converts deprecated HTML4 <font face="..." size="..." color="..."> tags
 *    (produced by contentEditable execCommand) into inline CSS <span style="...">
 *    with proper email fallback stacks.
 * 2. Ensures any referenced Google Font is loaded in <head> via BOTH <link> and @import
 *    (wrapped in <!--[if !mso]><!--> so Outlook Windows ignores it cleanly), plus an
 *    mso-font-alt fallback so Outlook does not drop to Times New Roman.
 */

export interface EmailFontSpec {
  name: string;
  stack: string;
  category: "safe" | "google";
  googleCssUrl?: string;
  msoFallback: string;
}

export const EMAIL_FONTS: EmailFontSpec[] = [
  { name: "Arial", stack: "Arial, Helvetica, sans-serif", category: "safe", msoFallback: "Arial" },
  { name: "Helvetica", stack: "Helvetica, Arial, sans-serif", category: "safe", msoFallback: "Arial" },
  { name: "Georgia", stack: "Georgia, 'Times New Roman', serif", category: "safe", msoFallback: "Georgia" },
  { name: "Times New Roman", stack: "'Times New Roman', Times, serif", category: "safe", msoFallback: "Times New Roman" },
  { name: "Verdana", stack: "Verdana, Geneva, sans-serif", category: "safe", msoFallback: "Verdana" },
  { name: "Trebuchet MS", stack: "'Trebuchet MS', Helvetica, sans-serif", category: "safe", msoFallback: "Arial" },
  { name: "Tahoma", stack: "Tahoma, Geneva, sans-serif", category: "safe", msoFallback: "Tahoma" },
  { name: "Courier New", stack: "'Courier New', Courier, monospace", category: "safe", msoFallback: "Courier New" },
  {
    name: "Poppins",
    stack: "'Poppins', Arial, Helvetica, sans-serif",
    category: "google",
    googleCssUrl: "https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600;700;800&display=swap",
    msoFallback: "Arial",
  },
  {
    name: "Roboto",
    stack: "'Roboto', Arial, Helvetica, sans-serif",
    category: "google",
    googleCssUrl: "https://fonts.googleapis.com/css2?family=Roboto:wght@300;400;500;700&display=swap",
    msoFallback: "Arial",
  },
  {
    name: "Open Sans",
    stack: "'Open Sans', Arial, Helvetica, sans-serif",
    category: "google",
    googleCssUrl: "https://fonts.googleapis.com/css2?family=Open+Sans:wght@400;500;600;700&display=swap",
    msoFallback: "Arial",
  },
  {
    name: "Lato",
    stack: "'Lato', Arial, Helvetica, sans-serif",
    category: "google",
    googleCssUrl: "https://fonts.googleapis.com/css2?family=Lato:wght@300;400;700;900&display=swap",
    msoFallback: "Arial",
  },
  {
    name: "Montserrat",
    stack: "'Montserrat', Arial, Helvetica, sans-serif",
    category: "google",
    googleCssUrl: "https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap",
    msoFallback: "Arial",
  },
  {
    name: "Inter",
    stack: "'Inter', Arial, Helvetica, sans-serif",
    category: "google",
    googleCssUrl: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap",
    msoFallback: "Arial",
  },
];

const FONT_BY_LOWER = new Map(EMAIL_FONTS.map((f) => [f.name.toLowerCase(), f]));

const FONT_SIZE_MAP: Record<string, string> = {
  "1": "10px",
  "2": "13px",
  "3": "16px",
  "4": "18px",
  "5": "24px",
  "6": "32px",
  "7": "48px",
};

/**
 * Returns an email-safe CSS font-family stack for any font name (known or custom).
 */
export function getFontStack(rawFace: string): string {
  const cleaned = rawFace.replace(/['"]/g, "").trim();
  if (!cleaned) return "Arial, Helvetica, sans-serif";
  // If user already passed a fallback list (e.g. "Poppins, Arial, sans-serif"), keep it.
  if (cleaned.includes(",")) return rawFace.trim();
  const known = FONT_BY_LOWER.get(cleaned.toLowerCase());
  if (known) return known.stack;
  const quoted = /\s/.test(cleaned) ? `'${cleaned}'` : cleaned;
  return `${quoted}, Arial, Helvetica, sans-serif`;
}

function parseAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const m = re.exec(attrs);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? "").trim();
}

/**
 * Converts HTML4 <font face/size/color> tags (including nested ones) into inline CSS <span> tags.
 * Linear/iterative so deeply nested or unclosed tags cannot freeze the process.
 */
export function convertLegacyFontTags(html: string): string {
  if (!html || !/<font\b/i.test(html)) return html || "";

  let current = html;
  // Convert innermost <font ...>...</font> tags iteratively (handles nesting safely).
  const leafRe = /<font\b([^>]*)>((?:(?!<font\b)[\s\S])*?)<\/font\s*>/gi;
  for (let pass = 0; pass < 12; pass++) {
    let changed = false;
    current = current.replace(leafRe, (_match, attrs: string, inner: string) => {
      changed = true;
      const styles: string[] = [];
      const existingStyle = parseAttr(attrs, "style");
      const face = parseAttr(attrs, "face");
      const size = parseAttr(attrs, "size");
      const color = parseAttr(attrs, "color");

      if (face) styles.push(`font-family: ${getFontStack(face)}`);
      if (size && FONT_SIZE_MAP[size]) styles.push(`font-size: ${FONT_SIZE_MAP[size]}`);
      if (color) styles.push(`color: ${color}`);
      if (existingStyle) styles.push(existingStyle.replace(/;+\s*$/, ""));

      if (styles.length === 0) return inner;
      return `<span style="${styles.join("; ")};">${inner}</span>`;
    });
    if (!changed) break;
  }
  return current;
}

/**
 * Detects which known Google Fonts are referenced inside `font-family:` CSS rules in the HTML.
 */
export function detectUsedGoogleFonts(html: string): EmailFontSpec[] {
  if (!html) return [];
  const used: EmailFontSpec[] = [];
  const lower = html.toLowerCase();
  for (const spec of EMAIL_FONTS) {
    if (spec.category !== "google" || !spec.googleCssUrl) continue;
    const escaped = spec.name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`font-family\\s*:[^;}{<>]*\\b${escaped}\\b`, "i");
    if (re.test(lower) || new RegExp(`face\\s*=\\s*["']?[^"'>]*\\b${escaped}\\b`, "i").test(lower)) {
      used.push(spec);
    }
  }
  return used;
}

/**
 * Ensures any Google Font used in the email has BOTH <link rel="stylesheet"> and @import
 * in <head> (for maximum client support across Apple Mail, iOS Mail, Outlook Mac, Hey, etc.),
 * plus an Outlook Windows mso-font-alt fallback. Idempotent and minimal byte overhead.
 */
export function ensureWebFontsInHtml(html: string): string {
  if (!html) return "";
  const converted = convertLegacyFontTags(html);
  const usedFonts = detectUsedGoogleFonts(converted);
  if (usedFonts.length === 0) return converted;

  const headCloseMatch = /<\/head\s*>/i.exec(converted);
  const additions: string[] = [];

  for (const font of usedFonts) {
    const familyToken = `family=${encodeURIComponent(font.name).replace(/%20/g, "+")}`;
    const hasLink = new RegExp(`<link[^>]+fonts\\.googleapis\\.com[^>]+${familyToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(converted);
    const hasImport = new RegExp(`@import[^>]+fonts\\.googleapis\\.com[^>]+${familyToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(converted);

    if (!hasLink && !hasImport) {
      additions.push(
        `<!--[if !mso]><!--><link rel="stylesheet" href="${font.googleCssUrl}"><style>@import url("${font.googleCssUrl}");</style><!--<![endif]-->`
      );
    } else if (!hasLink) {
      additions.push(
        `<!--[if !mso]><!--><link rel="stylesheet" href="${font.googleCssUrl}"><!--<![endif]-->`
      );
    } else if (!hasImport) {
      additions.push(
        `<!--[if !mso]><!--><style>@import url("${font.googleCssUrl}");</style><!--<![endif]-->`
      );
    }
  }

  if (!/mso-font-alt/i.test(converted)) {
    const fallback = usedFonts[0].msoFallback || "Arial";
    additions.push(`<!--[if mso]><style>td,div,p,span,a{mso-font-alt:${fallback};}</style><![endif]-->`);
  }

  if (additions.length === 0) return converted;
  const block = `${additions.join("\n")}\n`;

  if (headCloseMatch) {
    return converted.slice(0, headCloseMatch.index) + block + converted.slice(headCloseMatch.index);
  }

  // Snippet with no <head>: wrap cleanly so email clients actually receive the font declarations.
  const firstFont = usedFonts[0];
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${block}</head>
<body style="margin:0;padding:0;font-family:${firstFont.stack};">
${converted}
</body>
</html>`;
}

/**
 * Full server-side pass run before sending any campaign or test email.
 */
export function preserveEmailFonts(html: string): string {
  return ensureWebFontsInHtml(convertLegacyFontTags(html));
}
