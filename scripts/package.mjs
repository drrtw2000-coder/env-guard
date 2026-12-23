#!/usr/bin/env node
/**
 * Zero-dependency VSIX packager for Env Guard.
 * Writes a standard Office/VSIX ZIP (deflate + CRC32) using only Node built-ins,
 * then re-opens the archive and validates every entry and required VSIX part.
 *
 *   node scripts/package.mjs [--out <file.vsix>]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateRawSync, inflateRawSync } from "node:zlib";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function dosDateTime(date) {
  const year = Math.max(1980, date.getFullYear());
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((Math.floor(date.getSeconds() / 2)) & 0x1f);
  const day = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time, day };
}

export function buildZip(entries, date = new Date()) {
  const dos = dosDateTime(date);
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const seen = new Set();
  for (const entry of entries) {
    const name = String(entry.name);
    if (!name || name.startsWith("/") || name.includes("\\") || name.split("/").includes("..")) {
      throw new Error(`Unsafe ZIP entry name: ${name}`);
    }
    if (seen.has(name)) throw new Error(`Duplicate ZIP entry name: ${name}`);
    seen.add(name);
    const nameBuf = Buffer.from(name, "utf8");
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), "utf8");
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dos.time, 10);
    local.writeUInt16LE(dos.day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dos.time, 12);
    central.writeUInt16LE(dos.day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);
    offset += local.length + nameBuf.length + body.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

export function readZip(buffer) {
  let eocdAt = -1;
  const minPos = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= minPos; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocdAt = i;
      break;
    }
  }
  if (eocdAt === -1) throw new Error("ZIP end-of-central-directory record not found");
  const total = buffer.readUInt16LE(eocdAt + 10);
  const cdSize = buffer.readUInt32LE(eocdAt + 12);
  const cdOffset = buffer.readUInt32LE(eocdAt + 16);
  if (cdOffset + cdSize > buffer.length) throw new Error("ZIP central directory is out of bounds");
  const entries = new Map();
  let pos = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (buffer.readUInt32LE(pos) !== 0x02014b50) throw new Error("Invalid ZIP central directory entry");
    const flags = buffer.readUInt16LE(pos + 8);
    const method = buffer.readUInt16LE(pos + 10);
    const crc = buffer.readUInt32LE(pos + 16);
    const compSize = buffer.readUInt32LE(pos + 20);
    const uncompSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString("utf8", pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if ((flags & 0x0001) !== 0) throw new Error(`Encrypted ZIP entry is not supported: ${name}`);
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`Invalid local header for ${name}`);
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const localName = buffer.toString("utf8", localOffset + 30, localOffset + 30 + localNameLen);
    if (localName !== name) throw new Error(`Local header name mismatch for ${name}`);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compSize > buffer.length) throw new Error(`Entry data out of bounds: ${name}`);
    const body = buffer.subarray(dataStart, dataStart + compSize);
    let data;
    if (method === 0) data = Buffer.from(body);
    else if (method === 8) data = inflateRawSync(body);
    else throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    if (data.length !== uncompSize) throw new Error(`Size mismatch for ${name}`);
    if (crc32(data) !== crc) throw new Error(`CRC mismatch for ${name}`);
    entries.set(name, { data, method });
  }
  if (pos !== cdOffset + cdSize) throw new Error("ZIP central directory size mismatch");
  return entries;
}

function xmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildVsixManifest(pkg) {
  const tags = Array.isArray(pkg.keywords) ? pkg.keywords.join(",") : "";
  const categories = Array.isArray(pkg.categories) ? pkg.categories.join(",") : "";
  const engine = (pkg.engines && pkg.engines.vscode) || "^1.85.0";
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011" xmlns:d="http://schemas.microsoft.com/developer/vsx-schema-design/2011">',
    "  <Metadata>",
    `    <Identity Language="en-US" Id="${xmlEscape(pkg.name)}" Version="${xmlEscape(pkg.version)}" Publisher="${xmlEscape(pkg.publisher)}" />`,
    `    <DisplayName>${xmlEscape(pkg.displayName)}</DisplayName>`,
    `    <Description xml:space="preserve">${xmlEscape(pkg.description)}</Description>`,
    `    <Tags>${xmlEscape(tags)}</Tags>`,
    `    <Categories>${xmlEscape(categories)}</Categories>`,
    "    <GalleryFlags>Public</GalleryFlags>",
    "    <Properties>",
    `      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="${xmlEscape(engine)}" />`,
    '      <Property Id="Microsoft.VisualStudio.Code.ExtensionDependencies" Value="" />',
    '      <Property Id="Microsoft.VisualStudio.Code.ExtensionPack" Value="" />',
    '      <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace" />',
    '      <Property Id="Microsoft.VisualStudio.Code.PreRelease" Value="false" />',
    "    </Properties>",
    "  </Metadata>",
    "  <Installation>",
    '    <InstallationTarget Id="Microsoft.VisualStudio.Code" />',
    "  </Installation>",
    "  <Dependencies />",
    "  <Assets>",
    '    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />',
    '    <Asset Type="Microsoft.VisualStudio.Services.Content.Changelog" Path="extension/CHANGELOG.md" Addressable="true" />',
    '    <Asset Type="Microsoft.VisualStudio.Services.Content.License" Path="extension/LICENSE" Addressable="true" />',
    '    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />',
    "  </Assets>",
    "</PackageManifest>",
    "",
  ].join("\n");
}

export function buildContentTypes() {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '  <Default Extension=".json" ContentType="application/json" />',
    '  <Default Extension=".js" ContentType="application/javascript" />',
    '  <Default Extension=".md" ContentType="text/markdown" />',
    '  <Default Extension=".vsixmanifest" ContentType="text/xml" />',
    '  <Default Extension=".xml" ContentType="text/xml" />',
    '  <Override PartName="/extension/LICENSE" ContentType="text/plain" />',
    "</Types>",
    "",
  ].join("\n");
}

export const REQUIRED_ENTRIES = [
  "[Content_Types].xml",
  "extension.vsixmanifest",
  "extension/package.json",
  "extension/extension.js",
  "extension/README.md",
  "extension/CHANGELOG.md",
  "extension/LICENSE",
  "extension/lib/env.js",
  "extension/lib/rules.js",
  "extension/lib/gitignore.js",
  "extension/lib/scanner.js",
  "extension/lib/license.js",
  "extension/lib/pro.js",
];

function readPackage(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
}

export function collectEntries(root = ROOT) {
  const pkg = readPackage(root);
  for (const field of ["name", "displayName", "version", "publisher", "engines", "main", "contributes"]) {
    if (!pkg[field]) throw new Error(`package.json is missing required field: ${field}`);
  }
  const extensionFiles = [
    "package.json",
    "extension.js",
    "README.md",
    "CHANGELOG.md",
    "LICENSE",
    "lib/env.js",
    "lib/rules.js",
    "lib/gitignore.js",
    "lib/scanner.js",
    "lib/license.js",
    "lib/pro.js",
  ];
  const entries = [];
  for (const rel of extensionFiles) {
    const file = path.join(root, ...rel.split("/"));
    if (!fs.existsSync(file)) throw new Error(`Missing required extension file: ${rel}`);
    entries.push({ name: `extension/${rel}`, data: fs.readFileSync(file) });
  }
  entries.push({ name: "[Content_Types].xml", data: Buffer.from(buildContentTypes(), "utf8") });
  entries.push({ name: "extension.vsixmanifest", data: Buffer.from(buildVsixManifest(pkg), "utf8") });
  return { pkg, entries };
}

export function validateVsix(buffer, pkg) {
  const zip = readZip(buffer);
  const missing = REQUIRED_ENTRIES.filter((name) => !zip.has(name));
  if (missing.length > 0) throw new Error(`VSIX is missing entries: ${missing.join(", ")}`);
  for (const name of REQUIRED_ENTRIES) {
    if (!zip.get(name).data || zip.get(name).data.length === 0) throw new Error(`VSIX entry is empty: ${name}`);
  }
  const manifest = zip.get("extension.vsixmanifest").data.toString("utf8");
  for (const needle of [`Id="${pkg.name}"`, `Version="${pkg.version}"`, "PackageManifest", "Microsoft.VisualStudio.Code.Manifest"]) {
    if (!manifest.includes(needle)) throw new Error(`extension.vsixmanifest is missing expected content: ${needle}`);
  }
  const shippedPkg = JSON.parse(zip.get("extension/package.json").data.toString("utf8"));
  if (shippedPkg.name !== pkg.name || shippedPkg.version !== pkg.version) throw new Error("Packaged package.json does not match source package.json");
  const contentTypes = zip.get("[Content_Types].xml").data.toString("utf8");
  if (!contentTypes.includes('Extension=".vsixmanifest"')) throw new Error("[Content_Types].xml does not cover extension.vsixmanifest");
  for (const [name, entry] of zip) {
    if (!name.startsWith("extension/")) continue;
    if (/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(entry.data.toString("utf8"))) {
      throw new Error(`Refusing to ship private key material in ${name}`);
    }
  }
  return zip;
}

export function createVsix(root = ROOT, outFile = null) {
  const { pkg, entries } = collectEntries(root);
  const buffer = buildZip(entries);
  validateVsix(buffer, pkg);
  const target = outFile || path.join(root, "dist", `${pkg.name}-${pkg.version}.vsix`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  const roundTrip = validateVsix(fs.readFileSync(target), pkg);
  return { target, pkg, buffer, entries: roundTrip };
}

function main() {
  const argv = process.argv.slice(2);
  let outFile = null;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--out") outFile = argv[++i];
    else if (argv[i] === "--help" || argv[i] === "-h") {
      console.log("Usage: node scripts/package.mjs [--out <file.vsix>]");
      return;
    } else {
      console.error(`Unknown argument: ${argv[i]}`);
      process.exitCode = 2;
      return;
    }
  }
  const { target, pkg, buffer, entries } = createVsix(ROOT, outFile);
  console.log(`Built ${path.relative(ROOT, target)} (${buffer.length} bytes, ${entries.size} entries)`);
  console.log(`Identity: ${pkg.name} ${pkg.version}, publisher ${pkg.publisher}`);
  for (const name of [...entries.keys()].sort()) {
    console.log(`  ok  ${name} (${entries.get(name).data.length} bytes)`);
  }
  console.log("Validation passed: all entries re-opened, CRCs verified, manifest and required VSIX parts present.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    main();
  } catch (err) {
    console.error(`Package failed: ${err && err.message ? err.message : String(err)}`);
    process.exitCode = 1;
  }
}
