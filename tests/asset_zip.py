"""ZIP downloads preserve bytes, handle duplicate names, and reject external URLs."""
import base64
import io
import zipfile
from unittest.mock import patch

import server

data = b"image bytes"
url = "data:image/png;base64," + base64.b64encode(data).decode()
with patch.object(server, "thumb_source_bytes", return_value=(b"video bytes", "video/mp4")):
    blob = server.asset_download_zip([
        {"url": url, "filename": "图片.png"},
        {"url": url, "filename": "图片.png"},
        {"url": "/api/assets/file?path=video.mp4", "filename": "video.mp4"},
    ])
with zipfile.ZipFile(io.BytesIO(blob)) as archive:
    assert archive.namelist() == ["图片.png", "图片 (2).png", "video.mp4"]
    assert archive.read("图片.png") == data
    assert archive.read("video.mp4") == b"video bytes"
for items in [[], [{"url": "https://example.com/file.png"}], [{"url": "/api/assets/file?path=../secret"}]]:
    try:
        server.asset_download_zip(items)
    except ValueError:
        pass
    else:
        raise AssertionError("invalid selection or unsafe URL accepted")
print("PASS ZIP: image/video bytes, Unicode, duplicate names, empty selection and unsafe paths")
