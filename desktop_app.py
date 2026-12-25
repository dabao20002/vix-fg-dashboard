"""
VIX × CNN Fear & Greed Portrait Desktop App
===========================================
Opens a native Windows desktop window styled in mobile portrait proportions
(420x860) using PyWebView (Edge WebView2), sharing the exact same UI code
that deploys to GitHub Pages as a mobile PWA / Capacitor app.
"""

from __future__ import annotations

import functools
import http.server
import json
import logging
import socketserver
import threading
from pathlib import Path
from typing import Any

import requests
import webview

import fetcher
import tw_fetcher
import backtest_fetcher

ROOT_DIR = Path(__file__).resolve().parent
DOCS_DIR = ROOT_DIR / "docs"
CONFIG_PATH = ROOT_DIR / "config.json"

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("desktop_app")


def load_config() -> dict[str, Any]:
    if CONFIG_PATH.exists():
        return json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    return {
        "public_data_base_url": "https://dabao20002.github.io/vix-fg-dashboard/data",
        "window": {
            "title": "VIX × CNN Fear & Greed 儀表板",
            "width": 420,
            "height": 860,
            "min_width": 360,
            "min_height": 680,
        },
    }


def try_sync_from_cloud(config: dict[str, Any]) -> bool:
    """Try pulling latest history.json and tw_history.json from the shared public URL."""
    base = (config.get("public_data_base_url") or "").rstrip("/")
    if not base:
        return False
    synced_us = False
    for fname, target in (
        ("history.json", fetcher.HISTORY_JSON),
        ("tw_history.json", tw_fetcher.TW_HISTORY_JSON),
        ("backtest_10y.json", backtest_fetcher.BACKTEST_JSON),
    ):
        try:
            resp = requests.get(f"{base}/{fname}", timeout=8)
            if resp.ok:
                payload = resp.json()
                if payload.get("records"):
                    fetcher.DATA_DIR.mkdir(parents=True, exist_ok=True)
                    target.write_text(
                        json.dumps(payload, ensure_ascii=False, indent=2),
                        encoding="utf-8",
                    )
                    logger.info("Synced %d records (%s) from cloud URL.", len(payload["records"]), fname)
                    if fname == "history.json":
                        synced_us = True
        except Exception as exc:
            logger.info("Cloud %s not reachable yet (%s); will use local data.", fname, exc)
    return synced_us


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
        pass

    def end_headers(self) -> None:
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()


class ThreadingLocalServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def start_local_server() -> tuple[ThreadingLocalServer, int]:
    handler = functools.partial(QuietHandler, directory=str(DOCS_DIR))
    server = ThreadingLocalServer(("127.0.0.1", 0), handler)
    port = server.server_address[1]
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, port


class DesktopAPI:
    """Bridge exposed to window.pywebview.api in the portrait dashboard."""

    def refresh_now(self) -> dict[str, Any]:
        try:
            latest = fetcher.run_fetch()
            try:
                tw_fetcher.run_fetch()
            except Exception as tw_exc:
                logger.warning("Taiwan refresh skipped/failed: %s", tw_exc)
            return {
                "ok": True,
                "date": latest["date"],
                "vix": latest["vix"],
                "fg_score": latest["fg_score"],
            }
        except Exception as exc:
            logger.exception("Manual refresh failed")
            return {"ok": False, "error": str(exc)}


def ensure_initial_data(config: dict[str, Any]) -> None:
    # 1. Try syncing newer cloud JSON if public URL is live
    synced = try_sync_from_cloud(config)
    # 2. If no local data exists yet, fetch directly from Yahoo Finance & CNN
    if not synced and not fetcher.HISTORY_JSON.exists():
        logger.info("No local dataset found; running initial live fetch...")
        try:
            fetcher.run_fetch()
        except Exception as exc:
            logger.warning("Initial fetch failed: %s", exc)


def main() -> None:
    config = load_config()
    ensure_initial_data(config)

    server, port = start_local_server()
    url = f"http://127.0.0.1:{port}/index.html"
    win_cfg = config.get("window") or {}

    api = DesktopAPI()
    webview.create_window(
        title=win_cfg.get("title", "VIX × CNN Fear & Greed 儀表板"),
        url=url,
        width=int(win_cfg.get("width", 420)),
        height=int(win_cfg.get("height", 860)),
        min_size=(
            int(win_cfg.get("min_width", 360)),
            int(win_cfg.get("min_height", 680)),
        ),
        resizable=True,
        background_color="#0b1120",
        js_api=api,
    )
    try:
        webview.start(debug=False)
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
