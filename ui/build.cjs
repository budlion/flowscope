const fs = require("fs");
process.chdir(__dirname);
const {brands, relaycomb} = require("./brands/build.cjs");
const page = fs
  .readFileSync("page.html", "utf8")
  .replace("<!--BRAND_LICENSE-->", () => "<!-- Lobe Icons\n" + fs.readFileSync("brands/LICENSE", "utf8") + "\n-->")
  .replace("/*BRANDS*/", () => "const brands = " + JSON.stringify(brands) + ";")
  .replace("APPICON", () => relaycomb)
  .replace("<!--REVIEW-->", () => fs.readFileSync("review.html", "utf8"))
  .replace("/*REVIEW*/", () => ["delivery.js", "attention.js", "batch.js", "brief.js", "review.js"].map(f=>fs.readFileSync(f,"utf8")).join("\n"))
  .replace("/*OPS*/", () => ["ledger.js","operations.js"].map(f=>fs.readFileSync(f,"utf8")).join("\n"))
  .replace("/*RECAP*/", () => ["recap.js","insights.js","history.js"].map(f=>fs.readFileSync(f,"utf8")).join("\n"))
  .replace("/*JOINS*/", () => fs.readFileSync("joins.js", "utf8"))
  .replace("/*CONSOLE_CSS*/", () => ["console.css", "joins.css", "tooltip.css","review.css","delivery.css","toolbar.css","glass.css","usage.css","spotlight.css","operations.css","attention.css","batch.css","brief.css","navigator.css","fold.css","trail.css"].map(f=>fs.readFileSync(f,"utf8")).join("\n"))
  .replace("/*CONSOLE_JS*/", () => fs.readFileSync("console.js", "utf8"))
  .replace("/*GRAPH*/", () => fs.readFileSync("graph.js", "utf8"))
  .replace("/*HIVE*/", () => fs.readFileSync("overview.js", "utf8"))
  .replace("/*WORKSPACE*/", () => ["workspace.js","fold.js"].map(f=>fs.readFileSync(f,"utf8")).join("\n"))
  .replace("/*TOOLTIP*/", () => fs.readFileSync("tooltip.js", "utf8"))
  .replace("/*TOOLBAR*/", () => fs.readFileSync("toolbar.js", "utf8"))
  .replace("/*USAGE*/", () => fs.readFileSync("usage.js", "utf8"))
  .replace("/*FLOW*/", () => ["spotlight.js","navigator.js","trail.js","flow.js"].map(f=>fs.readFileSync(f,"utf8")).join("\n"));
fs.writeFileSync("../src/index.html", page);
for (const f of ["monitor.py", "fs_sync.py", "fs_harness.py", "fs_extra.py", "fs_usage.py", "fs_engineering.py", "fs_ops.py", "fs_history.py", "index.html", "bridge.js"])
  fs.copyFileSync("../src/" + f, "../plugins/relaycomb/" + f);
fs.copyFileSync("NOTICE.txt", "../plugins/relaycomb/legal/NOTICE.txt");
