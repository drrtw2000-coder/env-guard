"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir, writeTree, cleanup } = require("./helpers");
const {
  scanWorkspace,
  combineReports,
  formatReportText,
  isEnvFileName,
  isTemplateFileName,
} = require("../lib/scanner");

const SECRET = `ghp_${"a1B2c3D4e5".repeat(4)}`;

function withFixture(files, fn) {
  const dir = makeTempDir();
  try {
    writeTree(dir, files);
    return fn(dir);
  } finally {
    cleanup(dir);
  }
}

test("filename helpers recognise .env files and templates", () => {
  assert.equal(isEnvFileName(".env"), true);
  assert.equal(isEnvFileName("config/.env.local"), true);
  assert.equal(isEnvFileName(".env.example"), true);
  assert.equal(isEnvFileName(".envrc"), false);
  assert.equal(isEnvFileName("environment.js"), false);
  assert.equal(isEnvFileName("foo.env"), false);
  assert.equal(isTemplateFileName(".env.example"), true);
  assert.equal(isTemplateFileName(".env.local.example"), true);
  assert.equal(isTemplateFileName(".env.sample"), true);
  assert.equal(isTemplateFileName(".env"), false);
  assert.equal(isTemplateFileName(".env.local"), false);
});

test("clean workspace: ignored .env with matching template has no issues", () => {
  withFixture({
    ".gitignore": ".env\n.env.local\n",
    ".env": "NODE_ENV=development\nPORT=3000\nGREETING=hello\n",
    ".env.example": "NODE_ENV=\nPORT=\nGREETING=\n",
  }, (dir) => {
    const report = scanWorkspace(dir);
    assert.equal(report.summary.files, 2);
    assert.equal(report.summary.templates, 1);
    assert.equal(report.summary.errors, 0);
    assert.equal(report.summary.warnings, 0);
    assert.equal(report.summary.infos, 0);
    assert.deepEqual(report.issues, []);
    assert.equal(report.files[0].ignored, true);
    assert.equal(report.truncated, false);
    assert.match(formatReportText(report), /No issues found/);
  });
});

test("unignored .env with a secret raises error diagnostics without leaking values", () => {
  withFixture({
    "package.json": "{}\n",
    ".env": `SAFE=yes\nGITHUB_TOKEN=${SECRET}\n`,
  }, (dir) => {
    const report = scanWorkspace(dir);
    const codes = report.issues.map((i) => i.code);
    assert.ok(codes.includes("env-not-ignored"));
    assert.ok(codes.includes("secret-github-token"));
    const ignoredIssue = report.issues.find((i) => i.code === "env-not-ignored");
    assert.equal(ignoredIssue.severity, "error");
    assert.equal(ignoredIssue.line, 1);
    assert.equal(ignoredIssue.file, ".env");
    const secretIssue = report.issues.find((i) => i.code === "secret-github-token");
    assert.equal(secretIssue.line, 2);
    assert.equal(secretIssue.key, "GITHUB_TOKEN");
    assert.equal(secretIssue.severity, "error");
    for (const issue of report.issues) assert.equal(issue.message.includes(SECRET), false);
    assert.equal(report.summary.errors, 2);
    assert.ok(formatReportText(report).includes("env-not-ignored"));
    assert.equal(formatReportText(report).includes(SECRET), false);
  });
});

test("nested gitignore files are honoured and template files are exempt from leak rules", () => {
  withFixture({
    ".gitignore": ".env\n",
    "apps/web/.gitignore": "!.env\n",
    "apps/web/.env": `PUBLIC=ok\nTOKEN=${SECRET}\n`,
    "apps/api/.env": "DOC_TOKEN=changeme\n",
    "apps/api/.env.example": `DOC_TOKEN=${SECRET}\n`,
    ".env.example": `DOC_TOKEN=${SECRET}\n`,
  }, (dir) => {
    const report = scanWorkspace(dir);
    const web = report.files.find((f) => f.file === "apps/web/.env");
    assert.equal(web.ignored, false);
    assert.ok(web.issues.some((i) => i.code === "env-not-ignored"));
    assert.ok(web.issues.some((i) => i.code === "secret-github-token"));
    const api = report.files.find((f) => f.file === "apps/api/.env");
    assert.equal(api.ignored, true);
    assert.deepEqual(api.issues, []);
    const template = report.files.find((f) => f.file === ".env.example");
    assert.equal(template.template, true);
    assert.deepEqual(template.issues, []);
    const template2 = report.files.find((f) => f.file === "apps/api/.env.example");
    assert.deepEqual(template2.issues, []);
  });
});

test(".env.example drift reports missing and undocumented keys", () => {
  withFixture({
    ".gitignore": ".env*\n",
    ".env": "SECRET_KEY=changeme\nUNDOCUMENTED=1\n",
    ".env.example": "SECRET_KEY=\nEXTRA_KEY=\n",
  }, (dir) => {
    const report = scanWorkspace(dir);
    const codes = report.issues.map((i) => [i.code, i.key, i.severity]);
    assert.ok(codes.some(([code, key]) => code === "missing-from-template" && key === "EXTRA_KEY" && key));
    assert.ok(codes.some(([code, key]) => code === "undocumented-key" && key === "UNDOCUMENTED"));
    assert.equal(report.summary.errors, 0);
    assert.equal(report.issues.every((i) => i.severity === "warning"), true);
    assert.equal(report.files.find((f) => f.file === ".env.example").issues.length, 0);
  });
});

test("duplicate keys, empty values, malformed lines are reported", () => {
  withFixture({
    ".gitignore": ".env\n",
    ".env": "A=1\nA=2\nEMPTY=\nBADLINE\n",
  }, (dir) => {
    const report = scanWorkspace(dir);
    const codes = report.issues.map((i) => i.code);
    assert.ok(codes.includes("duplicate-key"));
    assert.ok(codes.includes("empty-value"));
    assert.ok(codes.includes("malformed-line"));
    const dup = report.issues.find((i) => i.code === "duplicate-key");
    assert.equal(dup.line, 2);
    assert.equal(dup.key, "A");
    assert.equal(report.issues.find((i) => i.code === "empty-value").severity, "info");
    assert.equal(report.issues.find((i) => i.code === "malformed-line").line, 4);
  });
});

test("excluded directories and node_modules are skipped; custom exclude replaces defaults", () => {
  withFixture({
    "node_modules/pkg/.env": "SECRET=1\n",
    "dist/.env": "SECRET=1\n",
    "generated/.env": "SECRET=1\n",
    "src/.env": "SAFE=1\n",
    ".gitignore": ".env\n",
  }, (dir) => {
    const def = scanWorkspace(dir);
    assert.deepEqual(def.files.map((f) => f.file), ["generated/.env", "src/.env"]);
    const custom = scanWorkspace(dir, { excludeDirs: ["generated"] });
    assert.deepEqual(custom.files.map((f) => f.file), ["dist/.env", "node_modules/pkg/.env", "src/.env"]);
  });
});

test("custom patterns and ignoreKeys only apply when passed; invalid patterns produce config warnings", () => {
  withFixture({
    ".gitignore": ".env\n",
    ".env": `PUBLIC_TOKEN=${SECRET}\nINTERNAL_TOKEN=int_abc123\n`,
  }, (dir) => {
    const free = scanWorkspace(dir);
    assert.deepEqual(free.issues.map((i) => i.code), ["secret-github-token"]);
    const pro = scanWorkspace(dir, {
      ignoreKeys: ["PUBLIC_*"],
      customPatterns: [
        { name: "internal", pattern: "int_[a-z0-9]{6}", severity: "error" },
        { name: "bad", pattern: "[oops" },
      ],
    });
    assert.deepEqual(pro.issues.map((i) => [i.code, i.line, i.severity]), [["custom-rule", 2, "error"]]);
    assert.equal(pro.configWarnings.length, 1);
    assert.match(pro.configWarnings[0], /invalid regular expression/);
    assert.match(formatReportText(pro), /Config: Custom pattern #2/);
  });
});

test("walk limit marks the report truncated", () => {
  withFixture({
    ".env": "A=1\n",
    ".env.example": "A=\n",
    ".gitignore": ".env\n",
  }, (dir) => {
    const report = scanWorkspace(dir, { maxFiles: 1 });
    assert.equal(report.truncated, true);
    assert.equal(report.summary.truncated, true);
    assert.ok(report.files.length <= 1);
    assert.match(formatReportText(report), /file\/depth limit/);
  });
});

test("missing directory yields an empty report rather than throwing", () => {
  const report = scanWorkspace(path.join(makeTempDir(), "does-not-exist"));
  assert.deepEqual(report.files, []);
  assert.deepEqual(report.issues, []);
  assert.equal(report.summary.files, 0);
});

test("combineReports prefixes file keys and merges summaries and warnings", () => {
  const dir = makeTempDir();
  try {
    writeTree(dir, {
      ".gitignore": "",
      "one/.env": "X=1\n",
      "two/.env": `X=${SECRET}\n`,
    });
    const one = scanWorkspace(path.join(dir, "one"));
    const two = scanWorkspace(path.join(dir, "two"), { customPatterns: [{ pattern: "(" }] });
    const combined = combineReports([{ label: "one", report: one }, { label: "two", report: two }]);
    assert.deepEqual(combined.files.map((f) => f.file), ["one/.env", "two/.env"]);
    assert.equal(combined.issues.every((i) => i.file.startsWith("one/") || i.file.startsWith("two/")), true);
    assert.equal(combined.summary.files, 2);
    assert.equal(combined.summary.errors, 3);
    assert.equal(combined.summary.warnings, 0);
    assert.equal(combined.configWarnings.length, 1);
    const unprefixed = combineReports([{ label: "", report: one }]);
    assert.deepEqual(unprefixed.files.map((f) => f.file), [".env"]);
    assert.deepEqual(combineReports(null), { files: [], issues: [], summary: { files: 0, templates: 0, filesWithIssues: 0, issues: 0, errors: 0, warnings: 0, infos: 0, truncated: false }, configWarnings: [], truncated: false });
  } finally {
    cleanup(dir);
  }
});
