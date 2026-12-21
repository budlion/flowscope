const fs = require("fs"),
  ts = require("typescript");
process.chdir(__dirname);
let lib =
  'const mods={},cache={};function use(n){n=n.split("/").pop();if(!cache[n]){cache[n]={};mods[n](cache[n],use)}return cache[n]}\n';
for (let file of fs
  .readdirSync("vendor")
  .filter((f) => f.endsWith(".ts"))
  .sort()) {
  const src = fs.readFileSync("vendor/" + file, "utf8");
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      removeComments: true,
    },
  }).outputText;
  lib +=
    'mods["' + file.slice(0, -3) + '"]=(exports,require)=>{' + out + "};\n";
}
const {codex, claude, flowscope} = require("./brands/build.cjs");
const page = fs
  .readFileSync("page.html", "utf8")
  .replace("<!--BRAND_LICENSE-->", () => "<!-- Lobe Icons\n" + fs.readFileSync("brands/LICENSE", "utf8") + "\n-->")
  .replace("/*BRANDS*/", () => "const brands = " + JSON.stringify({codex,claude}) + ";")
  .replace("APPICON", () => flowscope)
  .replace("<!--REVIEW-->", () => fs.readFileSync("review.html", "utf8"))
  .replace("/*REVIEW*/", () => ["delivery.js", "review.js"].map(f=>fs.readFileSync(f,"utf8")).join("\n"))
  .replace("/*RECAP*/", () => fs.readFileSync("recap.js", "utf8"))
  .replace("/*JOINS*/", () => fs.readFileSync("joins.js", "utf8"))
  .replace("/*CONSOLE_CSS*/", () => ["console.css", "joins.css", "tooltip.css","review.css","delivery.css","toolbar.css","glass.css"].map(f=>fs.readFileSync(f,"utf8")).join("\n"))
  .replace("/*CONSOLE_JS*/", () => fs.readFileSync("console.js", "utf8"))
  .replace("/*ENGINE*/", () => lib)
  .replace("/*GRAPH*/", () => fs.readFileSync("graph.js", "utf8"))
  .replace("/*HIVE*/", () => fs.readFileSync("overview.js", "utf8"))
  .replace("/*WORKSPACE*/", () => fs.readFileSync("workspace.js", "utf8"))
  .replace("/*TOOLTIP*/", () => fs.readFileSync("tooltip.js", "utf8"))
  .replace("/*TOOLBAR*/", () => fs.readFileSync("toolbar.js", "utf8"))
  .replace("/*FLOW*/", () => fs.readFileSync("flow.js", "utf8"));
fs.writeFileSync("../src/index.html", page);
for (const f of ["monitor.py", "fs_sync.py", "index.html", "bridge.js"])
  fs.copyFileSync("../src/" + f, "../plugins/flowscope/" + f);
