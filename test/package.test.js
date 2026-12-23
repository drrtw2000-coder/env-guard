"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { makeTempDir, cleanup } = require("./helpers");
const { createVsix, readZip, validateVsix, buildZip, REQUIRED_ENTRIES } = require("../scripts/package.mjs");

const ROOT = path.resolve(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));

test("VSIX packages, round-trips, and validates all required entries", () => {
  const tmp = makeTempDir();
  const out = path.join(tmp, `${pkg.name}-${pkg.version}.vsix`);
  try {
    const result = createVsix(ROOT, out);
    assert.equal(result.target, out);
    assert.equal(fs.existsSync(out), true);
    const size = fs.statSync(out).size;
    assert.equal(size, result.buffer.length);
    assert.ok(size > 5000, `VSIX unexpectedly small: ${size}`);
    const zip = readZip(fs.readFileSync(out));
    for (const name of REQUIRED_ENTRIES) {
      assert.equal(zip.has(name), true, `missing ${name}`);
      assert.ok(zip.get(name).data.length > 0, `empty ${name}`);
    }
    for (const name of zip.keys()) assert.equal(name.includes("\\"), false, "ZIP names must use forward slashes");
    assert.equal(zip.has("extension/package.json"), true);
    assert.equal(zip.has("extension/extension.js"), true);
    assert.equal(zip.has("extension/README.md"), true);
    assert.equal(zip.has("extension/CHANGELOG.md"), true);
    assert.equal(zip.has("[Content_Types].xml"), true);
    assert.equal(zip.has("extension.vsixmanifest"), true);
    const shippedPkg = JSON.parse(zip.get("extension/package.json").data.toString("utf8"));
    assert.equal(shippedPkg.name, "env-guard");
    assert.equal(shippedPkg.version, pkg.version);
    assert.equal(shippedPkg.publisher, "drrtw2000-coder");
    const manifest = zip.get("extension.vsixmanifest").data.toString("utf8");
    assert.match(manifest, /<Identity Language="en-US" Id="env-guard" Version="0\.1\.0" Publisher="drrtw2000-coder" \/>/);
    assert.match(manifest, /Microsoft\.VisualStudio\.Services\.Content\.Details/);
    assert.match(manifest, /Microsoft\.VisualStudio\.Code\.Manifest/);
  } finally {
    cleanup(tmp);
  }
});

test("VSIX does not include owner tools, keys, tests, or private key material", () => {
  const result = createVsix(ROOT);
  for (const name of result.entries.keys()) {
    assert.equal(name.startsWith("extension/tools/"), false);
    assert.equal(name.startsWith("extension/test/"), false);
    assert.equal(name.endsWith(".pem"), false);
    if (name.startsWith("extension/")) {
      assert.equal(/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(result.entries.get(name).data.toString("utf8")), false, name);
    }
  }
  assert.ok(fs.existsSync(path.join(ROOT, "dist", `env-guard-${pkg.version}.vsix`)));
});

test("validateVsix rejects incomplete archives and truncated or tampered buffers", () => {
  const result = createVsix(ROOT);
  const onlyOne = buildZip([{ name: "extension/package.json", data: "{}" }]);
  assert.throws(() => validateVsix(onlyOne, pkg), /missing entries/);
  assert.throws(() => readZip(Buffer.from("not a zip")), /end-of-central-directory/);
  assert.throws(() => readZip(result.buffer.subarray(0, result.buffer.length - 10)), /not found|out of bounds/);
  const mutated = Buffer.from(result.buffer);
  const dataStart = 30 + Buffer.from("extension/package.json", "utf8").length;
  mutated[dataStart + 4] ^= 0xff;
  assert.throws(() => readZip(mutated), /CRC mismatch|incorrect header|invalid|unexpected/i);
});

test("buildZip rejects unsafe entry names and duplicates", () => {
  assert.throws(() => buildZip([{ name: "../evil.js", data: "x" }]), /Unsafe/);
  assert.throws(() => buildZip([{ name: "/abs.js", data: "x" }]), /Unsafe/);
  assert.throws(() => buildZip([{ name: "a\\b.js", data: "x" }]), /Unsafe/);
  assert.throws(() => buildZip([{ name: "a.js", data: "1" }, { name: "a.js", data: "2" }]), /Duplicate/);
});

test("stored (uncompressed) entries also round-trip when compression would not help", () => {
  const buf = buildZip([
    { name: "extension/package.json", data: "x" },
    { name: "extension/README.md", data: "hello" },
  ], new Date("2026-12-23T12:00:00Z"));
  const zip = readZip(buf);
  assert.equal(zip.get("extension/README.md").data.toString("utf8"), "hello");
  assert.equal(zip.size, 2);
});
