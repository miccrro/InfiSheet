"""Directory chooser keeps paths intact and returns empty on cancel."""
import json
import subprocess
from unittest.mock import patch

import server

with patch.object(server.subprocess, "run") as run:
    run.return_value = subprocess.CompletedProcess([], 0, json.dumps("D:/素材库"), "")
    assert server.choose_asset_directory("E:/旧目录") == "D:/素材库"
    args, options = run.call_args
    assert args[0][-1] == "E:/旧目录"
    assert options["timeout"] == 300
    assert "shell" not in options
    run.return_value = subprocess.CompletedProcess([], 0, json.dumps(""), "")
    assert server.choose_asset_directory() == ""

print("PASS directory selection and cancel preserve Unicode paths")
