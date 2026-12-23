"""Regression for a patch update with an unchanged source file size."""
import os
from pathlib import Path
import runpy
import tarfile
import tempfile
import unittest


class ServerPackageTest(unittest.TestCase):
    def test_patch_version_retains_new_source_timestamp(self):
        script = Path(__file__).resolve().parents[1] / "scripts/package-server.py"
        package = runpy.run_path(str(script))["package"]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            source = root / "src/fs_server.py"
            source.parent.mkdir()
            (root / "deploy").mkdir()
            (root / "deploy/.dockerignore").write_text("**\n!src/\n!src/fs_server.py\n")
            package.__globals__.update(ROOT=root, FILES=("src/fs_server.py",))
            for version, epoch in (("5.0.5", 1700000000), ("5.0.6", 1700003600)):
                source.write_text(version)
                os.utime(source, (epoch, epoch))
                dest = root / (version + ".tar.gz")
                package(dest)
                with tarfile.open(dest) as archive:
                    member = archive.getmember("RelayComb-Server/src/fs_server.py")
                    self.assertEqual(member.mtime, epoch)
                    self.assertEqual(archive.extractfile(member).read(), version.encode())
