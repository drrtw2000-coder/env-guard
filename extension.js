"use strict";

const os = require("node:os");
const path = require("node:path");
const vscode = require("vscode");
const pkg = require("./package.json");
const { DEFAULT_EXCLUDED_DIRS, scanWorkspace, combineReports, formatReportText, isEnvFileName } = require("./lib/scanner");
const { verifyLicense, formatLicenseResult } = require("./lib/license");
const { buildExportMarkdown, buildExportJson, generateExample } = require("./lib/pro");

const SOURCE = "Env Guard";
const CONFIG_SECTION = "envGuard";

let diagnostics = null;
let statusBar = null;
let output = null;
let lastReport = null;
let uriByFile = new Map();
let scanTimer = null;
let disposed = false;

function getConfig() {
  return vscode.workspace.getConfiguration(CONFIG_SECTION);
}

function getProState(cfg) {
  const config = cfg || getConfig();
  const result = verifyLicense(config.get("pro.licenseKey", ""));
  if (!result.valid) return { licensed: false, result, customPatterns: [], ignoreKeys: [] };
  const ignoreKeys = config.get("pro.ignoreKeys", []);
  return {
    licensed: true,
    result,
    customPatterns: config.get("pro.customPatterns", []),
    ignoreKeys: Array.isArray(ignoreKeys) ? ignoreKeys : [],
  };
}

function workspaceLabels(folders) {
  if (folders.length <= 1) return folders.map(() => "");
  const counts = new Map();
  for (const folder of folders) counts.set(folder.name, (counts.get(folder.name) || 0) + 1);
  const used = new Map();
  return folders.map((folder) => {
    if (counts.get(folder.name) === 1) return folder.name;
    const n = (used.get(folder.name) || 0) + 1;
    used.set(folder.name, n);
    return `${folder.name} (${n})`;
  });
}

function publishDiagnostics(report) {
  if (!diagnostics) return;
  diagnostics.clear();
  const Severity = vscode.DiagnosticSeverity;
  for (const file of report.files) {
    const uri = uriByFile.get(file.file);
    if (!uri) continue;
    const items = [];
    for (const issue of file.issues) {
      const line = Math.max(0, (issue.line || 1) - 1);
      const range = new vscode.Range(line, 0, line, 10000);
      const severity = issue.severity === "error" ? Severity.Error : issue.severity === "warning" ? Severity.Warning : Severity.Information;
      const diagnostic = new vscode.Diagnostic(range, issue.message, severity);
      diagnostic.source = SOURCE;
      diagnostic.code = issue.code;
      items.push(diagnostic);
    }
    diagnostics.set(uri, items);
  }
}

function updateStatusBar(report, pro) {
  if (!statusBar) return;
  const s = report.summary;
  if (s.errors > 0) {
    statusBar.text = `$(warning) Env Guard: ${s.errors} error${s.errors === 1 ? "" : "s"}`;
  } else if (s.warnings > 0) {
    statusBar.text = `$(warning) Env Guard: ${s.warnings} warning${s.warnings === 1 ? "" : "s"}`;
  } else if (s.files === 0) {
    statusBar.text = "$(shield) Env Guard: no .env files";
  } else {
    statusBar.text = "$(shield) Env Guard: clean";
  }
  statusBar.tooltip = `Env Guard: ${s.files} file(s), ${s.errors} error(s), ${s.warnings} warning(s), ${s.infos} info. Pro: ${pro.licensed ? "active" : "inactive (free features only)"}. Click for the report.`;
}

function scanAll(options = {}) {
  const folders = vscode.workspace.workspaceFolders || [];
  if (folders.length === 0) {
    lastReport = null;
    uriByFile = new Map();
    if (diagnostics) diagnostics.clear();
    if (statusBar) {
      statusBar.text = "$(shield) Env Guard";
      statusBar.tooltip = "Env Guard: open a folder to scan .env files. Click for details.";
    }
    if (!options.silent) vscode.window.showInformationMessage("Env Guard: open a folder or workspace first.");
    return null;
  }
  try {
    const cfg = getConfig();
    const pro = getProState(cfg);
    const excludeDirs = cfg.get("exclude", DEFAULT_EXCLUDED_DIRS);
    const labels = workspaceLabels(folders);
    const parts = [];
    const map = new Map();
    for (let i = 0; i < folders.length; i += 1) {
      const folder = folders[i];
      const report = scanWorkspace(folder.uri.fsPath, {
        excludeDirs,
        customPatterns: pro.licensed ? pro.customPatterns : [],
        ignoreKeys: pro.licensed ? pro.ignoreKeys : [],
      });
      const label = labels[i];
      const prefix = label ? `${label}/` : "";
      parts.push({ label, report });
      for (const file of report.files) {
        map.set(`${prefix}${file.file}`, vscode.Uri.joinPath(folder.uri, ...file.file.split("/")));
      }
    }
    const combined = combineReports(parts);
    combined.pro = { active: pro.licensed, status: pro.result.status };
    lastReport = combined;
    uriByFile = map;
    publishDiagnostics(combined);
    updateStatusBar(combined, pro);
    return combined;
  } catch (err) {
    const message = err && err.message ? err.message : String(err);
    if (output) output.appendLine(`Scan failed: ${message}`);
    if (statusBar) {
      statusBar.text = "$(error) Env Guard: scan failed";
      statusBar.tooltip = "Env Guard scan failed. Open the Env Guard output channel for details.";
    }
    if (!options.silent) vscode.window.showErrorMessage("Env Guard scan failed. See the Env Guard output channel for details.");
    return null;
  }
}

function scheduleScan() {
  if (disposed) return;
  if (scanTimer) clearTimeout(scanTimer);
  scanTimer = setTimeout(() => {
    scanTimer = null;
    if (!disposed) scanAll({ silent: true });
  }, 400);
}

async function requirePro(feature) {
  const result = verifyLicense(getConfig().get("pro.licenseKey", ""));
  if (result.valid) return result;
  const reason = result.status === "absent"
    ? `${feature} is an Env Guard Pro feature. Add your license key in settings to use it. Free scanning stays available without a key.`
    : `${feature} needs a valid Env Guard Pro license. ${result.reason} Free scanning stays available.`;
  const choice = await vscode.window.showWarningMessage(reason, "Open License Setting");
  if (choice === "Open License Setting") {
    await vscode.commands.executeCommand("workbench.action.openSettings", "envGuard.pro.licenseKey");
  }
  return null;
}

async function pickAndRevealIssue(report) {
  if (!report || report.issues.length === 0) return;
  const items = report.issues.slice(0, 200).map((issue, idx) => ({
    label: `${String(issue.severity || "info").toUpperCase()} ${issue.file}:${issue.line || 1}`,
    description: issue.code,
    detail: issue.message,
    idx,
  }));
  const pick = await vscode.window.showQuickPick(items, { placeHolder: "Select an issue to open", matchOnDetail: true });
  if (!pick) return;
  const issue = report.issues[pick.idx];
  const uri = uriByFile.get(issue.file);
  if (!uri) return;
  const line = Math.max(0, (issue.line || 1) - 1);
  try {
    await vscode.window.showTextDocument(uri, { selection: new vscode.Range(line, 0, line, 0), preview: true });
  } catch {
    vscode.window.showWarningMessage(`Env Guard: could not open ${issue.file}.`);
  }
}

async function commandScan() {
  const report = scanAll({ silent: true });
  if (!report) return;
  const s = report.summary;
  const message = `Env Guard: ${s.files} file(s) scanned, ${s.errors} error(s), ${s.warnings} warning(s), ${s.infos} info.`;
  if (s.errors > 0 || s.warnings > 0) {
    const choice = await vscode.window.showWarningMessage(message, "Show Report");
    if (choice === "Show Report") await vscode.commands.executeCommand("envGuard.showReport");
  } else {
    vscode.window.showInformationMessage(message);
  }
}

async function commandShowReport() {
  let report = lastReport;
  if (!report) report = scanAll({ silent: true });
  if (!report) {
    vscode.window.showInformationMessage("Env Guard: nothing to report yet. Open a folder first.");
    return;
  }
  output.clear();
  output.appendLine(formatReportText(report));
  if (lastReport && lastReport.pro && !lastReport.pro.active) {
    output.appendLine("Pro features are inactive (no valid license key). Custom rules and ignore lists are not applied.");
  }
  output.show(true);
  const actions = [];
  if (report.issues.length > 0) actions.push("Go to Issue");
  actions.push("Rescan");
  const choice = await vscode.window.showInformationMessage(
    `Env Guard: ${report.summary.errors} error(s), ${report.summary.warnings} warning(s) across ${report.summary.files} file(s).`,
    ...actions
  );
  if (choice === "Go to Issue") {
    await pickAndRevealIssue(report);
  } else if (choice === "Rescan") {
    const fresh = scanAll({ silent: true });
    if (fresh) {
      output.clear();
      output.appendLine(formatReportText(fresh));
    }
  }
}

async function commandLicenseStatus() {
  const result = verifyLicense(getConfig().get("pro.licenseKey", ""));
  if (result.valid) {
    const p = result.payload;
    const expiry = p.expiresAt ? ` Expires ${p.expiresAt}.` : " No expiry.";
    vscode.window.showInformationMessage(`Env Guard Pro is active (license ${p.licenseId}).${expiry} Verification is offline; no data is sent anywhere.`);
    return;
  }
  const choice = await vscode.window.showWarningMessage(formatLicenseResult(result), "Open License Setting");
  if (choice === "Open License Setting") {
    await vscode.commands.executeCommand("workbench.action.openSettings", "envGuard.pro.licenseKey");
  }
}

async function commandExportReportPro() {
  const license = await requirePro("Exporting a report");
  if (!license) return;
  const report = scanAll({ silent: true });
  if (!report) {
    vscode.window.showInformationMessage("Env Guard: open a folder first.");
    return;
  }
  const folders = vscode.workspace.workspaceFolders || [];
  const defaultUri = folders.length > 0
    ? vscode.Uri.joinPath(folders[0].uri, "env-guard-report.md")
    : vscode.Uri.file(path.join(os.homedir(), "env-guard-report.md"));
  const target = await vscode.window.showSaveDialog({
    defaultUri,
    saveLabel: "Export Env Guard Report",
    filters: { Markdown: ["md"], JSON: ["json"] },
  });
  if (!target) return;
  const isJson = target.fsPath.toLowerCase().endsWith(".json");
  const meta = { date: new Date().toISOString(), version: pkg.version, licenseId: license.payload.licenseId };
  const content = isJson ? buildExportJson(report, meta) : buildExportMarkdown(report, meta);
  try {
    await vscode.workspace.fs.writeFile(target, Buffer.from(content, "utf8"));
    vscode.window.showInformationMessage(`Env Guard Pro report saved to ${path.basename(target.fsPath)}. Secret values are not included.`);
  } catch (err) {
    vscode.window.showErrorMessage(`Env Guard: could not save report (${err && err.message ? err.message : "write failed"}).`);
  }
}

async function commandGenerateExamplePro() {
  const license = await requirePro("Generating .env.example");
  if (!license) return;
  const report = scanAll({ silent: true });
  if (!report) {
    vscode.window.showInformationMessage("Env Guard: open a folder first.");
    return;
  }
  const candidates = report.files.filter((f) => !f.template);
  if (candidates.length === 0) {
    vscode.window.showInformationMessage("Env Guard: no non-template .env files found to convert.");
    return;
  }
  const pick = await vscode.window.showQuickPick(
    candidates.map((f) => ({ label: f.file, description: `${f.entryCount} variable(s)` })),
    { placeHolder: "Select a .env file to turn into a redacted .env.example" }
  );
  if (!pick) return;
  const sourceUri = uriByFile.get(pick.label);
  if (!sourceUri) return;
  let content = "";
  try {
    content = Buffer.from(await vscode.workspace.fs.readFile(sourceUri)).toString("utf8");
  } catch {
    vscode.window.showErrorMessage(`Env Guard: could not read ${pick.label}.`);
    return;
  }
  const generated = generateExample(content, { sourceName: path.posix.basename(pick.label) });
  const targetUri = vscode.Uri.file(path.join(path.dirname(sourceUri.fsPath), ".env.example"));
  let exists = false;
  try {
    await vscode.workspace.fs.stat(targetUri);
    exists = true;
  } catch {
    exists = false;
  }
  if (exists) {
    const answer = await vscode.window.showWarningMessage(".env.example already exists in that folder. Replace it?", { modal: true }, "Replace");
    if (answer !== "Replace") return;
  }
  try {
    await vscode.workspace.fs.writeFile(targetUri, Buffer.from(generated.content, "utf8"));
    await vscode.window.showTextDocument(targetUri, { preview: true });
    vscode.window.showInformationMessage(
      `Env Guard Pro: wrote .env.example with ${generated.keyCount} key(s); ${generated.redactedKeys.length} secret-looking value(s) blanked. Review before committing.`
    );
  } catch (err) {
    vscode.window.showErrorMessage(`Env Guard: could not write .env.example (${err && err.message ? err.message : "write failed"}).`);
  }
}

function registerCommand(context, id, fn) {
  const disposable = vscode.commands.registerCommand(id, async (...args) => {
    try {
      await fn(...args);
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      if (output) output.appendLine(`Command ${id} failed: ${message}`);
      vscode.window.showErrorMessage(`Env Guard command failed: ${message}`);
    }
  });
  context.subscriptions.push(disposable);
}

function activate(context) {
  disposed = false;
  diagnostics = vscode.languages.createDiagnosticCollection("envGuard");
  output = vscode.window.createOutputChannel("Env Guard");
  statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBar.command = "envGuard.showReport";
  statusBar.show();
  context.subscriptions.push(diagnostics, output, statusBar);

  registerCommand(context, "envGuard.scan", commandScan);
  registerCommand(context, "envGuard.showReport", commandShowReport);
  registerCommand(context, "envGuard.licenseStatus", commandLicenseStatus);
  registerCommand(context, "envGuard.pro.exportReport", commandExportReportPro);
  registerCommand(context, "envGuard.pro.generateExample", commandGenerateExamplePro);

  for (const glob of ["**/.env*", "**/.gitignore"]) {
    const watcher = vscode.workspace.createFileSystemWatcher(glob);
    context.subscriptions.push(watcher);
    context.subscriptions.push(watcher.onDidCreate(scheduleScan));
    context.subscriptions.push(watcher.onDidChange(scheduleScan));
    context.subscriptions.push(watcher.onDidDelete(scheduleScan));
  }
  context.subscriptions.push(vscode.workspace.onDidSaveTextDocument((doc) => {
    if (!getConfig().get("scanOnSave", true)) return;
    const name = path.basename(doc.uri.fsPath);
    if (isEnvFileName(name) || name === ".gitignore") scheduleScan();
  }));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration(CONFIG_SECTION)) scanAll({ silent: true });
  }));

  scanAll({ silent: true });
}

function deactivate() {
  disposed = true;
  if (scanTimer) {
    clearTimeout(scanTimer);
    scanTimer = null;
  }
  lastReport = null;
  uriByFile = new Map();
}

module.exports = { activate, deactivate };
