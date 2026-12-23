"use strict";

const SECRET_PATTERNS = Object.freeze([
  { id: "aws-access-key", name: "AWS access key ID", severity: "error", regex: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { id: "github-token", name: "GitHub token", severity: "error", regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g },
  { id: "sk-api-key", name: "sk- API key", severity: "error", regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { id: "stripe-live-key", name: "Stripe live key", severity: "error", regex: /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}\b/g },
  { id: "slack-token", name: "Slack token", severity: "error", regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { id: "google-api-key", name: "Google API key", severity: "error", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: "private-key-block", name: "Private key block", severity: "error", regex: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY-----/g },
  { id: "jwt", name: "JWT", severity: "warning", regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g },
  { id: "npm-token", name: "npm token", severity: "error", regex: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { id: "sendgrid-key", name: "SendGrid key", severity: "error", regex: /\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b/g },
  { id: "gitlab-token", name: "GitLab token", severity: "error", regex: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
]);

const PLACEHOLDER_EXACT = new Set([
  "password", "passwd", "pass", "secret", "token", "key", "apikey", "api_key",
  "test", "testing", "dev", "development", "local", "localhost", "root", "admin",
  "user", "username", "123456", "12345678", "1234567890", "abc123", "qwerty",
  "none", "null", "undefined", "true", "false", "yes", "no",
]);

const PLACEHOLDER_WORDS = [
  "changeme", "change_me", "change-me", "replace_me", "replace-me", "replace_this",
  "placeholder", "your_", "your-", "yourkey", "yourapi", "example", "dummy",
  "fake", "redacted", "todo", "fixme", "insert_", "xxxx", "not_a_real",
  "notreal", "sample", "<your",
];

const SENSITIVE_KEY_RE = /(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|CREDENTIALS?|SIGNING_?KEY|ENCRYPTION_?KEY|(?:^|[_-])AUTH(?:$|[_-]))/i;

function isPlaceholder(value) {
  if (value == null) return true;
  const v = String(value).trim();
  if (v === "") return true;
  const lower = v.toLowerCase();
  if (/^\$\{[^}]+\}$/.test(v) || /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(v)) return true;
  if (/^<[^<>]+>$/.test(v) || /^\{\{[^{}]+\}\}$/.test(v)) return true;
  if (/^\[[A-Za-z _-]+\]$/.test(v)) return true;
  if (/^\*+$/.test(v) || /^\.{3,}$/.test(v) || /^x{3,}$/i.test(v)) return true;
  if (/^(true|false|null|none|undefined)$/i.test(v)) return true;
  if (PLACEHOLDER_EXACT.has(lower)) return true;
  if (PLACEHOLDER_WORDS.some((w) => lower.includes(w))) return true;
  if (/^(.)\1{5,}$/.test(v)) return true;
  return false;
}

function shannonEntropy(value) {
  const s = String(value);
  if (s === "") return 0;
  const counts = new Map();
  for (const ch of s) counts.set(ch, (counts.get(ch) || 0) + 1);
  let h = 0;
  for (const count of counts.values()) {
    const p = count / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function looksLikeGenericSecret(key, value) {
  if (!SENSITIVE_KEY_RE.test(String(key))) return false;
  const v = String(value).trim();
  if (isPlaceholder(v)) return false;
  if (v.length < 16) return false;
  if (/\s/.test(v)) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(v) && !/:\/\/[^/@\s]+:[^/@\s]+@/.test(v)) return false;
  if (/^[0-9a-f]{24,}$/i.test(v)) return true;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(v)).length;
  const entropy = shannonEntropy(v);
  if (/^[A-Za-z0-9+/=_-]{24,}$/.test(v) && entropy >= 4.0) return true;
  return classes >= 3 && entropy >= 3.5;
}

function urlCredentials(value) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/([^/@\s]*):([^/@\s]+)@/i.exec(String(value));
  if (!m) return null;
  return { user: m[1], password: m[2] };
}

function hasUrlCredentials(value) {
  return urlCredentials(value) !== null;
}

function isKeyIgnored(key, ignoreKeys) {
  if (!Array.isArray(ignoreKeys)) return false;
  const name = String(key);
  for (const raw of ignoreKeys) {
    if (typeof raw !== "string") continue;
    const pattern = raw.trim();
    if (!pattern) continue;
    if (pattern.includes("*")) {
      const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
      if (new RegExp(`^${escaped}$`, "i").test(name)) return true;
    } else if (pattern.toLowerCase() === name.toLowerCase()) {
      return true;
    }
  }
  return false;
}

const MAX_CUSTOM_PATTERNS = 50;
const MAX_PATTERN_LENGTH = 300;

function validateCustomPatterns(input) {
  const patterns = [];
  const warnings = [];
  if (input == null) return { patterns, warnings };
  if (!Array.isArray(input)) {
    warnings.push("envGuard.pro.customPatterns must be an array of {name, pattern, severity} objects; Pro custom rules are disabled.");
    return { patterns, warnings };
  }
  if (input.length > MAX_CUSTOM_PATTERNS) warnings.push(`Only the first ${MAX_CUSTOM_PATTERNS} custom patterns are used.`);
  input.slice(0, MAX_CUSTOM_PATTERNS).forEach((item, index) => {
    const pos = index + 1;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      warnings.push(`Custom pattern #${pos} is not an object and was skipped.`);
      return;
    }
    if (typeof item.pattern !== "string" || item.pattern.trim() === "") {
      warnings.push(`Custom pattern #${pos} is missing a pattern string and was skipped.`);
      return;
    }
    const source = item.pattern.trim();
    if (source.length > MAX_PATTERN_LENGTH) {
      warnings.push(`Custom pattern #${pos} is longer than ${MAX_PATTERN_LENGTH} characters and was skipped.`);
      return;
    }
    let regex;
    try {
      regex = new RegExp(source);
    } catch {
      warnings.push(`Custom pattern #${pos} has an invalid regular expression and was skipped.`);
      return;
    }
    if (regex.test("")) {
      warnings.push(`Custom pattern #${pos} matches empty text and was skipped.`);
      return;
    }
    const name = typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 60) : `custom-${pos}`;
    const severity = ["error", "warning", "info"].includes(item.severity) ? item.severity : "warning";
    patterns.push({ id: `custom-${pos}`, name, source, severity });
  });
  return { patterns, warnings };
}

function scanEntries(entries, options = {}) {
  const customPatterns = Array.isArray(options.customPatterns) ? options.customPatterns : [];
  const ignoreKeys = Array.isArray(options.ignoreKeys) ? options.ignoreKeys : [];
  const issues = [];
  for (const entry of entries) {
    if (isKeyIgnored(entry.key, ignoreKeys)) continue;
    const value = String(entry.value ?? "");
    if (value === "") continue;
    if (!isPlaceholder(value)) {
      const matched = new Set();
      for (const pattern of SECRET_PATTERNS) {
        if (matched.has(pattern.id)) continue;
        const re = new RegExp(pattern.regex.source, pattern.regex.flags);
        if (re.test(value)) {
          matched.add(pattern.id);
          issues.push({
            line: entry.line,
            code: `secret-${pattern.id}`,
            severity: pattern.severity,
            key: entry.key,
            message: `${pattern.name} detected in ${entry.key}. Remove it and rotate the credential if it was real.`,
          });
        }
      }
      if (matched.size === 0) {
        if (looksLikeGenericSecret(entry.key, value)) {
          issues.push({
            line: entry.line,
            code: "secret-high-entropy",
            severity: "warning",
            key: entry.key,
            message: `Possible hardcoded secret in ${entry.key}: the value looks high-entropy for a sensitive variable name.`,
          });
        } else {
          const creds = urlCredentials(value);
          if (creds && !isPlaceholder(creds.password)) {
            issues.push({
              line: entry.line,
              code: "secret-url-credentials",
              severity: "warning",
              key: entry.key,
              message: `URL in ${entry.key} contains embedded credentials.`,
            });
          }
        }
      }
    }
    for (const cp of customPatterns) {
      const source = cp && (cp.source ?? (cp.regex && cp.regex.source));
      if (typeof source !== "string" || source === "") continue;
      let re;
      try {
        re = new RegExp(source);
      } catch {
        continue;
      }
      if (re.test(value)) {
        issues.push({
          line: entry.line,
          code: "custom-rule",
          severity: ["error", "warning", "info"].includes(cp.severity) ? cp.severity : "warning",
          key: entry.key,
          message: `Custom rule "${cp.name || "custom"}" matched ${entry.key}.`,
        });
      }
    }
  }
  return issues;
}

module.exports = {
  SECRET_PATTERNS,
  isPlaceholder,
  shannonEntropy,
  looksLikeGenericSecret,
  urlCredentials,
  hasUrlCredentials,
  isKeyIgnored,
  validateCustomPatterns,
  scanEntries,
  SENSITIVE_KEY_RE,
};
