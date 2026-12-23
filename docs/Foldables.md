# One canvas across postures · 折叠屏交互

**Development preview** · [Android](../android/README.md) · [iPhone and iPad](../iPad/README.md)

Choose a node in playback, open the device, then drag to follow a connection. Node sizes stay fixed. The canvas and playback session survive window and hinge changes. With an opaque hinge some peripheral nodes can be hidden. Pan or use node search to bring one into view. A process restart loads the connection again.

| 姿态 | 画布与操作 |
| --- | --- |
| 外屏或小窗 | 单手平移，点按节点阅读摘要，底栏回放。 |
| 展开 | 地图铺满整个视口，操作浮在地图上方，拖动时淡出。 |
| 竖折 | 地图延续到另一侧，回放条靠右，任务和定位在左。搜索定位的节点避开中线。 |
| 横向半折 | 上方查看节点，下方查看活动与回放。展开后自动收起由半折打开的面板。 |

Only a reported screen division or separating fold triggers hinge layout. An ordinary wide tablet stays on a continuous canvas. Android forwards Jetpack WindowManager features relative to the WebView. The iPhone Duo path uses UIKit hinge updates and reserved regions with an iOS 27.1 availability guard. Earlier systems use normal window resizing. Native viewers include a fallback for older hosted pages with the same canvas structure. The web-only version needs browser viewport segments for hinge coordinates.

## Offline preview and checks

```sh
node ui/build.cjs
python3 -B ui/demo.py
python3 -B ui/fold-preview.py /tmp/RelayComb-Folds.html
node tests/foldable.cjs "$CHROME"
```

Use a new destination file. The switcher scales the simulated device to the preview window. It never changes the node scale inside the viewer. The test uses Playwright with synthetic data. It checks the live canvas identity, focused path, task, cursor, pan, node radius, search and transport geometry across repeated changes.

## Hardware acceptance

- Start on the cover display. Select a child and pause on a return. Open the device, rotate it, use split screen and close it. The selected task and return should stay in view without a sign-in or restart.
- Repeat while playing. Verify chronological progress and check the search dialog, caption, server form and playback controls against the physical crease. Test the on-screen keyboard and larger text.
- Compare time to reselect the original node, missed taps and frame pacing on hardware. Synthetic checks cannot establish these measurements. Follow [Android fold awareness](https://developer.android.com/develop/adaptive-apps/guides/foldables/make-your-app-fold-aware) and [Apple's iPhone Duo guidance](https://developer.apple.com/design/human-interface-guidelines/designing-for-iphone-duo).

请在实机上分别检查横放、竖折、分屏、键盘弹出与连续回放。记录展开后重新点到原节点的时间和误触次数。离线模拟不能替代铰链、功耗和握持测试。
