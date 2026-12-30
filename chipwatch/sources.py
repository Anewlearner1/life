"""向官方開放資料與 FinMind 抓資料，整理成以「股」為單位的簡單結構。"""

from __future__ import annotations

import time
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import date, datetime

import requests

TDCC_HOLDERS = "https://openapi.tdcc.com.tw/v1/opendata/1-5"
COMPANIES = (
    "https://openapi.twse.com.tw/v1/opendata/t187ap03_L",
    "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap03_O",
)
DIRECTORS = (
    "https://openapi.twse.com.tw/v1/opendata/t187ap11_L",
    "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap11_O",
)
FINMIND = "https://api.finmindtrade.com/api/v4/data"

# 集保持股分級 -> 該級距的最低股數。16 是差異數調整、17 是合計，不屬於任何級距。
LEVEL_FLOOR = {
    1: 1, 2: 1_000, 3: 5_001, 4: 10_001, 5: 15_001, 6: 20_001, 7: 30_001, 8: 40_001,
    9: 50_001, 10: 100_001, 11: 200_001, 12: 400_001, 13: 600_001, 14: 800_001,
    15: 1_000_001,
}


class SourceError(RuntimeError):
    """資料抓不到，或格式和預期不同。"""


@dataclass
class Company:
    code: str
    name: str
    issued: int  # 已發行普通股數


@dataclass
class Holders:
    as_of: date
    # 代號 -> {持股分級: 股數}
    levels: dict[str, dict[int, int]] = field(default_factory=dict)


# 證交所對密集請求會暫時改回傳安全頁面，所以重試要等久一點
RETRY_WAITS = (5, 20, 60)


def _get(url: str, *, params=None, headers=None):
    for wait in (*RETRY_WAITS, None):
        try:
            r = requests.get(
                url,
                params=params,
                headers={"User-Agent": "Mozilla/5.0 (chipwatch)", **(headers or {})},
                timeout=(10, 30),
            )
            r.raise_for_status()
            return r.json()
        except (requests.RequestException, ValueError) as e:
            if wait is None:
                raise SourceError(f"抓取失敗 {url}（{type(e).__name__}：{e}）") from e
            time.sleep(wait)


def _clean(row: dict) -> dict[str, str]:
    """去掉欄名的 BOM 與欄名、內容的多餘空白。"""
    return {k.strip("\ufeff \t"): str(v or "").strip() for k, v in row.items()}


def _pick(row: dict[str, str], *names: str) -> str:
    """上市（中文欄名）與上櫃（部分英文欄名）同義欄位取其一。"""
    for n in names:
        if n in row:
            return row[n]
    raise SourceError(f"找不到欄位 {names}，實際欄位：{list(row)}")


def _int(s: str) -> int:
    s = s.replace(",", "")
    return int(float(s)) if s else 0


def parse_companies(rows: list[dict]) -> dict[str, Company]:
    out = {}
    for row in map(_clean, rows):
        code = _pick(row, "公司代號", "SecuritiesCompanyCode")
        issued = _int(_pick(row, "已發行普通股數或TDR原股發行股數", "IssueShares"))
        if issued > 0:
            out[code] = Company(code, _pick(row, "公司簡稱", "CompanyAbbreviation"), issued)
    return out


def parse_directors(rows: list[dict]) -> dict[str, dict[str, int]]:
    """代號 -> {董監姓名: 目前持股}。

    法人董監每占一席就重複列一次同樣的持股，因此以姓名去重複，不能直接加總。
    """
    out: dict[str, dict[str, int]] = defaultdict(dict)
    for row in map(_clean, rows):
        title = _pick(row, "職稱")
        if "董事" not in title and "監察人" not in title:
            continue
        code = _pick(row, "公司代號", "SecuritiesCompanyCode")
        name, held = _pick(row, "姓名"), _int(_pick(row, "目前持股"))
        out[code][name] = max(held, out[code].get(name, 0))
    return dict(out)


def parse_holders(rows: list[dict]) -> Holders:
    levels: dict[str, dict[int, int]] = defaultdict(dict)
    dates = set()
    for row in map(_clean, rows):
        level = int(_pick(row, "持股分級"))
        dates.add(_pick(row, "資料日期"))
        if level in LEVEL_FLOOR:
            levels[_pick(row, "證券代號")][level] = _int(_pick(row, "股數"))
    if len(dates) != 1:
        raise SourceError(f"集保股權分散表的資料日期不唯一：{sorted(dates)}")
    return Holders(datetime.strptime(dates.pop(), "%Y%m%d").date(), dict(levels))


def _merged(urls, parse, minimum: int) -> dict:
    """合併上市與上櫃。任一邊筆數異常少就視為資料不完整，寧可報錯也不要默默漏監控。"""
    out = {}
    for url in urls:
        part = parse(_get(url))
        if len(part) < minimum:
            raise SourceError(f"{url} 只有 {len(part)} 家公司，資料可能不完整")
        out.update(part)
    return out


def fetch_companies() -> dict[str, Company]:
    return _merged(COMPANIES, parse_companies, 500)


def fetch_directors() -> dict[str, dict[str, int]]:
    return _merged(DIRECTORS, parse_directors, 500)


def fetch_holders() -> Holders:
    h = parse_holders(_get(TDCC_HOLDERS))
    if len(h.levels) < 1000:
        raise SourceError(f"集保股權分散表只有 {len(h.levels)} 檔，資料可能不完整")
    return h


# 三大法人中排除「自營商(避險)」：那是權證造市的避險部位，不代表看好買進。
INSTITUTIONS = {"Foreign_Investor", "Foreign_Dealer_Self", "Investment_Trust", "Dealer_self"}


def parse_institutional(payload: dict) -> tuple[int, date | None]:
    """回傳 (期間累計淨買超股數, 最後資料日)。"""
    if payload.get("status") != 200:
        raise SourceError(f"FinMind：{payload.get('msg')}")
    rows = payload["data"]
    net = sum(r["buy"] - r["sell"] for r in rows if r["name"] in INSTITUTIONS)
    last = max((r["date"] for r in rows), default=None)
    return net, date.fromisoformat(last) if last else None


def fetch_institutional(code: str, start: date, token: str | None) -> tuple[int, date | None]:
    return parse_institutional(
        _get(
            FINMIND,
            params={
                "dataset": "TaiwanStockInstitutionalInvestorsBuySell",
                "data_id": code,
                "start_date": start.isoformat(),
            },
            headers={"Authorization": f"Bearer {token}"} if token else None,
        )
    )
