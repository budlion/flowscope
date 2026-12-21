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
  const pin = byId("pairPin"), more = byId("serverAdvanced");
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
    byId("codeField").hidden = !!same && !more.open;
    byId("serverSave").textContent = pin.value ? "请求配对" : "连接此服务器";
    message(same ? "已保存此地址的凭据。展开高级设置可重新配对。" : "请从管理设备获取配对码，或在高级设置导入查看凭据。");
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
  more.ontoggle = () => { if (!busy) { if (!more.open) {key.value="";pin.value="";} refresh(); } };
  form.oninput = e => {
    if (e.target === host || e.target === port) pin.value = key.value = "";
    if (e.target === pin) key.value = "";
    if (e.target === key) pin.value = "";
    refresh();
  };
  dialog.oncancel = (e) => { if (busy) e.preventDefault(); };
  dialog.onclose = () => { pin.value = key.value = file.value = ""; more.open = false; };
  byId("serverCancel").onclick = () => dialog.close();
  byId("serverImport").onclick = () => file.click();
  file.onchange = async () => {
    const before = [host.value,port.value];
    try {
      const input = file.files[0];
      if (!input || input.size > 8192) throw Error();
      const reader = JSON.parse(await input.text());
      if ("device" in reader || !/^[A-Za-z0-9_-]{43}$/.test(reader.token)) throw Error();
      if (!dialog.open || before[0]!==host.value || before[1]!==port.value) return;
      const target = (["127.0.0.1","::1"].includes(host.value)?"http://":"https://")+
        (host.value.includes(":")?"["+host.value+"]":host.value)+":"+port.value;
      if ((!reader.url || new URL(reader.url).origin!==new URL(target).origin) &&
          !confirm("文件地址不匹配。确认将凭据用于 "+target+" 吗？")) return;
      pin.value = ""; key.value = reader.token;
      refresh();
    } catch { message("请选择查看端 reader.json。",true); }
    file.value = "";
  };
  let controller;
  async function connect() {
    if (busy || !form.reportValidity()) return;
    busy=true;
    const abort=controller=new AbortController();
    const destination={host:host.value.trim(),port:+port.value,save:true};
    for (const el of form.querySelectorAll("input, button")) el.disabled=true;
    message("正在验证…");
    async function send(data) {
      const res=await fetch("connection",{method:"POST",headers,signal:abort.signal,redirect:"error",
        body:JSON.stringify({...destination,...data})});
      const result=await res.json();
      if (!res.ok) throw Error(result.error || "连接失败，请检查服务器地址。");
      return result;
    }
    try {
      if (pin.value) {
        const claim=await send({pair:"claim",param:pin.value});
        message("请在管理设备核对 "+claim.check+"，同意后自动打开。");
        byId("serverCancel").disabled=false;
        const deadline=Date.now()+120000;
        while (!abort.signal.aborted) {
          await new Promise(done=>setTimeout(done,1700));
          if (Date.now()>deadline) throw Error("邀请已过期。");
          const result=await send({pair:"redeem",param:claim.ticket});
          if ("devices" in result) break;
        }
      } else await send({token:key.value});
      if (!abort.signal.aborted) { dialog.close(); location.reload(); }
    } catch (err) {
      if (!abort.signal.aborted) message(err.message || "连接失败，请稍后重试。",true);
    } finally {
      busy=false;controller=null;
      for (const el of form.querySelectorAll("input, button")) el.disabled=false;
    }
  }
  byId("serverCancel").onclick = () => {controller?.abort();dialog.close();};
  form.onsubmit = e => {e.preventDefault();connect();};
}
