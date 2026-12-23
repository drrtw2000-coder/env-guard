"use strict";

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;

function findInlineComment(text) {
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "#" && (i === 0 || /\s/.test(text[i - 1]))) return i;
  }
  return -1;
}

function parseValue(raw, line, issues) {
  const v = raw.replace(/^[ \t]+/, "");
  if (v[0] === '"' || v[0] === "'") {
    const quote = v[0];
    let out = "";
    let i = 1;
    let closed = false;
    while (i < v.length) {
      const ch = v[i];
      if (quote === '"' && ch === "\\" && i + 1 < v.length) {
        const next = v[i + 1];
        out += next === "n" ? "\n" : next === "r" ? "\r" : next === "t" ? "\t" : next;
        i += 2;
        continue;
      }
      if (ch === quote) {
        closed = true;
        i += 1;
        break;
      }
      out += ch;
      i += 1;
    }
    if (!closed) {
      issues.push({ line, code: "unterminated-quote", severity: "error", message: `Unterminated ${quote} quoted value.` });
      return { value: out, quote };
    }
    const after = v.slice(i).trim();
    if (after !== "" && !after.startsWith("#")) {
      issues.push({ line, code: "trailing-characters", severity: "warning", message: `Unexpected text after the closing ${quote} quote.` });
    }
    return { value: out, quote };
  }
  const commentAt = findInlineComment(v);
  const withoutComment = commentAt === -1 ? v : v.slice(0, commentAt);
  return { value: withoutComment.replace(/[ \t]+$/, ""), quote: null };
}

function startsUnterminatedDouble(raw) {
  const v = String(raw).replace(/^[ \t]+/, "");
  if (!v.startsWith('"')) return false;
  for (let i = 1; i < v.length; i += 1) {
    if (v[i] === "\\") {
      i += 1;
      continue;
    }
    if (v[i] === '"') return false;
  }
  return true;
}

function parseEnv(content) {
  const text = String(content ?? "").replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  const entries = [];
  const issues = [];
  let idx = 0;
  while (idx < lines.length) {
    const line = idx + 1;
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      idx += 1;
      continue;
    }
    let rest = rawLine.trimStart();
    let exported = false;
    if (/^export\s+/.test(rest)) {
      exported = true;
      rest = rest.replace(/^export\s+/, "");
    }
    const eq = rest.indexOf("=");
    if (eq === -1) {
      issues.push({ line, code: "malformed-line", severity: "warning", message: "Line is not a KEY=VALUE assignment or a comment." });
      idx += 1;
      continue;
    }
    const key = rest.slice(0, eq).trim();
    if (key === "") {
      issues.push({ line, code: "invalid-key", severity: "warning", message: "Missing variable name before '='." });
      idx += 1;
      continue;
    }
    if (!KEY_RE.test(key)) {
      const shown = key.length > 40 ? `${key.slice(0, 40)}...` : key;
      issues.push({ line, code: "invalid-key", severity: "warning", message: `Invalid variable name "${shown}".` });
      idx += 1;
      continue;
    }
    let rawValue = rest.slice(eq + 1);
    let joined = 0;
    while (startsUnterminatedDouble(rawValue) && idx + joined + 1 < lines.length) {
      joined += 1;
      rawValue += `\n${lines[idx + joined]}`;
    }
    const parsed = parseValue(rawValue, line, issues);
    entries.push({ key, value: parsed.value, quote: parsed.quote, exported, line });
    idx += joined + 1;
  }
  return { entries, issues, lineCount: lines.length };
}

module.exports = { parseEnv };
