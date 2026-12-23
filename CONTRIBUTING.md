# Contributing to RelayComb

Bug reports, documentation improvements and small focused pull requests are welcome in English or Chinese. Use synthetic logs. Start with an issue for changes to session identity, remote access or the plugin protocol.

## Run and test

Use Python 3.10+ and a recent browser. No Python package installation is needed.

```sh
python3 -B -m unittest discover -s tests -v
python3 -I -B src/monitor.py
```

Open Demo.html to check replay without reading any sessions. For a live test, point CODEX_HOME at an isolated fixture directory.

## Rebuild the bundled UI

Use Node 22. The bundler uses only built-in Node modules. Edit ui/page.html, ui/flow.js and ui/console.{css,js}, the Python collector under src, or src/bridge.js. Do not edit the generated plugin copies or HTML directly.

```sh
node ui/build.cjs
python3 -B ui/demo.py
python3 -B -m unittest discover -s tests -v
```

Commit the generated HTML, demo and plugin copies together with their sources. When adapting vendor code, keep the license and update docs/UPSTREAM.md. For visual changes check an empty task, a single agent, several branches and a narrow viewport. Attach only synthetic screenshots.

## Check cross-tool tracing and quotas

Run these commands from the repository root. The browser checks use Playwright and the executable in CHROME. The demo contains only synthetic events. Use Python 3.14+ to exercise compressed DSH sessions.

```sh
python3 -B ui/demo.py --tools /tmp/Harness.html
node tests/usage.cjs "$CHROME"
node tests/activity-tip.cjs "$CHROME"
node tests/harness.cjs "$CHROME" /tmp/Harness.html
```

Check the same runtime identifiers in the collector, quota reader, graph, Swift inspector and plugin schema. The [integration guide](docs/Harness.md) covers explicit traces, hooks and opt-in sharing.

## Check reviews and handoffs

Run the pure tests with Node. For the integration check, make Playwright available to Node and pass the path to a local Chromium executable. The test uses synthetic snapshots, including late events, a dropped connection and loss of access during replay.

```sh
node tests/recap.cjs
node tests/delivery.cjs
node tests/review.cjs "$CHROMIUM"
```

## Measure reporter performance

Run `python3 -IB tests/reporter_perf.py` with synthetic data. It compares each of 20 updates with a full projection, checks identical bytes and validates the snapshot. It prints cold and warm projection timings and the upload sizes before and after compression. Disk scanning and network latency are outside this measurement.

执行 `python3 -IB tests/reporter_perf.py`，在模拟数据上逐字节核对 20 轮更新，检查快照有效性，输出首次和后续快照生成耗时及压缩前后大小。测量不含磁盘扫描和网络延时。

The probe also reconstructs each of 20 incremental uploads against its acknowledged base and compares median gzip body sizes for full snapshots, detail reuse and row patches. This is a synthetic transport comparison.

基准还会按已确认的基线逐次重建 20 个增量包，验证与全量快照一致并比较全量、复用详情和复用任务行三种 gzip 请求体大小的中位数。结果来自模拟负载。

## Reproduce startup and interaction measurements

### Offline device probe

After rebuilding the viewer, use a new destination file. The first command only needs Node. The browser checks use Playwright and the Chrome executable in `CHROME`.

```sh
node tests/device-probe.cjs Demo.html /tmp/RelayComb-DeviceProbe.html
node tests/device-probe-test.cjs Demo.html
node tests/navigator.cjs Demo.html
```

Open the generated page in a browser with JavaScript enabled. The page uses a synthetic 512-node scene, no network access and no user logs. Choose a quick check, about 30 seconds or about 10 minutes. Keep the page visible. A stopped, hidden or stationary run is inconclusive. Record the device, OS, viewport, power mode and the p95 animation callback intervals for pan, scrub and replay. Check the real viewer separately with VoiceOver. Search for a running agent, move between results, select one, then close the sheet and verify where focus lands.

在支持 JavaScript 的浏览器打开生成的 HTML，保持前台。可选快测、约 30 秒或约 10 分钟。页面只使用 512 个合成节点，禁止网络访问。手动停止、切换后台或画面未实际移动时结果无效。请记录设备、系统、视口、节能状态，以及平移、拖动和回放的回调间隔 p95。真机朗读需另在查看器中开启 VoiceOver，核对搜索、筛选、定位和关闭后的焦点。

### Startup and interaction

Build the UI first. Set `CHROMIUM` to the browser executable and make Playwright available to Node. Each run creates a temporary home with 320 synthetic tasks, starts a fresh collector and opens a new browser context. An optional baseline is a second, already built checkout. The browser process is shared, so these results do not include launching Chrome.

```sh
node tests/performance.cjs "$CHROMIUM"
RELAYCOMB_RUNS=7 node tests/performance.cjs "$CHROMIUM" /path/to/baseline .
```

The comparison alternates the order and prints the median and maximum in milliseconds or counts. `totalMs` starts at collector launch and ends at the first canvas image draw. Browser paint timings start at navigation. The interaction probe batches 96 seek events, counts redraws for 1.25 seconds after settling, then delays a superseded task request by 400 ms. Use the counts to diagnose redundant work. The elapsed times are local observations, not frame rates or release thresholds.

## Exercise large honeycombs

Run `node tests/hive-reuse.cjs` to compare cold and warm projections during random seeks, including folds and a CLI request boundary. Run `node tests/hive-routes.cjs` to check bidirectional paths, size changes and eviction. With Chromium and Playwright available, run the following after rebuilding the demo.

```sh
for n in 7 19 100 256 512; do
  CHROME="$CHROMIUM" node tests/fluidity.cjs Demo.html "$n"
done
CHROME="$CHROMIUM" node tests/soak.cjs Demo.html 512 600
```

The offline browser test covers live bursts, replay, pan, scrubbing, inspector visibility, idle redraws and reduced motion. Compare frame intervals separately from seek and paint costs. Synthetic graphs exercise the renderer independently of reporter limits.

执行上面的离线测试，可检查实时突发更新、回放、平移、拖动、检查器开合、空闲重绘和减少动态效果。分别比较帧间隔、定位耗时和绘制耗时。大图模拟数据只用于验证渲染器，上报容量不变。

The ten-minute soak samples JS heap after forced GC between rounds, DOM counts, event listeners and frame intervals. It checks cleanup after cancellation. These counters cannot establish physical frame presentation or native and GPU memory use.

十分钟长测在轮次之间主动回收垃圾，记录 JS 堆内存、DOM 数量、事件监听器和帧间隔，并检查取消后的清理。结果不代表真机显示帧率、原生进程或 GPU 内存。

For 100 or more nodes, continuous slider input temporarily limits the open inspector to three entries at the cursor. Release, cancellation, focus loss or a 140 ms pause restores the previous limit. Check backwards motion for future data. Single seeks and reduced motion keep normal rendering.

当节点达到 100 个时，连续拖动时间轴会临时预览当前位置最近的 3 条记录。松手、取消、失焦或停顿 140 毫秒后恢复原有显示数量。倒放时应检查列表没有后续事件。单次定位和减少动态效果模式仍按原数量显示。

## macOS

Build on an Apple Silicon Mac with Xcode 16 or later and its command-line tools.

```sh
./build.command
codesign --verify --strict --deep RelayComb.app
```

The generated bundle is ignored by Git. Use the tagged release for compiled downloads. Contributions are submitted under Apache-2.0.

For role assignments, acceptance checks and handoffs, see the [agent workflow](docs/Agent-Workflow.md). Run `python3 -I scripts/agents.py check` to check both sets of profiles.

Run `node tests/graph.cjs` for the 101-node graph. With a Chromium browser and motion enabled, run `python3 tests/motion.py /path/to/chrome` to compare rendered pixels in simulated live, paused and replay states.

For fixed-size cells, return navigation, caption placement and real draw timings, run the following with Playwright installed and `CHROME` set to a Chromium executable. Both demos use synthetic events. Compare timing samples on the same device, viewport and pixel density. Frame callbacks and paint timings do not measure the physical display.

```sh
python3 -B ui/demo.py --porcelain /tmp/RelayComb-Porcelain.html
node tests/porcelain.cjs "$CHROME" /tmp/RelayComb-Porcelain.html
node tests/return-navigation.cjs "$CHROME" /tmp/RelayComb-Porcelain.html
node tests/follow-up.cjs "$CHROME" /tmp/RelayComb-Porcelain.html
node tests/attention.cjs && node tests/batch.cjs && node tests/brief.cjs
python3 -B ui/demo.py --tools /tmp/RelayComb-Tools.html
node tests/harness.cjs "$CHROME" /tmp/RelayComb-Tools.html
CHROME="$CHROME" node tests/fluidity.cjs Demo.html 19
```

### Verify the Mac distribution

Publish one notarized Mac DMG and a signed Sparkle feed per stable release. Use a clean checkout. Local builds stay offline by default. To compile the update menu in a development build, run the first three commands without setting a signing identity.

```sh
export SPARKLE_DIR="$(mktemp -d)/sparkle"
./scripts/get-sparkle.sh "$SPARKLE_DIR"
./build.command
```

For distribution, set `RELAYCOMB_SIGN_IDENTITY` to the Developer ID Application identity and `RELAYCOMB_NOTARY_PROFILE` to the notarytool keychain profile **before building**. Increment the build number on every update. Build the signing helper on the release Mac with the same Developer ID and compare its public key to `SUPublicEDKey`.

```sh
export RELAYCOMB_RELEASE_SIGNER="$SPARKLE_DIR/ReleaseSigner"
./scripts/build-signer.sh "$RELAYCOMB_RELEASE_SIGNER"
"$RELAYCOMB_RELEASE_SIGNER" public
```

The helper owns a local, non-synchronizing Keychain item. It supplies the signing key to the pinned Sparkle tool through a private pipe. Keep the key on the release Mac. Only a new distribution with no existing users should initialize its key with `create`. Never regenerate it for routine updates. Building the app and verifying downloads require only the public key. When upgrading Sparkle, check the published archive digest and the extracted sign_update digest before changing both pins.

Submit the signed app in a temporary ZIP with notarytool and staple its accepted ticket to the app. Run `./scripts/package-macos.sh /path/to/stage` to create, sign and notarize the DMG and sign the update feed. Include the other release assets, then generate `SHA256SUMS.txt` over the DMG, two ZIPs, server archive, two HTML files and appcast.xml. Keep the individual DMG checksum. Verify the entire staging directory before publication and repeat on freshly downloaded files. The stable GitHub release must serve the unmodified signed feed at `releases/latest/download/appcast.xml`.

```sh
./scripts/verify-macos-release.sh /path/to/release-directory
```

The script checks the bundle identifier, Developer ID signature, hardened runtime, timestamp, stapled ticket and Gatekeeper assessment. You can also pass an extracted `RelayComb.app` to check only the bundle. Local ad hoc builds are expected to fail this distribution check.

## Continuous integration

GitHub runs the [Linux jobs](.github/workflows/ci.yml) for pull requests, main and preview branches. A private Apple silicon Mac mini builds Apple targets in parallel for main, preview branches and the owner’s ready pull requests against main. A maintainer must review external contributions before moving the changes to an owner-controlled branch. Drafts and forks cannot schedule a job on the Mac. Check the commit status on the pull request. Hosted Linux checks continue while the Mac is offline.

The six required checks are **collector (3.10)**, **collector (3.13)**, **collector (3.14)**, **agent-workflow**, **bundle** and **mac**. The first five run on GitHub-hosted Linux runners. Bundle validation includes the Node 22 suite, reproducible output, Compose configuration and a Linux server smoke test. The Mac check covers the direct app, updater, iOS and sandboxed Mac targets. The Mac discards job data after testing. No distribution certificate or publishing credential is required.
