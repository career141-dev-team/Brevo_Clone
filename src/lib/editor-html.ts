/**
 * Helpers for editing full HTML email documents inside SimpleEditor without
 * losing <!DOCTYPE>, <html xmlns>, <head>, MSO conditional comments, or <body> attributes.
 */

export interface HtmlDocumentShell {
  isFullDoc: boolean;
  /** True for full HTML docs OR table-based email layouts (even if <head>/<body> were stripped earlier). */
  isEmailLayout: boolean;
  doctype: string;
  htmlOpen: string;
  headHtml: string;
  betweenHeadAndBody: string;
  bodyOpen: string;
  afterBody: string;
  htmlClose: string;
  bodyBackgroundColor: string;
  bodyClassName: string;
  /** Safe font @imports extracted from <head> for visual fidelity inside the editor. */
  fontImports: string[];
  /** Detected desktop width of the email (px), clamped between 480 and 1200. */
  detectedWidth: number;
}

const DEFAULT_WIDTH = 800;
const MIN_DETECTED_WIDTH = 480;
const MAX_DETECTED_WIDTH = 1200;

function clampWidth(w: number): number {
  return Math.max(MIN_DETECTED_WIDTH, Math.min(MAX_DETECTED_WIDTH, Math.round(w)));
}

/**
 * Extracts background-color from a <body ...> opening tag's style or bgcolor attribute.
 */
function parseBodyBackground(bodyOpen: string): string {
  const styleMatch = bodyOpen.match(/style\s*=\s*["']([^"']*)["']/i);
  if (styleMatch) {
    const bgMatch = styleMatch[1].match(/background-color\s*:\s*([^;]+)/i);
    if (bgMatch) return bgMatch[1].trim();
  }
  const bgcolorMatch = bodyOpen.match(/bgcolor\s*=\s*["']?([^"'\s>]+)["']?/i);
  if (bgcolorMatch) return bgcolorMatch[1].trim();
  return "#ffffff";
}

function parseBodyClass(bodyOpen: string): string {
  const clsMatch = bodyOpen.match(/class\s*=\s*["']([^"']*)["']/i);
  return clsMatch ? clsMatch[1].trim() : "";
}

/**
 * Extracts Google Fonts URLs from both @import url(...) and <link href="..."> tags in <head>.
 */
function extractFontImports(headHtml: string): string[] {
  if (!headHtml) return [];
  const imports: string[] = [];
  const importRe = /@import\s+url\((['"]?)(https:\/\/fonts\.googleapis\.com\/[^'")]+)\1\)\s*;?/gi;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(headHtml)) !== null) {
    if (!imports.includes(m[2])) imports.push(m[2]);
  }
  const linkRe = /<link\b[^>]+href\s*=\s*(['"])(https:\/\/fonts\.googleapis\.com\/[^'"]+)\1/gi;
  while ((m = linkRe.exec(headHtml)) !== null) {
    if (!imports.includes(m[2])) imports.push(m[2]);
  }
  return imports;
}

/**
 * Detects the intended desktop pixel width of an email template.
 * Priority:
 *  1. <meta name="viewport" content="width=960"> (numeric width)
 *  2. Widest explicit layout table width (width="960", style="width:960px", max-width:640px)
 */
export function detectTemplateWidth(html: string): number {
  if (!html) return DEFAULT_WIDTH;

  const viewportMatch = html.match(
    /<meta[^>]+name=["']viewport["'][^>]+content=["'][^"']*width\s*=\s*(\d{3,4})/i
  );
  if (viewportMatch) {
    const n = parseInt(viewportMatch[1], 10);
    if (Number.isFinite(n) && n >= MIN_DETECTED_WIDTH && n <= MAX_DETECTED_WIDTH) {
      return n;
    }
  }

  let best = 0;
  // Check top/layout <table ...> width attributes and inline width/max-width styles.
  const tableRegex = /<table\b[^>]*>/gi;
  let tm: RegExpExecArray | null;
  while ((tm = tableRegex.exec(html)) !== null) {
    const tag = tm[0];
    const attrMatch = tag.match(/\bwidth\s*=\s*["']?(\d{3,4})(?:px)?["']?(?!\s*%)/i);
    if (attrMatch) {
      const n = parseInt(attrMatch[1], 10);
      if (n >= MIN_DETECTED_WIDTH && n <= MAX_DETECTED_WIDTH && n > best) best = n;
    }
    const styleMatch = tag.match(/style\s*=\s*["']([^"']*)["']/i);
    if (styleMatch) {
      const style = styleMatch[1];
      const wRegex = /\b(?:max-width|min-width|width)\s*:\s*(\d{3,4})px/gi;
      let wm: RegExpExecArray | null;
      while ((wm = wRegex.exec(style)) !== null) {
        const n = parseInt(wm[1], 10);
        if (n >= MIN_DETECTED_WIDTH && n <= MAX_DETECTED_WIDTH && n > best) best = n;
      }
    }
  }

  if (best > 0) return clampWidth(best);

  // Fallback: check any max-width container div (common in modern responsive emails).
  const divMaxMatch = html.match(/max-width\s*:\s*(\d{3,4})px/i);
  if (divMaxMatch) {
    const n = parseInt(divMaxMatch[1], 10);
    if (n >= MIN_DETECTED_WIDTH && n <= MAX_DETECTED_WIDTH) return n;
  }

  return DEFAULT_WIDTH;
}

/**
 * Splits a full HTML document verbatim so MSO conditionals, XML namespaces,
 * meta tags, and <style> blocks survive visual editing unchanged.
 */
export function splitHtmlDocument(html: string): {
  shell: HtmlDocumentShell;
  bodyInner: string;
} {
  const raw = html || "";
  const bodyOpenMatch = /<body\b[^>]*>/i.exec(raw);
  const hasLayoutTable = /<table\b[^>]*\b(?:width\s*=\s*["']?(?:[4-9]\d{2}|1\d{3})|style\s*=\s*["'][^"']*(?:width|max-width|min-width)\s*:\s*(?:[4-9]\d{2}|1\d{3})px)/i.test(raw);

  if (!bodyOpenMatch) {
    return {
      shell: {
        isFullDoc: false,
        isEmailLayout: hasLayoutTable,
        doctype: "",
        htmlOpen: "",
        headHtml: "",
        betweenHeadAndBody: "",
        bodyOpen: "",
        afterBody: "",
        htmlClose: "",
        bodyBackgroundColor: "#ffffff",
        bodyClassName: "",
        fontImports: extractFontImports(raw),
        detectedWidth: detectTemplateWidth(raw),
      },
      bodyInner: raw,
    };
  }

  const bodyOpen = bodyOpenMatch[0];
  const bodyStart = bodyOpenMatch.index;
  const bodyInnerStart = bodyStart + bodyOpen.length;

  const bodyCloseIdx = raw.toLowerCase().lastIndexOf("</body>");
  const bodyInner =
    bodyCloseIdx > bodyInnerStart ? raw.slice(bodyInnerStart, bodyCloseIdx) : raw.slice(bodyInnerStart);
  const trailing = bodyCloseIdx > bodyInnerStart ? raw.slice(bodyCloseIdx + "</body>".length) : "";

  const htmlCloseMatch = /<\/html\s*>/i.exec(trailing);
  const afterBody = htmlCloseMatch ? trailing.slice(0, htmlCloseMatch.index) : trailing;
  const htmlClose = htmlCloseMatch ? trailing.slice(htmlCloseMatch.index) : "";

  const beforeBody = raw.slice(0, bodyStart);
  const doctypeMatch = /^\s*(<!doctype[^>]*>\s*)/i.exec(beforeBody);
  const doctype = doctypeMatch ? doctypeMatch[1] : "";
  const afterDoctype = beforeBody.slice(doctype.length);

  const htmlOpenMatch = /^\s*(<html\b[^>]*>\s*)/i.exec(afterDoctype);
  const htmlOpen = htmlOpenMatch ? htmlOpenMatch[1] : "";
  const afterHtmlOpen = afterDoctype.slice(htmlOpen.length);

  const headMatch = /<head\b[^>]*>[\s\S]*?<\/head\s*>/i.exec(afterHtmlOpen);
  const headHtml = headMatch ? headMatch[0] : "";
  const betweenHeadAndBody = headMatch
    ? afterHtmlOpen.slice(0, headMatch.index) + afterHtmlOpen.slice(headMatch.index + headMatch[0].length)
    : afterHtmlOpen;

  return {
    shell: {
      isFullDoc: true,
      isEmailLayout: true,
      doctype,
      htmlOpen,
      headHtml,
      betweenHeadAndBody,
      bodyOpen,
      afterBody,
      htmlClose,
      bodyBackgroundColor: parseBodyBackground(bodyOpen),
      bodyClassName: parseBodyClass(bodyOpen),
      fontImports: extractFontImports(headHtml),
      detectedWidth: detectTemplateWidth(raw),
    },
    bodyInner,
  };
}

/**
 * Reassembles a full HTML document from its preserved shell and updated body inner HTML.
 */
export function joinHtmlDocument(shell: HtmlDocumentShell, bodyInner: string): string {
  if (!shell.isFullDoc) return bodyInner;
  return `${shell.doctype}${shell.htmlOpen}${shell.headHtml}${shell.betweenHeadAndBody}${shell.bodyOpen}${bodyInner}</body>${shell.afterBody}${shell.htmlClose}`;
}

/**
 * Normalizes user-entered URLs so "www.site.com" becomes "https://www.site.com"
 * while preserving mailto:, tel:, #, /, and merge tags like {{unsubscribe_url}}.
 */
export function normalizeLinkUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^([a-z][a-z0-9+.-]*:|#|\/|\{\{)/i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Returns UTF-8 byte length of an HTML string (matches Gmail's 102 KB clipping check).
 */
export function utf8ByteLength(str: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(str).length;
  }
  return Buffer.byteLength(str, "utf8");
}

export function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

// ─── Email-Safe & Google Font Helpers ──────────────────────────────────────────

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

const LEGACY_FONT_SIZES: Record<string, string> = {
  "1": "10px",
  "2": "13px",
  "3": "16px",
  "4": "18px",
  "5": "24px",
  "6": "32px",
  "7": "48px",
};

export function getFontSpec(name: string): EmailFontSpec | undefined {
  return FONT_BY_LOWER.get(name.replace(/['"]/g, "").trim().toLowerCase());
}

export function getFontStack(rawFace: string): string {
  const cleaned = rawFace.replace(/['"]/g, "").trim();
  if (!cleaned) return "Arial, Helvetica, sans-serif";
  if (cleaned.includes(",")) return rawFace.trim();
  const known = FONT_BY_LOWER.get(cleaned.toLowerCase());
  if (known) return known.stack;
  const quoted = /\s/.test(cleaned) ? `'${cleaned}'` : cleaned;
  return `${quoted}, Arial, Helvetica, sans-serif`;
}

function parseTagAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i");
  const m = re.exec(attrs);
  if (!m) return null;
  return (m[1] ?? m[2] ?? m[3] ?? "").trim();
}

/**
 * Converts HTML4 <font face="..." size="..." color="..."> tags into email-safe inline CSS <span> tags.
 */
export function convertLegacyFontTags(html: string): string {
  if (!html || !/<font\b/i.test(html)) return html || "";
  let current = html;
  const leafRe = /<font\b([^>]*)>((?:(?!<font\b)[\s\S])*?)<\/font\s*>/gi;
  for (let pass = 0; pass < 12; pass++) {
    let changed = false;
    current = current.replace(leafRe, (_match, attrs: string, inner: string) => {
      changed = true;
      const styles: string[] = [];
      const existingStyle = parseTagAttr(attrs, "style");
      const face = parseTagAttr(attrs, "face");
      const size = parseTagAttr(attrs, "size");
      const color = parseTagAttr(attrs, "color");
      if (face) styles.push(`font-family: ${getFontStack(face)}`);
      if (size && LEGACY_FONT_SIZES[size]) styles.push(`font-size: ${LEGACY_FONT_SIZES[size]}`);
      if (color) styles.push(`color: ${color}`);
      if (existingStyle) styles.push(existingStyle.replace(/;+\s*$/, ""));
      if (styles.length === 0) return inner;
      return `<span style="${styles.join("; ")};">${inner}</span>`;
    });
    if (!changed) break;
  }
  return current;
}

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

function splitLeadingHeadNodes(html: string): { leadingHead: string; bodyContent: string } {
  let cursor = 0;
  const len = html.length;
  for (;;) {
    while (cursor < len && /\s/.test(html[cursor])) cursor++;
    const rest = html.slice(cursor);
    if (!rest) break;
    if (rest.startsWith("<!--")) {
      const endIf = /^<!--\[if[\s\S]*?<!\[endif\]-->/i.exec(rest);
      if (endIf) { cursor += endIf[0].length; continue; }
      const endComment = rest.indexOf("-->");
      if (endComment >= 0) { cursor += endComment + 3; continue; }
      break;
    }
    const metaOrLink = /^<(meta|link)\b[^>]*>/i.exec(rest);
    if (metaOrLink) { cursor += metaOrLink[0].length; continue; }
    const paired = /^<(title|style)\b[^>]*>[\s\S]*?<\/\1\s*>/i.exec(rest);
    if (paired) { cursor += paired[0].length; continue; }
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

export function ensureWebFontsInHtml(html: string): string {
  if (!html) return "";
  const converted = convertLegacyFontTags(html);
  const usedFonts = detectUsedGoogleFonts(converted);
  if (usedFonts.length === 0) return converted;

  const headCloseMatch = /<\/head\s*>/i.exec(converted);
  const additions: string[] = [];

  for (const font of usedFonts) {
    const fontUrl = findExistingGoogleFontUrl(converted, font.name) || font.googleCssUrl!;
    const familyToken = `family=${encodeURIComponent(font.name).replace(/%20/g, "+")}`;
    const hasLink = new RegExp(`<link[^>]+fonts\\.googleapis\\.com[^>]+${familyToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(converted);
    const hasImport = new RegExp(`@import[^>]+fonts\\.googleapis\\.com[^>]+${familyToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(converted);
    if (!hasLink && !hasImport) {
      additions.push(
        `<!--[if !mso]><!--><link rel="stylesheet" href="${fontUrl}"><style>@import url("${fontUrl}");</style><!--<![endif]-->`
      );
    } else if (!hasLink) {
      additions.push(`<!--[if !mso]><!--><link rel="stylesheet" href="${fontUrl}"><!--<![endif]-->`);
    } else if (!hasImport) {
      additions.push(`<!--[if !mso]><!--><style>@import url("${fontUrl}");</style><!--<![endif]-->`);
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
