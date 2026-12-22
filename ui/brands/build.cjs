const fs = require("node:fs");
const path = require("node:path");

function uri(file, format) {
  const data = fs.readFileSync(path.join(__dirname, file));
  return "data:image/" + format + ";base64," + data.toString("base64");
}

// Each <img> gives the SVG a separate document, so repeated gradient IDs
// are scoped to one icon. The visible runtime name supplies the label.
function icon(name) {
  const src = uri(name + ".svg", "svg+xml");
  return '<img src="' + src + '" alt="" aria-hidden="true">';
}

// Vendored Lobe Icons. This list is deliberately independent of remote input.
const brands = {};
for (const key of ["codex", "claude", "antigravity", "gemini", "kimi", "qwen", "amp", "openclaw"])
  brands[key] = icon(key + "-color");
for (const key of ["cursor", "opencode", "pi", "cline", "goose", "windsurf"])
  brands[key] = icon(key);
brands.copilot = icon("githubcopilot");
brands.hermes = icon("hermesagent");
module.exports = { brands, relaycomb: uri("relaycomb.png", "png") };
