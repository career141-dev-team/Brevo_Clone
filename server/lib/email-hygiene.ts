import dns from "node:dns/promises";
import { isValidEmail, tidyEmail } from "./candidates.js";

/**
 * Free, zero-dependency email hygiene gate: catches obvious consumer domain typos, system/no-reply addresses,
 * and dead recipient domains (no DNS MX / A record or RFC 7505 Null MX) before SES ever attempts delivery.
 */

const KNOWN_TYPO_DOMAINS = new Set([
  "gamil.com",
  "gmial.com",
  "gmal.com",
  "gmai.com",
  "gnail.com",
  "gmail.con",
  "gmail.co",
  "gmail.cm",
  "gmail.om",
  "gmail.cim",
  "gmail.cpm",
  "gmaill.com",
  "gimail.com",
  "yaho.com",
  "yahoo.con",
  "yahoo.cm",
  "yhoo.com",
  "yahho.com",
  "hotmal.com",
  "hotmial.com",
  "hotmail.con",
  "hotmail.cm",
  "hotamil.com",
  "outlok.com",
  "outllok.com",
  "outlook.con",
  "iclod.com",
  "icoud.com",
  "icloud.con",
  "live.con",
  "ymail.con",
  "rediffmail.con",
]);

const SYSTEM_ROLE_PREFIXES = new Set([
  "noreply",
  "no-reply",
  "no_reply",
  "donotreply",
  "do-not-reply",
  "do_not_reply",
  "mailer-daemon",
  "postmaster",
  "abuse",
  "bounce",
  "bounces",
]);

export type HygieneReason = "invalid_syntax" | "typo_domain" | "system_role" | "dead_domain_no_mx";

/** Synchronous local-part & domain hygiene check (no network). Returns null when clean. */
export function checkEmailHygieneSync(rawEmail: string): HygieneReason | null {
  const email = tidyEmail(rawEmail);
  if (!isValidEmail(email)) return "invalid_syntax";
  const at = email.lastIndexOf("@");
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (SYSTEM_ROLE_PREFIXES.has(local)) return "system_role";
  if (KNOWN_TYPO_DOMAINS.has(domain)) return "typo_domain";
  return null;
}

export type MxResolver = (domain: string) => Promise<{ ok: boolean; cacheable: boolean }>;

const MX_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const MX_TIMEOUT_MS = 5_000;
const mxCache = new Map<string, { ok: boolean; expiresAt: number }>();

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("DNS timeout"), { code: "ETIMEOUT" })), ms);
    timer.unref?.();
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}

const DEFINITIVE_DEAD_CODES = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

/** Default DNS MX verifier with RFC 7505 Null MX and RFC 5321 A-record fallback. Transient errors fail open. */
export async function defaultMxResolver(domain: string): Promise<{ ok: boolean; cacheable: boolean }> {
  try {
    const records = await withTimeout(dns.resolveMx(domain), MX_TIMEOUT_MS);
    if (records.length > 0) {
      // RFC 7505 Null MX ("0 .") explicitly declares that the domain accepts no mail.
      const hasRealExchange = records.some((r) => Boolean(r.exchange && r.exchange !== "."));
      return { ok: hasRealExchange, cacheable: true };
    }
  } catch (err: any) {
    const code = String(err?.code ?? "");
    if (code === "ENOTFOUND" || code === "NXDOMAIN") {
      return { ok: false, cacheable: true };
    }
    if (code !== "ENODATA") {
      // Transient timeout / SERVFAIL / EAI_AGAIN: never drop a potentially real address on a DNS blip.
      return { ok: true, cacheable: false };
    }
  }

  // RFC 5321 fallback: domains without MX records can still receive mail if an A record exists.
  try {
    const addrs = await withTimeout(dns.resolve4(domain), MX_TIMEOUT_MS);
    return { ok: addrs.length > 0, cacheable: true };
  } catch (err: any) {
    const code = String(err?.code ?? "");
    if (DEFINITIVE_DEAD_CODES.has(code)) {
      return { ok: false, cacheable: true };
    }
    return { ok: true, cacheable: false };
  }
}

let activeMxResolver: MxResolver = defaultMxResolver;

/** Test hook to inject a deterministic MX resolver without live network calls. */
export function setMxResolverForTests(resolver: MxResolver | null) {
  activeMxResolver = resolver ?? defaultMxResolver;
  mxCache.clear();
}

export function clearMxCache() {
  mxCache.clear();
}

/** Checks unique domains in parallel with bounded concurrency and 24h in-memory caching. */
export async function checkDomainsMx(
  domains: Iterable<string>,
  opts?: { concurrency?: number; resolver?: MxResolver },
): Promise<Map<string, boolean>> {
  const resolver = opts?.resolver ?? activeMxResolver;
  const concurrency = Math.max(1, opts?.concurrency ?? 25);
  const now = Date.now();
  const result = new Map<string, boolean>();
  const seen = new Set<string>();
  const toQuery: string[] = [];

  for (const raw of domains) {
    const d = raw.trim().toLowerCase();
    if (!d || seen.has(d)) continue;
    seen.add(d);
    const cached = mxCache.get(d);
    if (cached && cached.expiresAt > now) {
      result.set(d, cached.ok);
    } else {
      toQuery.push(d);
    }
  }

  let idx = 0;
  const worker = async () => {
    while (idx < toQuery.length) {
      const domain = toQuery[idx++];
      const res = await resolver(domain);
      result.set(domain, res.ok);
      if (res.cacheable) {
        if (mxCache.size > 50_000) mxCache.clear();
        mxCache.set(domain, { ok: res.ok, expiresAt: Date.now() + MX_CACHE_TTL_MS });
      }
    }
  };

  if (toQuery.length > 0) {
    await Promise.all(Array.from({ length: Math.min(concurrency, toQuery.length) }, () => worker()));
  }
  return result;
}

/**
 * Filters a recipient list using sync hygiene checks + cached DNS MX verification.
 * Skipped items include the exact reason so they can be recorded without ever reaching SES.
 */
export async function filterRecipientsByHygiene<T extends { email: string }>(
  recipients: T[],
  opts?: { skipMxCheck?: boolean; concurrency?: number; resolver?: MxResolver },
): Promise<{ clean: T[]; skipped: { recipient: T; reason: HygieneReason }[] }> {
  const syncPassed: { recipient: T; domain: string }[] = [];
  const skipped: { recipient: T; reason: HygieneReason }[] = [];

  for (const recipient of recipients) {
    const syncReason = checkEmailHygieneSync(recipient.email);
    if (syncReason) {
      skipped.push({ recipient, reason: syncReason });
      continue;
    }
    const email = tidyEmail(recipient.email);
    const domain = email.slice(email.lastIndexOf("@") + 1);
    syncPassed.push({ recipient, domain });
  }

  const skipMx = opts?.skipMxCheck ?? process.env.DISABLE_MX_CHECK === "1";
  if (skipMx || syncPassed.length === 0) {
    return { clean: syncPassed.map((x) => x.recipient), skipped };
  }

  const uniqueDomains = new Set(syncPassed.map((x) => x.domain));
  const mxMap = await checkDomainsMx(uniqueDomains, { concurrency: opts?.concurrency, resolver: opts?.resolver });

  const clean: T[] = [];
  for (const item of syncPassed) {
    if (mxMap.get(item.domain) === false) {
      skipped.push({ recipient: item.recipient, reason: "dead_domain_no_mx" });
    } else {
      clean.push(item.recipient);
    }
  }
  return { clean, skipped };
}
