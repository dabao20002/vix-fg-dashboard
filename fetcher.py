"""
VIX & CNN Fear & Greed Index Daily Fetcher
==========================================
Fetches historical and latest VIX (Yahoo Finance primary, CBOE CSV fallback)
and CNN Fear & Greed Index, aligns by trading date, merges with any existing
history, and writes public JSON/CSV files into `docs/data/`.
"""

from __future__ import annotations

import csv
import io
import json
import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests

ROOT_DIR = Path(__file__).resolve().parent
DATA_DIR = ROOT_DIR / "docs" / "data"
HISTORY_JSON = DATA_DIR / "history.json"
LATEST_JSON = DATA_DIR / "latest.json"
HISTORY_CSV = DATA_DIR / "history.csv"

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("fetcher")

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
}


def request_with_retry(
    url: str,
    headers: dict[str, str] | None = None,
    timeout: int = 20,
    retries: int = 3,
) -> requests.Response:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            resp = requests.get(url, headers=headers or BROWSER_HEADERS, timeout=timeout)
            resp.raise_for_status()
            return resp
        except Exception as exc:
            last_err = exc
            logger.warning("Request failed (%s/%s) for %s: %s", attempt, retries, url, exc)
            if attempt < retries:
                time.sleep(2 ** attempt)
    raise RuntimeError(f"Failed to fetch {url} after {retries} attempts: {last_err}") from last_err


def classify_fg(score: float) -> dict[str, str]:
    """CNN official 5-tier Fear & Greed classification."""
    if score < 25:
        return {"key": "extreme_fear", "en": "Extreme Fear", "zh": "極度恐慌"}
    if score < 45:
        return {"key": "fear", "en": "Fear", "zh": "恐慌"}
    if score <= 55:
        return {"key": "neutral", "en": "Neutral", "zh": "中性"}
    if score <= 75:
        return {"key": "greed", "en": "Greed", "zh": "貪婪"}
    return {"key": "extreme_greed", "en": "Extreme Greed", "zh": "極度貪婪"}


def classify_vix(vix: float) -> dict[str, str]:
    """Standard market 4-tier VIX volatility classification."""
    if vix < 15:
        return {"key": "low", "en": "Low / Calm", "zh": "低波動・平靜"}
    if vix < 20:
        return {"key": "normal", "en": "Normal", "zh": "正常區間"}
    if vix < 30:
        return {"key": "elevated", "en": "Elevated", "zh": "偏高・警戒"}
    return {"key": "high_fear", "en": "High Fear", "zh": "高度恐慌"}


def _utc_date_from_ts(ts_seconds: float) -> str:
    return datetime.fromtimestamp(ts_seconds, tz=timezone.utc).strftime("%Y-%m-%d")


def _us_eastern_date_from_ts(ts_seconds: float) -> str:
    # Approximate US Eastern market trading date (UTC-5 standard / UTC-4 DST;
    # using UTC-5 cleanly maps US close 16:00 ET = 20:00/21:00 UTC to same day).
    est = timezone(timedelta(hours=-5))
    return datetime.fromtimestamp(ts_seconds, tz=est).strftime("%Y-%m-%d")


def _tw_date_from_ts(ts_seconds: float) -> str:
    tw_tz = timezone(timedelta(hours=8))
    return datetime.fromtimestamp(ts_seconds, tz=tw_tz).strftime("%Y-%m-%d")


def fetch_yahoo_series(symbol: str, label: str, use_tw_tz: bool = False) -> dict[str, float]:
    """Fetch up to 2 years of daily close values from Yahoo Finance."""
    encoded = symbol.replace("^", "%5E")
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{encoded}?range=2y&interval=1d"
    resp = request_with_retry(url, headers=BROWSER_HEADERS)
    payload = resp.json()
    result = payload["chart"]["result"][0]
    timestamps = result.get("timestamp") or []
    closes = result["indicators"]["quote"][0].get("close") or []

    date_fn = _tw_date_from_ts if use_tw_tz else _us_eastern_date_from_ts

    series_map: dict[str, float] = {}
    for ts, close in zip(timestamps, closes):
        if ts is None or close is None:
            continue
        date_str = date_fn(float(ts))
        series_map[date_str] = round(float(close), 2)

    meta = result.get("meta") or {}
    market_price = meta.get("regularMarketPrice")
    market_time = meta.get("regularMarketTime")
    if market_price is not None and market_time is not None:
        latest_date = date_fn(float(market_time))
        series_map[latest_date] = round(float(market_price), 2)

    logger.info("Fetched %d %s daily records from Yahoo Finance.", len(series_map), label)
    return series_map


def fetch_taiex() -> tuple[dict[str, float], str]:
    """Fetch Taiwan Weighted Index (TAIEX / ^TWII) daily close values."""
    try:
        data = fetch_yahoo_series("^TWII", "TAIEX", use_tw_tz=True)
        if data:
            return data, "yahoo_finance"
    except Exception as exc:
        logger.warning("Yahoo Finance TAIEX failed: %s", exc)
    return {}, "unavailable"


def fetch_vix_yahoo() -> dict[str, float]:
    return fetch_yahoo_series("^VIX", "VIX")


def fetch_sp500_stooq() -> dict[str, float]:
    """Fallback: Fetch S&P 500 historical daily CSV from Stooq."""
    url = "https://stooq.com/q/d/l/?s=%5Espx&i=d"
    resp = request_with_retry(url, headers=BROWSER_HEADERS)
    reader = csv.DictReader(io.StringIO(resp.text))
    sp_map: dict[str, float] = {}
    for row in reader:
        raw_date = (row.get("Date") or "").strip()
        raw_close = (row.get("Close") or "").strip()
        if not raw_date or not raw_close:
            continue
        try:
            sp_map[raw_date] = round(float(raw_close), 2)
        except ValueError:
            continue
    logger.info("Fetched %d S&P 500 daily records from Stooq CSV.", len(sp_map))
    return sp_map


def fetch_sp500() -> tuple[dict[str, float], str]:
    try:
        data = fetch_yahoo_series("^GSPC", "S&P 500")
        if data:
            return data, "yahoo_finance"
    except Exception as exc:
        logger.warning("Yahoo Finance S&P 500 failed, falling back to Stooq CSV: %s", exc)

    data = fetch_sp500_stooq()
    if not data:
        raise RuntimeError("Both Yahoo Finance and Stooq S&P 500 sources returned no data.")
    return data, "stooq_csv"


def fetch_vix_cboe() -> dict[str, float]:
    """Fallback: Fetch official CBOE VIX historical CSV."""
    url = "https://cdn.cboe.com/api/global/us_indices/daily_prices/VIX_History.csv"
    resp = request_with_retry(url, headers=BROWSER_HEADERS)
    reader = csv.DictReader(io.StringIO(resp.text))
    vix_map: dict[str, float] = {}
    for row in reader:
        raw_date = (row.get("DATE") or "").strip()
        raw_close = (row.get("CLOSE") or "").strip()
        if not raw_date or not raw_close:
            continue
        try:
            dt = datetime.strptime(raw_date, "%m/%d/%Y")
            vix_map[dt.strftime("%Y-%m-%d")] = round(float(raw_close), 2)
        except ValueError:
            continue
    logger.info("Fetched %d VIX daily records from CBOE CSV.", len(vix_map))
    return vix_map


def fetch_vix() -> tuple[dict[str, float], str]:
    try:
        data = fetch_vix_yahoo()
        if data:
            return data, "yahoo_finance"
    except Exception as exc:
        logger.warning("Yahoo Finance VIX failed, falling back to CBOE CSV: %s", exc)

    data = fetch_vix_cboe()
    if not data:
        raise RuntimeError("Both Yahoo Finance and CBOE VIX sources returned no data.")
    return data, "cboe_csv"


def fetch_cnn_fear_greed() -> tuple[dict[str, dict[str, Any]], str]:
    """Fetch CNN Fear & Greed Index (current + ~1 year historical)."""
    start_date = (datetime.now(timezone.utc) - timedelta(days=400)).strftime("%Y-%m-%d")
    headers = {
        **BROWSER_HEADERS,
        "Origin": "https://edition.cnn.com",
        "Referer": "https://edition.cnn.com/markets/fear-and-greed",
    }

    payload: dict[str, Any] | None = None
    for url in (
        f"https://production.dataviz.cnn.io/index/fearandgreed/graphdata/{start_date}",
        "https://production.dataviz.cnn.io/index/fearandgreed/graphdata",
    ):
        try:
            resp = request_with_retry(url, headers=headers)
            payload = resp.json()
            break
        except Exception as exc:
            logger.warning("CNN endpoint %s failed: %s", url, exc)

    if not payload:
        raise RuntimeError("Failed to fetch CNN Fear & Greed data from all endpoints.")

    fg_map: dict[str, dict[str, Any]] = {}

    historical = (payload.get("fear_and_greed_historical") or {}).get("data") or []
    for item in historical:
        x_ms = item.get("x")
        y_val = item.get("y")
        if x_ms is None or y_val is None:
            continue
        ts_sec = float(x_ms) / 1000.0
        # CNN daily history points sit at 00:00:00Z for the trading day.
        date_str = _utc_date_from_ts(ts_sec)
        score = round(float(y_val), 2)
        rating = str(item.get("rating") or classify_fg(score)["en"]).lower()
        fg_map[date_str] = {"fg_score": score, "fg_rating": rating}

    current = payload.get("fear_and_greed") or {}
    cur_score = current.get("score")
    cur_ts = current.get("timestamp")
    if cur_score is not None and cur_ts:
        try:
            dt = datetime.fromisoformat(str(cur_ts).replace("Z", "+00:00"))
            # Use US Eastern date for intraday/latest snapshot so it aligns with Yahoo VIX
            est = timezone(timedelta(hours=-5))
            date_str = dt.astimezone(est).strftime("%Y-%m-%d")
        except ValueError:
            date_str = datetime.now(timezone(timedelta(hours=-5))).strftime("%Y-%m-%d")
        score = round(float(cur_score), 2)
        rating = str(current.get("rating") or classify_fg(score)["en"]).lower()
        fg_map[date_str] = {"fg_score": score, "fg_rating": rating}

    logger.info("Fetched %d CNN Fear & Greed records.", len(fg_map))
    return fg_map, "cnn_dataviz"


def load_existing_history() -> dict[str, dict[str, Any]]:
    if not HISTORY_JSON.exists():
        return {}
    try:
        raw = json.loads(HISTORY_JSON.read_text(encoding="utf-8"))
        records = raw.get("records") or []
        return {r["date"]: r for r in records if "date" in r}
    except Exception as exc:
        logger.warning("Could not read existing history.json: %s", exc)
        return {}


def run_fetch() -> dict[str, Any]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    existing = load_existing_history()
    vix_map, vix_source = fetch_vix()
    fg_map, fg_source = fetch_cnn_fear_greed()
    sp500_map, sp500_source = fetch_sp500()
    taiex_map, taiex_source = fetch_taiex()

    # Backfill sp500 and taiex onto any older preserved records where available
    for date_str, rec in existing.items():
        if date_str in sp500_map:
            rec["sp500"] = sp500_map[date_str]
        elif "sp500" not in rec:
            rec["sp500"] = None
        if date_str in taiex_map:
            rec["taiex"] = taiex_map[date_str]
        elif "taiex" not in rec:
            rec["taiex"] = None

    # Merge aligned dates where both VIX and F&G are available
    common_dates = sorted(set(vix_map.keys()) & set(fg_map.keys()))
    for date_str in common_dates:
        fg_info = fg_map[date_str]
        prev_rec_old = existing.get(date_str) or {}
        existing[date_str] = {
            "date": date_str,
            "vix": vix_map[date_str],
            "fg_score": fg_info["fg_score"],
            "fg_rating": fg_info["fg_rating"],
            "sp500": sp500_map.get(date_str, prev_rec_old.get("sp500")),
            "taiex": taiex_map.get(date_str, prev_rec_old.get("taiex")),
        }

    # If the very latest VIX date and F&G date differ by 1 day (e.g. market holiday / timing offset),
    # check whether we have a valid aligned record; keep strictly aligned dates in records.
    merged_records = [existing[d] for d in sorted(existing.keys())]
    if not merged_records:
        raise RuntimeError("No overlapping VIX and CNN Fear & Greed dates found.")

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    history_payload = {
        "updated_at": now_iso,
        "sources": {
            "vix": vix_source,
            "fg": fg_source,
            "sp500": sp500_source,
            "taiex": taiex_source,
        },
        "count": len(merged_records),
        "records": merged_records,
    }

    latest_rec = merged_records[-1]
    prev_rec = merged_records[-2] if len(merged_records) >= 2 else None

    vix_val = float(latest_rec["vix"])
    fg_val = float(latest_rec["fg_score"])
    sp500_val = float(latest_rec["sp500"]) if latest_rec.get("sp500") is not None else None
    prev_sp500_val = (
        float(prev_rec["sp500"])
        if prev_rec and prev_rec.get("sp500") is not None
        else None
    )
    taiex_recs = [r for r in merged_records if r.get("taiex") is not None]
    taiex_val = float(taiex_recs[-1]["taiex"]) if taiex_recs else None
    prev_taiex_val = float(taiex_recs[-2]["taiex"]) if len(taiex_recs) >= 2 else None

    vix_change = round(vix_val - float(prev_rec["vix"]), 2) if prev_rec else 0.0
    vix_change_pct = (
        round((vix_change / float(prev_rec["vix"])) * 100.0, 2)
        if prev_rec and float(prev_rec["vix"]) != 0
        else 0.0
    )
    fg_change = round(fg_val - float(prev_rec["fg_score"]), 2) if prev_rec else 0.0
    sp500_change = (
        round(sp500_val - prev_sp500_val, 2)
        if sp500_val is not None and prev_sp500_val is not None
        else 0.0
    )
    sp500_change_pct = (
        round((sp500_change / prev_sp500_val) * 100.0, 2)
        if sp500_val is not None and prev_sp500_val not in (None, 0)
        else 0.0
    )
    taiex_change = (
        round(taiex_val - prev_taiex_val, 2)
        if taiex_val is not None and prev_taiex_val is not None
        else 0.0
    )
    taiex_change_pct = (
        round((taiex_change / prev_taiex_val) * 100.0, 2)
        if taiex_val is not None and prev_taiex_val not in (None, 0)
        else 0.0
    )

    latest_payload = {
        "date": latest_rec["date"],
        "vix": vix_val,
        "vix_change": vix_change,
        "vix_change_pct": vix_change_pct,
        "vix_zone": classify_vix(vix_val),
        "fg_score": fg_val,
        "fg_change": fg_change,
        "fg_rating": latest_rec["fg_rating"],
        "fg_zone": classify_fg(fg_val),
        "sp500": sp500_val,
        "sp500_change": sp500_change,
        "sp500_change_pct": sp500_change_pct,
        "taiex": taiex_val,
        "taiex_change": taiex_change,
        "taiex_change_pct": taiex_change_pct,
        "previous_date": prev_rec["date"] if prev_rec else None,
        "total_records": len(merged_records),
        "updated_at": now_iso,
        "sources": {
            "vix": vix_source,
            "fg": fg_source,
            "sp500": sp500_source,
            "taiex": taiex_source,
        },
    }

    HISTORY_JSON.write_text(
        json.dumps(history_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    LATEST_JSON.write_text(
        json.dumps(latest_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    with HISTORY_CSV.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=["date", "vix", "fg_score", "fg_rating", "sp500", "taiex"])
        writer.writeheader()
        writer.writerows(merged_records)

    logger.info(
        "Saved %d records. Latest (%s): VIX=%.2f, F&G=%.2f (%s), S&P500=%s, TAIEX=%s",
        len(merged_records),
        latest_rec["date"],
        vix_val,
        fg_val,
        latest_rec["fg_rating"],
        f"{sp500_val:.2f}" if sp500_val is not None else "N/A",
        f"{taiex_val:.2f}" if taiex_val is not None else "N/A",
    )
    return latest_payload


if __name__ == "__main__":
    result = run_fetch()
    print(json.dumps(result, ensure_ascii=False, indent=2))
