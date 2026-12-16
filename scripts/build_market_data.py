#!/usr/bin/env python3
"""
Build Taiwan & US real market datasets for the LaunchPad 3D Stock Screener.
Uses IPv4-only requests.Session against TWSE/TPEx OpenAPIs, Wikipedia/Nasdaq lists,
and Yahoo Finance v8 chart + v10 quoteSummary endpoints for fast, reliable daily updates.
"""

import argparse
import concurrent.futures
import datetime as dt
import io
import json
import math
import re
import time
import urllib.parse
from pathlib import Path

import numpy as np
import pandas as pd
import requests
from requests.adapters import HTTPAdapter
import urllib3.util.connection

# Force IPv4 to prevent container/runner IPv6 timeout issues
urllib3.util.connection.HAS_IPV6 = False

ROOT_DIR = Path(__file__).resolve().parent.parent
CONFIG_DIR = Path(__file__).resolve().parent / "config"
CACHE_DIR = Path(__file__).resolve().parent / ".cache"
OUT_DIR = ROOT_DIR / "public" / "data"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    )
}

TW_CODE_RE = re.compile(r"^(?:[1-8]\d{3}|9[02-9]\d{2})$")


def create_session() -> requests.Session:
    sess = requests.Session()
    sess.headers.update(HEADERS)
    adapter = HTTPAdapter(pool_connections=24, pool_maxsize=24)
    sess.mount("https://", adapter)
    sess.mount("http://", adapter)
    return sess


def safe_float(val, default=None):
    if val is None or val == "" or val == "-" or val == "N/A":
        return default
    try:
        if isinstance(val, str):
            val = val.replace(",", "").replace("%", "").strip()
            if not val or val in {"-", "--", "N/A", "NaN", "nan"}:
                return default
        num = float(val)
        if math.isnan(num) or math.isinf(num):
            return default
        return num
    except (ValueError, TypeError):
        return default


def unwrap_raw(d, key):
    if not isinstance(d, dict):
        return None
    v = d.get(key)
    if isinstance(v, dict):
        return safe_float(v.get("raw")) if not isinstance(v.get("raw"), str) else v.get("raw")
    return v


def clamp(val, lo, hi):
    return max(lo, min(hi, val))


def sanitize_json(obj):
    if isinstance(obj, dict):
        return {str(k): sanitize_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [sanitize_json(v) for v in obj]
    if isinstance(obj, (np.bool_, bool)):
        return bool(obj)
    if isinstance(obj, (np.integer, int)):
        return int(obj)
    if isinstance(obj, (np.floating, float)):
        f = float(obj)
        if math.isnan(f) or math.isinf(f):
            return None
        return round(f, 4) if abs(f) < 100 else round(f, 2)
    if obj is pd.NA:
        return None
    return obj


def write_json(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    cleaned = sanitize_json(data)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(cleaned, f, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    size_kb = path.stat().st_size / 1024
    print(f"[write] {path.relative_to(ROOT_DIR)} ({size_kb:.1f} KB)", flush=True)


def fetch_json_safe(sess: requests.Session, url: str, timeout=25, retries=2, label="API"):
    for attempt in range(retries + 1):
        try:
            resp = sess.get(url, timeout=timeout)
            resp.raise_for_status()
            return resp.json()
        except Exception as exc:
            if attempt == retries:
                print(f"[warn] {label} failed ({url}): {exc}", flush=True)
                return []
            time.sleep(1.5 * (attempt + 1))
    return []


def load_cache(name: str, ttl_days: int = 7) -> dict:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    path = CACHE_DIR / name
    if not path.exists():
        return {}
    try:
        with open(path, "r", encoding="utf-8") as f:
            payload = json.load(f)
        cutoff = time.time() - ttl_days * 86400
        return {
            k: v for k, v in payload.items()
            if isinstance(v, dict) and v.get("_ts", 0) >= cutoff
        }
    except Exception:
        return {}


def save_cache(name: str, data: dict):
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    path = CACHE_DIR / name
    with open(path, "w", encoding="utf-8") as f:
        json.dump(sanitize_json(data), f, ensure_ascii=False, allow_nan=False)


def fetch_yahoo_charts(sess: requests.Session, yf_symbols: list, range_str="8mo", max_workers=12):
    """Fetch adjusted daily OHLCV DataFrames via Yahoo v8 chart API concurrently."""
    unique_syms = list(dict.fromkeys(yf_symbols))
    result = {}

    def _one(sym):
        encoded = urllib.parse.quote(sym)
        url = f"https://query1.finance.yahoo.com/v8/finance/chart/{encoded}?range={range_str}&interval=1d"
        for attempt in range(2):
            try:
                r = sess.get(url, timeout=10)
                if r.status_code == 404:
                    return sym, None
                r.raise_for_status()
                payload = r.json()
                res_list = payload.get("chart", {}).get("result") or []
                if not res_list:
                    return sym, None
                res = res_list[0]
                ts = res.get("timestamp") or []
                q = res.get("indicators", {}).get("quote", [{}])[0]
                adj_list = res.get("indicators", {}).get("adjclose", [{}])
                adj = adj_list[0].get("adjclose") if adj_list else None

                if not ts or not q.get("close"):
                    return sym, None

                df = pd.DataFrame({
                    "Open": q.get("open"),
                    "High": q.get("high"),
                    "Low": q.get("low"),
                    "Close": q.get("close"),
                    "Volume": q.get("volume"),
                }, index=pd.to_datetime(ts, unit="s", utc=True).tz_localize(None))

                if adj is not None and len(adj) == len(df):
                    df["AdjClose"] = adj
                df = df.dropna(subset=["Open", "High", "Low", "Close"]).copy()
                df["Volume"] = df["Volume"].fillna(0)
                df = df[df["Close"] > 0]

                if "AdjClose" in df.columns:
                    ratio = df["AdjClose"] / df["Close"]
                    ratio = ratio.replace([np.inf, -np.inf], np.nan).fillna(1.0)
                    for col in ["Open", "High", "Low", "Close"]:
                        df[col] = df[col] * ratio

                if len(df) >= 65:
                    return sym, df[["Open", "High", "Low", "Close", "Volume"]]
                return sym, None
            except Exception:
                if attempt == 1:
                    return sym, None
                time.sleep(0.4)
        return sym, None

    t0 = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
        for sym, df in ex.map(_one, unique_syms):
            if df is not None:
                result[sym] = df
    print(f"[yf-chart] fetched {len(result)}/{len(unique_syms)} symbols in {time.time() - t0:.1f}s", flush=True)
    return result


def init_yahoo_crumb(sess: requests.Session) -> str:
    try:
        sess.get("https://fc.yahoo.com", timeout=8)
    except Exception:
        pass
    try:
        r = sess.get("https://query1.finance.yahoo.com/v1/test/getcrumb", timeout=8)
        if r.ok and r.text and "<html" not in r.text.lower():
            return r.text.strip()
    except Exception as exc:
        print(f"[warn] crumb init error: {exc}", flush=True)
    return ""


def fetch_yahoo_summaries(sess: requests.Session, symbols: list, crumb: str, max_workers=10):
    """Fetch quoteSummary fundamental fields using crumb + session."""
    if not crumb or not symbols:
        return {}
    encoded_crumb = urllib.parse.quote(crumb)
    modules = "financialData,defaultKeyStatistics,summaryDetail,assetProfile"

    def _one(sym):
        encoded_sym = urllib.parse.quote(sym)
        url = (
            f"https://query1.finance.yahoo.com/v10/finance/quoteSummary/{encoded_sym}"
            f"?modules={modules}&crumb={encoded_crumb}"
        )
        for attempt in range(2):
            try:
                r = sess.get(url, timeout=10)
                if r.status_code in (404, 422):
                    return sym, {"_ts": time.time()}
                r.raise_for_status()
                res_list = r.json().get("quoteSummary", {}).get("result") or []
                if not res_list:
                    return sym, {"_ts": time.time()}
                res = res_list[0]
                fd = res.get("financialData") or {}
                ks = res.get("defaultKeyStatistics") or {}
                sd = res.get("summaryDetail") or {}
                ap = res.get("assetProfile") or {}

                rec = {
                    "revenueGrowth": unwrap_raw(fd, "revenueGrowth"),
                    "earningsGrowth": unwrap_raw(fd, "earningsGrowth"),
                    "earningsQuarterlyGrowth": unwrap_raw(ks, "earningsQuarterlyGrowth"),
                    "operatingMargins": unwrap_raw(fd, "operatingMargins"),
                    "returnOnEquity": unwrap_raw(fd, "returnOnEquity"),
                    "debtToEquity": unwrap_raw(fd, "debtToEquity"),
                    "trailingEps": unwrap_raw(ks, "trailingEps"),
                    "forwardEps": unwrap_raw(ks, "forwardEps"),
                    "forwardPE": unwrap_raw(ks, "forwardPE") or unwrap_raw(sd, "forwardPE"),
                    "trailingPE": unwrap_raw(sd, "trailingPE"),
                    "priceToBook": unwrap_raw(ks, "priceToBook"),
                    "dividendYield": unwrap_raw(sd, "dividendYield"),
                    "marketCap": unwrap_raw(sd, "marketCap"),
                    "sector": ap.get("sector"),
                    "industry": ap.get("industry"),
                    "_ts": time.time(),
                }
                return sym, rec
            except Exception:
                if attempt == 1:
                    return sym, {"_ts": time.time()}
                time.sleep(0.3)
        return sym, {"_ts": time.time()}

    out = {}
    t0 = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
        for sym, rec in ex.map(_one, symbols):
            out[sym] = rec
    print(f"[yf-summary] fetched {len(out)} symbols in {time.time() - t0:.1f}s", flush=True)
    return out


def fetch_yahoo_pe_history(sess: requests.Session, symbols: list, max_workers=12):
    """Fetch up to 5 years of annual & quarterly PE observations from Yahoo fundamentals-timeseries."""
    if not symbols:
        return {}
    now = int(time.time())
    p1 = now - 5 * 365 * 86400

    def _one(sym):
        encoded = urllib.parse.quote(sym)
        url = (
            f"https://query1.finance.yahoo.com/ws/fundamentals-timeseries/v1/finance/timeseries/{encoded}"
            f"?type=annualPeRatio,quarterlyPeRatio&period1={p1}&period2={now}"
        )
        for attempt in range(2):
            try:
                r = sess.get(url, timeout=10)
                if r.status_code in (404, 422):
                    return sym, {"vals": [], "_ts": time.time()}
                r.raise_for_status()
                vals = []
                for item in r.json().get("timeseries", {}).get("result", []):
                    k = (item.get("meta") or {}).get("type", [""])[0]
                    for x in item.get(k, []) or []:
                        raw_v = safe_float((x.get("reportedValue") or {}).get("raw"))
                        if raw_v is not None and 0 < raw_v < 250:
                            vals.append(round(float(raw_v), 2))
                return sym, {"vals": sorted(set(vals)), "_ts": time.time()}
            except Exception:
                if attempt == 1:
                    return sym, {"vals": [], "_ts": time.time()}
                time.sleep(0.3)
        return sym, {"vals": [], "_ts": time.time()}

    out = {}
    t0 = time.time()
    with concurrent.futures.ThreadPoolExecutor(max_workers=max_workers) as ex:
        for sym, rec in ex.map(_one, symbols):
            out[sym] = rec
    print(f"[yf-pe-hist] fetched {len(out)} symbols in {time.time() - t0:.1f}s", flush=True)
    return out



def compute_technical_metrics(df: pd.DataFrame, bench_ret20: float, bench_ret60: float):
    """Compute continuous OHLCV + MA breakout metrics + chart bars."""
    df = df.sort_index()
    # Deduplicate same calendar day if intraday bar overlaps
    df = df[~df.index.normalize().duplicated(keep="last")]
    if len(df) < 65:
        return None, None

    close = df["Close"].astype(float)
    open_p = df["Open"].astype(float)
    high = df["High"].astype(float)
    low = df["Low"].astype(float)
    vol = df["Volume"].astype(float).fillna(0)

    if close.iloc[-1] <= 0 or vol.tail(20).mean() <= 0:
        return None, None

    ma5 = close.rolling(5).mean()
    ma10 = close.rolling(10).mean()
    ma20 = close.rolling(20).mean()
    ma60 = close.rolling(60).mean()
    vol_ma20 = vol.rolling(20).mean()

    c_now = float(close.iloc[-1])
    c_prev = float(close.iloc[-2])
    o_now = float(open_p.iloc[-1])
    v_now = float(vol.iloc[-1])
    v_prev = float(vol.iloc[-2])

    ma5_now = float(ma5.iloc[-1])
    ma10_now = float(ma10.iloc[-1])
    ma20_now = float(ma20.iloc[-1])
    ma60_now = float(ma60.iloc[-1])
    vma20_now = float(vol_ma20.iloc[-1])

    if any(math.isnan(x) or x <= 0 for x in [ma5_now, ma10_now, ma20_now, ma60_now, vma20_now]):
        return None, None

    change_pct = ((c_now - c_prev) / c_prev) * 100.0
    ret_5d = ((c_now / float(close.iloc[-6])) - 1.0) * 100.0 if len(close) >= 6 else 0.0
    ret_20d = ((c_now / float(close.iloc[-21])) - 1.0) * 100.0 if len(close) >= 21 else 0.0
    ret_60d = ((c_now / float(close.iloc[-61])) - 1.0) * 100.0 if len(close) >= 61 else 0.0

    ma5_3d = float(ma5.iloc[-4])
    ma20_5d = float(ma20.iloc[-6])
    ma60_10d = float(ma60.iloc[-11]) if len(ma60) >= 11 and not math.isnan(ma60.iloc[-11]) else ma60_now

    ma5_slope = ((ma5_now - ma5_3d) / ma5_3d) * 100.0 if ma5_3d > 0 else 0.0
    ma20_slope = ((ma20_now - ma20_5d) / ma20_5d) * 100.0 if ma20_5d > 0 else 0.0
    ma60_slope = ((ma60_now - ma60_10d) / ma60_10d) * 100.0 if ma60_10d > 0 else 0.0

    spreads_5d = []
    for k in range(-5, 0):
        vals = [float(ma5.iloc[k]), float(ma10.iloc[k]), float(ma20.iloc[k])]
        if all(not math.isnan(v) and v > 0 for v in vals):
            spreads_5d.append(((max(vals) - min(vals)) / min(vals)) * 100.0)
    ma_spread_now = spreads_5d[-1] if spreads_5d else 99.0
    min_ma_spread_5d = min(spreads_5d) if spreads_5d else 99.0

    bias20 = ((c_now - ma20_now) / ma20_now) * 100.0
    vol_ratio = v_now / vma20_now
    max_vol_ratio_2d = max(v_now, v_prev) / vma20_now

    touched_support_5d = False
    had_vol_contraction_5d = False
    for k in range(-5, 0):
        low_k = float(low.iloc[k])
        ma10_k = float(ma10.iloc[k])
        ma20_k = float(ma20.iloc[k])
        v_k = float(vol.iloc[k])
        vma_k = float(vol_ma20.iloc[k])
        if ma10_k > 0 and (-2.0 <= ((low_k - ma10_k) / ma10_k) * 100.0 <= 3.2):
            touched_support_5d = True
        if ma20_k > 0 and (-2.2 <= ((low_k - ma20_k) / ma20_k) * 100.0 <= 3.2):
            touched_support_5d = True
        if vma_k > 0 and (v_k / vma_k) < 0.95:
            had_vol_contraction_5d = True

    bullish_turn_today = bool(
        (c_now >= o_now or change_pct >= 0.4)
        and c_now >= ma5_now * 0.995
        and c_now >= ma20_now * 0.995
    )

    if len(close) >= 24:
        box_slice_h = high.iloc[-23:-3]
        box_slice_l = low.iloc[-23:-3]
        box_high_prev20 = float(box_slice_h.max())
        box_low_prev20 = float(box_slice_l.min())
        box_start_date = df.index[-23].strftime("%Y-%m-%d")
        box_end_date = df.index[-4].strftime("%Y-%m-%d")
        box_range_prev20 = (
            ((box_high_prev20 - box_low_prev20) / box_low_prev20) * 100.0
            if box_low_prev20 > 0 else 99.0
        )
        max_close_3d = float(close.iloc[-3:].max())
        cleared_box_top = bool(
            c_now >= box_high_prev20 * 0.985 and max_close_3d >= box_high_prev20 * 0.995
        )
    else:
        box_high_prev20 = float(high.max())
        box_low_prev20 = float(low.min())
        box_start_date = df.index[0].strftime("%Y-%m-%d")
        box_end_date = df.index[-1].strftime("%Y-%m-%d")
        box_range_prev20 = (
            ((box_high_prev20 - box_low_prev20) / box_low_prev20) * 100.0
            if box_low_prev20 > 0 else 99.0
        )
        cleared_box_top = False

    box_span = box_high_prev20 - box_low_prev20
    box_position_pct = ((c_now - box_low_prev20) / box_span) * 100.0 if box_span > 0 else 50.0
    dist_to_box_high_pct = ((c_now - box_high_prev20) / box_high_prev20) * 100.0 if box_high_prev20 > 0 else 0.0
    dist_to_box_low_pct = ((c_now - box_low_prev20) / box_low_prev20) * 100.0 if box_low_prev20 > 0 else 0.0

    daily_ret = close.pct_change().dropna()
    volatility_20d = float(daily_ret.tail(20).std() * math.sqrt(252) * 100.0) if len(daily_ret) >= 15 else 35.0
    c60 = close.tail(60)
    max_drawdown_60d = float(((c60 / c60.cummax()) - 1.0).min() * 100.0) if len(c60) >= 10 else -15.0

    excess_20d = ret_20d - bench_ret20
    excess_60d = ret_60d - bench_ret60

    tail_df = df.tail(120)
    bars = []
    for ts, row in tail_df.iterrows():
        date_str = ts.strftime("%Y-%m-%d")
        bars.append([
            date_str,
            round(float(row["Open"]), 2),
            round(float(row["High"]), 2),
            round(float(row["Low"]), 2),
            round(float(row["Close"]), 2),
            int(round(float(row["Volume"]))),
        ])

    metrics = {
        "close": round(c_now, 2),
        "change_pct": round(change_pct, 2),
        "return_5d": round(ret_5d, 2),
        "return_20d": round(ret_20d, 2),
        "return_60d": round(ret_60d, 2),
        "excess_20d": round(excess_20d, 2),
        "excess_60d": round(excess_60d, 2),
        "ma5": round(ma5_now, 2),
        "ma10": round(ma10_now, 2),
        "ma20": round(ma20_now, 2),
        "ma60": round(ma60_now, 2),
        "ma5_slope": round(ma5_slope, 2),
        "ma20_slope": round(ma20_slope, 2),
        "ma60_slope": round(ma60_slope, 2),
        "ma_spread_now": round(ma_spread_now, 2),
        "min_ma_spread_5d": round(min_ma_spread_5d, 2),
        "bias20": round(bias20, 2),
        "vol_now": int(round(v_now)),
        "vol_ma20": int(round(vma20_now)),
        "vol_ratio": round(vol_ratio, 2),
        "max_vol_ratio_2d": round(max_vol_ratio_2d, 2),
        "touched_support_5d": touched_support_5d,
        "had_vol_contraction_5d": had_vol_contraction_5d,
        "bullish_turn_today": bullish_turn_today,
        "box_high_prev20": round(box_high_prev20, 2),
        "box_low_prev20": round(box_low_prev20, 2),
        "box_range_prev20": round(box_range_prev20, 2),
        "box_start_date": box_start_date,
        "box_end_date": box_end_date,
        "box_position_pct": round(box_position_pct, 1),
        "dist_to_box_high_pct": round(dist_to_box_high_pct, 2),
        "dist_to_box_low_pct": round(dist_to_box_low_pct, 2),
        "cleared_box_top": cleared_box_top,
        "volatility_20d": round(volatility_20d, 1),
        "max_drawdown_60d": round(max_drawdown_60d, 1),
        "above_ma20": bool(c_now > ma20_now),
        "above_ma60": bool(c_now > ma60_now),
        "ma_aligned": bool(c_now > ma20_now > ma60_now),
    }
    return metrics, bars


def score_tw_fundamental(f: dict, close_price: float):
    rev_yoy = f.get("rev_yoy")
    rev_mom = f.get("rev_mom")
    cum_rev_yoy = f.get("cum_rev_yoy")
    pe = f.get("pe")
    pb = f.get("pb")
    div_yield = f.get("div_yield")
    eps_ytd = f.get("eps")
    trailing_eps = f.get("trailing_eps")
    op_margin = f.get("op_margin")
    roe = f.get("roe")
    debt_ratio = f.get("debt_ratio")

    # Official TWSE/TPEx PE is TTM; derive consistent TTM EPS when PE > 0
    if pe is not None and pe > 0 and close_price > 0:
        eps = round(close_price / pe, 2)
    elif trailing_eps is not None:
        eps = round(trailing_eps, 2)
    else:
        eps = round(eps_ytd, 2) if eps_ytd is not None else None

    eps_to_price_pct = round((eps / close_price) * 100.0, 2) if (eps is not None and close_price > 0) else None

    if roe is None and pe is not None and pe > 0 and pb is not None and pb > 0:
        roe = round((pb / pe) * 100.0, 2)

    rev_pts = 10.0
    if rev_yoy is not None:
        if rev_yoy >= 30:
            rev_pts = 25.0
        elif rev_yoy >= 15:
            rev_pts = 20.0
        elif rev_yoy >= 5:
            rev_pts = 15.0
        elif rev_yoy >= 0:
            rev_pts = 11.0
        elif rev_yoy >= -10:
            rev_pts = 6.0
        else:
            rev_pts = 1.0
    mom_pts = 4.0
    if rev_mom is not None:
        if rev_mom >= 10:
            mom_pts = 8.0
        elif rev_mom >= 0:
            mom_pts = 6.0
        elif rev_mom >= -10:
            mom_pts = 3.0
        else:
            mom_pts = 1.0
    cum_bonus = 2.0 if (cum_rev_yoy is not None and cum_rev_yoy > 0) else 0.0
    score_rev = min(35.0, rev_pts + mom_pts + cum_bonus)

    eps_pts = 4.0
    if eps is not None:
        if eps >= 3.0:
            eps_pts = 14.0
        elif eps > 0:
            eps_pts = 11.0
        else:
            eps_pts = 0.0
    roe_pts = 5.0
    if roe is not None:
        if roe >= 18:
            roe_pts = 12.0
        elif roe >= 12:
            roe_pts = 9.0
        elif roe >= 6:
            roe_pts = 6.0
        elif roe > 0:
            roe_pts = 3.0
        else:
            roe_pts = 0.0
    op_pts = 4.0 if (eps is not None and eps > 0) else 2.0
    if op_margin is not None:
        if op_margin >= 15:
            op_pts = 9.0
        elif op_margin >= 8:
            op_pts = 6.0
        elif op_margin > 0:
            op_pts = 4.0
        else:
            op_pts = 0.0
    score_prof = min(35.0, eps_pts + roe_pts + op_pts)

    pe_pts = 5.0
    if pe is not None:
        if 5 <= pe <= 22:
            pe_pts = 14.0
        elif 22 < pe <= 35:
            pe_pts = 10.0
        elif 35 < pe <= 55:
            pe_pts = 6.0
        elif pe > 55:
            pe_pts = 3.0
        else:
            pe_pts = 1.0
    yld_pts = 3.0
    if div_yield is not None:
        if div_yield >= 4.0:
            yld_pts = 8.0
        elif div_yield >= 2.0:
            yld_pts = 6.0
        elif div_yield > 0:
            yld_pts = 4.0
        else:
            yld_pts = 1.0
    debt_pts = 5.0
    if debt_ratio is not None:
        if debt_ratio < 45:
            debt_pts = 8.0
        elif debt_ratio < 65:
            debt_pts = 6.0
        elif debt_ratio < 80:
            debt_pts = 3.0
        else:
            debt_pts = 1.0
    score_val = min(30.0, pe_pts + yld_pts + debt_pts)

    fund_score = int(round(clamp(score_rev + score_prof + score_val, 0, 100)))
    tw_g = rev_yoy if (rev_yoy is not None and rev_yoy > 0) else cum_rev_yoy
    tw_peg = round(pe / tw_g, 2) if (pe is not None and pe > 0 and tw_g is not None and tw_g > 0) else None
    return {
        "rev_yoy": round(rev_yoy, 2) if rev_yoy is not None else None,
        "rev_mom": round(rev_mom, 2) if rev_mom is not None else None,
        "cum_rev_yoy": round(cum_rev_yoy, 2) if cum_rev_yoy is not None else None,
        "eps": round(eps, 2) if eps is not None else None,
        "eps_to_price_pct": eps_to_price_pct,
        "roe": round(roe, 2) if roe is not None else None,
        "op_margin": round(op_margin, 2) if op_margin is not None else None,
        "pe": round(pe, 2) if pe is not None else None,
        "trailing_pe": round(pe, 2) if (pe is not None and pe > 0) else None,
        "pb": round(pb, 2) if pb is not None else None,
        "peg": tw_peg,
        "div_yield": round(div_yield, 2) if div_yield is not None else None,
        "debt_ratio": round(debt_ratio, 2) if debt_ratio is not None else None,
        "fund_score": fund_score,
    }


def score_us_fundamental(info: dict, close_price: float = 0.0):
    rev_g = safe_float(info.get("revenueGrowth"))
    rev_yoy = rev_g * 100.0 if rev_g is not None else None

    eps_g = safe_float(info.get("earningsGrowth"))
    if eps_g is None:
        eps_g = safe_float(info.get("earningsQuarterlyGrowth"))
    eps_yoy = eps_g * 100.0 if eps_g is not None else None

    eps = safe_float(info.get("trailingEps"))
    if eps is None:
        eps = safe_float(info.get("forwardEps"))

    eps_to_price_pct = round((eps / close_price) * 100.0, 2) if (eps is not None and close_price > 0) else None

    op_m = safe_float(info.get("operatingMargins"))
    op_margin = op_m * 100.0 if op_m is not None else None

    roe_raw = safe_float(info.get("returnOnEquity"))
    roe = roe_raw * 100.0 if roe_raw is not None else None

    dte = safe_float(info.get("debtToEquity"))
    f_pe = safe_float(info.get("forwardPE"))
    t_pe = safe_float(info.get("trailingPE"))
    pe = f_pe if (f_pe is not None and f_pe > 0) else t_pe
    pb = safe_float(info.get("priceToBook"))
    div_y = safe_float(info.get("dividendYield"))
    div_yield = (div_y * 100.0 if div_y is not None and div_y < 0.25 else div_y) if div_y is not None else None
    mkt_cap = safe_float(info.get("marketCap"))

    rev_pts = 8.0
    if rev_yoy is not None:
        if rev_yoy >= 25:
            rev_pts = 20.0
        elif rev_yoy >= 12:
            rev_pts = 16.0
        elif rev_yoy >= 5:
            rev_pts = 12.0
        elif rev_yoy >= 0:
            rev_pts = 8.0
        elif rev_yoy >= -8:
            rev_pts = 4.0
        else:
            rev_pts = 1.0
    eg_pts = 6.0
    if eps_yoy is not None:
        if eps_yoy >= 25:
            eg_pts = 15.0
        elif eps_yoy >= 10:
            eg_pts = 12.0
        elif eps_yoy >= 0:
            eg_pts = 8.0
        elif eps_yoy >= -10:
            eg_pts = 4.0
        else:
            eg_pts = 1.0
    score_growth = min(35.0, rev_pts + eg_pts)

    eps_pts = 5.0
    if eps is not None:
        eps_pts = 11.0 if eps > 0 else 0.0
    op_pts = 5.0
    if op_margin is not None:
        if op_margin >= 20:
            op_pts = 12.0
        elif op_margin >= 12:
            op_pts = 9.0
        elif op_margin >= 5:
            op_pts = 6.0
        elif op_margin > 0:
            op_pts = 3.0
        else:
            op_pts = 0.0
    roe_pts = 5.0
    if roe is not None:
        if roe >= 20:
            roe_pts = 12.0
        elif roe >= 12:
            roe_pts = 9.0
        elif roe >= 6:
            roe_pts = 6.0
        elif roe > 0:
            roe_pts = 3.0
        else:
            roe_pts = 0.0
    score_prof = min(35.0, eps_pts + op_pts + roe_pts)

    pe_pts = 7.0
    if pe is not None:
        if 8 <= pe <= 28:
            pe_pts = 15.0
        elif 28 < pe <= 45:
            pe_pts = 11.0
        elif 45 < pe <= 75:
            pe_pts = 6.0
        elif pe > 75:
            pe_pts = 3.0
        else:
            pe_pts = 1.0
    debt_pts = 8.0
    if dte is not None:
        if dte < 60:
            debt_pts = 15.0
        elif dte < 120:
            debt_pts = 11.0
        elif dte < 200:
            debt_pts = 7.0
        elif dte < 350:
            debt_pts = 4.0
        else:
            debt_pts = 1.0
    score_val = min(30.0, pe_pts + debt_pts)

    fund_score = int(round(clamp(score_growth + score_prof + score_val, 0, 100)))
    us_g = eps_yoy if (eps_yoy is not None and eps_yoy > 0) else rev_yoy
    ref_pe = pe if (pe is not None and pe > 0) else t_pe
    us_peg = round(ref_pe / us_g, 2) if (ref_pe is not None and ref_pe > 0 and us_g is not None and us_g > 0) else None
    return {
        "rev_yoy": round(rev_yoy, 2) if rev_yoy is not None else None,
        "eps_yoy": round(eps_yoy, 2) if eps_yoy is not None else None,
        "eps": round(eps, 2) if eps is not None else None,
        "eps_to_price_pct": eps_to_price_pct,
        "roe": round(roe, 2) if roe is not None else None,
        "op_margin": round(op_margin, 2) if op_margin is not None else None,
        "pe": round(pe, 2) if pe is not None else None,
        "trailing_pe": round(t_pe, 2) if (t_pe is not None and t_pe > 0) else None,
        "pb": round(pb, 2) if (pb is not None and pb > 0) else None,
        "peg": us_peg,
        "debt_to_equity": round(dte, 1) if dte is not None else None,
        "div_yield": round(div_yield, 2) if div_yield is not None else None,
        "market_cap_b": round(mkt_cap / 1e9, 2) if mkt_cap is not None else None,
        "fund_score": fund_score,
    }


def assign_rs_ratings(stocks: list):
    if not stocks:
        return
    scored = []
    for i, s in enumerate(stocks):
        raw_rs = 0.55 * (s.get("excess_20d") or 0.0) + 0.45 * (s.get("excess_60d") or 0.0)
        scored.append((i, raw_rs))
    scored.sort(key=lambda x: x[1])
    n = len(scored)
    for rank_idx, (stock_idx, _) in enumerate(scored):
        pct = int(round(1 + (rank_idx / max(1, n - 1)) * 98))
        stocks[stock_idx]["rs_rating"] = pct


def assign_pe_positions(stocks: list, pe_hist_map: dict, sym_key_fn):
    """Assign 5-year historical PE band position (0-100%) with sector/market peer fallback."""
    sector_pes = {}
    all_pes = []
    for s in stocks:
        ref_pe = s.get("trailing_pe") or s.get("pe")
        if ref_pe is not None and 0 < ref_pe < 250:
            all_pes.append(float(ref_pe))
            sec = s.get("sector") or ""
            if sec:
                sector_pes.setdefault(sec, []).append(float(ref_pe))

    for s in stocks:
        cur_pe = s.get("trailing_pe") or s.get("pe")
        if cur_pe is None or cur_pe <= 0:
            s["pe_percentile"] = None
            s["pe_hist_min"] = None
            s["pe_hist_median"] = None
            s["pe_hist_max"] = None
            s["pe_level"] = "虧損/無"
            s["pe_basis"] = None
            continue

        key = sym_key_fn(s)
        raw_vals = (pe_hist_map.get(key) or {}).get("vals", [])
        hist = sorted(v for v in raw_vals if 0 < v < 250)

        if len(hist) >= 3 and hist[-1] > hist[0]:
            pe_min = round(hist[0], 1)
            pe_med = round(float(np.median(hist)), 1)
            pe_max = round(hist[-1], 1)
            pct = int(round(clamp(((cur_pe - pe_min) / (pe_max - pe_min)) * 100.0, 0.0, 100.0)))
            basis = "5Y歷史"
        else:
            sec_list = sector_pes.get(s.get("sector") or "", [])
            peers = sec_list if len(sec_list) >= 5 else all_pes
            if len(peers) >= 3:
                pe_min = round(float(np.percentile(peers, 10)), 1)
                pe_med = round(float(np.median(peers)), 1)
                pe_max = round(float(np.percentile(peers, 90)), 1)
                rank_cnt = sum(1 for v in peers if v <= cur_pe)
                pct = int(round(clamp((rank_cnt / len(peers)) * 100.0, 0.0, 100.0)))
                basis = "同業比較"
            else:
                s["pe_percentile"] = None
                s["pe_hist_min"] = None
                s["pe_hist_median"] = None
                s["pe_hist_max"] = None
                s["pe_level"] = "虧損/無"
                s["pe_basis"] = None
                continue

        if pct <= 25:
            level = "低估區"
        elif pct <= 50:
            level = "合理偏低"
        elif pct <= 75:
            level = "合理偏高"
        else:
            level = "高估區"

        s["pe_percentile"] = pct
        s["pe_hist_min"] = pe_min
        s["pe_hist_median"] = pe_med
        s["pe_hist_max"] = pe_max
        s["pe_level"] = level
        s["pe_basis"] = basis



def compute_group_leaderboard(stocks: list, field_name: str, is_list: bool = True):
    groups = {}
    for s in stocks:
        keys = s.get(field_name) if is_list else [s.get(field_name)]
        for k in keys or []:
            if not k:
                continue
            groups.setdefault(k, []).append(s)

    leaderboard = []
    for name, members in groups.items():
        if len(members) < 2:
            continue
        cnt = len(members)
        pct_above_ma20 = round(sum(1 for m in members if m.get("above_ma20")) / cnt * 100.0, 1)
        avg_ret_5d = round(sum(m.get("return_5d", 0.0) for m in members) / cnt, 2)
        avg_ret_20d = round(sum(m.get("return_20d", 0.0) for m in members) / cnt, 2)
        avg_excess_20d = round(sum(m.get("excess_20d", 0.0) for m in members) / cnt, 2)
        avg_vol_ratio = round(sum(m.get("vol_ratio", 1.0) for m in members) / cnt, 2)

        breadth_score = pct_above_ma20
        mom_score = clamp(50.0 + avg_ret_5d * 4.0 + avg_excess_20d * 2.5, 0.0, 100.0)
        vol_score = clamp(35.0 + (avg_vol_ratio - 0.8) * 65.0, 0.0, 100.0)
        group_score = int(round(clamp(0.40 * breadth_score + 0.35 * mom_score + 0.25 * vol_score, 0, 100)))
        is_uptrend = bool(group_score >= 58 and pct_above_ma20 >= 50.0)

        sorted_leaders = sorted(
            members,
            key=lambda x: (x.get("rs_rating", 0), x.get("return_20d", 0)),
            reverse=True,
        )[:3]
        leaders = [
            {
                "code": m["code"],
                "name": m["name"],
                "change_pct": m["change_pct"],
                "rs_rating": m.get("rs_rating", 50),
            }
            for m in sorted_leaders
        ]
        leaderboard.append({
            "name": name,
            "stock_count": cnt,
            "pct_above_ma20": pct_above_ma20,
            "avg_return_5d": avg_ret_5d,
            "avg_return_20d": avg_ret_20d,
            "avg_excess_20d": avg_excess_20d,
            "avg_vol_ratio": avg_vol_ratio,
            "group_score": group_score,
            "is_uptrend": is_uptrend,
            "leaders": leaders,
        })

    leaderboard.sort(key=lambda x: (x["group_score"], x["pct_above_ma20"], x["avg_return_5d"]), reverse=True)
    return leaderboard


def build_tw_dataset(sess: requests.Session, universe_cfg: dict, themes_cfg: dict, crumb: str):
    print("\n================ [TW MARKET PIPELINE] ================", flush=True)
    twse_day = fetch_json_safe(sess, "https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL", timeout=25, label="TWSE_DAY")
    tpex_day = fetch_json_safe(sess, "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes", timeout=25, label="TPEX_DAY")

    twse_rev = fetch_json_safe(sess, "https://openapi.twse.com.tw/v1/opendata/t187ap05_L", timeout=25, label="TWSE_REV")
    tpex_rev = fetch_json_safe(sess, "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O", timeout=25, label="TPEX_REV")

    twse_pe = fetch_json_safe(sess, "https://openapi.twse.com.tw/v1/exchangeReport/BWIBBU_ALL", timeout=25, label="TWSE_PE")
    tpex_pe = fetch_json_safe(sess, "https://www.tpex.org.tw/openapi/v1/tpex_mainboard_peratio_analysis", timeout=25, retries=1, label="TPEX_PE")

    twse_inc = fetch_json_safe(sess, "https://openapi.twse.com.tw/v1/opendata/t187ap06_L_ci", timeout=25, label="TWSE_INC")
    twse_bal = fetch_json_safe(sess, "https://openapi.twse.com.tw/v1/opendata/t187ap07_L_ci", timeout=25, label="TWSE_BAL")

    fund_map = {}
    sector_map = {}

    def ensure_f(code):
        return fund_map.setdefault(code, {})

    for row in twse_rev + tpex_rev:
        code = str(row.get("公司代號", "")).strip()
        if not TW_CODE_RE.match(code):
            continue
        f = ensure_f(code)
        f["rev_yoy"] = safe_float(row.get("營業收入-去年同月增減(%)"))
        f["rev_mom"] = safe_float(row.get("營業收入-上月比較增減(%)"))
        f["cum_rev_yoy"] = safe_float(row.get("累計營業收入-前期比較增減(%)"))
        ind = str(row.get("產業別", "")).strip()
        if ind:
            sector_map[code] = ind

    for row in twse_pe:
        code = str(row.get("Code", "")).strip()
        if not TW_CODE_RE.match(code):
            continue
        f = ensure_f(code)
        f["pe"] = safe_float(row.get("PEratio"))
        f["pb"] = safe_float(row.get("PBratio"))
        f["div_yield"] = safe_float(row.get("DividendYield"))

    for row in tpex_pe:
        code = str(row.get("SecuritiesCompanyCode", "")).strip()
        if not TW_CODE_RE.match(code):
            continue
        f = ensure_f(code)
        f["pe"] = safe_float(row.get("PriceEarningRatio"))
        f["pb"] = safe_float(row.get("PriceBookRatio"))
        f["div_yield"] = safe_float(row.get("YieldRatio"))

    for row in twse_inc:
        code = str(row.get("公司代號", "")).strip()
        if not TW_CODE_RE.match(code):
            continue
        f = ensure_f(code)
        f["eps"] = safe_float(row.get("基本每股盈餘（元）"))
        rev = safe_float(row.get("營業收入"))
        op_inc = safe_float(row.get("營業利益（損失）"))
        net_inc = safe_float(row.get("淨利（淨損）歸屬於母公司業主")) or safe_float(row.get("本期淨利（淨損）"))
        if rev and rev > 0 and op_inc is not None:
            f["op_margin"] = (op_inc / rev) * 100.0
        f["_net_inc"] = net_inc
        f["_quarter"] = safe_float(row.get("季別"))

    for row in twse_bal:
        code = str(row.get("公司代號", "")).strip()
        if not TW_CODE_RE.match(code):
            continue
        f = ensure_f(code)
        assets = safe_float(row.get("資產總計"))
        liab = safe_float(row.get("負債總計"))
        eq = safe_float(row.get("歸屬於母公司業主之權益合計")) or safe_float(row.get("權益總計"))
        if assets and assets > 0 and liab is not None:
            f["debt_ratio"] = (liab / assets) * 100.0
        net_inc = f.get("_net_inc")
        q = f.get("_quarter") or 4
        if eq and eq > 0 and net_inc is not None:
            annualized_ni = net_inc * (4.0 / q) if q in (1, 2, 3) else net_inc
            f["roe"] = (annualized_ni / eq) * 100.0

    twse_valid = {}
    for row in twse_day:
        code = str(row.get("Code", "")).strip()
        if not TW_CODE_RE.match(code):
            continue
        tv = safe_float(row.get("TradeValue"), 0.0) or 0.0
        twse_valid[code] = {
            "code": code,
            "name": str(row.get("Name", code)).strip(),
            "exchange": "TWSE",
            "yf_symbol": f"{code}.TW",
            "trade_val": tv,
        }

    tpex_valid = {}
    for row in tpex_day:
        code = str(row.get("SecuritiesCompanyCode", "")).strip()
        if not TW_CODE_RE.match(code):
            continue
        tv = safe_float(row.get("TransactionAmount"), 0.0) or 0.0
        tpex_valid[code] = {
            "code": code,
            "name": str(row.get("CompanyName", code)).strip(),
            "exchange": "TPEx",
            "yf_symbol": f"{code}.TWO",
            "trade_val": tv,
        }

    selected = {}
    for code in universe_cfg.get("tw_core_twse", []):
        if code in twse_valid:
            selected[code] = twse_valid[code]
    for item in sorted(twse_valid.values(), key=lambda x: x["trade_val"], reverse=True):
        if len([v for v in selected.values() if v["exchange"] == "TWSE"]) >= 160:
            break
        selected.setdefault(item["code"], item)

    for code in universe_cfg.get("tw_core_tpex", []):
        if code in tpex_valid and code not in selected:
            selected[code] = tpex_valid[code]
    for item in sorted(tpex_valid.values(), key=lambda x: x["trade_val"], reverse=True):
        if len([v for v in selected.values() if v["exchange"] == "TPEx"]) >= 200:
            break
        selected.setdefault(item["code"], item)

    if len(selected) < 50:
        for code in universe_cfg.get("tw_core_twse", []):
            selected[code] = {"code": code, "name": code, "exchange": "TWSE", "yf_symbol": f"{code}.TW"}
        for code in universe_cfg.get("tw_core_tpex", []):
            selected.setdefault(code, {"code": code, "name": code, "exchange": "TPEx", "yf_symbol": f"{code}.TWO"})

    universe = list(selected.values())
    print(f"[tw] universe size: {len(universe)} (TWSE={sum(1 for u in universe if u['exchange']=='TWSE')}, TPEx={sum(1 for u in universe if u['exchange']=='TPEx')})", flush=True)

    yf_syms = [u["yf_symbol"] for u in universe] + ["^TWII"]
    ohlcv_map = fetch_yahoo_charts(sess, yf_syms, range_str="8mo", max_workers=12)

    bench_df = ohlcv_map.get("^TWII")
    bench_info = {"symbol": "^TWII", "name": "台灣加權指數", "close": 0, "change_pct": 0, "return_20d": 0, "return_60d": 0}
    if bench_df is not None and len(bench_df) >= 61:
        bc = bench_df["Close"].astype(float)
        bench_info = {
            "symbol": "^TWII",
            "name": "台灣加權指數",
            "close": round(float(bc.iloc[-1]), 2),
            "change_pct": round(((float(bc.iloc[-1]) - float(bc.iloc[-2])) / float(bc.iloc[-2])) * 100.0, 2),
            "return_20d": round(((float(bc.iloc[-1]) / float(bc.iloc[-21])) - 1.0) * 100.0, 2),
            "return_60d": round(((float(bc.iloc[-1]) / float(bc.iloc[-61])) - 1.0) * 100.0, 2),
        }

    # Supplement missing PE/EPS/ROE via Yahoo quoteSummary (cached 7 days)
    tw_cache = load_cache("tw_fundamentals.json", ttl_days=7)
    need_info = [
        u for u in universe
        if u["yf_symbol"] in ohlcv_map and (
            u["code"] not in fund_map
            or fund_map[u["code"]].get("pe") is None
            or fund_map[u["code"]].get("roe") is None
        )
        and u["yf_symbol"] not in tw_cache
    ]
    if need_info and crumb:
        print(f"[tw] fetching Yahoo quoteSummary fallback for {len(need_info)} stocks...", flush=True)
        fetched = fetch_yahoo_summaries(sess, [u["yf_symbol"] for u in need_info], crumb, max_workers=10)
        tw_cache.update(fetched)
        save_cache("tw_fundamentals.json", tw_cache)

    tw_themes_dict = themes_cfg.get("tw_themes", {})
    ind_to_theme = themes_cfg.get("tw_industry_to_theme", {})

    stocks = []
    charts = {}
    for u in universe:
        df = ohlcv_map.get(u["yf_symbol"])
        if df is None:
            continue
        tech, bars = compute_technical_metrics(df, bench_info["return_20d"], bench_info["return_60d"])
        if tech is None:
            continue

        code = u["code"]
        raw_f = dict(fund_map.get(code, {}))
        cached_f = tw_cache.get(u["yf_symbol"], {})
        if raw_f.get("pe") is None:
            raw_f["pe"] = safe_float(cached_f.get("trailingPE")) or safe_float(cached_f.get("forwardPE"))
        if raw_f.get("pb") is None:
            raw_f["pb"] = safe_float(cached_f.get("priceToBook"))
        if raw_f.get("eps") is None:
            raw_f["eps"] = safe_float(cached_f.get("trailingEps"))
        raw_f["trailing_eps"] = safe_float(cached_f.get("trailingEps"))
        if raw_f.get("roe") is None and safe_float(cached_f.get("returnOnEquity")) is not None:
            raw_f["roe"] = safe_float(cached_f.get("returnOnEquity")) * 100.0
        if raw_f.get("op_margin") is None and safe_float(cached_f.get("operatingMargins")) is not None:
            raw_f["op_margin"] = safe_float(cached_f.get("operatingMargins")) * 100.0
        if raw_f.get("div_yield") is None and safe_float(cached_f.get("dividendYield")) is not None:
            dy = safe_float(cached_f.get("dividendYield"))
            raw_f["div_yield"] = dy * 100.0 if dy < 0.25 else dy

        fund_metrics = score_tw_fundamental(raw_f, tech["close"])
        sector = sector_map.get(code, "其他電子業" if u["exchange"] == "TPEx" else "其他業")

        matched_themes = [t_name for t_name, codes in tw_themes_dict.items() if code in codes]
        if not matched_themes:
            matched_themes = list(ind_to_theme.get(sector, []))
        if not matched_themes:
            matched_themes = ["台股核心指標"]

        stocks.append({
            "code": code,
            "name": u["name"],
            "market": "TW",
            "exchange": u["exchange"],
            "sector": sector,
            "themes": matched_themes[:3],
            **tech,
            **fund_metrics,
        })
        charts[code] = bars

    tw_pe_hist = load_cache("tw_pe_history.json", ttl_days=7)
    tw_pe_syms = [f"{s['code']}.{'TWO' if s['exchange'] == 'TPEx' else 'TW'}" for s in stocks]
    need_pe_hist = [sym for sym in tw_pe_syms if sym not in tw_pe_hist]
    if need_pe_hist:
        print(f"[tw] fetching 5Y PE history for {len(need_pe_hist)} stocks (7-day cache)...", flush=True)
        tw_pe_hist.update(fetch_yahoo_pe_history(sess, need_pe_hist, max_workers=12))
        save_cache("tw_pe_history.json", tw_pe_hist)

    assign_rs_ratings(stocks)
    assign_pe_positions(stocks, tw_pe_hist, lambda s: f"{s['code']}.{'TWO' if s['exchange'] == 'TPEx' else 'TW'}")
    themes_board = compute_group_leaderboard(stocks, "themes", is_list=True)
    sectors_board = compute_group_leaderboard(stocks, "sector", is_list=False)

    theme_score_map = {t["name"]: t for t in themes_board}
    sector_score_map = {s["name"]: s for s in sectors_board}

    for s in stocks:
        t_scores = [theme_score_map[t]["group_score"] for t in s["themes"] if t in theme_score_map]
        t_up = any(theme_score_map[t]["is_uptrend"] for t in s["themes"] if t in theme_score_map)
        sec_info = sector_score_map.get(s["sector"])
        sec_score = sec_info["group_score"] if sec_info else 50
        sec_up = sec_info["is_uptrend"] if sec_info else False
        s["best_theme_score"] = max(t_scores) if t_scores else sec_score
        s["has_uptrend_group"] = bool(t_up or sec_up)

    latest_bar_date = max((bars[-1][0] for bars in charts.values() if bars), default=dt.date.today().isoformat())
    summary = {
        "market": "TW",
        "updated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latest_trade_date": latest_bar_date,
        "universe_desc": "台灣 50 ＋ 中型 100 ＋ 富櫃 200 核心股池",
        "total_stocks": len(stocks),
        "benchmark": bench_info,
        "themes": themes_board,
        "sectors": sectors_board,
        "stocks": stocks,
    }
    write_json(OUT_DIR / "tw_stocks.json", summary)
    write_json(OUT_DIR / "tw_charts.json", charts)
    print(f"[tw] complete: {len(stocks)} valid stocks, {len(themes_board)} themes, {len(sectors_board)} sectors.", flush=True)
    return len(stocks)


def fetch_us_universe(sess: requests.Session, universe_cfg: dict):
    constituents = {}

    try:
        sp_html = sess.get("https://en.wikipedia.org/wiki/List_of_S%26P_500_companies", timeout=18).text
        tables = pd.read_html(io.StringIO(sp_html))
        sp_df = tables[0]
        for _, row in sp_df.iterrows():
            sym = str(row["Symbol"]).strip().replace(".", "-")
            if not sym or sym == "nan":
                continue
            constituents[sym] = {
                "code": sym,
                "name": str(row.get("Security", sym)).strip(),
                "exchange": "S&P 500",
                "sector": str(row.get("GICS Sector", "Information Technology")).strip(),
                "sub_industry": str(row.get("GICS Sub-Industry", "")).strip(),
            }
        print(f"[us] fetched S&P 500 from Wikipedia: {len(constituents)} symbols", flush=True)
    except Exception as exc:
        print(f"[warn] Wikipedia S&P 500 fetch failed: {exc}", flush=True)

    try:
        r = sess.get("https://api.nasdaq.com/api/quote/list-type/nasdaq100", timeout=18)
        r.raise_for_status()
        rows = r.json().get("data", {}).get("data", {}).get("rows", [])
        added = 0
        for row in rows:
            sym = str(row.get("symbol", "")).strip().replace(".", "-")
            if not sym:
                continue
            if sym not in constituents:
                constituents[sym] = {
                    "code": sym,
                    "name": str(row.get("companyName", sym)).replace("Common Stock", "").strip(),
                    "exchange": "Nasdaq 100",
                    "sector": "Information Technology",
                    "sub_industry": "",
                }
                added += 1
            else:
                constituents[sym]["exchange"] = "S&P 500 / NDX"
        print(f"[us] merged Nasdaq-100 API: +{added} unique symbols (total={len(constituents)})", flush=True)
    except Exception as exc:
        print(f"[warn] Nasdaq-100 API fetch failed: {exc}", flush=True)

    if len(constituents) < 60:
        print("[warn] using us_fallback universe seed", flush=True)
        for item in universe_cfg.get("us_fallback", []):
            sym = item["symbol"]
            constituents.setdefault(sym, {
                "code": sym,
                "name": item["name"],
                "exchange": "US Core",
                "sector": item["sector"],
                "sub_industry": item.get("sub", ""),
            })

    return list(constituents.values())


def build_us_dataset(sess: requests.Session, universe_cfg: dict, themes_cfg: dict, crumb: str):
    print("\n================ [US MARKET PIPELINE] ================", flush=True)
    universe = fetch_us_universe(sess, universe_cfg)
    yf_syms = [u["code"] for u in universe] + ["^GSPC"]
    ohlcv_map = fetch_yahoo_charts(sess, yf_syms, range_str="8mo", max_workers=12)

    bench_df = ohlcv_map.get("^GSPC")
    bench_info = {"symbol": "^GSPC", "name": "S&P 500 Index", "close": 0, "change_pct": 0, "return_20d": 0, "return_60d": 0}
    if bench_df is not None and len(bench_df) >= 61:
        bc = bench_df["Close"].astype(float)
        bench_info = {
            "symbol": "^GSPC",
            "name": "S&P 500 Index",
            "close": round(float(bc.iloc[-1]), 2),
            "change_pct": round(((float(bc.iloc[-1]) - float(bc.iloc[-2])) / float(bc.iloc[-2])) * 100.0, 2),
            "return_20d": round(((float(bc.iloc[-1]) / float(bc.iloc[-21])) - 1.0) * 100.0, 2),
            "return_60d": round(((float(bc.iloc[-1]) / float(bc.iloc[-61])) - 1.0) * 100.0, 2),
        }

    us_cache = load_cache("us_fundamentals.json", ttl_days=7)
    need_fetch = [u["code"] for u in universe if u["code"] in ohlcv_map and u["code"] not in us_cache]
    if need_fetch and crumb:
        print(f"[us] fetching Yahoo quoteSummary fundamentals for {len(need_fetch)} stocks...", flush=True)
        fetched = fetch_yahoo_summaries(sess, need_fetch, crumb, max_workers=10)
        us_cache.update(fetched)
        save_cache("us_fundamentals.json", us_cache)

    us_themes_dict = themes_cfg.get("us_themes", {})
    sec_to_theme = themes_cfg.get("us_sector_to_theme", {})
    sub_to_theme = themes_cfg.get("us_sub_to_theme", {})

    stocks = []
    charts = {}
    for u in universe:
        code = u["code"]
        df = ohlcv_map.get(code)
        if df is None:
            continue
        tech, bars = compute_technical_metrics(df, bench_info["return_20d"], bench_info["return_60d"])
        if tech is None:
            continue

        info = us_cache.get(code, {})
        fund_metrics = score_us_fundamental(info, tech["close"])

        sector = u.get("sector") or info.get("sector") or "Information Technology"
        if sector == "Information Technology" and info.get("sector") and u.get("exchange") == "Nasdaq 100":
            sector = info.get("sector")
        sub_ind = u.get("sub_industry") or info.get("industry") or ""

        matched_themes = [t_name for t_name, syms in us_themes_dict.items() if code in syms]
        if not matched_themes and sub_ind in sub_to_theme:
            matched_themes = list(sub_to_theme[sub_ind])
        if not matched_themes:
            matched_themes = list(sec_to_theme.get(sector, ["US Core Leaders"]))

        display_name = u["name"]
        if len(display_name) > 28:
            display_name = display_name[:28].rstrip()

        stocks.append({
            "code": code,
            "name": display_name,
            "market": "US",
            "exchange": u["exchange"],
            "sector": sector,
            "themes": matched_themes[:3],
            **tech,
            **fund_metrics,
        })
        charts[code] = bars

    us_pe_hist = load_cache("us_pe_history.json", ttl_days=7)
    us_pe_syms = [s["code"] for s in stocks]
    need_pe_hist = [sym for sym in us_pe_syms if sym not in us_pe_hist]
    if need_pe_hist:
        print(f"[us] fetching 5Y PE history for {len(need_pe_hist)} stocks (7-day cache)...", flush=True)
        us_pe_hist.update(fetch_yahoo_pe_history(sess, need_pe_hist, max_workers=12))
        save_cache("us_pe_history.json", us_pe_hist)

    assign_rs_ratings(stocks)
    assign_pe_positions(stocks, us_pe_hist, lambda s: s["code"])
    themes_board = compute_group_leaderboard(stocks, "themes", is_list=True)
    sectors_board = compute_group_leaderboard(stocks, "sector", is_list=False)

    theme_score_map = {t["name"]: t for t in themes_board}
    sector_score_map = {s["name"]: s for s in sectors_board}

    for s in stocks:
        t_scores = [theme_score_map[t]["group_score"] for t in s["themes"] if t in theme_score_map]
        t_up = any(theme_score_map[t]["is_uptrend"] for t in s["themes"] if t in theme_score_map)
        sec_info = sector_score_map.get(s["sector"])
        sec_score = sec_info["group_score"] if sec_info else 50
        sec_up = sec_info["is_uptrend"] if sec_info else False
        s["best_theme_score"] = max(t_scores) if t_scores else sec_score
        s["has_uptrend_group"] = bool(t_up or sec_up)

    latest_bar_date = max((bars[-1][0] for bars in charts.values() if bars), default=dt.date.today().isoformat())
    summary = {
        "market": "US",
        "updated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latest_trade_date": latest_bar_date,
        "universe_desc": "S&P 500 ＋ Nasdaq 100 核心成分股池",
        "total_stocks": len(stocks),
        "benchmark": bench_info,
        "themes": themes_board,
        "sectors": sectors_board,
        "stocks": stocks,
    }
    write_json(OUT_DIR / "us_stocks.json", summary)
    write_json(OUT_DIR / "us_charts.json", charts)
    print(f"[us] complete: {len(stocks)} valid stocks, {len(themes_board)} themes, {len(sectors_board)} sectors.", flush=True)
    return len(stocks)


def main():
    parser = argparse.ArgumentParser(description="Build TW & US stock screener datasets.")
    parser.add_argument("--market", choices=["all", "tw", "us"], default="all")
    args = parser.parse_args()

    with open(CONFIG_DIR / "universe_seed.json", "r", encoding="utf-8") as f:
        universe_cfg = json.load(f)
    with open(CONFIG_DIR / "themes_catalog.json", "r", encoding="utf-8") as f:
        themes_cfg = json.load(f)

    sess = create_session()
    crumb = init_yahoo_crumb(sess)
    print(f"[init] Yahoo crumb acquired: {bool(crumb)}", flush=True)

    t0 = time.time()
    if args.market in ("all", "tw"):
        tw_cnt = build_tw_dataset(sess, universe_cfg, themes_cfg, crumb)
        if tw_cnt < 100:
            raise RuntimeError(f"TW market produced too few valid stocks: {tw_cnt}")
    if args.market in ("all", "us"):
        us_cnt = build_us_dataset(sess, universe_cfg, themes_cfg, crumb)
        if us_cnt < 100:
            raise RuntimeError(f"US market produced too few valid stocks: {us_cnt}")

    print(f"\n[done] Total pipeline runtime: {time.time() - t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
