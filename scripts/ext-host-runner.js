// Extension-host smoke runner for `code --extensionTestsPath`.
// Activates the development extension and verifies command registration.
const assert = require("node:assert/strict");
const fs = require("node:fs");

exports.run = async () => {
  const vscode = require("vscode");
  const extension = vscode.extensions.getExtension("vatra-app.vatra-vscode");
  assert.ok(extension, "vatra-app.vatra-vscode extension not found");
  await extension.activate();
  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes("vatra.doctor"), "vatra.doctor not registered");
  assert.ok(
    commands.includes("vatra.showOutput"),
    "vatra.showOutput not registered",
  );
  const out = process.env.VATRA_SMOKE_RESULT;
  if (out) {
    fs.writeFileSync(out, JSON.stringify({ ok: true, commands: ["vatra.doctor", "vatra.showOutput"] }));
  }
};
