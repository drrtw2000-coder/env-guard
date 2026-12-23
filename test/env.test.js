"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { parseEnv } = require("../lib/env");

test("parses unquoted, quoted, export, and comment forms", () => {
  const { entries, issues } = parseEnv([
    "# comment",
    "",
    "NODE_ENV=development",
    "SPACED = value with spaces  # inline comment",
    "export EXPORTED=yes",
    'DOUBLE="hello world"',
    "SINGLE='keep # hash' # trailing comment",
    'ESCAPED="line1\\nline2"',
    "EMPTY=",
    "HASH_INSIDE=abc#def",
  ].join("\n"));
  assert.deepEqual(issues, []);
  const byKey = Object.fromEntries(entries.map((e) => [e.key, e]));
  assert.equal(byKey.NODE_ENV.value, "development");
  assert.equal(byKey.SPACED.value, "value with spaces");
  assert.equal(byKey.EXPORTED.exported, true);
  assert.equal(byKey.EXPORTED.value, "yes");
  assert.equal(byKey.DOUBLE.value, "hello world");
  assert.equal(byKey.DOUBLE.quote, '"');
  assert.equal(byKey.SINGLE.value, "keep # hash");
  assert.equal(byKey.SINGLE.quote, "'");
  assert.equal(byKey.ESCAPED.value, "line1\nline2");
  assert.equal(byKey.EMPTY.value, "");
  assert.equal(byKey.HASH_INSIDE.value, "abc#def");
  assert.equal(byKey.NODE_ENV.line, 3);
});

test("handles CRLF, BOM, and missing trailing newline", () => {
  const { entries, issues } = parseEnv("\uFEFFA=1\r\nB=\"two\"\r\nLAST=3");
  assert.deepEqual(issues, []);
  assert.deepEqual(entries.map((e) => [e.key, e.value, e.line]), [
    ["A", "1", 1],
    ["B", "two", 2],
    ["LAST", "3", 3],
  ]);
});

test("reports malformed lines, invalid keys, and missing keys", () => {
  const { entries, issues } = parseEnv([
    "NOT_AN_ASSIGNMENT",
    "=missing",
    "1BAD=value",
    "BAD KEY=value",
    "GOOD=ok",
  ].join("\n"));
  assert.equal(entries.length, 1);
  assert.equal(entries[0].key, "GOOD");
  assert.deepEqual(issues.map((i) => i.code), ["malformed-line", "invalid-key", "invalid-key", "invalid-key"]);
  assert.deepEqual(issues.map((i) => i.line), [1, 2, 3, 4]);
  assert.ok(issues.every((i) => i.severity === "warning"));
});

test("reports unterminated quotes as errors and keeps the remaining text", () => {
  const { entries, issues } = parseEnv('BROKEN="not closed\nNEXT=ok');
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, "unterminated-quote");
  assert.equal(issues[0].severity, "error");
  assert.equal(issues[0].line, 1);
  assert.equal(entries[0].key, "BROKEN");
  assert.equal(entries[0].value, "not closed\nNEXT=ok");
});

test("reports trailing characters after a quoted value but still records the value", () => {
  const { entries, issues } = parseEnv('A="one" junk\nB=\'two\'# ok');
  assert.equal(entries[0].value, "one");
  assert.equal(entries[1].value, "two");
  assert.deepEqual(issues.map((i) => i.code), ["trailing-characters"]);
  assert.equal(issues[0].line, 1);
  assert.equal(issues[0].severity, "warning");
});

test("handles blank input and comment-only input", () => {
  assert.deepEqual(parseEnv("").entries, []);
  assert.deepEqual(parseEnv("# only comment\n   \n\t# another").entries, []);
  assert.deepEqual(parseEnv("").issues, []);
});

test("supports dotenv multiline double-quoted values", () => {
  const { entries, issues } = parseEnv('CERT="line1\nline2"\nAFTER=1');
  assert.deepEqual(issues, []);
  assert.equal(entries[0].key, "CERT");
  assert.equal(entries[0].value, "line1\nline2");
  assert.equal(entries[0].line, 1);
  assert.equal(entries[1].key, "AFTER");
  assert.equal(entries[1].line, 3);
});
