"""
Taiwan Market Chips Fetcher (TWSE + TAIFEX)
===========================================
Fetches official daily Taiwan market institutional & margin data:
1. 上市每日融資餘額 (TWSE MI_MARGN — 融資金額(仟元) -> 億元 & 增減)
2. 外資台股上市買賣超 (TWSE BFI82U — 外資及陸資買賣差額 -> 億元)
3. 外資台指期貨未平倉 (TAIFEX futContractsDateDown — 臺股期貨外資多空未平倉淨口數)

Writes public JSON/CSV datasets into `docs/data/tw_history.json`,
`docs/data/tw_latest.json`, and `docs/data/tw_history.csv`.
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
TW_HISTORY_JSON = DATA_DIR / "tw_history.json"
TW_LATEST_JSON = DATA_DIR / "tw_latest.json"
TW_HISTORY_CSV = DATA_DIR / "tw_history.csv"

TW_TZ = timezone(timedelta(hours=8))

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
)
logger = logging.getLogger("tw_fetcher")

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-TW,zh;q=0.9,en-US;q=0.8,en;q=0.7",
}


def _parse_num(raw: Any) -> float | None:
    if raw is None:
        return None
    cleaned = str(raw).replace(",", "").strip()
    if not cleaned or cleaned in ("-", "--", "N/A"):
        return None
    try:
        return float(cleaned)
    except ValueError:
        return None


SESSION = requests.Session()
SESSION.headers.update(HEADERS)


def _request_with_retry(
    method: str,
    url: str,
    *,
    data: dict[str, Any] | None = None,
    timeout: int = 20,
    retries: int = 3,
) -> requests.Response:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            resp = SESSION.request(
                method,
                url,
                data=data,
                timeout=timeout,
            )
            resp.raise_for_status()
            return resp
        except Exception as exc:
            last_err = exc
            logger.warning("Request failed (%s/%s) %s: %s", attempt, retries, url, exc)
            if attempt < retries:
                time.sleep(1.5 * attempt)
    raise RuntimeError(f"Failed to fetch {url}: {last_err}") from last_err


def fetch_taifex_txf_foreign_oi(
    start_date: datetime,
    end_date: datetime,
) -> dict[str, dict[str, Any]]:
    """
    Fetch TAIFEX TXF (臺股期貨) foreign investor open interest in 28-day batches.
    Returns map: YYYY-MM-DD -> {futures_net_oi, futures_long_oi, futures_short_oi}
    """
    result: dict[str, dict[str, Any]] = {}
    url = "https://www.taifex.com.tw/cht/3/futContractsDateDown"

    cursor = start_date
    while cursor <= end_date:
        chunk_end = min(cursor + timedelta(days=28), end_date)
        payload = {
            "queryStartDate": cursor.strftime("%Y/%m/%d"),
            "queryEndDate": chunk_end.strftime("%Y/%m/%d"),
            "commodityId": "TXF",
        }
        try:
            resp = _request_with_retry("POST", url, data=payload, timeout=25)
            text = resp.content.decode("cp950", errors="replace")
            reader = csv.reader(io.StringIO(text))
            header = next(reader, None)
            if header:
                for row in reader:
                    if len(row) < 14:
                        continue
                    raw_date = row[0].strip()
                    commodity = row[1].strip()
                    identity = row[2].strip()
                    if "臺股期貨" not in commodity and "台股期貨" not in commodity:
                        continue
                    if "外資" not in identity:
                        continue
                    try:
                        dt = datetime.strptime(raw_date, "%Y/%m/%d")
                        iso_date = dt.strftime("%Y-%m-%d")
                    except ValueError:
                        continue
                    long_oi = _parse_num(row[9])
                    short_oi = _parse_num(row[11])
                    net_oi = _parse_num(row[13])
                    if net_oi is None:
                        continue
                    result[iso_date] = {
                        "futures_net_oi": int(round(net_oi)),
                        "futures_long_oi": int(round(long_oi)) if long_oi is not None else None,
                        "futures_short_oi": int(round(short_oi)) if short_oi is not None else None,
                    }
        except Exception as exc:
            logger.warning(
                "TAIFEX batch %s~%s failed: %s",
                cursor.strftime("%Y/%m/%d"),
                chunk_end.strftime("%Y/%m/%d"),
                exc,
            )

        cursor = chunk_end + timedelta(days=1)
        if cursor <= end_date:
            time.sleep(0.4)

    logger.info("Fetched %d TAIFEX TXF foreign OI trading days.", len(result))
    return result


def _get_json_with_retry(url: str, timeout: int = 20, retries: int = 4) -> dict[str, Any]:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            resp = SESSION.get(url, timeout=timeout)
            resp.raise_for_status()
            if not resp.text or not resp.text.strip():
                raise ValueError("Empty response body (possible TWSE rate limit)")
            return resp.json()
        except Exception as exc:
            last_err = exc
            if attempt < retries:
                time.sleep(2.0 * attempt)
    raise RuntimeError(f"Failed JSON fetch {url}: {last_err}") from last_err
def fetch_twse_margin_day(iso_date: str) -> dict[str, Any] | None:
    """
    Fetch TWSE MI_MARGN daily summary for one trading day.
    Returns {margin_balance_billion, margin_change_billion} in 億元 (100M TWD).
    """
    ymd = iso_date.replace("-", "")
    url = f"https://www.twse.com.tw/rwd/zh/marginTrading/MI_MARGN?date={ymd}&selectType=MS&response=json"
    payload = _get_json_with_retry(url)
    if payload.get("stat") != "OK":
        return None
    resp_date = str(payload.get("date") or "").strip()
    if resp_date and resp_date != ymd:
        logger.warning("MI_MARGN date mismatch: requested %s, got %s; ignoring.", ymd, resp_date)
        return None
    tables = payload.get("tables") or []
    if not tables:
        return None

    for row in tables[0].get("data") or []:
        if not row:
            continue
        label = str(row[0]).strip()
        if "融資金額" in label:
            # 欄位: ['項目', '買進', '賣出', '現金(券)償還', '前日餘額', '今日餘額'] (單位: 仟元)
            prev_k = _parse_num(row[4]) if len(row) > 4 else None
            today_k = _parse_num(row[5]) if len(row) > 5 else None
            if today_k is None:
                return None
            # 仟元 -> 億元: 除以 100,000
            today_b = round(today_k / 100000.0, 2)
            change_b = round((today_k - prev_k) / 100000.0, 2) if prev_k is not None else 0.0
            return {
                "margin_balance_billion": today_b,
                "margin_change_billion": change_b,
            }
    return None


def fetch_twse_foreign_net_day(iso_date: str) -> float | None:
    """
    Fetch TWSE BFI82U daily institutional buy/sell summary for one trading day.
    Returns foreign investor net buy/sell in 億元 (100M TWD).
    """
    ymd = iso_date.replace("-", "")
    url = f"https://www.twse.com.tw/rwd/zh/fund/BFI82U?type=day&dayDate={ymd}&response=json"
    payload = _get_json_with_retry(url)
    if payload.get("stat") != "OK":
        return None
    resp_date = str(payload.get("date") or "").strip()
    if resp_date and resp_date != ymd:
        logger.warning("BFI82U date mismatch: requested %s, got %s; ignoring.", ymd, resp_date)
        return None

    total_twd = 0.0
    matched = False
    for row in payload.get("data") or []:
        if len(row) < 4:
            continue
        name = str(row[0]).strip()
        if "外資" in name:
            diff_val = _parse_num(row[3])
            if diff_val is not None:
                total_twd += diff_val
                matched = True

    if not matched:
        return None
    return round(total_twd / 100000000.0, 2)


def fetch_taiex_yahoo() -> dict[str, float]:
    """Fetch up to 2 years of daily Taiwan Weighted Index (TAIEX / ^TWII) closes."""
    url = "https://query1.finance.yahoo.com/v8/finance/chart/%5ETWII?range=2y&interval=1d"
    payload = _get_json_with_retry(url)
    result = payload["chart"]["result"][0]
    timestamps = result.get("timestamp") or []
    closes = result["indicators"]["quote"][0].get("close") or []

    taiex_map: dict[str, float] = {}
    for ts, close in zip(timestamps, closes):
        if ts is None or close is None:
            continue
        date_str = datetime.fromtimestamp(float(ts), tz=TW_TZ).strftime("%Y-%m-%d")
        taiex_map[date_str] = round(float(close), 2)

    meta = result.get("meta") or {}
    market_price = meta.get("regularMarketPrice")
    market_time = meta.get("regularMarketTime")
    if market_price is not None and market_time is not None:
        latest_date = datetime.fromtimestamp(float(market_time), tz=TW_TZ).strftime("%Y-%m-%d")
        taiex_map[latest_date] = round(float(market_price), 2)

    logger.info("Fetched %d TAIEX daily records from Yahoo Finance.", len(taiex_map))
    return taiex_map


def fetch_taiex_twse_month(year: int, month: int) -> dict[str, float]:
    """Fallback: Fetch official TWSE FMTQIK monthly TAIEX close index."""
    ymd = f"{year:04d}{month:02d}01"
    url = f"https://www.twse.com.tw/rwd/zh/afterTrading/FMTQIK?date={ymd}&response=json"
    payload = _get_json_with_retry(url)
    if payload.get("stat") != "OK":
        return {}
    out: dict[str, float] = {}
    for row in payload.get("data") or []:
        if len(row) < 5:
            continue
        parts = str(row[0]).strip().split("/")
        if len(parts) != 3:
            continue
        try:
            iso = f"{int(parts[0]) + 1911:04d}-{int(parts[1]):02d}-{int(parts[2]):02d}"
            val = _parse_num(row[4])
            if val is not None:
                out[iso] = round(val, 2)
        except ValueError:
            continue
    return out


def fetch_taiex() -> tuple[dict[str, float], str]:
    try:
        data = fetch_taiex_yahoo()
        if data:
            return data, "yahoo_finance"
    except Exception as exc:
        logger.warning("Yahoo Finance TAIEX failed, falling back to TWSE FMTQIK: %s", exc)

    # Fallback: fetch current & previous month from TWSE FMTQIK
    now = datetime.now(TW_TZ)
    data: dict[str, float] = {}
    for offset in (0, 1):
        y = now.year if now.month - offset >= 1 else now.year - 1
        m = now.month - offset if now.month - offset >= 1 else 12 + (now.month - offset)
        try:
            data.update(fetch_taiex_twse_month(y, m))
        except Exception as exc:
            logger.warning("TWSE FMTQIK failed for %04d-%02d: %s", y, m, exc)
    return data, "twse_fmtqik" if data else "unavailable"


def load_existing_tw_history() -> dict[str, dict[str, Any]]:
    if not TW_HISTORY_JSON.exists():
        return {}
    try:
        raw = json.loads(TW_HISTORY_JSON.read_text(encoding="utf-8"))
        records = raw.get("records") or []
        return {r["date"]: r for r in records if "date" in r}
    except Exception as exc:
        logger.warning("Could not read existing tw_history.json: %s", exc)
        return {}


def run_fetch(backfill_days: int = 375, force_backfill: bool = False) -> dict[str, Any]:
    """
    Sync Taiwan market chips data.
    - First run (or force_backfill=True): backfills `backfill_days` calendar days (~1 year).
    - Subsequent runs: only fetches newly added or incomplete recent trading days.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    existing = load_existing_tw_history()

    today_tw = datetime.now(TW_TZ).replace(hour=0, minute=0, second=0, microsecond=0)
    if existing and not force_backfill and len(existing) >= 200:
        # Refresh last 14 days window to catch latest trading day & any revisions
        start_dt = today_tw - timedelta(days=14)
    else:
        start_dt = today_tw - timedelta(days=backfill_days)

    taifex_map = fetch_taifex_txf_foreign_oi(start_dt, today_tw)
    taiex_map, taiex_source = fetch_taiex()

    # Determine trading dates needing TWSE fetches:
    # Check BOTH newly fetched TAIFEX trading days AND any existing records still missing margin/foreign
    # (e.g. MI_MARGN is published after ~21:00 Taipei time, later than 16:30 BFI82U/TAIFEX).
    candidate_dates = sorted(set(taifex_map.keys()) | set(existing.keys()))
    dates_to_fetch: list[str] = []
    for d in candidate_dates:
        rec = existing.get(d)
        needs_twse = (
            rec is None
            or rec.get("margin_balance_billion") is None
            or rec.get("foreign_net_billion") is None
        )
        if needs_twse:
            dates_to_fetch.append(d)

    # Always re-check the latest known date in case post-close TWSE data was updated
    latest_known_date = max(candidate_dates) if candidate_dates else None
    if latest_known_date and latest_known_date not in dates_to_fetch:
        dates_to_fetch.append(latest_known_date)

    logger.info("Fetching TWSE MI_MARGN & BFI82U for %d trading days...", len(dates_to_fetch))
    for idx, d in enumerate(sorted(set(dates_to_fetch))):
        oi_info = taifex_map.get(d, {})
        prev_rec = existing.get(d, {})

        margin_info = None
        foreign_net = None
        need_margin = prev_rec.get("margin_balance_billion") is None or d == latest_known_date
        need_foreign = prev_rec.get("foreign_net_billion") is None or d == latest_known_date

        if need_margin:
            try:
                margin_info = fetch_twse_margin_day(d)
            except Exception as exc:
                logger.warning("MI_MARGN failed for %s: %s", d, exc)
            if need_foreign:
                time.sleep(0.45)

        if need_foreign:
            try:
                foreign_net = fetch_twse_foreign_net_day(d)
            except Exception as exc:
                logger.warning("BFI82U failed for %s: %s", d, exc)

        margin_bal = (
            margin_info["margin_balance_billion"]
            if margin_info
            else prev_rec.get("margin_balance_billion")
        )
        margin_chg = (
            margin_info["margin_change_billion"]
            if margin_info
            else prev_rec.get("margin_change_billion")
        )
        fg_net = foreign_net if foreign_net is not None else prev_rec.get("foreign_net_billion")

        # Save record whenever we have at least futures OI or TWSE data
        if oi_info.get("futures_net_oi") is not None or margin_bal is not None or fg_net is not None:
            existing[d] = {
                "date": d,
                "margin_balance_billion": margin_bal,
                "margin_change_billion": margin_chg,
                "foreign_net_billion": fg_net,
                "futures_net_oi": oi_info.get("futures_net_oi", prev_rec.get("futures_net_oi")),
                "futures_long_oi": oi_info.get("futures_long_oi", prev_rec.get("futures_long_oi")),
                "futures_short_oi": oi_info.get("futures_short_oi", prev_rec.get("futures_short_oi")),
            }

        if (idx + 1) % 30 == 0:
            logger.info("TWSE backfill progress: %d/%d trading days...", idx + 1, len(dates_to_fetch))

        if idx < len(dates_to_fetch) - 1:
            time.sleep(0.45)

    # Also update futures OI and TAIEX on any dates already in existing
    for d, oi_info in taifex_map.items():
        if d in existing:
            existing[d]["futures_net_oi"] = oi_info["futures_net_oi"]
            existing[d]["futures_long_oi"] = oi_info["futures_long_oi"]
            existing[d]["futures_short_oi"] = oi_info["futures_short_oi"]

    for d, rec in existing.items():
        if d in taiex_map:
            rec["taiex"] = taiex_map[d]
        elif "taiex" not in rec:
            rec["taiex"] = None

    merged = [existing[d] for d in sorted(existing.keys())]
    if not merged:
        raise RuntimeError("No Taiwan market records fetched from TWSE/TAIFEX.")

    # Compute futures_net_oi_change and taiex_change day-over-day
    for i, rec in enumerate(merged):
        if i > 0 and rec.get("futures_net_oi") is not None and merged[i - 1].get("futures_net_oi") is not None:
            rec["futures_oi_change"] = int(rec["futures_net_oi"]) - int(merged[i - 1]["futures_net_oi"])
        else:
            rec["futures_oi_change"] = 0

        if i > 0 and rec.get("taiex") is not None and merged[i - 1].get("taiex") is not None:
            prev_tx = float(merged[i - 1]["taiex"])
            chg = round(float(rec["taiex"]) - prev_tx, 2)
            rec["taiex_change"] = chg
            rec["taiex_change_pct"] = round((chg / prev_tx) * 100.0, 2) if prev_tx else 0.0
        else:
            rec["taiex_change"] = 0.0
            rec["taiex_change_pct"] = 0.0

    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    history_payload = {
        "updated_at": now_iso,
        "sources": {
            "margin_balance": "TWSE MI_MARGN",
            "foreign_net": "TWSE BFI82U",
            "futures_oi": "TAIFEX TXF",
            "taiex": taiex_source,
        },
        "count": len(merged),
        "records": merged,
    }

    latest_rec = merged[-1]
    prev_rec = merged[-2] if len(merged) >= 2 else None

    latest_payload = {
        **latest_rec,
        "previous_date": prev_rec["date"] if prev_rec else None,
        "total_records": len(merged),
        "updated_at": now_iso,
        "sources": history_payload["sources"],
    }

    TW_HISTORY_JSON.write_text(
        json.dumps(history_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    TW_LATEST_JSON.write_text(
        json.dumps(latest_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    csv_fields = [
        "date",
        "taiex",
        "taiex_change",
        "margin_balance_billion",
        "margin_change_billion",
        "foreign_net_billion",
        "futures_net_oi",
        "futures_oi_change",
        "futures_long_oi",
        "futures_short_oi",
    ]
    with TW_HISTORY_CSV.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=csv_fields)
        writer.writeheader()
        for r in merged:
            writer.writerow({k: r.get(k) for k in csv_fields})

    logger.info(
        "Saved %d TW records. Latest (%s): 加權=%s, 融資=%s億 (%s億), 外資買賣超=%s億, 台指期未平倉=%s口 (%s口)",
        len(merged),
        latest_rec["date"],
        latest_rec.get("taiex"),
        latest_rec.get("margin_balance_billion"),
        latest_rec.get("margin_change_billion"),
        latest_rec.get("foreign_net_billion"),
        latest_rec.get("futures_net_oi"),
        latest_rec.get("futures_oi_change"),
    )
    return latest_payload


if __name__ == "__main__":
    out = run_fetch()
    print(json.dumps(out, ensure_ascii=False, indent=2))
