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
