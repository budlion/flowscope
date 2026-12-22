"""Check that packaged components agree on a single release identity."""
import json
import os
from pathlib import Path
import plistlib
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
import fs_sync


class IdentityTest(unittest.TestCase):
    def test_config_ignores_unrelated_reporter(self):
        with tempfile.TemporaryDirectory() as d, patch.dict(os.environ, {}, clear=True), \
                patch.object(Path, "home", return_value=Path(d)):
            current = Path(d) / ".config/relaycomb"
            other = current.with_name("another-service")
            other.mkdir(parents=True)
            (other / "reporter.json").touch()
            self.assertEqual(fs_sync.config_dir(), current)
            self.assertFalse(fs_sync.reporter_here())
            os.environ["RELAYCOMB_CONFIG_DIR"] = str(other)
            self.assertTrue(fs_sync.reporter_here())

    def test_independent_mac_viewer_identity(self):
        spec = (ROOT / "macOS/project.yml").read_text()
        self.assertIn("PRODUCT_BUNDLE_IDENTIFIER: app.relaycomb\n", spec)
        self.assertNotIn("Sparkle", spec)
        entitlements = plistlib.loads((ROOT / "macOS/Viewer.entitlements").read_bytes())
        self.assertTrue(entitlements["com.apple.security.app-sandbox"])
        self.assertTrue(entitlements["com.apple.security.network.client"])
        self.assertNotIn("com.apple.security.network.server", entitlements)
        self.assertNotIn("com.apple.security.get-task-allow", entitlements)

    def test_release_identity(self):
        mac = plistlib.loads((ROOT / "src/Info.plist").read_bytes())
        self.assertEqual(mac["CFBundleIdentifier"], "app.relaycomb.macos")
        self.assertEqual(mac["CFBundleName"], "RelayComb")
        self.assertEqual(mac["SUFeedURL"],
                         "https://github.com/budlion/relaycomb/releases/latest/download/appcast.xml")
        project = (ROOT / "iPad/project.yml").read_text()
        self.assertIn("RELAYCOMB_BUNDLE_ID: app.relaycomb", project)
        manifest = ROOT / "plugins/relaycomb/.mcp.json"
        self.assertIn("relaycomb", json.loads(manifest.read_text())["mcpServers"])
