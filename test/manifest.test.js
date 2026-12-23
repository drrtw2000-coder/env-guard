"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { LICENSE_PUBLIC_KEY, PUBLIC_KEY_PLACEHOLDER } = require("../lib/license");

const ROOT = path.resolve(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const extensionSource = fs.readFileSync(path.join(ROOT, "extension.js"), "utf8");
const libSource = fs.readdirSync(path.join(ROOT, "lib")).map((f) => fs.readFileSync(path.join(ROOT, "lib", f), "utf8")).join("\n");

test("manifest has required VS Code extension fields and release identity", () => {
  assert.equal(pkg.name, "env-guard");
  assert.equal(pkg.displayName, "Env Guard");
  assert.equal(pkg.version, "0.1.0");
  assert.equal(pkg.publisher, "drrtw2000-coder");
  assert.equal(pkg.main, "./extension.js");
  assert.equal(pkg.engines.vscode, "^1.85.0");
  assert.ok(Array.isArray(pkg.categories) && pkg.categories.includes("Linters"));
  assert.equal(pkg.license, "MIT");
  assert.match(pkg.repository.url, /^https:\/\/github\.com\/drrtw2000-coder\/env-guard$/);
  assert.ok(pkg.description.length > 20 && pkg.description.length <= 120, "description should fit Marketplace short field");
  assert.equal("dependencies" in pkg, false);
  assert.equal("devDependencies" in pkg, false);
  assert.ok(Array.isArray(pkg.keywords) && pkg.keywords.length >= 3);
});

test("all five contributed commands are registered in extension.js and listed in menus", () => {
  const commands = pkg.contributes.commands.map((c) => c.command);
  assert.deepEqual(commands, [
    "envGuard.scan",
    "envGuard.showReport",
    "envGuard.licenseStatus",
    "envGuard.pro.exportReport",
    "envGuard.pro.generateExample",
  ]);
  for (const id of commands) {
    assert.ok(extensionSource.includes(`registerCommand(context, "${id}"`), `extension.js must register ${id}`);
    assert.ok(pkg.activationEvents.includes(`onCommand:${id}`), `activationEvents must include onCommand:${id}`);
    const menuCommands = pkg.contributes.menus.commandPalette.map((m) => m.command);
    assert.ok(menuCommands.includes(id), `commandPalette menu must include ${id}`);
  }
  assert.ok(pkg.activationEvents.includes("onStartupFinished"));
});

test("configuration exposes free settings and the Pro license gate", () => {
  const props = pkg.contributes.configuration.properties;
  assert.equal(props["envGuard.pro.licenseKey"].type, "string");
  assert.equal(props["envGuard.pro.licenseKey"].default, "");
  assert.equal(props["envGuard.pro.licenseKey"].scope, "machine");
  assert.equal(props["envGuard.pro.customPatterns"].type, "array");
  assert.deepEqual(props["envGuard.pro.customPatterns"].default, []);
  assert.equal(props["envGuard.pro.ignoreKeys"].type, "array");
  assert.deepEqual(props["envGuard.pro.ignoreKeys"].default, []);
  assert.equal(props["envGuard.scanOnSave"].type, "boolean");
  assert.equal(props["envGuard.scanOnSave"].default, true);
  assert.ok(Array.isArray(props["envGuard.exclude"].default));
  assert.ok(props["envGuard.exclude"].default.includes("node_modules"));
});

test("Pro commands are license-gated and free commands are not gated", () => {
  const proStart = extensionSource.indexOf("async function commandExportReportPro");
  const proExampleStart = extensionSource.indexOf("async function commandGenerateExamplePro");
  const registerStart = extensionSource.indexOf("function registerCommand");
  assert.ok(proStart > 0 && proExampleStart > proStart && registerStart > proExampleStart);
  const proSection = extensionSource.slice(proStart, registerStart);
  assert.equal((proSection.match(/await requirePro\(/g) || []).length, 2);
  assert.ok(proSection.includes('await requirePro("Exporting a report")'));
  assert.ok(proSection.includes('await requirePro("Generating .env.example")'));
  const freeSection = extensionSource.slice(extensionSource.indexOf("async function commandScan"), proStart);
  assert.equal(freeSection.includes("requirePro("), false);
  assert.ok(freeSection.includes('config.get("pro.licenseKey"') === false, "free commands must not read the license key");
  assert.ok(extensionSource.includes('statusBar.command = "envGuard.showReport"'));
  assert.ok(extensionSource.includes("createDiagnosticCollection"));
  assert.ok(extensionSource.includes("createStatusBarItem"));
  assert.ok(extensionSource.includes("createFileSystemWatcher"));
});

test("license gate in extension.js reads the machine-scoped setting and blocks only Pro", () => {
  assert.ok(extensionSource.includes('config.get("pro.licenseKey", "")'));
  assert.ok(extensionSource.includes('verifyLicense(getConfig().get("pro.licenseKey", ""))'));
  assert.ok(extensionSource.includes("envGuard.pro.licenseKey"));
  assert.ok(extensionSource.includes("Free scanning stays available"));
  assert.equal(extensionSource.includes("LICENSE_PUBLIC_KEY ="), false, "public key belongs in lib/license.js");
  assert.ok(libSource.includes("-----BEGIN PUBLIC KEY-----"), "real public key must be embedded in lib/license.js");
  assert.ok(libSource.includes("PUBLIC_KEY_PLACEHOLDER"), "placeholder rejection logic must remain for unconfigured builds");
  assert.equal(LICENSE_PUBLIC_KEY.trim() === PUBLIC_KEY_PLACEHOLDER, false);
  assert.equal(extensionSource.includes("writeFileSync"), false, "extension must write only via the confirmed workspace API paths");
});

test("extension and lib use no third-party modules and make no network calls", () => {
  const requires = [...extensionSource.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
  const allowed = new Set(["vscode", "node:os", "node:path", "./package.json", "./lib/scanner", "./lib/license", "./lib/pro"]);
  for (const name of requires) assert.ok(allowed.has(name), `unexpected require in extension.js: ${name}`);
  const libRequires = [...libSource.matchAll(/require\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
  for (const name of libRequires) assert.ok(name.startsWith("./") || name.startsWith("node:"), `unexpected require in lib: ${name}`);
  for (const forbidden of ["node:http", "node:https", "node:net", "node:dgram", "fetch(", "XMLHttpRequest", "child_process"]) {
    assert.equal(libSource.includes(forbidden), false, `lib must stay offline: found ${forbidden}`);
    assert.equal(extensionSource.includes(forbidden), false, `extension.js must stay offline: found ${forbidden}`);
  }
});

test("docs and owner helpers exist and stay honest about publication status", () => {
  for (const file of ["README.md", "CHANGELOG.md", "LICENSE"]) {
    assert.equal(fs.existsSync(path.join(ROOT, file)), true, `missing ${file}`);
  }
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  assert.doesNotMatch(readme, /not published/i);
  assert.doesNotMatch(readme, /PUBLISH\.md/);
  assert.doesNotMatch(readme, /\[OWNER:/);
  assert.doesNotMatch(readme, /not yet published/i);
  assert.match(readme, /USD 29/);
  assert.match(readme, /Pro license key/i);
  const listingPath = path.join(ROOT, "LISTING.md");
  if (fs.existsSync(listingPath)) {
    const listing = fs.readFileSync(listingPath, "utf8");
    assert.match(listing, /NOT submitted or published/);
    assert.match(listing, /USD 29/);
    assert.match(listing, /63 characters/);
    const shortLine = listing.split(/\r?\n/).find((l) => l.includes("Short description"));
    const shortText = shortLine.replace(/^.*:\*\*\s*/, "").trim();
    assert.ok(shortText.length <= 80, `short description too long: ${shortText.length}`);
    assert.equal(shortText.length, 63);
  }
  const publishPath = path.join(ROOT, "PUBLISH.md");
  if (fs.existsSync(publishPath)) {
    const publish = fs.readFileSync(publishPath, "utf8");
    assert.match(publish, /NOT published/);
  }
  for (const file of ["tools/keygen.mjs", "tools/sign-license.mjs", "scripts/package.mjs"]) {
    assert.equal(fs.existsSync(path.join(ROOT, file)), true, `missing ${file}`);
  }
});
