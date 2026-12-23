#!/usr/bin/env node
"use strict";

const path = require("node:path");
const { scanWorkspace, formatReportText } = require("./scanner");

function usage() {
  return [
    "Env Guard CLI (free core rules, no license needed)",
    "",
    "Usage:",
    "  node lib/cli.js scan [directory] [--json]",
    "",
    "Exit codes: 0 = no errors, 1 = one or more error findings, 2 = usage error.",
    "Pro features (custom rules, ignore lists, report export, .env.example generation) are VS Code commands only.",
  ].join("\n");
}

function main(argv) {
  const args = argv.slice(2);
  const command = args[0];
  if (!command || command === "--help" || command === "-h") {
    console.log(usage());
    return 0;
  }
  if (command !== "scan") {
    console.error(`Unknown command: ${command}\n\n${usage()}`);
    return 2;
  }
  const rest = args.slice(1);
  const asJson = rest.includes("--json");
  const positional = rest.filter((a) => !a.startsWith("--"));
  const target = path.resolve(positional[0] || ".");
  const report = scanWorkspace(target, {});
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatReportText(report));
  }
  return report.summary.errors > 0 ? 1 : 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv);
  } catch (err) {
    console.error(`Env Guard CLI failed: ${err && err.message ? err.message : String(err)}`);
    process.exitCode = 2;
  }
}

module.exports = { main, usage };
