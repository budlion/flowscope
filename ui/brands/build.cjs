const fs = require("node:fs");
const path = require("node:path");

function uri(file, format) {
  const data = fs.readFileSync(path.join(__dirname, file));
  return "data:image/" + format + ";base64," + data.toString("base64");
}

// Each <img> gives the SVG a separate document, so repeated gradient IDs
// are scoped to one icon. The visible runtime name supplies the label.
function icon(name) {
  const src = uri(name + "-color.svg", "svg+xml");
  return '<img src="' + src + '" alt="" aria-hidden="true">';
}

module.exports = {
  codex: icon("codex"),
  claude: icon("claude"),
  flowscope: uri("flowscope.png", "png"),
};
