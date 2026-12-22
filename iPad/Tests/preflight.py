"""Check package structure offline. Does not sign, upload, query accounts or inspect keychains."""
import argparse
from pathlib import Path
import plistlib
import re
import sys


def verify(app, *, device=False, push=False):
    problems = []

    def require(value, message):
        if not value:
            problems.append(message)

    def plist(path):
        with path.open("rb") as stream:
            return plistlib.load(stream)

    extension = app / "PlugIns" / "FlowScopeActivity.appex"
    host, widget = plist(app / "Info.plist"), plist(extension / "Info.plist")
    privacy = plist(app / "PrivacyInfo.xcprivacy")
    identifier = host["CFBundleIdentifier"]
    platform = "iPhoneOS" if device else "iPhoneSimulator"
    for folder, info in [(app, host), (extension, widget)]:
        require((folder / info["CFBundleExecutable"]).is_file(), "Missing bundle executable")
        require(info["CFBundleSupportedPlatforms"] == [platform], "Wrong package platform")
        require(sorted(info["UIDeviceFamily"]) == [1, 2], "Expected iPhone and iPad support")
        require(info["MinimumOSVersion"] == host["MinimumOSVersion"], "Deployment targets differ")
    for key in ("CFBundleVersion", "CFBundleShortVersionString"):
        require(host[key] == widget[key] and re.fullmatch(r"[0-9]+(?:\.[0-9]+){0,2}", host[key]),
                f"Check app and extension {key}")
    require(widget["CFBundleIdentifier"] == identifier + ".activity", "Extension identifier mismatch")
    if device:
        require(identifier != "local.flowscope.studio.ios", "Choose an app identifier you control")
    require(widget["NSExtension"]["NSExtensionPointIdentifier"] == "com.apple.widgetkit-extension",
            "Expected WidgetKit extension")
    require(host.get("NSSupportsLiveActivities") is True, "Live Activity support missing")
    require(host.get("FlowRemotePush") == ("YES" if push else "NO"), "Unexpected remote push setting")
    require(host.get("NSCameraUsageDescription") and host.get("NSLocalNetworkUsageDescription"),
            "Missing camera or local network purpose")
    require(not host.get("NSAppTransportSecurity", {}).get("NSAllowsArbitraryLoads"), "Unexpected ATS exception")
    require(privacy.get("NSPrivacyTracking") is False, "Check tracking declaration")
    require(any(item.get("NSPrivacyAccessedAPIType") == "NSPrivacyAccessedAPICategoryUserDefaults" and
                "CA92.1" in item.get("NSPrivacyAccessedAPITypeReasons", [])
                for item in privacy.get("NSPrivacyAccessedAPITypes", [])), "Check app preferences declaration")
    require((app / "Assets.car").is_file() and (app / "Demo.html").is_file(), "Missing assets or demo")
    require(not any(p.name in {"reader.json", "writer.json", "operator.json", ".env"} or
                    p.suffix.lower() in {".pem", ".key", ".p8", ".p12", ".sqlite3", ".jsonl"}
                    for p in app.rglob("*")), "Unexpected sensitive file type in bundle")
    return problems


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Path to a built FlowScope.app")
    parser.add_argument("--device", action="store_true", help="Expect an iPhoneOS build with a custom ID")
    parser.add_argument("--push", action="store_true", help="Expect an explicitly push-enabled build")
    args = parser.parse_args()
    try:
        problems = verify(args.app, device=args.device, push=args.push)
    except (OSError, TypeError, KeyError, ValueError, plistlib.InvalidFileException):
        problems = ["Missing or malformed package metadata"]
    if problems:
        for item in problems:
            print("FAIL", item, file=sys.stderr)
        return 1
    print("PASS", "device" if args.device else "simulator", "package structure and privacy manifest")
    print("Signing, entitlements, data disclosure, device delivery and TestFlight upload remain separate checks.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
