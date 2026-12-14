"""Project writes tolerate brief Windows reader locks without hiding failures."""
import json
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

import server


class ProjectWriteTests(unittest.TestCase):
    def test_settings_reader_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "settings.json"
            target.write_text('{"existing": true}', encoding="utf-8")
            original = Path.replace
            attempts = []

            def locked_then_ready(source, destination):
                attempts.append(destination)
                if len(attempts) < 3:
                    raise PermissionError("reader holds settings")
                return original(source, destination)

            with patch.object(server, "DATA", Path(folder)), \
                    patch.object(server, "os", types.SimpleNamespace(name="nt")), \
                    patch.object(server.time, "sleep"), patch.object(Path, "replace", locked_then_ready):
                server.save_settings({"expansion_workflow": "lib:expand"})
            self.assertEqual(json.loads(target.read_text(encoding="utf-8")),
                             {"existing": True, "expansion_workflow": "lib:expand"})
            self.assertEqual(len(attempts), 3)

    def test_transient_reader_lock(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "project.json"
            target.write_text("{}", encoding="utf-8")
            replace = Path.replace
            attempts = []

            def locked_then_ready(source, destination):
                attempts.append(destination)
                if len(attempts) < 3:
                    raise PermissionError("reader holds destination")
                return replace(source, destination)

            with patch.object(server, "os", types.SimpleNamespace(name="nt")), \
                    patch.object(server.time, "sleep"), patch.object(Path, "replace", locked_then_ready):
                server._write_project_locked(target, {"rev": 0, "nodes": []}, "test")
            self.assertEqual(len(attempts), 3)
            self.assertEqual(json.loads(target.read_text(encoding="utf-8"))["rev"], 1)
            self.assertEqual(list(Path(folder).glob("*.tmp")), [])

    def test_permanent_failure_preserves_original(self):
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "project.json"
            target.write_text('{"rev": 7}', encoding="utf-8")
            with patch.object(server, "os", types.SimpleNamespace(name="nt")), \
                    patch.object(server.time, "sleep"), \
                    patch.object(Path, "replace", side_effect=PermissionError("locked")) as replace, \
                    self.assertRaises(PermissionError):
                server._write_project_locked(target, {"rev": 7}, "test")
            self.assertEqual(replace.call_count, 20)
            self.assertEqual(json.loads(target.read_text(encoding="utf-8"))["rev"], 7)
            self.assertEqual(list(Path(folder).glob("*.tmp")), [])


if __name__ == "__main__":
    unittest.main()
