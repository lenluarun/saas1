"""Exercise release aggregation on disposable files with no network or signing."""
import json
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

script = runpy.run_path(str(Path(__file__).resolve().parents[1] / "native/inspection-digests.py"))
version = "1.0.5"

class TestUnsigned(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(tmp.name)
        env = patch.dict(os.environ, VERSION=version, GITHUB_SHA="a"*40, BM_LOCAL_STAGE="0",
                         GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                         BM_STAGE_UNSIGNED="true")
        env.start()
        self.addCleanup(env.stop)
        Path("out").mkdir()

    def records(self):
        for edition in ("cloud", "local"):
            os.environ["BM_EDITION"] = edition
            for platform, names in script["targets"](edition, version).items():
                key = "bm-" + edition + "-" + platform
                for name in names:
                    Path("out", name).write_text(key+name)
                script["main"](platform)
                folder = Path("candidates", key)
                folder.mkdir(parents=True)
                Path("inspection.json").rename(folder/"inspection.json")
                Path("packages").mkdir(exist_ok=True)
                Path("unsigned-upload").rename(Path("packages", "unsigned-"+key))

    def test_dispatch_only(self):
        for field, value in (("GITHUB_EVENT_NAME", "pull_request"), ("BM_STAGE_UNSIGNED","false"),
                             ("GITHUB_REF","refs/heads/feature"), ("BM_LOCAL_STAGE","1")):
            with patch.dict(os.environ, {field:value, "BM_EDITION":"local"}):
                Path("out/Lenlu-BM-iOS-unsigned.zip").write_text("fixture")
                script["main"]("ios-arm64")
                self.assertFalse(Path("unsigned-upload").exists())

    def test_all_targets(self):
        self.records()
        script["main"]("verify")
        script["main"]("assemble")
        root = Path("release-files")
        manifest = json.loads((root/"release-manifest.json").read_text())
        self.assertIs(manifest["signed"],False)
        self.assertEqual(manifest["source"],"a"*40)
        self.assertEqual(len(manifest["assets"]),14)
        self.assertEqual(len({(row["edition"],row["platform"]) for row in manifest["assets"]}),12)
        self.assertTrue(all("-UNSIGNED-" in row["name"] for row in manifest["assets"]))
        checks = (root/"SHA256SUMS").read_text().splitlines()
        self.assertEqual(len(checks),15)
        for line in checks:
            digest, name = line.split("  ")
            self.assertEqual(script["digest_of"](root/name),digest)

    def test_changes_fail_closed(self):
        self.records()
        with patch.dict(os.environ, GITHUB_SHA="f"*40):
            self.assertRaises(ValueError,script["main"],"assemble")
        field = Path("packages/unsigned-bm-local-ios-arm64")
        package = field/"Lenlu-BM-iOS-unsigned.zip"
        package.rename(field/"extra")
        self.assertRaises(ValueError,script["main"],"assemble")
        (field/"extra").rename(package)
        package.write_text("changed")
        self.assertRaises(ValueError,script["main"],"assemble")
        self.assertFalse(Path("release-files").exists())

if __name__ == "__main__":
    unittest.main()
