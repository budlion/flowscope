#!/bin/sh
# Optional macOS rebuild. The Web and Mac builds use the checked-in PNGs.
set -eu
cd "$(dirname "$0")"
sips -s format png -z 180 180 ../../iPad/App/Assets.xcassets/AppIcon.appiconset/AppIcon.png --out flowscope.png

swift - <<'SWIFT'
import AppKit

for app in ["codex", "claude"] {
    // CoreSVG needs the compact arc flags split into individual parameters.
    let svg = try String(contentsOfFile: app + "-color.svg", encoding: .utf8)
        .replacingOccurrences(of: "\"1em\"", with: "\"64\"")
        .replacingOccurrences(of: " 0 ([01])([01])", with: " 0 $1 $2 ", options: .regularExpression)
    guard let image = NSImage(data: Data(svg.utf8)),
          let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 64, pixelsHigh: 64,
              bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
              colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
          let context = NSGraphicsContext(bitmapImageRep: bitmap)
    else { fatalError("Cannot render \(app)") }
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = context
    context.imageInterpolation = .high
    image.draw(in: NSRect(x: 0, y: 0, width: 64, height: 64))
    NSGraphicsContext.restoreGraphicsState()
    guard let png = bitmap.representation(using: .png, properties: [:])
    else { fatalError("Cannot encode \(app)") }
    try png.write(to: URL(fileURLWithPath: app + ".png"), options: .atomic)
}
SWIFT
