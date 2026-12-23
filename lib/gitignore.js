"use strict";

const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/;

function escapeRegex(ch) {
  return REGEX_SPECIAL.test(ch) ? `\\${ch}` : ch;
}

function globToRegexSource(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        while (glob[i + 1] === "*") i += 1;
        if (glob[i + 1] === "/") {
          i += 1;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else if (ch === "[") {
      const close = glob.indexOf("]", i + 1);
      if (close === -1) {
        out += "\\[";
      } else {
        let cls = glob.slice(i + 1, close);
        if (cls.startsWith("!") || cls.startsWith("^")) cls = `^${cls.slice(1)}`;
        out += `[${cls.replace(/\\/g, "\\\\")}]`;
        i = close;
      }
    } else if (ch === "\\") {
      if (i + 1 < glob.length) {
        i += 1;
        out += escapeRegex(glob[i]);
      } else {
        out += "\\\\";
      }
    } else {
      out += escapeRegex(ch);
    }
  }
  return out;
}

function compileRule(rawLine) {
  const raw = String(rawLine ?? "").replace(/\r$/, "");
  let pattern = raw.trim();
  if (pattern === "" || pattern.startsWith("#")) return null;
  let negated = false;
  if (pattern.startsWith("!")) {
    negated = true;
    pattern = pattern.slice(1);
  }
  let dirOnly = false;
  if (pattern.endsWith("/")) {
    dirOnly = true;
    pattern = pattern.slice(0, -1);
  }
  if (pattern === "") return null;
  let anchored = pattern.startsWith("/");
  if (anchored) pattern = pattern.slice(1);
  if (pattern === "") return null;
  if (pattern.includes("/")) anchored = true;
  let regex;
  try {
    regex = new RegExp(`^${globToRegexSource(pattern)}$`);
  } catch {
    return null;
  }
  return { raw, negated, dirOnly, anchored, regex };
}

function parseGitignore(content) {
  const rules = [];
  for (const line of String(content ?? "").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const rule = compileRule(line);
    if (rule) rules.push(rule);
  }
  return rules;
}

function ruleMatchesPath(rule, relPath, isDir) {
  const segments = relPath.split("/");
  for (let k = 1; k <= segments.length; k += 1) {
    const candidateIsDir = k < segments.length || isDir;
    if (rule.dirOnly && !candidateIsDir) continue;
    const candidatePath = segments.slice(0, k).join("/");
    if (rule.anchored) {
      if (rule.regex.test(candidatePath)) return true;
    } else if (rule.regex.test(segments[k - 1])) {
      return true;
    }
  }
  return false;
}

function normalizeBase(baseDir) {
  return String(baseDir ?? "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
}

function orderRulesets(rulesets) {
  return (Array.isArray(rulesets) ? rulesets.slice() : []).sort((a, b) => normalizeBase(a.baseDir).length - normalizeBase(b.baseDir).length);
}

function isPathIgnored(relPath, rulesets) {
  let ignored = false;
  const rel = String(relPath).replace(/\\/g, "/");
  for (const rs of orderRulesets(rulesets)) {
    const base = normalizeBase(rs.baseDir);
    let local = rel;
    if (base !== "") {
      if (!rel.startsWith(`${base}/`)) continue;
      local = rel.slice(base.length + 1);
    }
    for (const rule of rs.rules || []) {
      if (ruleMatchesPath(rule, local, false)) ignored = !rule.negated;
    }
  }
  return ignored;
}

module.exports = { parseGitignore, isPathIgnored, orderRulesets, globToRegexSource };
