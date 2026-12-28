/**
 * Helpers for editing full HTML email documents inside SimpleEditor without
 * losing <!DOCTYPE>, <html xmlns>, <head>, MSO conditional comments, or <body> attributes.
 */

export interface HtmlDocumentShell {
  isFullDoc: boolean;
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
 * Extracts @import font URLs (e.g. Google Fonts) from <head> style tags.
 */
function extractFontImports(headHtml: string): string[] {
  if (!headHtml) return [];
  const imports: string[] = [];
  const regex = /@import\s+url\((['"]?)(https:\/\/fonts\.googleapis\.com\/[^'")]+)\1\)\s*;?/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(headHtml)) !== null) {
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

  if (!bodyOpenMatch) {
    return {
      shell: {
        isFullDoc: false,
        doctype: "",
        htmlOpen: "",
        headHtml: "",
        betweenHeadAndBody: "",
        bodyOpen: "",
        afterBody: "",
        htmlClose: "",
        bodyBackgroundColor: "#ffffff",
        bodyClassName: "",
        fontImports: [],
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
