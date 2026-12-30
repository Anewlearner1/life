"""判斷哪些股票「剛達標」，並組出通知內容。"""

from __future__ import annotations

from dataclasses import dataclass

from .config import Config
from .metrics import Reading, accumulation_reading, big_holder_reading
from .sources import Company, Holders


@dataclass
class Alert:
    reading: Reading
    threshold: float
    previous: float | None  # 上次的比例；第一次監控時為 None


class Tracker:
    """記住每檔股票上次是否已達標，讓同一次達標只通知一次。

    達標後要先跌回「門檻 - rearm_gap」以下，再次突破才會重新通知，
    避免比例在門檻附近來回時洗版。
    """

    def __init__(self, state: dict, rearm_gap: float):
        self.state = state
        self.gap = rearm_gap

    def update(self, signal: str, reading: Reading, threshold: float, param: int, watched: bool):
        """param 是該訊號的計算參數（大戶張數或觀察天數）。

        watched 表示自選股：第一次檢查就已達標也要通知。全市場掃描的股票第一次只記基準，
        否則會一次通知上百檔。
        """
        seen = self.state.setdefault(signal, {})
        code, pct = reading.company.code, reading.percent
        old = seen.get(code)
        # 改過設定後，新舊比例不能直接比較，當作重新開始監控
        basis = {"threshold": threshold, "param": param, "watched": watched}
        fresh = old is None or any(old[k] != v for k, v in basis.items())
        was_above = False if fresh else old["above"]
        above = pct >= (threshold - self.gap if was_above else threshold)
        seen[code] = {"percent": round(pct, 2), "above": above, **basis}
        if above and not was_above and (watched or not fresh):
            return Alert(reading, threshold, None if fresh else old["percent"])
        return None


def check_holders(
    cfg: Config,
    companies: dict[str, Company],
    directors: dict[str, dict[str, int]],
    holders: Holders,
    tracker: Tracker,
) -> tuple[list[Alert], list[str], list[str]]:
    """大戶持股比例。回傳 (達標清單, 無法計算的自選股說明, 全市場掃描中資料異常而略過的股票)。"""
    alerts, problems, skipped = [], [], []
    codes = set(cfg.watchlist)
    if cfg.scan_all:
        codes |= companies.keys() & holders.levels.keys() & directors.keys()
    for code in sorted(codes):
        watch = cfg.watchlist.get(code)
        missing = [
            label
            for label, table in (("公司基本資料", companies), ("董監持股", directors), ("集保分散表", holders.levels))
            if code not in table
        ]
        if missing:
            problems.append(f"{code}：查無{'、'.join(missing)}，無法計算")
            continue
        r = big_holder_reading(companies[code], directors[code], holders.levels[code], cfg.big_holder_lots)
        if r is None:
            if watch:
                problems.append(f"{code}：股數資料不合理（可能正在換發股票），這次略過")
            else:
                skipped.append(f"{code} {companies[code].name}")
            continue
        threshold = watch.holders_percent if watch else cfg.holders_percent
        if a := tracker.update("holders", r, threshold, cfg.big_holder_lots, watch is not None):
            alerts.append(a)
    return sorted(alerts, key=lambda a: -a.reading.percent), problems, skipped


def check_accumulation(cfg, companies, directors, net_bought: dict[str, int], tracker) -> list[Alert]:
    """法人累計買超比例，只算自選股。"""
    alerts = []
    for code, net in net_bought.items():
        if code not in companies or code not in directors:
            continue  # check_holders 已回報過
        r = accumulation_reading(companies[code], directors[code], net)
        threshold = cfg.watchlist[code].accumulation_percent
        if r and (a := tracker.update("accumulation", r, threshold, cfg.accumulation_days, True)):
            alerts.append(a)
    return sorted(alerts, key=lambda a: -a.reading.percent)


def _lots(shares: int) -> str:
    return f"{shares / 1000:,.0f} 張"


def _line(a: Alert, verb: str) -> str:
    r = a.reading
    before = f"（上次 {a.previous:.1f}%）" if a.previous is not None else ""
    return (
        f"{r.company.code} {r.company.name}：{r.percent:.1f}%{before}，門檻 {a.threshold:g}%\n"
        f"  {verb} {_lots(r.held)} ÷ 流通籌碼 {_lots(r.floating)}"
        f"（發行 {_lots(r.company.issued)} − 董監 {_lots(r.directors)}）"
    )


def render(cfg: Config, holders_alerts, holders_date, accumulation_alerts, accumulation_date) -> str:
    parts = []
    if holders_alerts:
        parts.append(
            f"【大戶持股達標】集保資料日 {holders_date}\n"
            f"持股超過 {cfg.big_holder_lots} 張的大戶（不含董監）\n\n"
            + "\n".join(_line(a, "大戶持有") for a in holders_alerts)
        )
    if accumulation_alerts:
        parts.append(
            f"【法人買超達標】資料日 {accumulation_date}\n"
            f"外資、投信、自營商近 {cfg.accumulation_days} 天累計淨買超\n\n"
            + "\n".join(_line(a, "累計買超") for a in accumulation_alerts)
        )
    return "\n\n".join(parts)
