"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseGitignore, isPathIgnored } = require("../lib/gitignore");

function ignoredBy(content, path, extra = []) {
  const rulesets = [{ baseDir: "", rules: parseGitignore(content) }, ...extra];
  return isPathIgnored(path, rulesets);
}

test("plain .env pattern ignores .env and nested .env but not .env.example", () => {
  const gi = ".env\n";
  assert.equal(ignoredBy(gi, ".env"), true);
  assert.equal(ignoredBy(gi, "config/.env"), true);
  assert.equal(ignoredBy(gi, ".env.example"), false);
  assert.equal(ignoredBy(gi, ".env.local"), false);
  assert.equal(ignoredBy(gi, "src/env.js"), false);
});

test("wildcard and globstar patterns", () => {
  assert.equal(ignoredBy(".env*\n", ".env.local"), true);
  assert.equal(ignoredBy(".env*\n", ".env.production.local"), true);
  assert.equal(ignoredBy("*.local\n", "sub/a.local"), true);
  assert.equal(ignoredBy("**/.env\n", "a/b/.env"), true);
  assert.equal(ignoredBy("**/.env\n", ".env"), true);
  assert.equal(ignoredBy("config/*.env\n", "config/a.env"), true);
  assert.equal(ignoredBy("config/*.env\n", "config/sub/a.env"), false);
  assert.equal(ignoredBy("/.env\n", "sub/.env"), false);
  assert.equal(ignoredBy("/.env\n", ".env"), true);
});

test("negation re-includes a file and later rules win", () => {
  const gi = ".env*\n!.env.example\n";
  assert.equal(ignoredBy(gi, ".env.local"), true);
  assert.equal(ignoredBy(gi, ".env.example"), false);
  const reversed = "!.env.example\n.env*\n";
  assert.equal(ignoredBy(reversed, ".env.example"), true);
});

test("directory-only rules ignore files inside that directory", () => {
  const gi = "logs/\nsecrets/\n";
  assert.equal(ignoredBy(gi, "logs/app.env"), true);
  assert.equal(ignoredBy(gi, "logs"), false);
  assert.equal(ignoredBy(gi, "secrets/nested/.env"), true);
  assert.equal(ignoredBy(gi, "mylogs/app.env"), false);
  assert.equal(ignoredBy(gi, "a/secrets/.env"), true);
});

test("nested .gitignore rules apply within their base directory and child rules override parent", () => {
  const child = { baseDir: "apps/web", rules: parseGitignore("!.env\n") };
  assert.equal(ignoredBy(".env\n", "apps/web/.env", [child]), false);
  assert.equal(ignoredBy(".env\n", "apps/api/.env", [child]), true);
  assert.equal(ignoredBy(".env\n", "apps/web/sub/.env", [child]), false);
  assert.equal(ignoredBy(".env\n", "other/apps/web/.env", [child]), true);
  const childIgnore = { baseDir: "apps/web", rules: parseGitignore(".env\n") };
  assert.equal(ignoredBy("", "apps/web/.env", [childIgnore]), true);
  assert.equal(ignoredBy("", "apps/api/.env", [childIgnore]), false);
});

test("comments, blank lines, and character classes", () => {
  const gi = "# comment\n\n  .env\nfoo[0-9].txt\n";
  assert.equal(ignoredBy(gi, ".env"), true);
  assert.equal(ignoredBy(gi, "foo3.txt"), true);
  assert.equal(ignoredBy(gi, "fooX.txt"), false);
  assert.equal(ignoredBy("", ".env"), false);
});

test("question mark matches one character except slash", () => {
  const gi = ".env.?\n";
  assert.equal(ignoredBy(gi, ".env.a"), true);
  assert.equal(ignoredBy(gi, ".env.ab"), false);
  assert.equal(ignoredBy(".env.?\n", "sub/.env.a"), true);
});
