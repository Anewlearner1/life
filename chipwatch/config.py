"""讀取 config.toml。設定寫錯時直接報錯，不要默默用預設值。"""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path

ALLOWED_LOTS = (400, 600, 800, 1000)


class ConfigError(ValueError):
    pass


@dataclass
class Watch:
    code: str
    holders_percent: float
    accumulation_percent: float


@dataclass
class Config:
    scan_all: bool
    big_holder_lots: int
    holders_percent: float
    accumulation_percent: float
    accumulation_days: int
    rearm_gap: float
    watchlist: dict[str, Watch]


def _percent(value, where: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not 0 < value <= 100:
        raise ConfigError(f"{where} 必須是 0 到 100 之間的數字（單位 %），目前是 {value!r}")
    return float(value)


def _known(table: dict, allowed: set[str], where: str) -> None:
    if extra := set(table) - allowed:
        raise ConfigError(f"{where} 有不認得的設定：{', '.join(sorted(extra))}")


def parse(raw: dict) -> Config:
    _known(
        raw,
        {"scan_all", "big_holder_lots", "holders_percent", "accumulation_percent",
         "accumulation_days", "rearm_gap", "stocks"},
        "config.toml",
    )
    try:
        holders = _percent(raw["holders_percent"], "holders_percent")
        accumulation = _percent(raw["accumulation_percent"], "accumulation_percent")
        lots, days, gap = raw["big_holder_lots"], raw["accumulation_days"], raw["rearm_gap"]
        scan_all = raw["scan_all"]
    except KeyError as e:
        raise ConfigError(f"config.toml 缺少 {e.args[0]}") from e
    if lots not in ALLOWED_LOTS:
        raise ConfigError(f"big_holder_lots 只能是 {ALLOWED_LOTS}（集保的分級），目前是 {lots!r}")
    if not isinstance(days, int) or days < 1:
        raise ConfigError("accumulation_days 必須是正整數")
    if not isinstance(gap, (int, float)) or gap < 0:
        raise ConfigError("rearm_gap 不能是負數")

    watchlist = {}
    for s in raw.get("stocks", []):
        _known(s, {"code", "holders_percent", "accumulation_percent"}, f"stocks {s.get('code')}")
        code = s.get("code")
        if not isinstance(code, str):
            raise ConfigError(f'股票代號要加引號，例如 code = "2330"，目前是 {code!r}')
        watchlist[code] = Watch(
            code,
            _percent(s.get("holders_percent", holders), f"{code} holders_percent"),
            _percent(s.get("accumulation_percent", accumulation), f"{code} accumulation_percent"),
        )
    if not scan_all and not watchlist:
        raise ConfigError("scan_all = false 時，至少要設定一檔 [[stocks]]")
    return Config(bool(scan_all), lots, holders, accumulation, days, float(gap), watchlist)


def load(path: Path) -> Config:
    with path.open("rb") as f:
        return parse(tomllib.load(f))
