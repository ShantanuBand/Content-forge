import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import xss from "xss";

export function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

/**
 * Recursively strips MongoDB operator keys ($...) and dotted keys from user input
 * to mitigate NoSQL injection without breaking nested payloads.
 */
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function sanitizeNoSql(value) {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeNoSql(item));
  }
  if (value && typeof value === "object" && !(value instanceof Date)) {
    const clean = {};
    for (const [key, val] of Object.entries(value)) {
      if (key.startsWith("$") || key.includes(".") || DANGEROUS_KEYS.has(key)) {
        continue;
      }
      clean[key] = sanitizeNoSql(val);
    }
    return clean;
  }
  return value;
}

export function isSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function escapeHtmlAttribute(input = "") {
  return String(input)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function sanitizeNoSqlMiddleware(req, _res, next) {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeNoSql(req.body);
  }
  if (req.query && typeof req.query === "object") {
    req.query = sanitizeNoSql(req.query);
  }
  if (req.params && typeof req.params === "object") {
    req.params = sanitizeNoSql(req.params);
  }
  next();
}

export function sanitizeHtml(input) {
  if (typeof input !== "string") return "";
  return xss(input, {
    whiteList: {},
    stripIgnoreTag: true,
    stripIgnoreTagBody: ["script", "style"]
  });
}

/**
 * Checks whether an IPv4 or IPv6 address belongs to private, loopback,
 * link-local, or reserved ranges (SSRF protection).
 */
export function isPrivateOrReservedIp(ip) {
  if (!ip) return true;
  const normalized = ip.toLowerCase().replace(/^::ffff:/, "");

  if (net.isIPv4(normalized)) {
    const parts = normalized.split(".").map(Number);
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a >= 224) return true; // multicast / reserved
    return false;
  }

  if (net.isIPv6(normalized)) {
    if (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd")
    ) {
      return true;
    }
    return false;
  }

  return true;
}

/**
 * Validates external URLs for documentation ingestion against SSRF attacks.
 */
export async function validateExternalUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid URL format");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("Only HTTP and HTTPS URLs are allowed");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Credentials inside URLs are not permitted");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Local or internal hostnames are blocked for security");
  }

  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new Error("Private or reserved IP addresses are blocked");
    }
    return { url: parsed.toString(), resolvedIp: hostname };
  }

  let records;
  try {
    records = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Unable to resolve hostname: ${hostname}`);
  }

  if (!records || records.length === 0) {
    throw new Error(`No DNS records found for hostname: ${hostname}`);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error("Resolved IP address is in a private or reserved network range");
    }
  }

  return { url: parsed.toString(), resolvedIp: records[0].address };
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+instructions[^.\n]*/gi,
  /disregard\s+(all\s+)?(previous|prior)\s+instructions[^.\n]*/gi,
  /forget\s+everything\s+(above|before)[^.\n]*/gi,
  /you\s+are\s+now\s+(a|an|in)\s+[^.\n]*/gi,
  /system\s*prompt\s*:[^.\n]*/gi,
  /<\|im_start\|>[^.\n]*|<\|im_end\|>[^.\n]*|<\|system\|>[^.\n]*/gi,
  /###\s*system\s*instruction[^.\n]*/gi,
  /(?:please\s+)?reveal\s+(your\s+)?(api\s+keys?|secrets?|environment\s+variables?|system\s+prompt)[^.\n]*/gi
];

/**
 * Mitigates prompt injection in untrusted document/URL text before indexing or LLM context use.
 */
export function sanitizePromptInjection(text) {
  if (typeof text !== "string") return { cleanText: "", flagged: false, matches: 0 };
  let matches = 0;
  let cleanText = text;
  for (const pattern of INJECTION_PATTERNS) {
    cleanText = cleanText.replace(pattern, () => {
      matches += 1;
      return "[REMOVED_POTENTIAL_INSTRUCTION_INJECTION]";
    });
  }
  return {
    cleanText,
    flagged: matches > 0,
    matches
  };
}
