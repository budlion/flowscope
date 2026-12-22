// Account balances are reported independently of transcript context usage.
const usageDefaults = { "%":20, USD:5, CNY:30 };
function usageLimits(values) {
  const next = {...usageDefaults};
  for (const unit of Object.keys(next)) {
    const n = values?.[unit];
    if (Number.isFinite(n) && n >= 0 && n <= (unit === "%" ? 100 : 1e9)) next[unit] = n;
  }
  return next;
}
function usageRows(items, limits, now) {
  const text = value => typeof value === "string" ? value.trim().slice(0,100) : "";
  const stamp = value => Number.isFinite(value) && value > 0 && value < 1e11 ? value : null;
  if (!Array.isArray(items)) return [];
  const rows = [];
  for (const item of items.slice(0,128)) {
    if (!item || !Object.keys(usageDefaults).includes(item.unit)) continue;
    const {remaining,unit} = item;
    const asOf = stamp(item.asOf), reset = stamp(item.resetAt);
    const slot=Number.isInteger(item.slot)&&item.slot>=1&&item.slot<=32?item.slot:0;
    const provider = text(item.provider), label = (slot?"账户 "+slot+" · ":"")+text(item.label), device = text(item.deviceLabel);
    const source = text(item.source);
    const valid = asOf && asOf <= now+300 && Number.isFinite(remaining) &&
      remaining >= 0 && (unit !== "%" || remaining <= 100);
    const stale = !!asOf && (now-asOf >= 900 || !!reset && reset <= now);
    const value = valid && !stale ? remaining : null;
    const low = value !== null && value <= limits[unit];
    const key = JSON.stringify([device,provider,unit,label,source]);
    rows.push({key,provider,unit,asOf,reset,label,device,source,value,stale,low});
  }
  return rows.sort((a,b) => Number(b.low)-Number(a.low));
}
function usageAmount({value,unit}) {
  if (value === null) return "—";
  const percent = unit === "%", tiny = value > 0 && value < (percent ? .1 : .01);
  const n = tiny ? (percent ? .1 : .01) : value;
  return (tiny ? "< " : "") + (percent ? "" : unit === "USD" ? "US$" : "¥") +
    n.toLocaleString("zh-CN",{minimumFractionDigits:percent ? 0 : 2,maximumFractionDigits:percent ? 1 : 2}) +
    (percent ? "%" : "");
}

function installUsage() {
  const storage = "relaycomb.usage.limits.v1";
  let limits = usageLimits();
  try { limits = usageLimits(JSON.parse(localStorage.getItem(storage))); } catch {}
  const make = (tag, cls, text) => {
    const el = scope.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  };
  const button = (id, label) => {
    const el = make("button", "", label);
    el.id = id;
    el.type = "button";
    el.setAttribute("aria-haspopup","dialog");
    el.setAttribute("aria-controls","usagePanel");
    return el;
  };
  const entry = button("usageOpen","账户余额与额度");
  entry.insertAdjacentHTML("afterbegin",'<svg viewBox="0 0 20 20"><rect x="2" y="4" width="16" height="12" rx="3"/><path d="M2 8h16M6 12h3"/></svg>');
  $("serverSettings").before(entry);
  const recap = button("usageRecap","额度");
  recap.title = "账户余额与额度";
  $("stationStart").before(recap);
  const notice = button("usageNotice","");
  notice.hidden = true;
  notice.setAttribute("aria-live","polite");
  const sheet = make("dialog");
  sheet.id = "usagePanel";
  sheet.setAttribute("aria-labelledby","usageTitle");
  sheet.innerHTML = `
    <div class="usageHead"><h2 id="usageTitle">账户余额与额度</h2>
      <button id="usageClose" type="button" aria-label="关闭余额与额度"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5 5 15"/></svg></button></div>
    <div id="usageCaption"></div>
    <ul id="usageList"></ul>
    <details id="usageSettings">
      <summary>提醒阈值 <span id="usageHint"></span></summary>
      <form id="usageForm">
        <label>剩余 %<input id="usagePercent" name="%" type="number" inputmode="decimal" min="0" max="100" step="any" required></label>
        <label>美元 USD<input id="usageUSD" name="USD" type="number" inputmode="decimal" min="0" max="1000000000" step="any" required></label>
        <label>人民币 CNY<input id="usageCNY" name="CNY" type="number" inputmode="decimal" min="0" max="1000000000" step="any" required></label>
        <div id="usageSaved" role="status">余额或额度不高于阈值时，在此设备提醒。</div>
        <button type="submit">保存</button>
      </form>
    </details>`;
  board.append(notice,sheet);
  const list = $("usageList"), form = $("usageForm");
  for (const unit of Object.keys(limits)) form.elements.namedItem(unit).value = limits[unit];
  let mode, items = [], message = "", lowKeys = new Set(), renderKey;
  let lastPull = 0, pending = null, frame, dismissal, noticeKey = "";
  function hideNotice() {
    clearTimeout(dismissal);
    notice.hidden = true;
    noticeKey = "";
    if (notice.textContent) notice.textContent = "";
  }
  const when = seconds => new Date(seconds*1000).toLocaleString("zh-CN",{
    month:"numeric", day:"numeric", hour:"2-digit", minute:"2-digit", hour12:false
  });
  function itemView(item) {
    const row = make("li",item.low ? "usageLow" : item.value === null ? "usageMissing" : "");
    const logo = make("span","usageMark");
    logo.innerHTML = runtimeIcon({runtime:item.provider || "custom"});
    const title = make("div","usageProvider");
    title.append(logo,make("b","",harnessName(item.provider)));
    if (item.label) title.append(make("span","usageLabel",item.label));
    const amount = make("span","usageValue",usageAmount(item));
    row.append(title,amount);
    if (item.value !== null && item.unit === "%") {
      const track = make("div","usageGauge"), fill = make("i");
      fill.style.width = item.value + "%";
      track.append(fill);
      row.append(track);
    }
    const state = item.stale ? "已过期" : item.value === null ? "未知" : item.low ? "偏低" : "剩余";
    const from = [item.device,item.source || "来源未知"].filter(Boolean).join(" · ");
    const time = [item.asOf ? "更新于 " + when(item.asOf) : "更新时间未知",
      item.reset ? "重置于 " + when(item.reset) : ""].filter(Boolean).join(" · ");
    row.append(make("span","usageFrom",from),make("span","usageState",state),make("span","usageTime",time));
    return row;
  }
  function render() {
    const rows = usageRows(items,limits,Date.now()/1000);
    const low = rows.filter(r=>r.low);
    const fresh = low.find(r=>!lowKeys.has(r.key));
    lowKeys = new Set(low.map(r=>r.key));
    for (const el of [entry,recap,$("barMore")]) el.classList.toggle("usageAlert",!!low.length);
    if (!low.length || sheet.open) hideNotice();
    else if (fresh || !notice.hidden) {
      const first = fresh || low.find(r=>r.key===noticeKey) || low[0];
      noticeKey = first.key;
      const text = harnessName(first.provider) + " 剩余 " + usageAmount(first) +
        (low.length > 1 ? " · 共 " + low.length + " 项偏低" : " · 查看额度");
      if (notice.textContent !== text) notice.textContent = text;
      if (fresh) {
        notice.hidden = false;
        reveal(notice);
        clearTimeout(dismissal);
        dismissal = setTimeout(hideNotice,7500);
      }
    }
    if (!sheet.open) return;
    const key = JSON.stringify([mode,rows,message,limits]);
    if (key === renderKey) return;
    renderKey = key;
    const place = mode === "demo" ? "模拟数据" : mode === "local" ? "本机" : "服务器";
    $("usageCaption").textContent = place + " · 账户剩余额度，与对话上下文分开统计";
    $("usageHint").textContent = limits["%"] + "% · US$" + limits.USD + " · ¥" + limits.CNY;
    list.replaceChildren(...(rows.length ? rows.map(itemView) :
      [make("li","usageEmpty",message || "暂无可用的账户数据")]));
  }
  function open() {
    if (sheet.open) return;
    tips.close();
    sheet.showModal();
    render();
    reveal(sheet);
  }
  for (const el of [entry,recap,notice]) on(el,"click",open);
  on($("usageClose"),"click",()=>sheet.close());
  on(sheet,"click",event=>{
    if (event.target !== sheet) return;
    const rect = sheet.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) sheet.close();
  });
  on(sheet,"close",()=>{
    if (sheet.open) return;
    list.replaceChildren();
    renderKey = null;
  });
  on(form,"submit",e=>{
    e.preventDefault();
    limits = usageLimits(Object.fromEntries(Object.keys(limits).map(unit=>[unit,form.elements.namedItem(unit).valueAsNumber])));
    try {
      localStorage.setItem(storage,JSON.stringify(limits));
      $("usageSaved").textContent = "提醒阈值已保存在此设备。";
    } catch { $("usageSaved").textContent = "提醒阈值已生效，仅限当前页面。"; }
    render();
  });

  async function pull() {
    if (pending || mode !== "local" || signal.aborted || scope.hidden) return;
    lastPull = Date.now();
    const request = pending = new AbortController();
    const timeout = setTimeout(()=>request.abort(),9000);
    try {
      const response = await fetch("usage",{headers:{"X-RelayComb":"usage"},
        signal:request.signal,cache:"no-store",redirect:"error"});
      if (!response.ok) throw Error();
      const data = await response.json();
      if (request !== pending) return;
      items = data.items;
      message = "本机暂未提供账户余额或额度";
    } catch {
      if (request !== pending) return;
      items = [];
      message = "暂时无法读取账户额度，稍后自动重试";
    } finally {
      clearTimeout(timeout);
      if (request === pending) {
        pending = null;
        render();
      }
    }
  }
  function cancel() {
    cancelAnimationFrame(frame);
    pending?.abort();
    pending = null;
    hideNotice();
  }
  function update(sync) {
    const next = window.demo ? "demo" : sync ? "server"
      : board.dataset.settings && !board.dataset.hosted ? "local" : "unavailable";
    if (mode !== next) {
      cancel();
      mode = next;
      lowKeys.clear();
      items = [];
      if (mode === "local") {
        message = "正在读取本机额度…";
        frame = requestAnimationFrame(()=>{frame=requestAnimationFrame(pull)});
      }
    }
    if (next === "server") {
      const invalid = sync.state === "查看权限失效";
      items = invalid ? [] : sync.usage;
      message = invalid ? "查看权限失效" : "服务器未共享账户余额或额度";
    } else if (next === "demo") {
      items = window.demoUsage;
      message = "演示未提供额度样例";
    } else if (next === "unavailable") message = "当前来源未提供账户余额或额度";
    render();
  }
  function refresh() {
    if (scope.hidden) return;
    if (mode === "local" && Date.now()-lastPull >= 60000) pull();
    render();
  }
  interval(refresh,30000);
  on(scope,"visibilitychange",refresh);
  signal.addEventListener("abort",cancel,{once:true});
  return {update,low:()=>usageRows(items,limits,Date.now()/1000).filter(item=>item.low)};
}
