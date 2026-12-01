"""Asset timestamps sort across local files and ComfyUI history before limiting."""
from pathlib import Path
from unittest.mock import patch

import server


def entry(filename, timestamp):
    return {"outputs": {"1": {"images": [{"filename": filename, "type": "output"}]}},
            "status": {"messages": [["execution_success", {"timestamp": timestamp}]]}}


history = {"new": entry("new.png", 1000), "old": entry("old.png", 100)}
local = [{"filename": "local.png", "mtime": 500, "source": "lib", "url": "/local.png"}]
with patch.object(server, "comfy_json", return_value=history), \
        patch.object(server, "load_asset_lib", return_value={"groups": [], "items": {}, "root": "", "comfyDir": ""}), \
        patch.object(server, "asset_root", return_value=Path(".")), \
        patch.object(server, "scan_assets", return_value=(local, [])), \
        patch.object(server, "comfy_file_path", return_value=None), \
        patch.dict(server.ASSET_CACHE, {"items": [], "at": 0}, clear=False):
    result = server.list_assets(limit=2, force=True)
    assert [item["filename"] for item in result["items"]] == ["new.png", "local.png"]
    assert result["items"][0]["mtime"] == 1000

print("asset order: mixed sources sorted by time before limit")
