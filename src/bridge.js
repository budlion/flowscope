let initialTask = "",
  seq = 0,
  ready = false,
  requests = new Map();
function rpc(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      if (requests.delete(id)) reject(Error("timeout"));
    }, 12000);
    requests.set(id, { resolve, reject, timer });
    parent.postMessage({ jsonrpc: "2.0", method, params, id }, "*");
  });
}
window.addEventListener("message", (e) => {
  if (e.source !== parent || e.data?.jsonrpc !== "2.0") return;
  const r = requests.get(e.data.id);
  if (r) {
    clearTimeout(r.timer);
    requests.delete(e.data.id);
    if (e.data.error) r.reject(e.data.error);
    else r.resolve(e.data.result);
  }
  if (
    e.data.method === "ui/notifications/tool-result" &&
    e.data.params?._meta?.task_id
  ) {
    if (ready) primary.choose(e.data.params._meta.task_id);
    else initialTask = e.data.params._meta.task_id;
  }
});
async function readFromHost(key, revision) {
  let r = await rpc("tools/call", {
    name: "flow_data",
    arguments: { task_id: key, revision },
  });
  if (!r._meta?.snapshot) throw Error("unavailable");
  let d = r._meta.snapshot;
  return { ok: true, status: d.unchanged ? 304 : 200, json: async () => d };
}
rpc("ui/initialize", {
  appInfo: { name: "FlowScope", version: "3.0.0-preview.1" },
  appCapabilities: {},
  protocolVersion: "2026-01-26",
})
  .then(() => {
    parent.postMessage(
      { jsonrpc: "2.0", method: "ui/notifications/initialized", params: {} },
      "*",
    );
    parent.postMessage(
      {
        jsonrpc: "2.0",
        method: "ui/notifications/size-changed",
        params: { height: 760 },
      },
      "*",
    );
    ready = true;
    primary = mountBoard(initialTask);
    primary.start();
  })
  .catch(() => {
    document.getElementById("status").textContent = "宿主未连接";
  });
