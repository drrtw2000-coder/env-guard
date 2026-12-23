"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { generateKeyPairSync, sign } = require("node:crypto");

function makeTempDir(prefix = "env-guard-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeTree(root, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, ...rel.split("/"));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function makeKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(), privateKey };
}

function signLicense({ privateKey, payload = {}, prefix = "EG1" } = {}) {
  const full = {
    v: 1,
    product: "env-guard",
    tier: "pro",
    licenseId: "lic_test",
    issuedAt: "2026-01-01T00:00:00.000Z",
    expiresAt: null,
    ...payload,
  };
  const payloadPart = Buffer.from(JSON.stringify(full), "utf8").toString("base64url");
  const signature = sign(null, Buffer.from(`${prefix}.${payloadPart}`, "ascii"), privateKey).toString("base64url");
  return { key: `${prefix}.${payloadPart}.${signature}`, payload: full, payloadPart, signature };
}

module.exports = { makeTempDir, writeTree, cleanup, makeKeyPair, signLicense };
