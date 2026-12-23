// Installed only in the Android WebView. Missing hooks keep the native connection bar.
function installViewer(css) {
  if (typeof window.flowSetFold !== "function") return null;
  const board = document.querySelector("main");
  const menu = board?.querySelector("#toolbar #barMenu");
  const more = board?.querySelector("#barMore");
  const finish = menu?.querySelector("#finish");
  if (!board?.querySelector("canvas#space") || !more || !finish) return false;
  const theme = () => document.body.classList.contains("rack") ? "light" : "dark";
  if (board.classList.contains("androidViewer")) return theme();

  const style = document.createElement("style");
  style.textContent = css;
  document.head.appendChild(style);
  if (!style.sheet) return false;

  function action(name, label, path) {
    const button = document.createElement("button");
    button.type = "button";
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 20 20");
    svg.setAttribute("aria-hidden", "true");
    const icon = document.createElementNS(svg.namespaceURI, "path");
    icon.setAttribute("d", path);
    svg.appendChild(icon);
    button.append(svg, label);
    button.addEventListener("click", () => location.href = "relaycomb://viewer/" + name);
    (menu.querySelector('form[action="/logout"]') || finish).before(button);
    return button;
  }
  action("switch", "切换服务器", "M3 6h14l-3-3m3 11H3l3 3");
  const update = action("updates", "查看应用更新", "M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4");
  update.hidden = true;
  finish.addEventListener("click", () => location.href = "relaycomb://viewer/theme");
  const label = more.getAttribute("aria-label") || "更多操作";
  window.relaycombInsets = (top, bottom, available) => {
    board.style.setProperty("--system-top", top + "px");
    board.style.setProperty("--system-bottom", bottom + "px");
    update.hidden = !available;
    more.classList.toggle("androidUpdate", available);
    more.setAttribute("aria-label", available ? "更多操作，有应用更新" : label);
  };
  board.classList.add("androidViewer");
  return theme();
}
