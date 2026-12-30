"""籌碼比例計算。所有股數單位都是「股」，顯示時才換算成「張」。"""

from __future__ import annotations

from dataclasses import dataclass

from .sources import LEVEL_FLOOR, Company, Holders


@dataclass
class Reading:
    """某檔股票在某個訊號上的一次讀數。"""

    company: Company
    directors: int  # 董監持股
    held: int  # 主力持有（或累計買超）股數

    @property
    def floating(self) -> int:
        """流通籌碼 = 總發行 - 董監持股"""
        return self.company.issued - self.directors

    @property
    def percent(self) -> float:
        return 100 * self.held / self.floating


def reconcile_issued(companies: dict[str, Company], holders: Holders) -> None:
    """公司登記的發行股數有時落後（可轉債轉換、現金增資後尚未變更登記）。

    集保庫存不可能多於實際發行，所以庫存較多時改用庫存數，避免分母偏小、比例虛高。
    """
    for code, company in companies.items():
        company.issued = max(company.issued, sum(holders.levels.get(code, {}).values()))


def big_holder_reading(
    company: Company,
    directors: dict[str, int],
    levels: dict[int, int],
    min_lots: int,
) -> Reading | None:
    """大戶（持股超過 min_lots 張）扣掉董監後，占流通籌碼的比例。

    集保的大戶級距本來就包含董監自己，分母既然扣了董監，分子也要扣，
    否則董監持股高的公司會被高估。只扣持股夠大、確實落在大戶級距裡的董監。

    資料不合理時回傳 None。例如換發股票期間，全部股數會暫時集中在同一個帳戶，
    算出來會是 100% 以上，那不是主力買進。
    """
    floor = min_lots * 1000
    big = sum(shares for level, shares in levels.items() if LEVEL_FLOOR[level] > floor)
    big_directors = sum(held for held in directors.values() if held > floor)
    r = Reading(company, sum(directors.values()), max(0, big - big_directors))
    return r if r.floating > 0 and r.held < r.floating else None


def accumulation_reading(
    company: Company, directors: dict[str, int], net_bought: int
) -> Reading | None:
    """法人在觀察期間的累計淨買超，占流通籌碼的比例（賣超時為負）。"""
    r = Reading(company, sum(directors.values()), net_bought)
    return r if r.floating > 0 else None
