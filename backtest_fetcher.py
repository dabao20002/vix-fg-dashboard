"""
10-Year Backtest Dataset Fetcher (0050 / 006208 + 5 Signal Indicators)
======================================================================
Builds a compact 10-year daily dataset (`docs/data/backtest_10y.json`) used by
Tab 5 (指標獲利回測) to backtest 1Y / 3Y / 5Y / 10Y strategies on 0050 & 006208.

Data sources:
- 0050.TW & 006208.TW (10Y daily split-adjusted close + cash dividends): Yahoo Finance
- VIX (^VIX, 10Y daily): Yahoo Finance
- CNN Fear & Greed (2020-09 ~ present): CNN Dataviz API + docs/data/history.json
- TWSE Margin Balance & Foreign Net (10Y): FinMind API + docs/data/tw_history.json
- TAIFEX TXF Foreign Open Interest (2018-06 ~ present): FinMind API + docs/data/tw_history.json
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import requests

ROOT_DIR = Path(__file__).resolve().parent
DATA_DIR = ROOT_DIR / "docs" / "data"
BACKTEST_JSON = DATA_DIR / "backtest_10y.json"
US_HISTORY_JSON = DATA_DIR / "history.json"
TW_HISTORY_JSON = DATA_DIR / "tw_history.json"

TW_TZ = timezone(timedelta(hours=8))
US_EST = timezone(timedelta(hours=-5))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("backtest_fetcher")

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
}

SESSION = requests.Session()
SESSION.headers.update(HEADERS)


def get_json_retry(url: str, params: dict[str, Any] | None = None, headers: dict[str, str] | None = None, retries: int = 3) -> dict[str, Any]:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            resp = SESSION.get(url, params=params, headers=headers, timeout=30)
            resp.raise_for_status()
            return resp.json()
        except Exception as exc:
            last_err = exc
            logger.warning("Request failed (%s/%s) %s: %s", attempt, retries, url, exc)
            if attempt < retries:
                time.sleep(2 * attempt)
    raise RuntimeError(f"Failed to fetch {url}: {last_err}") from last_err


def fetch_yahoo_etf_10y(symbol: str) -> tuple[dict[str, float], list[dict[str, Any]]]:
    """Fetch 10Y daily split-adjusted close prices and cash dividends from Yahoo Finance."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}?range=10y&interval=1d&events=div,split"
    payload = get_json_retry(url)
    res = payload["chart"]["result"][0]
    timestamps = res.get("timestamp") or []
    closes = (res.get("indicators") or {}).get("quote", [{}])[0].get("close") or []

    prices: dict[str, float] = {}
    for ts, close in zip(timestamps, closes):
        if ts is None or close is None:
            continue
        d = datetime.fromtimestamp(float(ts), tz=TW_TZ).strftime("%Y-%m-%d")
        prices[d] = round(float(close), 2)

    meta = res.get("meta") or {}
    if meta.get("regularMarketPrice") is not None and meta.get("regularMarketTime") is not None:
        d = datetime.fromtimestamp(float(meta["regularMarketTime"]), tz=TW_TZ).strftime("%Y-%m-%d")
        prices[d] = round(float(meta["regularMarketPrice"]), 2)

    div_events = ((res.get("events") or {}).get("dividends") or {}).values()
    dividends: list[dict[str, Any]] = []
    for ev in sorted(div_events, key=lambda x: x.get("date", 0)):
        if ev.get("date") is None or ev.get("amount") is None:
            continue
        d = datetime.fromtimestamp(float(ev["date"]), tz=TW_TZ).strftime("%Y-%m-%d")
        dividends.append({"date": d, "amount": round(float(ev["amount"]), 4)})

    logger.info("Yahoo %s: %d trading days, %d dividends.", symbol, len(prices), len(dividends))
    return prices, dividends


def fetch_vix_10y() -> dict[str, float]:
    url = "https://query1.finance.yahoo.com/v8/finance/chart/%5EVIX?range=10y&interval=1d"
    payload = get_json_retry(url)
    res = payload["chart"]["result"][0]
    timestamps = res.get("timestamp") or []
    closes = (res.get("indicators") or {}).get("quote", [{}])[0].get("close") or []

    vix_map: dict[str, float] = {}
    for ts, close in zip(timestamps, closes):
        if ts is None or close is None:
            continue
        d = datetime.fromtimestamp(float(ts), tz=US_EST).strftime("%Y-%m-%d")
        vix_map[d] = round(float(close), 2)

    logger.info("Yahoo ^VIX 10Y: %d days.", len(vix_map))
    return vix_map


def fetch_cnn_fg_max() -> dict[str, float]:
    """Fetch max available CNN Fear & Greed history (2020-09-19 ~ present)."""
    cnn_headers = {
        **HEADERS,
        "Origin": "https://edition.cnn.com",
        "Referer": "https://edition.cnn.com/markets/fear-and-greed",
    }
    fg_map: dict[str, float] = {}
    try:
        payload = get_json_retry(
            "https://production.dataviz.cnn.io/index/fearandgreed/graphdata/2020-09-19",
            headers=cnn_headers,
        )
        for item in (payload.get("fear_and_greed_historical") or {}).get("data") or []:
            x_ms = item.get("x")
            y_val = item.get("y")
            if x_ms is None or y_val is None:
                continue
            d = datetime.fromtimestamp(float(x_ms) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")
            fg_map[d] = round(float(y_val), 2)
    except Exception as exc:
        logger.warning("CNN max history fetch failed: %s", exc)

    # Overlay local history.json (preserves any newer or cached points)
    if US_HISTORY_JSON.exists():
        try:
            us_hist = json.loads(US_HISTORY_JSON.read_text(encoding="utf-8")).get("records") or []
            for r in us_hist:
                if r.get("date") and r.get("fg_score") is not None:
                    fg_map[r["date"]] = round(float(r["fg_score"]), 2)
        except Exception as exc:
            logger.warning("Could not overlay history.json: %s", exc)

    logger.info("CNN F&G total days: %d.", len(fg_map))
    return fg_map


def fetch_finmind_taiwan_10y(start_date: str) -> tuple[dict[str, float], dict[str, float], dict[str, int]]:
    """Fetch 10Y Taiwan margin balance, foreign net buy/sell, and TXF foreign OI via FinMind."""
    base_url = "https://api.finmindtrade.com/api/v4/data"
    margin_map: dict[str, float] = {}
    foreign_map: dict[str, float] = {}
    futures_map: dict[str, int] = {}

    # 1. Margin balance (億元)
    try:
        j_m = get_json_retry(base_url, params={"dataset": "TaiwanStockTotalMarginPurchaseShortSale", "start_date": start_date})
        for row in j_m.get("data") or []:
            if row.get("name") == "MarginPurchaseMoney" and row.get("TodayBalance") is not None:
                margin_map[row["date"]] = round(float(row["TodayBalance"]) / 1e8, 2)
        logger.info("FinMind margin balance: %d days.", len(margin_map))
    except Exception as exc:
        logger.warning("FinMind margin fetch failed: %s", exc)

    # 2. Foreign institutional net buy/sell (億元)
    try:
        j_f = get_json_retry(base_url, params={"dataset": "TaiwanStockTotalInstitutionalInvestors", "start_date": start_date})
        tmp_twd: dict[str, float] = {}
        for row in j_f.get("data") or []:
            name = str(row.get("name") or "")
            if name in ("Foreign_Investor", "Foreign_Dealer_Self"):
                d = row["date"]
                diff = float(row.get("buy") or 0) - float(row.get("sell") or 0)
                tmp_twd[d] = tmp_twd.get(d, 0.0) + diff
        for d, val in tmp_twd.items():
            foreign_map[d] = round(val / 1e8, 2)
        logger.info("FinMind foreign net: %d days.", len(foreign_map))
    except Exception as exc:
        logger.warning("FinMind foreign net fetch failed: %s", exc)

    # 3. TXF foreign net open interest (口)
    try:
        j_tx = get_json_retry(
            base_url,
            params={"dataset": "TaiwanFuturesInstitutionalInvestors", "data_id": "TX", "start_date": start_date},
        )
        for row in j_tx.get("data") or []:
            inv = str(row.get("institutional_investors") or "")
            if "外資" in inv:
                l_oi = row.get("long_open_interest_balance_volume")
                s_oi = row.get("short_open_interest_balance_volume")
                if l_oi is not None and s_oi is not None:
                    futures_map[row["date"]] = int(round(float(l_oi) - float(s_oi)))
        logger.info("FinMind TXF foreign OI: %d days.", len(futures_map))
    except Exception as exc:
        logger.warning("FinMind TXF OI fetch failed: %s", exc)

    # Overlay official TWSE/TAIFEX tw_history.json for the latest ~1Y so most recent data matches 100%
    if TW_HISTORY_JSON.exists():
        try:
            tw_hist = json.loads(TW_HISTORY_JSON.read_text(encoding="utf-8")).get("records") or []
            for r in tw_hist:
                d = r.get("date")
                if not d:
                    continue
                if r.get("margin_balance_billion") is not None:
                    margin_map[d] = round(float(r["margin_balance_billion"]), 2)
                if r.get("foreign_net_billion") is not None:
                    foreign_map[d] = round(float(r["foreign_net_billion"]), 2)
                if r.get("futures_net_oi") is not None:
                    futures_map[d] = int(r["futures_net_oi"])
        except Exception as exc:
            logger.warning("Could not overlay tw_history.json: %s", exc)

    return margin_map, foreign_map, futures_map


def run_fetch() -> dict[str, Any]:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    start_date = (datetime.now(TW_TZ) - timedelta(days=365 * 10 + 120)).strftime("%Y-%m-%d")

    p0050, div0050 = fetch_yahoo_etf_10y("0050.TW")
    p006208, div006208 = fetch_yahoo_etf_10y("006208.TW")
    vix_map = fetch_vix_10y()
    fg_map = fetch_cnn_fg_max()
    margin_map, foreign_map, futures_map = fetch_finmind_taiwan_10y(start_date)

    # Overlay US history.json for VIX too
    if US_HISTORY_JSON.exists():
        try:
            us_hist = json.loads(US_HISTORY_JSON.read_text(encoding="utf-8")).get("records") or []
            for r in us_hist:
                if r.get("date") and r.get("vix") is not None:
                    vix_map[r["date"]] = round(float(r["vix"]), 2)
        except Exception:
            pass

    # Build master timeline on Taiwan ETF trading dates (union of 0050 and 006208)
    etf_dates = sorted(set(p0050.keys()) | set(p006208.keys()))
    if not etf_dates:
        raise RuntimeError("No ETF trading dates fetched from Yahoo Finance.")

    vix_dates = sorted(vix_map.keys())
    fg_dates = sorted(fg_map.keys())

    def latest_on_or_before(sorted_keys: list[str], data_map: dict[str, float], target: str) -> float | None:
        # Binary search for largest key <= target
        lo, hi = 0, len(sorted_keys) - 1
        ans = -1
        while lo <= hi:
            mid = (lo + hi) // 2
            if sorted_keys[mid] <= target:
                ans = mid
                lo = mid + 1
            else:
                hi = mid - 1
        return data_map[sorted_keys[ans]] if ans >= 0 else None

    # Compact row format: [date, close_0050, close_006208, vix, fg, margin, foreign, futures_oi]
    rows: list[list[Any]] = []
    for d in etf_dates:
        rows.append([
            d,
            p0050.get(d),
            p006208.get(d),
            latest_on_or_before(vix_dates, vix_map, d),
            latest_on_or_before(fg_dates, fg_map, d),
            margin_map.get(d),
            foreign_map.get(d),
            futures_map.get(d),
        ])

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = {
        "updated_at": now_iso,
        "columns": ["date", "c0050", "c006208", "vix", "fg", "margin", "foreign", "fut_oi"],
        "count": len(rows),
        "range": {"start": rows[0][0], "end": rows[-1][0]},
        "coverage": {
            "vix_start": vix_dates[0] if vix_dates else None,
            "fg_start": fg_dates[0] if fg_dates else None,
            "margin_start": min(margin_map.keys()) if margin_map else None,
            "foreign_start": min(foreign_map.keys()) if foreign_map else None,
            "futures_start": min(futures_map.keys()) if futures_map else None,
        },
        "dividends": {
            "0050": div0050,
            "006208": div006208,
        },
        "rows": rows,
    }

    # Compact JSON (minimal whitespace) to keep mobile download tiny (~120KB raw / ~35KB gzipped)
    BACKTEST_JSON.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    size_kb = round(BACKTEST_JSON.stat().st_size / 1024.0, 1)
    logger.info(
        "Saved %s (%d rows, %.1f KB, range %s ~ %s).",
        BACKTEST_JSON.name,
        len(rows),
        size_kb,
        rows[0][0],
        rows[-1][0],
    )
    return {
        "count": len(rows),
        "size_kb": size_kb,
        "range": payload["range"],
        "coverage": payload["coverage"],
        "div_counts": {"0050": len(div0050), "006208": len(div006208)},
    }


if __name__ == "__main__":
    summary = run_fetch()
    print(json.dumps(summary, ensure_ascii=False, indent=2))
