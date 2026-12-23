"use strict";

const { createPublicKey, verify } = require("node:crypto");

const KEY_PREFIX = "EG1";
const PRODUCT = "env-guard";
const TIER = "pro";
const PUBLIC_KEY_PLACEHOLDER = "UNCONFIGURED_PUBLIC_KEY";

// Owner Ed25519 public key for Env Guard Pro offline licenses.
// Keep the private key offline (local-only, backed up by owner). See tools/keygen.mjs.
const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAiFwij2vQBDeQFb0mKOmlPAGuenI+hW2wiYBzcuWsk9Q=
-----END PUBLIC KEY-----`;

function b64urlDecode(text) {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error("invalid base64url");
  const pad = text.length % 4;
  if (pad === 1) throw new Error("invalid base64url length");
  const padded = text + "=".repeat((4 - pad) % 4);
  return Buffer.from(padded.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

function fail(status, reason, payload = null) {
  return { valid: false, status, reason, payload };
}

function verifyLicense(key, options = {}) {
  const raw = String(key ?? "").trim();
  if (raw === "") return fail("absent", "No license key configured.");
  const parts = raw.split(".");
  if (parts.length !== 3 || parts[0] !== KEY_PREFIX) {
    return fail("invalid", "License key is not in EG1.<payload>.<signature> format.");
  }
  let payload;
  let signature;
  try {
    payload = JSON.parse(b64urlDecode(parts[1]).toString("utf8"));
    signature = b64urlDecode(parts[2]);
  } catch {
    return fail("invalid", "License key payload or signature is not valid base64url/JSON.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return fail("invalid", "License key payload is not an object.");
  }
  const publicKeyInput = String(options.publicKey ?? LICENSE_PUBLIC_KEY ?? "").trim();
  if (publicKeyInput === "" || publicKeyInput === PUBLIC_KEY_PLACEHOLDER || !publicKeyInput.includes("BEGIN PUBLIC KEY")) {
    return fail("unconfigured", "License public key is not configured in this build, so Pro licenses cannot be activated. Free features remain available.");
  }
  let keyObject;
  try {
    keyObject = createPublicKey(publicKeyInput);
  } catch {
    return fail("unconfigured", "Configured license public key is not a valid PEM public key.");
  }
  let signatureOk = false;
  try {
    signatureOk = verify(null, Buffer.from(`${parts[0]}.${parts[1]}`, "ascii"), keyObject, signature);
  } catch {
    signatureOk = false;
  }
  if (!signatureOk) return fail("invalid", "License signature is not valid for this build's public key.");
  if (payload.v !== 1) return fail("invalid", "Unsupported license version.", payload);
  if (payload.product !== PRODUCT) return fail("invalid", "License key is for a different product.", payload);
  if (payload.tier !== TIER) return fail("invalid", "License key is not a Pro license.", payload);
  const now = typeof options.now === "number" ? options.now : Date.now();
  if (payload.expiresAt != null) {
    const expiry = Date.parse(payload.expiresAt);
    if (!Number.isFinite(expiry)) return fail("invalid", "License expiry date is invalid.", payload);
    if (now > expiry) return fail("expired", `License expired on ${payload.expiresAt}.`, payload);
  }
  const clean = {
    v: 1,
    product: PRODUCT,
    tier: TIER,
    licenseId: typeof payload.licenseId === "string" ? payload.licenseId : "unknown",
    issuedAt: typeof payload.issuedAt === "string" ? payload.issuedAt : null,
    expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : null,
  };
  return { valid: true, status: "valid", reason: "License valid.", payload: clean };
}

function formatLicenseResult(result) {
  if (result && result.valid) {
    const id = result.payload && result.payload.licenseId ? ` (${result.payload.licenseId})` : "";
    return `Env Guard Pro is active${id}.`;
  }
  return `Env Guard Pro is not active: ${(result && result.reason) || "License check failed."} Free features remain available.`;
}

module.exports = {
  KEY_PREFIX,
  PRODUCT,
  TIER,
  PUBLIC_KEY_PLACEHOLDER,
  LICENSE_PUBLIC_KEY,
  verifyLicense,
  formatLicenseResult,
};
