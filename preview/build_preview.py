#!/usr/bin/env python3
"""Build the single-file design previews in preview/.

    python3 preview/build_preview.py

Creates:
  preview/standalone.html         desktop look (full styles.css)
  preview/standalone-mobile.html  390px look (desktop media query stripped)

Both inline styles.css, app.js and preview/mock.js with fake data, so they render
anywhere - even from a downloaded file - with no server, no Google sign-in and no
secrets.
"""

from __future__ import annotations

import pathlib
import re

ROOT = pathlib.Path(__file__).resolve().parent.parent
PREVIEW = ROOT / "preview"

BANNER = '<div class="preview-flag">PREVIEW · 가짜 데이터로 보는 화면</div>'

MOCK_CONFIG = """window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "mock-1234567890.apps.googleusercontent.com",
  RELAY_URL: "http://mock.local",
};"""

PLACEHOLDER_CONFIG = """window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com",
  RELAY_URL: "https://YOUR-RELAY-SERVICE.onrender.com",
};"""

PREVIEW_CSS = """
.preview-flag {
  position: fixed;
  left: 50%;
  transform: translateX(-50%);
  top: 0;
  z-index: 99;
  background: #17181a;
  color: #fee500;
  font: 600 11px/1 -apple-system, "Noto Sans KR", sans-serif;
  letter-spacing: 0.04em;
  padding: 6px 12px;
  border-radius: 0 0 10px 10px;
  opacity: 0.92;
}
body { padding-top: 22px; }
"""

MOBILE_CSS = """
html, body { background: #3a3d42; }
body { display: flex; flex-direction: column; align-items: center; }
.app, .gate {
  width: 390px;
  min-height: 844px;
  max-height: 844px;
  overflow-y: auto;
  margin: 0;
  border: 0;
  border-radius: 0;
  box-shadow: none;
}
.gate { place-items: start center; padding-top: 56px; }
"""


def strip_desktop_media(css: str) -> str:
    """Drop the @media (min-width: 700px) block so the 390px view is faithful."""
    pattern = re.compile(r"@media\s*\(min-width:\s*700px\)\s*\{")
    match = pattern.search(css)
    if not match:
        return css
    depth = 0
    for position in range(match.end() - 1, len(css)):
        char = css[position]
        if char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return css[: match.start()] + css[position + 1 :]
    return css


def build(source: str, target: str, mobile: bool, gate: bool = False) -> None:
    html = source
    html = html.replace('<link rel="stylesheet" href="styles.css" />', "<!--STYLE-->")
    html = html.replace('<script src="config.js"></script>', "<!--CONFIG-->")
    html = html.replace('<script src="app.js"></script>', "<!--APP-->")
    html = html.replace('<script src="https://accounts.google.com/gsi/client" async defer></script>', "")
    html = html.replace(
        "<title>AI 비서실 · 피클 AI + 메타 뮤즈</title>",
        "<title>AI 비서실 · 미리보기(목 데이터)</title>",
    )
    html = html.replace("<body>", "<body>\n    " + BANNER, 1)

    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    if mobile:
        css = strip_desktop_media(css)
    css = css + PREVIEW_CSS + (MOBILE_CSS if mobile else "")

    mock = (PREVIEW / "mock.js").read_text(encoding="utf-8")
    app = (ROOT / "app.js").read_text(encoding="utf-8")

    html = html.replace("<!--STYLE-->", "<style>\n" + css + "\n</style>")
    html = html.replace("<!--CONFIG-->", "<script>\n" + (PLACEHOLDER_CONFIG if gate else MOCK_CONFIG) + "\n</script>")
    if gate:
        html = html.replace("<!--APP-->", "<script>\n" + app + "\n</script>")
    else:
        html = html.replace(
            "<!--APP-->", "<script>\n" + mock + "\n</script>\n    <script>\n" + app + "\n</script>"
        )

    (PREVIEW / target).write_text(html, encoding="utf-8")
    print("wrote", PREVIEW / target, f"{len(html) // 1024}KB")


def main() -> None:
    source = (ROOT / "index.html").read_text(encoding="utf-8")
    build(source, "standalone.html", mobile=False)
    build(source, "standalone-mobile.html", mobile=True)
    build(source, "standalone-gate.html", mobile=True, gate=True)


if __name__ == "__main__":
    main()
