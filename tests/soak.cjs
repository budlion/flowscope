// CHROME=/path/to/chrome node tests/soak.cjs [Demo.html] [512] [30]
// The duration is a minimum after one warm-up. Finish the current round
// before sampling. Use 600 seconds or more to investigate slow growth.
// CDP measures JS heap and DOM, not native/GPU allocations or process RSS.
// Browser frame callbacks are not physical presentation timestamps.
const assert = require("node:assert/strict");
const {withBoard, checkRound} = require("./fluidity.cjs");
const seconds = Number(process.argv[4] || 30);
assert.ok(Number.isInteger(seconds) && seconds >= 30, "Use at least 30 whole seconds");

async function snapshot(cdp, start) {
  const before = await cdp.send("Runtime.getHeapUsage");
  // Collect only between rounds, outside the animation samples.
  await cdp.send("HeapProfiler.collectGarbage");
  const after = await cdp.send("Runtime.getHeapUsage");
  const dom = await cdp.send("Memory.getDOMCounters");
  return {ms:Math.round(performance.now()-start), beforeGC:before.usedSize,
    afterGC:after.usedSize, ...dom};
}

// Least squares over the actual times of all post-GC samples, including
// the warm baseline. The short smoke test cannot rule out a slow leak.
function heapTrend(samples) {
  const mean = key => samples.reduce((sum,s) => sum+s[key], 0)/samples.length;
  const x = mean("ms"), y = mean("afterGC");
  let covariance = 0, variance = 0;
  for (const s of samples) {
    covariance += (s.ms-x)*(s.afterGC-y);
    variance += (s.ms-x)**2;
  }
  return {deltaBytes:samples.at(-1).afterGC-samples[0].afterGC,
    bytesPerMinute:Math.round(60000*covariance/variance)};
}

function intervals(values) {
  values.sort((a,b) => a-b);
  const at = p => +values[Math.ceil(p*values.length)-1].toFixed(2);
  return {frames:values.length, median:at(.5), p95:at(.95), p99:at(.99), max:at(1),
    over33:values.filter(ms => ms>33).length, over50:values.filter(ms => ms>50).length};
}

withBoard(process.argv[2] || "Demo.html", Number(process.argv[3] || 512), async page => {
  const cdp = await page.context().newCDPSession(page);
  // Keep the samples in Node, outside the measured heap. Bound hung page
  // evaluations too (Playwright's default timeout does not cover evaluate).
  const timeout = setTimeout(() => page.close().catch(() => {}), (seconds+60)*1000);
  try {
    checkRound(await page.evaluate(() => measure(true)));
    const start = performance.now(), samples = [await snapshot(cdp, start)];
    const phases = {live:[], replay:[], pan:[], scrub:[]};
    do {
      const round = await page.evaluate(() => measure(true));
      checkRound(round);
      for (const key of Object.keys(phases)) phases[key].push(...round.ticks[key]);
      samples.push(await snapshot(cdp, start));
    } while (samples.at(-1).ms < seconds*1000);
    const rafMs = Object.fromEntries(Object.entries(phases).map(([key,v]) => [key,intervals(v)]));
    const heap = heapTrend(samples);
    const cleanup = await page.evaluate(() => checkCleanup());
    console.log(JSON.stringify({rounds:samples.length-1, samples, heap, rafMs, cleanup}));
    assert.deepEqual(cleanup, {aborted:true, scheduled:false, draws:0, layouts:0, routes:0});
    // Coarse retained-growth alarms, not a refresh-rate or zero-leak claim.
    const base = samples[0];
    for (const s of samples.slice(1)) {
      assert.ok(s.documents <= base.documents, "Document retained");
      assert.ok(s.nodes <= base.nodes+100, "DOM node growth");
      assert.ok(s.jsEventListeners <= base.jsEventListeners+10, "Listener growth");
    }
    assert.ok(heap.deltaBytes < 4*1024*1024, "Post-GC heap grew by at least 4 MiB");
  } finally {
    clearTimeout(timeout);
  }
}).catch(err => { console.error(err); process.exitCode = 1; });
