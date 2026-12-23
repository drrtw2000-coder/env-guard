"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseEnv } = require("./env");
const { scanEntries, validateCustomPatterns } = require("./rules");
const { parseGitignore, isPathIgnored } = require("./gitignore");

const DEFAULT_EXCLUDED_DIRS = Object.freeze([
  "node_modules", ".git", "dist", "build", "coverage", "out", "vendor",
  ".venv", "venv", "__pycache__", ".next", ".nuxt", ".cache",
]);
const MAX_FILES = 20000;
const MAX_DEPTH = 20;
const TEMPLATE_RE = /^\.env(?:\.[A-Za-z0-9_-]+)*\.(?:example|sample|template|dist|defaults?)$/i;
const TEMPLATE_PREFERENCE = [".env.example", ".env.sample", ".env.template", ".env.dist", ".env.defaults"];

function baseName(p) {
  return String(p).split(/[\\/]/).pop();
}

function isEnvFileName(name) {
  const base = baseName(name);
  return base === ".env" || base.startsWith(".env.");
}

function isTemplateFileName(name) {
  return TEMPLATE_RE.test(baseName(name));
}

function normalizeExclude(excludeDirs) {
  const source = Array.isArray(excludeDirs) ? excludeDirs : DEFAULT_EXCLUDED_DIRS;
  const set = new Set();
  for (const item of source) {
    if (typeof item === "string" && item.trim() !== "") set.add(item.trim().toLowerCase());
  }
  set.add(".git");
  return set;
}

function walkWorkspace(root, options = {}) {
  const exclude = normalizeExclude(options.excludeDirs);
  const maxFiles = Number.isInteger(options.maxFiles) && options.maxFiles > 0 ? options.maxFiles : MAX_FILES;
  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth > 0 ? options.maxDepth : MAX_DEPTH;
  const envFiles = [];
  const gitignoreFiles = [];
  let visited = 0;
  let truncated = false;

  function walk(dirAbs, relDir, depth) {
    if (truncated) return;
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const dirent of entries) {
      if (truncated) return;
      if (dirent.isSymbolicLink()) continue;
      const name = dirent.name;
      const rel = relDir ? `${relDir}/${name}` : name;
      if (dirent.isDirectory()) {
        if (exclude.has(name.toLowerCase())) continue;
        if (depth >= maxDepth) {
          truncated = true;
          return;
        }
        walk(path.join(dirAbs, name), rel, depth + 1);
      } else if (dirent.isFile()) {
        visited += 1;
        if (visited > maxFiles) {
          truncated = true;
          return;
        }
        if (isEnvFileName(name)) envFiles.push(rel);
        else if (name === ".gitignore") gitignoreFiles.push(rel);
      }
    }
  }

  walk(root, "", 1);
  envFiles.sort();
  gitignoreFiles.sort();
  return { envFiles, gitignoreFiles, visited, truncated };
}

function readText(absRoot, rel) {
  return fs.readFileSync(path.join(absRoot, ...rel.split("/")), "utf8");
}

function templateRank(rel) {
  const rank = TEMPLATE_PREFERENCE.indexOf(path.posix.basename(rel));
  return rank === -1 ? TEMPLATE_PREFERENCE.length : rank;
}

function scanWorkspace(root, options = {}) {
  const absRoot = path.resolve(String(root));
  const walk = walkWorkspace(absRoot, options);
  const rulesets = [];
  for (const rel of walk.gitignoreFiles) {
    let content = "";
    try {
      content = readText(absRoot, rel);
    } catch {
      // Unreadable .gitignore is ignored; the scan continues.
    }
    const dir = path.posix.dirname(rel);
    rulesets.push({ baseDir: dir === "." ? "" : dir, rules: parseGitignore(content) });
  }
  const compiled = validateCustomPatterns(options.customPatterns ?? []);
  const ignoreKeys = Array.isArray(options.ignoreKeys) ? options.ignoreKeys : [];

  const templateByDir = new Map();
  for (const rel of walk.envFiles) {
    if (!isTemplateFileName(rel)) continue;
    const dir = path.posix.dirname(rel) === "." ? "" : path.posix.dirname(rel);
    const current = templateByDir.get(dir);
    if (!current || templateRank(rel) < templateRank(current)) templateByDir.set(dir, rel);
  }

  const files = [];
  const issues = [];
  for (const rel of walk.envFiles) {
    const base = path.posix.basename(rel);
    const template = isTemplateFileName(base);
    const ignored = isPathIgnored(rel, rulesets);
    let content;
    try {
      content = readText(absRoot, rel);
    } catch {
      const issue = { file: rel, line: 1, code: "read-error", severity: "warning", message: `Could not read ${rel}.` };
      files.push({ file: rel, template, ignored, entryCount: 0, issues: [issue] });
      issues.push(issue);
      continue;
    }
    const parsed = parseEnv(content);
    const fileIssues = parsed.issues.map((issue) => ({ ...issue, file: rel }));

    const seen = new Map();
    for (const entry of parsed.entries) {
      if (seen.has(entry.key)) {
        fileIssues.push({
          file: rel,
          line: entry.line,
          code: "duplicate-key",
          severity: "warning",
          key: entry.key,
          message: `Duplicate variable ${entry.key}; it already appears on line ${seen.get(entry.key)}.`,
        });
      } else {
        seen.set(entry.key, entry.line);
      }
    }

    if (!template) {
      if (!ignored) {
        fileIssues.push({
          file: rel,
          line: 1,
          code: "env-not-ignored",
          severity: "error",
          message: `${base} is not matched by .gitignore and could be committed. Add ${base} (or .env*) to .gitignore.`,
        });
      }
      const secretIssues = scanEntries(parsed.entries, { customPatterns: compiled.patterns, ignoreKeys });
      for (const issue of secretIssues) fileIssues.push({ ...issue, file: rel });
      for (const entry of parsed.entries) {
        if (entry.value === "") {
          fileIssues.push({
            file: rel,
            line: entry.line,
            code: "empty-value",
            severity: "info",
            key: entry.key,
            message: `${entry.key} has an empty value.`,
          });
        }
      }
      if (base === ".env") {
        const dir = path.posix.dirname(rel) === "." ? "" : path.posix.dirname(rel);
        const tplRel = templateByDir.get(dir);
        if (tplRel && tplRel !== rel) {
          let tplContent = "";
          try {
            tplContent = readText(absRoot, tplRel);
          } catch {
            // Unreadable template disables drift checks for this directory.
          }
          if (tplContent !== "") {
            const tplParsed = parseEnv(tplContent);
            const tplKeys = new Set(tplParsed.entries.map((e) => e.key));
            const envKeys = new Set(parsed.entries.map((e) => e.key));
            const tplName = path.posix.basename(tplRel);
            for (const key of tplKeys) {
              if (!envKeys.has(key)) {
                fileIssues.push({
                  file: rel,
                  line: 1,
                  code: "missing-from-template",
                  severity: "warning",
                  key,
                  message: `${tplName} defines ${key}, but .env does not.`,
                });
              }
            }
            for (const entry of parsed.entries) {
              if (!tplKeys.has(entry.key)) {
                fileIssues.push({
                  file: rel,
                  line: entry.line,
                  code: "undocumented-key",
                  severity: "warning",
                  key: entry.key,
                  message: `${entry.key} is used in .env but is not listed in ${tplName}.`,
                });
              }
            }
          }
        }
      }
    }

    fileIssues.sort((a, b) => (a.line || 1) - (b.line || 1));
    files.push({ file: rel, template, ignored, entryCount: parsed.entries.length, issues: fileIssues });
    issues.push(...fileIssues);
  }

  const summary = summarize(files, issues, walk.truncated);
  return { files, issues, summary, configWarnings: compiled.warnings, truncated: walk.truncated };
}

function summarize(files, issues, truncated) {
  const summary = {
    files: files.length,
    templates: files.filter((f) => f.template).length,
    filesWithIssues: files.filter((f) => f.issues.length > 0).length,
    issues: issues.length,
    errors: 0,
    warnings: 0,
    infos: 0,
    truncated: Boolean(truncated),
  };
  for (const issue of issues) {
    if (issue.severity === "error") summary.errors += 1;
    else if (issue.severity === "warning") summary.warnings += 1;
    else summary.infos += 1;
  }
  return summary;
}

function combineReports(parts) {
  const list = Array.isArray(parts) ? parts : [];
  const files = [];
  const issues = [];
  const configWarnings = [];
  const seenWarnings = new Set();
  let truncated = false;
  for (const part of list) {
    const report = part && part.report;
    if (!report) continue;
    const label = typeof part.label === "string" ? part.label.replace(/\/+$/, "") : "";
    const prefix = label ? `${label}/` : "";
    for (const file of report.files || []) {
      const renamed = { ...file, file: `${prefix}${file.file}` };
      renamed.issues = (file.issues || []).map((issue) => ({ ...issue, file: renamed.file }));
      files.push(renamed);
      issues.push(...renamed.issues);
    }
    for (const warning of report.configWarnings || []) {
      if (!seenWarnings.has(warning)) {
        seenWarnings.add(warning);
        configWarnings.push(warning);
      }
    }
    if (report.truncated) truncated = true;
  }
  const summary = summarize(files, issues, truncated);
  return { files, issues, summary, configWarnings, truncated };
}

function formatReportText(report) {
  const s = (report && report.summary) || summarize([], [], false);
  const lines = [];
  lines.push(`Env Guard: ${s.files} .env file(s) scanned (${s.templates} template), ${s.errors} error(s), ${s.warnings} warning(s), ${s.infos} info.`);
  if (s.truncated || (report && report.truncated)) lines.push("Note: workspace walk hit the file/depth limit; results may be incomplete.");
  if (report && Array.isArray(report.configWarnings)) {
    for (const w of report.configWarnings) lines.push(`Config: ${w}`);
  }
  const issues = (report && report.issues) || [];
  if (issues.length === 0) {
    lines.push("No issues found.");
  } else {
    for (const issue of issues) {
      lines.push(`[${String(issue.severity || "info").toUpperCase()}] ${issue.file}:${issue.line || 1} ${issue.code}: ${issue.message}`);
    }
  }
  if (report && report.pro && report.pro.active === false) {
    lines.push("Pro features are inactive (no valid license key). Custom rules and ignore lists are not applied.");
  }
  return lines.join("\n");
}

module.exports = {
  DEFAULT_EXCLUDED_DIRS,
  MAX_FILES,
  isEnvFileName,
  isTemplateFileName,
  walkWorkspace,
  scanWorkspace,
  combineReports,
  formatReportText,
  summarize,
};
