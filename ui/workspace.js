let primary;
function startLocal() {
  const all =
    location.hash === "#overview" ||
    (!location.hash &&
      (document.querySelector("main").dataset.hosted ||
        window.demo ||
        navigator.userAgent.includes("FlowScopeMac")));
  primary = mountBoard(all ? "@all:" : "");
  primary.start();
}
/*BOOT*/ startLocal();

// Only a loopback viewer can configure its reader. Hosted pages and MCP cannot configure the reader.
if (document.querySelector("main[data-settings]") && !navigator.userAgent.includes("FlowScopeMac")) {
  const byId = (name) => document.getElementById(name);
  const dialog = byId("connection"), form = byId("connectionForm"),
    host = byId("serverHost"), port = byId("serverPort"), key = byId("serverKey"),
    note = byId("connectionResult"), file = byId("serverFile");
  const headers = { "X-FlowScope": "settings", "Content-Type": "application/json" };
  let config, busy = false;
  function message(text, failed = false) {
    note.classList.toggle("invalid", failed);
    note.textContent = text;
  }
  function refresh() {
    const same = config?.saved && host.value.trim().toLowerCase() === config.host && +port.value === config.port;
    key.placeholder = same ? "留空使用已保存的密钥" : "reader.json 中的 token";
    const transport = same ? config.transport : (["127.0.0.1","::1"].includes(host.value.trim()) ? "本机回环" : "HTTPS");
    byId("connectionMode").textContent = transport + " · " + (config?.reporter ? "本机已配置上报，仅显示服务器收到的快照。" : "仅显示服务器收到的快照。");
    message("更改查看地址不会修改上报目的地。");
  }
  const button = byId("serverSettings");
  button.hidden = false;
  button.onclick = async () => {
    if (busy) return;
    busy = true;
    for (const el of form.querySelectorAll("input, button")) el.disabled = true;
    dialog.showModal();
    message("正在读取设置…");
    try {
      const response = await fetch("connection", {headers,cache:"no-store"});
      if (!response.ok) throw Error();
      config = await response.json();
      host.value = config.host;
      port.value = config.port;
      refresh();
    } catch { message("无法读取设置，请重新打开查看端。",true); }
    finally {
      busy = false;
      for (const el of form.querySelectorAll("input, button")) el.disabled = false;
      host.focus();
    }
  };
  form.oninput = refresh;
  dialog.oncancel = (e) => { if (busy) e.preventDefault(); };
  dialog.onclose = () => { key.value = ""; file.value = ""; };
  byId("serverCancel").onclick = () => dialog.close();
  byId("serverImport").onclick = () => file.click();
  file.onchange = async () => {
    try {
      const input = file.files[0];
      if (!input || input.size > 8192) throw Error();
      const reader = JSON.parse(await input.text());
      if ("device" in reader || !/^[A-Za-z0-9_-]{43}$/.test(reader.token)) throw Error();
      if (dialog.open) key.value = reader.token;
      refresh();
    } catch { message("请选择查看端 reader.json。",true); }
    file.value = "";
  };
  async function connect(save) {
    if (busy || !form.reportValidity()) return;
    busy = true;
    for (const el of form.querySelectorAll("input, button")) el.disabled = true;
    message("正在验证服务器…");
    try {
      const response = await fetch("connection", {
        method:"POST", headers,
        body:JSON.stringify({host:host.value.trim(),port:+port.value,token:key.value,save}),
      });
      const info = await response.json();
      if (!response.ok) return message(info.error || "请检查连接参数。",true);
      message("已连接，收到 " + info.devices + " 台设备的快照。");
      if (save) { key.value = ""; dialog.close(); location.reload(); }
    } catch { message("连接失败，请检查服务器或 SSH 隧道。",true); }
    finally {
      busy = false;
      for (const el of form.querySelectorAll("input, button")) el.disabled = false;
    }
  }
  form.onsubmit = (e) => { e.preventDefault(); connect(true); };
  byId("serverTest").onclick = () => connect(false);
}
