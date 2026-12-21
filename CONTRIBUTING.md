# Contributing to FlowScope

Bug reports, documentation improvements and small focused pull requests are welcome in English or Chinese. Use synthetic logs. Start with an issue for changes to session identity, remote access or the plugin protocol.

## Run and test

Use Python 3.10+ and a recent browser. No Python package installation is needed.

```sh
python3 -B -m unittest discover -s tests -v
python3 -I -B src/monitor.py
```

Open Demo.html to check replay without reading any sessions. For a live test, point CODEX_HOME at an isolated fixture directory.

## Rebuild the bundled UI

Use Node 22 and TypeScript 5.9.3. Edit ui/page.html, ui/flow.js and ui/console.{css,js}, the Python collector under src, or src/bridge.js. Do not edit the generated plugin copies or HTML directly.

```sh
npm install --no-save --no-package-lock --ignore-scripts typescript@5.9.3
node ui/build.cjs
python3 -B ui/demo.py
python3 -B -m unittest discover -s tests -v
```

Commit the generated HTML, demo and plugin copies together with their sources. When adapting vendor code, keep the license and update docs/UPSTREAM.md. For visual changes check an empty task, a single agent, several branches and a narrow viewport. Attach only synthetic screenshots.

## Check reviews and handoffs

Run the pure tests with Node. For the integration check, make Playwright available to Node and pass the path to a local Chromium executable. The test uses synthetic snapshots, including late events, a dropped connection and loss of access during replay.

```sh
node tests/recap.cjs
node tests/delivery.cjs
node tests/review.cjs "$CHROMIUM"
```

## macOS

Build on an Apple Silicon Mac with Xcode 16 or later and its command-line tools.

```sh
./build.command
codesign --verify --strict --deep FlowScope.app
```

The generated bundle is ignored by Git. Use the tagged release for compiled downloads. Contributions are submitted under Apache-2.0.

For role assignments, acceptance checks and handoffs, see the [agent workflow](docs/Agent-Workflow.md). Run `python3 -I scripts/agents.py check` to check both sets of profiles.

Run `node tests/graph.cjs` for the 101-node graph. With a Chromium browser and motion enabled, run `python3 tests/motion.py /path/to/chrome` to compare rendered pixels in simulated live, paused and replay states.
