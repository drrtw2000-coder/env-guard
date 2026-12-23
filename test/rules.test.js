"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  SECRET_PATTERNS,
  isPlaceholder,
  shannonEntropy,
  looksLikeGenericSecret,
  isKeyIgnored,
  validateCustomPatterns,
  scanEntries,
} = require("../lib/rules");

const SAMPLES = {
  "aws-access-key": "AKIAIOSFODNN7XQ2LMNR",
  "github-token": `ghp_${"a1B2c3D4e5".repeat(4)}`,
  "sk-api-key": `sk-proj-${"Aa1".repeat(8)}`,
  "stripe-live-key": `sk_live_${"Ab1".repeat(6)}`,
  "slack-token": "xoxb-1234567890-AbCdEfGhIj",
  "google-api-key": `AIza${"SyA1".repeat(8)}xyz`,
  "private-key-block": "-----BEGIN RSA PRIVATE KEY-----",
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
  "npm-token": `npm_${"aB1".repeat(12)}`,
  "sendgrid-key": `SG.${"Ab1".repeat(7)}a.${"Cd2".repeat(14)}c`,
  "gitlab-token": `glpat-${"aB1".repeat(7)}`,
};

test("every built-in secret pattern has a matching sample and is case-specific", () => {
  for (const pattern of SECRET_PATTERNS) {
    const sample = SAMPLES[pattern.id];
    assert.ok(sample, `missing sample for ${pattern.id}`);
    const re = new RegExp(pattern.regex.source, pattern.regex.flags);
    assert.equal(re.test(sample), true, `${pattern.id} should match`);
  }
  assert.equal(SECRET_PATTERNS.length, 11);
  assert.equal(SECRET_PATTERNS.every((p) => ["error", "warning"].includes(p.severity)), true);
});

test("scanEntries flags high-confidence secrets with messages that never include the value", () => {
  const entries = Object.entries(SAMPLES).map(([id, value], index) => ({
    key: `VAR_${index}`,
    value,
    line: index + 1,
  }));
  const issues = scanEntries(entries, {});
  assert.equal(issues.length, Object.keys(SAMPLES).length);
  const codes = new Set(issues.map((i) => i.code));
  for (const pattern of SECRET_PATTERNS) assert.equal(codes.has(`secret-${pattern.id}`), true, pattern.id);
  for (const issue of issues) {
    const entry = entries[issue.line - 1];
    assert.equal(issue.message.includes(entry.value), false, "issue message must not leak the value");
    assert.equal(issue.key, entry.key);
  }
});

test("Stripe test keys and short numbers are not flagged", () => {
  const issues = scanEntries([
    { key: "STRIPE_TEST_KEY", value: `sk_test_${"Ab1".repeat(6)}`, line: 1 },
    { key: "PORT", value: "3000", line: 2 },
    { key: "NODE_ENV", value: "development", line: 3 },
  ], {});
  assert.deepEqual(issues, []);
});

test("placeholder detection covers templates, expansions, and dummy words", () => {
  for (const v of ["", "changeme", "your-api-key-here", "YOUR_TOKEN", "<api-key>", "${TOKEN}", "$TOKEN", "{{secret}}", "example", "xxxxxx", "TODO", "dummy-value", "password", "test", "123456", "******", "........"]) {
    assert.equal(isPlaceholder(v), true, `expected placeholder: ${JSON.stringify(v)}`);
  }
  for (const v of ["Kj8mQ2vR9xT4wZ7nB3pL6sD1", "postgres://admin:s3cr3tP4ss@db.internal:5432/app", "sk-proj-Aa1Aa1Aa1Aa1Aa1Aa1Aa1"]) {
    assert.equal(isPlaceholder(v), false, `expected real value: ${JSON.stringify(v)}`);
  }
});

test("placeholder values suppress built-in and heuristic findings", () => {
  const issues = scanEntries([
    { key: "AWS_ACCESS_KEY_ID", value: "AKIAIOSFODNN7EXAMPLE", line: 1 },
    { key: "API_KEY", value: "your-api-key-here", line: 2 },
    { key: "MY_SECRET", value: "changeme-changeme-changeme", line: 3 },
  ], {});
  assert.deepEqual(issues, []);
});

test("shannon entropy is sane", () => {
  assert.equal(shannonEntropy(""), 0);
  assert.equal(shannonEntropy("aaaa"), 0);
  assert.ok(shannonEntropy("abcd") === 2);
  assert.ok(shannonEntropy("Kj8mQ2vR9xT4wZ7nB3pL6sD1") > 4);
});

test("heuristic catches high-entropy values under sensitive names only", () => {
  assert.equal(looksLikeGenericSecret("MY_SECRET", "Kj8mQ2vR9xT4wZ7nB3pL6sD1"), true);
  assert.equal(looksLikeGenericSecret("DB_PASSWORD", "a1b2c3d4e5f60718293a4b5c6d7e8f90"), true);
  assert.equal(looksLikeGenericSecret("APP_NAME", "Kj8mQ2vR9xT4wZ7nB3pL6sD1"), false);
  assert.equal(looksLikeGenericSecret("SECRET_MODE", "development"), false);
  assert.equal(looksLikeGenericSecret("API_KEY", "your-high-entropy-looking-placeholder"), false);
  assert.equal(looksLikeGenericSecret("PUBLIC_URL", "https://example.invalid/some/path"), false);
  const issues = scanEntries([
    { key: "MY_SECRET", value: "Kj8mQ2vR9xT4wZ7nB3pL6sD1", line: 1 },
    { key: "APP_NAME", value: "Kj8mQ2vR9xT4wZ7nB3pL6sD1", line: 2 },
  ], {});
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, "secret-high-entropy");
  assert.equal(issues[0].severity, "warning");
  assert.equal(issues[0].message.includes("Kj8mQ2vR9xT4wZ7nB3pL6sD1"), false);
});

test("URL with embedded credentials is flagged unless the password is a placeholder", () => {
  const issues = scanEntries([
    { key: "DATABASE_URL", value: "postgres://admin:s3cr3tP4ss@db.internal:5432/app", line: 1 },
    { key: "REDIS_URL", value: "redis://:changeme@cache.internal:6379", line: 2 },
    { key: "SAFE_URL", value: "https://api.internal/v1/items", line: 3 },
  ], {});
  assert.equal(issues.length, 1);
  assert.equal(issues[0].code, "secret-url-credentials");
  assert.equal(issues[0].key, "DATABASE_URL");
});

test("ignoreKeys supports exact names and * wildcards case-insensitively without regex leaks", () => {
  assert.equal(isKeyIgnored("PUBLIC_API_URL", ["PUBLIC_*"]), true);
  assert.equal(isKeyIgnored("public_api_url", ["PUBLIC_*"]), true);
  assert.equal(isKeyIgnored("PRIVATE_API_URL", ["PUBLIC_*"]), false);
  assert.equal(isKeyIgnored("next_public_key", ["NEXT_PUBLIC_KEY"]), true);
  assert.equal(isKeyIgnored("Foo_Bar", ["foo_*"]), true);
  assert.equal(isKeyIgnored("a.b", ["a?b"]), false);
  assert.equal(isKeyIgnored("aXb", ["a.b*"]), false);
  assert.equal(isKeyIgnored("anything", []), false);
  assert.equal(isKeyIgnored("anything", ["", "   ", 7, null]), false);

  const entries = [{ key: "PUBLIC_TOKEN", value: `ghp_${"a1B2c3D4e5".repeat(4)}`, line: 1 }];
  assert.equal(scanEntries(entries, { ignoreKeys: ["PUBLIC_*"] }).length, 0);
  assert.equal(scanEntries(entries, {}).length, 1);
});

test("validateCustomPatterns accepts valid rules and warns about bad ones", () => {
  const { patterns, warnings } = validateCustomPatterns([
    { name: "internal-token", pattern: "int_[a-z0-9]{24}", severity: "error" },
    { pattern: "corp_[0-9]{6}" },
    { name: "bad-regex", pattern: "([a-z" },
    { name: "matches-empty", pattern: ".*" },
    { name: "blank", pattern: "   " },
    { name: "too-long", pattern: "a".repeat(301) },
    "not-an-object",
    { name: "default-severity", pattern: "ZZZ-[0-9]+", severity: "bogus" },
  ]);
  assert.equal(patterns.length, 3);
  assert.deepEqual(patterns.map((p) => p.name), ["internal-token", "custom-2", "default-severity"]);
  assert.deepEqual(patterns.map((p) => p.severity), ["error", "warning", "warning"]);
  assert.equal(warnings.length, 5);
  assert.ok(warnings.some((w) => w.includes("invalid regular expression")));
  assert.ok(warnings.some((w) => w.includes("matches empty text")));
});

test("validateCustomPatterns handles non-arrays, empty input, and the 50-rule cap", () => {
  assert.deepEqual(validateCustomPatterns(null), { patterns: [], warnings: [] });
  assert.deepEqual(validateCustomPatterns(undefined), { patterns: [], warnings: [] });
  const notArray = validateCustomPatterns({ pattern: "x" });
  assert.equal(notArray.patterns.length, 0);
  assert.equal(notArray.warnings.length, 1);
  const many = Array.from({ length: 55 }, (_, i) => ({ name: `r${i}`, pattern: `tok${i}_[0-9]+` }));
  const capped = validateCustomPatterns(many);
  assert.equal(capped.patterns.length, 50);
  assert.equal(capped.warnings.length, 1);
});

test("custom patterns run independently of placeholders and report configured severity", () => {
  const { patterns, warnings } = validateCustomPatterns([
    { name: "internal-token", pattern: "int_[a-z0-9]{6}", severity: "error" },
    { name: "corp-id", pattern: "CORP-[0-9]{4}", severity: "info" },
  ]);
  assert.deepEqual(warnings, []);
  const issues = scanEntries([
    { key: "INTERNAL_TOKEN", value: "int_abc123", line: 4 },
    { key: "FOO", value: "value CORP-1234 here", line: 5 },
    { key: "NORMAL", value: "nothing", line: 6 },
  ], { customPatterns: patterns });
  assert.equal(issues.length, 2);
  assert.deepEqual(issues.map((i) => [i.code, i.severity, i.line, i.key]), [
    ["custom-rule", "error", 4, "INTERNAL_TOKEN"],
    ["custom-rule", "info", 5, "FOO"],
  ]);
  assert.ok(issues[0].message.includes("internal-token"));
  assert.equal(issues[0].message.includes("int_abc123"), false);
});
