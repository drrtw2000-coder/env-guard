#!/usr/bin/env node
/**
 * Owner-only helper: generate an Ed25519 keypair for Env Guard Pro offline licenses.
 * The private key is never bundled into the extension. Keep it offline and backed up.
 *
 *   node tools/keygen.mjs --out <directory-outside-the-repo> [--force]
 *   node tools/keygen.mjs                      # print both PEMs to stdout only
 */
import fs from "node:fs";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";

function parseArgs(argv) {
  const args = { out: null, force: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--out") args.out = argv[++i];
    else if (a === "--force") args.force = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else throw new Error(`Unknown argument: ${a}`);
  }
  return args;
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
    return;
  }
  if (args.help) {
    console.log("Usage: node tools/keygen.mjs [--out <directory>] [--force]");
    return;
  }
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  if (args.out) {
    const outDir = path.resolve(args.out);
    fs.mkdirSync(outDir, { recursive: true });
    const privPath = path.join(outDir, "env-guard-private.pem");
    const pubPath = path.join(outDir, "env-guard-public.pem");
    if (!args.force && (fs.existsSync(privPath) || fs.existsSync(pubPath))) {
      console.error(`Refusing to overwrite existing keys in ${outDir}. Pass --force to replace them.`);
      process.exitCode = 2;
      return;
    }
    fs.writeFileSync(privPath, privatePem, { mode: 0o600 });
    fs.writeFileSync(pubPath, publicPem, { mode: 0o644 });
    console.log(`Private key written to: ${privPath}`);
    console.log(`Public key written to:  ${pubPath}`);
    console.log("");
    console.log("Next steps:");
    console.log("1. Keep env-guard-private.pem offline and backed up. Never copy it into the extension folder or commit it.");
    console.log("2. Paste the public key PEM below into LICENSE_PUBLIC_KEY in lib/license.js (replace the placeholder), then rebuild the VSIX.");
    console.log("");
    console.log(publicPem.trim());
  } else {
    console.log("# No --out directory given: nothing was saved. Keys are printed once; copy them somewhere safe now.");
    console.log("");
    console.log("PUBLIC KEY (paste into LICENSE_PUBLIC_KEY in lib/license.js):");
    console.log(publicPem.trim());
    console.log("");
    console.log("PRIVATE KEY (owner only; keep offline, never ship):");
    console.log(privatePem.trim());
  }
}

main();
