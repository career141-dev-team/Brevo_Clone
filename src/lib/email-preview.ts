/**
 * HTML for a sandboxed preview iframe, without <script> tags or inline on* handlers.
 * Email clients never run them, and the sandbox (no allow-scripts, on purpose: with allow-same-origin it would be
 * escapable) logged one "Blocked script execution in 'about:srcdoc'" error per script on every preview.
 */
export function safePreviewHtml(html: string): string {
  if (!html) return "";
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script").forEach((s) => s.remove());
  doc.querySelectorAll("*").forEach((el) => {
    for (const attr of [...el.attributes]) {
      if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) el.removeAttribute(attr.name);
    }
  });
  return "<!DOCTYPE html>" + doc.documentElement.outerHTML;
}
