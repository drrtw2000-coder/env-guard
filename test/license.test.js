"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { verifyLicense, formatLicenseResult, PUBLIC_KEY_PLACEHOLDER, LICENSE_PUBLIC_KEY } = require("../lib/license");
const { makeKeyPair, signLicense } = require("./helpers");

const pair = makeKeyPair();
const otherPair = makeKeyPair();

test("shipped public key is a real PEM and the unconfigured placeholder rejects keys", () => {
  assert.match(LICENSE_PUBLIC_KEY, /-----BEGIN PUBLIC KEY-----/);
  assert.notEqual(LICENSE_PUBLIC_KEY, PUBLIC_KEY_PLACEHOLDER);
  const { key } = signLicense({ privateKey: pair.privateKey });
  const shipped = verifyLicense(key);
  assert.equal(shipped.valid, false);
  assert.equal(shipped.status, "invalid");
  const result = verifyLicense(key, { publicKey: PUBLIC_KEY_PLACEHOLDER });
  assert.equal(result.valid, false);
  assert.equal(result.status, "unconfigured");
  assert.match(result.reason, /public key is not configured/i);
});

test("absent, empty, and whitespace-only keys report absent", () => {
  for (const key of ["", "   ", null, undefined]) {
    const result = verifyLicense(key, { publicKey: pair.publicKeyPem });
    assert.equal(result.valid, false);
    assert.equal(result.status, "absent");
  }
});

test("valid signed license verifies and returns only whitelisted payload fields", () => {
  const { key } = signLicense({
    privateKey: pair.privateKey,
    payload: { licenseId: "order_123", issuedAt: "2026-01-02T03:04:05.000Z", expiresAt: "2099-12-31T23:59:59.999Z", extra: "ignored" },
  });
  const result = verifyLicense(key, { publicKey: pair.publicKeyPem, now: Date.parse("2026-06-01T00:00:00Z") });
  assert.equal(result.valid, true);
  assert.equal(result.status, "valid");
  assert.deepEqual(result.payload, {
    v: 1,
    product: "env-guard",
    tier: "pro",
    licenseId: "order_123",
    issuedAt: "2026-01-02T03:04:05.000Z",
    expiresAt: "2099-12-31T23:59:59.999Z",
  });
  assert.equal("extra" in result.payload, false);
});

test("license without expiresAt is accepted at any time", () => {
  const { key } = signLicense({ privateKey: pair.privateKey, payload: { expiresAt: null } });
  const result = verifyLicense(key, { publicKey: pair.publicKeyPem, now: Date.parse("2200-01-01T00:00:00Z") });
  assert.equal(result.valid, true);
  assert.equal(result.payload.expiresAt, null);
});

test("expired license is rejected", () => {
  const { key } = signLicense({ privateKey: pair.privateKey, payload: { expiresAt: "2026-03-01T00:00:00.000Z" } });
  const before = verifyLicense(key, { publicKey: pair.publicKeyPem, now: Date.parse("2026-02-28T23:59:59Z") });
  const after = verifyLicense(key, { publicKey: pair.publicKeyPem, now: Date.parse("2026-03-02T00:00:00Z") });
  assert.equal(before.valid, true);
  assert.equal(after.valid, false);
  assert.equal(after.status, "expired");
});

test("signature from another keypair is rejected", () => {
  const { key } = signLicense({ privateKey: otherPair.privateKey });
  const result = verifyLicense(key, { publicKey: pair.publicKeyPem });
  assert.equal(result.valid, false);
  assert.equal(result.status, "invalid");
  assert.match(result.reason, /signature/i);
});

test("tampered payload, signature, prefix, or wrong segment count are rejected", () => {
  const { key, payloadPart, signature } = signLicense({ privateKey: pair.privateKey });
  const tamperedPayload = Buffer.from(JSON.stringify({ v: 1, product: "env-guard", tier: "pro", licenseId: "attacker" }), "utf8").toString("base64url");
  const tamperedSig = `${signature.slice(0, 10)}${signature[10] === "A" ? "B" : "A"}${signature.slice(11)}`;
  const cases = [
    `EG1.${tamperedPayload}.${signature}`,
    `EG1.${payloadPart}.${tamperedSig}`,
    `XX1.${payloadPart}.${signature}`,
    `EG1.${payloadPart}`,
    `EG1.${payloadPart}.${signature}.extra`,
    "not-a-key",
    "EG1.!!!.!!!",
  ];
  for (const bad of cases) {
    const result = verifyLicense(bad, { publicKey: pair.publicKeyPem });
    assert.equal(result.valid, false, bad);
    assert.equal(result.status, "invalid", bad);
  }
});

test("signed payload with wrong product, tier, or version is rejected", () => {
  const wrongProduct = signLicense({ privateKey: pair.privateKey, payload: { product: "other-tool" } });
  const wrongTier = signLicense({ privateKey: pair.privateKey, payload: { tier: "free" } });
  const wrongVersion = signLicense({ privateKey: pair.privateKey, payload: { v: 2 } });
  for (const [name, signed] of [["product", wrongProduct], ["tier", wrongTier], ["version", wrongVersion]]) {
    const result = verifyLicense(signed.key, { publicKey: pair.publicKeyPem });
    assert.equal(result.valid, false, name);
    assert.equal(result.status, "invalid", name);
  }
});

test("signed payload with invalid expiry date is rejected", () => {
  const { key } = signLicense({ privateKey: pair.privateKey, payload: { expiresAt: "not-a-date" } });
  const result = verifyLicense(key, { publicKey: pair.publicKeyPem });
  assert.equal(result.valid, false);
  assert.equal(result.status, "invalid");
});

test("invalid configured public key is reported as unconfigured, not valid", () => {
  const { key } = signLicense({ privateKey: pair.privateKey });
  const result = verifyLicense(key, { publicKey: "-----BEGIN PUBLIC KEY-----\nnot-real\n-----END PUBLIC KEY-----" });
  assert.equal(result.valid, false);
  assert.equal(result.status, "unconfigured");
});

test("formatLicenseResult explains valid and invalid states", () => {
  const valid = verifyLicense(signLicense({ privateKey: pair.privateKey, payload: { licenseId: "lic_9" } }).key, { publicKey: pair.publicKeyPem });
  assert.match(formatLicenseResult(valid), /active \(lic_9\)/);
  const absent = verifyLicense("", { publicKey: pair.publicKeyPem });
  assert.match(formatLicenseResult(absent), /not active/);
  assert.match(formatLicenseResult(absent), /Free features remain available/);
});
