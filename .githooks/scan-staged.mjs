import { execFileSync } from "node:child_process";

const PATTERNS = [
  { name: "MongoDB URI with credentials", regex: /mongodb(?:\+srv)?:\/\/[^\s:/@"']+:[^\s/@"']+@[^\s"'`/]+/i },
  { name: "Redis URI with credentials", regex: /rediss?:\/\/[^\s:/@"']*:[^\s/@"']+@[^\s"'`/]+/i },
  { name: "Groq API key", regex: /\bgsk_[A-Za-z0-9_-]{20,}\b/ },
  { name: "OpenAI API key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/ },
  { name: "Google/Gemini API key", regex: /\bAIza[0-9A-Za-z_-]{30,}\b/ },
  { name: "GitHub token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{25,}\b|\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { name: "Render API key", regex: /\brnd_[A-Za-z0-9]{20,}\b/ },
  { name: "AWS access key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "Private key block", regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: "JWT token", regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: "Render deploy hook", regex: /https:\/\/api\.render\.com\/deploy\/[^\s"'`]+/ }
];

const FORBIDDEN_FILES = [
  /(^|\/)\.env($|\.(?!example$))/i,
  /\.(pem|key|p12|pfx|crt|dump|bak|sqlite|db)$/i,
  /(^|\/)(credentials|service-account).*\.json$/i
];

const PLACEHOLDERS = ["<", ">", "user:pass", "username:password", "example", "placeholder", "replace_with"];

function isPlaceholder(match) {
  const low = match.toLowerCase();
  return PLACEHOLDERS.some((p) => low.includes(p)) || match.includes("://test:test@");
}

let stagedFiles = [];
try {
  const out = execFileSync("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"], {
    encoding: "utf8"
  });
  stagedFiles = out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
} catch {
  process.exit(0);
}

const violations = [];

for (const file of stagedFiles) {
  if (FORBIDDEN_FILES.some((re) => re.test(file))) {
    violations.push(`Blocked sensitive file path: ${file}`);
    continue;
  }
  if (/\.(png|jpg|jpeg|svg|gif|ico|pdf|woff|woff2|lock)$/i.test(file) || file.endsWith("package-lock.json")) {
    continue;
  }
  let content = "";
  try {
    content = execFileSync("git", ["show", `:${file}`], {
      encoding: "utf8",
      maxBuffer: 5 * 1024 * 1024
    });
  } catch {
    continue;
  }
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.length > 2000) continue;
    for (const { name, regex } of PATTERNS) {
      const m = regex.exec(line);
      if (m && !isPlaceholder(m[0])) {
        violations.push(`${file}:${i + 1} -> Detected potential ${name} (value redacted)`);
      }
    }
  }
}

if (violations.length > 0) {
  console.error("\n[pre-commit] COMMIT BLOCKED — potential secret exposure detected:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  console.error("\nRemove secrets, rotate any exposed credentials, and re-stage safe files.\n");
  process.exit(1);
}

process.exit(0);
