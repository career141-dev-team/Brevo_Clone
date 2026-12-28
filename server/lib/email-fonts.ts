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
    googleCssUrl: "https://fonts.googleapis.com/css2?family=Poppins:wght@200;300;400;500;600;700;800;900&display=swap",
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
 * When a template lost its <head>/<body> wrapper (e.g. saved by an older contentEditable editor),
 * its leading <meta>, <title>, <link>, <style>, and MSO conditional blocks sit at the top of the HTML.
 * Moves those leading tags cleanly back into <head> so Apple Mail / iOS Mail actually load web fonts
 * and a duplicate width=device-width viewport meta does not break fixed-width (960px) templates.
 */
function splitLeadingHeadNodes(html: string): { leadingHead: string; bodyContent: string } {
  let cursor = 0;
  const len = html.length;
  for (;;) {
    while (cursor < len && /\s/.test(html[cursor])) cursor++;
    const rest = html.slice(cursor);
    if (!rest) break;

    // Leading HTML / MSO conditional comments
    if (rest.startsWith("<!--")) {
      const endIf = /^<!--\[if[\s\S]*?<!\[endif\]-->/i.exec(rest);
      if (endIf) {
        cursor += endIf[0].length;
        continue;
      }
      const endComment = rest.indexOf("-->");
      if (endComment >= 0) {
        cursor += endComment + 3;
        continue;
      }
      break;
    }

    // Self-closing / void head tags (<meta>, <link>)
    const metaOrLink = /^<(meta|link)\b[^>]*>/i.exec(rest);
    if (metaOrLink) {
      cursor += metaOrLink[0].length;
      continue;
    }

    // Paired head tags (<title>...</title>, <style>...</style>)
    const paired = /^<(title|style)\b[^>]*>[\s\S]*?<\/\1\s*>/i.exec(rest);
    if (paired) {
      cursor += paired[0].length;
      continue;
    }

    break;
  }

  return {
    leadingHead: html.slice(0, cursor).trim(),
    bodyContent: html.slice(cursor).trim(),
  };
}

function findExistingGoogleFontUrl(html: string, fontName: string): string | null {
  const token = `family=${encodeURIComponent(fontName).replace(/%20/g, "+")}`;
  const re = new RegExp(`https://fonts\\.googleapis\\.com/css2?[^"'\\s)<>]*${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^"'\\s)<>]*`, "i");
  const m = re.exec(html);
  return m ? m[0].replace(/&amp;/g, "&") : null;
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
    // Reuse the template's exact Google Fonts URL (preserving weights like 200/900) if present.
    const fontUrl = findExistingGoogleFontUrl(converted, font.name) || font.googleCssUrl!;
    const familyToken = `family=${encodeURIComponent(font.name).replace(/%20/g, "+")}`;
    const hasLink = new RegExp(`<link[^>]+fonts\\.googleapis\\.com[^>]+${familyToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(converted);
    const hasImport = new RegExp(`@import[^>]+fonts\\.googleapis\\.com[^>]+${familyToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(converted);

    if (!hasLink && !hasImport) {
      additions.push(
        `<!--[if !mso]><!--><link rel="stylesheet" href="${fontUrl}"><style>@import url("${fontUrl}");</style><!--<![endif]-->`
      );
    } else if (!hasLink) {
      additions.push(
        `<!--[if !mso]><!--><link rel="stylesheet" href="${fontUrl}"><!--<![endif]-->`
      );
    } else if (!hasImport) {
      additions.push(
        `<!--[if !mso]><!--><style>@import url("${fontUrl}");</style><!--<![endif]-->`
      );
    }
  }

  if (!/mso-font-alt/i.test(converted)) {
    const fallback = usedFonts[0].msoFallback || "Arial";
    additions.push(`<!--[if mso]><style>td,div,p,span,a{mso-font-alt:${fallback};}</style><![endif]-->`);
  }

  if (headCloseMatch) {
    if (additions.length === 0) return converted;
    const block = `${additions.join("\n")}\n`;
    return converted.slice(0, headCloseMatch.index) + block + converted.slice(headCloseMatch.index);
  }

  // No <head> tag (stripped earlier): lift any leading <meta>/<title>/<style>/MSO comments into <head> cleanly.
  const { leadingHead, bodyContent } = splitLeadingHeadNodes(converted);
  const hasCharset = /<meta[^>]+charset=/i.test(leadingHead);
  const hasViewport = /<meta[^>]+name=["']viewport["']/i.test(leadingHead);
  const defaultMeta = [
    hasCharset ? "" : `<meta charset="utf-8">`,
    hasViewport ? "" : `<meta name="viewport" content="width=device-width,initial-scale=1">`,
  ].filter(Boolean).join("\n");
  const headInner = [defaultMeta, leadingHead, additions.join("\n")].filter(Boolean).join("\n");
  const firstFont = usedFonts[0];
  return `<!DOCTYPE html>
<html>
<head>
${headInner}
</head>
<body style="margin:0;padding:0;font-family:${firstFont.stack};">
${bodyContent}
</body>
</html>`;
}

/**
 * Full server-side pass run before sending any campaign or test email.
 */
export function preserveEmailFonts(html: string): string {
  return ensureWebFontsInHtml(convertLegacyFontTags(html));
}
