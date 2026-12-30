from datetime import date

import pytest

from chipwatch import __main__ as cli
from chipwatch import config, metrics, monitor, notify, sources
from chipwatch.sources import Company, Holders

RAW = {
    "scan_all": False,
    "big_holder_lots": 1000,
    "holders_percent": 50,
    "accumulation_percent": 5,
    "accumulation_days": 90,
    "rearm_gap": 1,
    "stocks": [{"code": "1111"}],
}
CO = Company("1111", "測試", 100_000_000)  # 10 萬張


# ---- 計算 ----

def test_big_holders_exclude_directors_from_both_sides():
    # 發行 10 萬張、董監 2 萬張 -> 流通 8 萬張
    # 1000 張以上合計 6 萬張，其中 2 萬張是董監 -> 主力 4 萬張 -> 50%
    r = metrics.big_holder_reading(CO, {"甲": 20_000_000}, {14: 5_000_000, 15: 60_000_000}, 1000)
    assert (r.floating, r.held, r.percent) == (80_000_000, 40_000_000, 50.0)


def test_small_directors_only_reduce_the_denominator():
    # 乙只有 500 張，不在 1000 張級距裡，不能從大戶股數再扣一次
    r = metrics.big_holder_reading(CO, {"甲": 20_000_000, "乙": 500_000}, {15: 60_000_000}, 1000)
    assert r.held == 40_000_000
    assert r.floating == 79_500_000


def test_big_holder_lots_400_includes_lower_levels():
    levels = {11: 1, 12: 10, 13: 100, 14: 1000, 15: 10000}
    assert metrics.big_holder_reading(CO, {}, levels, 400).held == 11110
    assert metrics.big_holder_reading(CO, {}, levels, 1000).held == 10000


def test_impossible_numbers_are_rejected():
    assert metrics.big_holder_reading(CO, {"甲": 100_000_000}, {15: 1}, 1000) is None
    # 換發股票期間全部股數集中在一個帳戶（2026-12 的騰雲 6870）
    assert metrics.big_holder_reading(CO, {"甲": 5_000_000}, {15: 100_000_000}, 1000) is None


def test_issued_shares_use_depository_total_when_registration_lags():
    companies = {"1": Company("1", "落後", 100), "2": Company("2", "正常", 100)}
    metrics.reconcile_issued(companies, Holders(date.today(), {"1": {1: 50, 15: 80}, "2": {15: 90}}))
    assert (companies["1"].issued, companies["2"].issued) == (130, 100)


# ---- 解析（欄名與格式取自 2026-12 的真實回應）----

def test_corporate_director_with_many_seats_counts_once():
    def row(title, name, held):
        return {"公司代號": "2412", "職稱": title, "姓名": name, "選任時持股 ": "0", "目前持股": held}

    rows = [
        row("董事長本人", "交通部", "2737718976"),
        row("董事長之法人代表人", "簡志誠", "19600"),
        row("董事本人", "交通部", "2737718976"),
        row("獨立董事本人", "林世銘", "0"),
        row("監察人本人", "某監察人", "7"),
        row("副總經理本人", "紀添裕", "55074"),
        row("大股東本人", "交通部", "2737718976"),
    ]
    assert sum(sources.parse_directors(rows)["2412"].values()) == 2737718976 + 19600 + 7


def test_parse_companies_accepts_twse_and_tpex_field_names():
    out = sources.parse_companies([
        {"公司代號": "1101", "公司簡稱": "台泥", "已發行普通股數或TDR原股發行股數": "7523181742"},
        {"SecuritiesCompanyCode": "1240", "CompanyAbbreviation": "茂生農經", "IssueShares": "46443992"},
    ])
    assert [(c.name, c.issued) for c in out.values()] == [("台泥", 7523181742), ("茂生農經", 46443992)]


def test_parse_holders_handles_bom_and_skips_total_rows():
    def row(level, shares):
        return {"證券代號": "2330  ", "\ufeff資料日期": "20261224", "股數": shares, "持股分級": level}

    h = sources.parse_holders([row("15", "1,500"), row("16", "9"), row("17", "1509")])
    assert h.as_of == date(2026, 12, 24) and h.levels == {"2330": {15: 1500}}


def test_changed_field_names_raise_instead_of_returning_zero():
    with pytest.raises(sources.SourceError, match="找不到欄位"):
        sources.parse_directors([{"公司代號": "1", "職稱": "董事本人", "姓名": "甲", "持股": "5"}])


def test_institutional_excludes_hedging():
    def row(name, buy, sell):
        return {"date": "2026-12-21", "stock_id": "2330", "name": name, "buy": buy, "sell": sell}

    rows = [row("Foreign_Investor", 100, 30), row("Investment_Trust", 5, 0), row("Dealer_Hedging", 999, 0)]
    assert sources.parse_institutional({"status": 200, "data": rows}) == (75, date(2026, 12, 21))


# ---- 只在突破時通知 ----

def feed(tracker, percents, threshold=50, param=1000, watched=True):
    out = []
    for p in percents:
        r = metrics.Reading(CO, 0, int(p * 1_000_000))
        out.append(tracker.update("holders", r, threshold, param, watched) is not None)
    return out


def test_alerts_once_and_rearms_after_falling_past_the_gap():
    t = monitor.Tracker({}, rearm_gap=1)
    #            突破   維持   小跌   再上   跌破49  再突破
    assert feed(t, [49, 50, 55, 49.5, 51, 48.9, 50]) == [False, True, False, False, False, False, True]


def test_first_run_behaviour():
    assert feed(monitor.Tracker({}, 1), [60]) == [True]
    assert feed(monitor.Tracker({}, 1), [60, 61], watched=False) == [False, False]
    assert feed(monitor.Tracker({}, 1), [40, 61], watched=False) == [False, True]


def test_changing_settings_restarts_tracking():
    t = monitor.Tracker({}, 1)
    assert feed(t, [55], threshold=50) == [True]
    assert feed(t, [55], threshold=52) == [True]

    # 全市場掃描：大戶定義從 1000 張放寬到 400 張會讓比例整體上升，不能當成突破
    t = monitor.Tracker({}, 1)
    assert feed(t, [40], watched=False) == [False]
    assert feed(t, [60, 61], param=400, watched=False) == [False, False]
    # 之後加進自選股，已經達標就要通知
    assert feed(t, [61], param=400, watched=True) == [True]


# ---- 端到端流程 ----

@pytest.fixture
def world(monkeypatch, tmp_path):
    """假資料來源：改 w["big"] 模擬大戶股數變化。"""
    w = {"big": 30_000_000, "net": 0, "sent": [], "send": (["測試"], [])}
    monkeypatch.setattr(sources, "fetch_companies", lambda: {"1111": CO})
    monkeypatch.setattr(sources, "fetch_directors", lambda: {"1111": {"甲": 20_000_000}})
    monkeypatch.setattr(
        sources, "fetch_holders", lambda: Holders(date.today(), {"1111": {15: w["big"]}})
    )
    monkeypatch.setattr(sources, "fetch_institutional", lambda *a: (w["net"], date.today()))
    monkeypatch.setattr(notify, "send", lambda t, b: (w["sent"].append(b), w["send"])[1])
    cfg = tmp_path / "config.toml"
    cfg.write_text(
        "scan_all = false\nbig_holder_lots = 1000\nholders_percent = 50\n"
        "accumulation_percent = 5\naccumulation_days = 90\nrearm_gap = 1\n"
        '[[stocks]]\ncode = "1111"\n',
        "utf-8",
    )
    w["run"] = lambda dry=False: cli.run(cfg, tmp_path / "s" / "state.json", dry)
    return w


def test_notifies_when_crossing_and_not_again(world):
    assert world["run"]() == 0 and world["sent"] == []
    world["big"] = 60_000_000
    assert world["run"]() == 0
    assert len(world["sent"]) == 1
    assert "50.0%（上次 12.5%）" in world["sent"][0]
    assert "40,000 張 ÷ 流通籌碼 80,000 張" in world["sent"][0]
    world["run"]()
    assert len(world["sent"]) == 1


def test_accumulation_signal(world):
    world["net"] = 4_000_000  # 4000 張 / 8 萬張 = 5%
    world["run"]()
    assert "【法人買超達標】" in world["sent"][0] and "5.0%" in world["sent"][0]


def test_dry_run_neither_sends_nor_saves(world):
    world["big"] = 60_000_000
    world["run"](True)
    assert world["sent"] == []
    world["run"]()
    assert len(world["sent"]) == 1


def test_failed_notification_is_retried_next_run(world):
    world["big"] = 60_000_000
    world["send"] = ([], ["Telegram：HTTP 500"])
    assert world["run"]() == 1
    world["send"] = (["Telegram"], [])
    assert world["run"]() == 0
    assert len(world["sent"]) == 2


def test_institutional_outage_does_not_block_holders(world, monkeypatch):
    def boom(*a):
        raise sources.SourceError("FinMind 掛了")

    monkeypatch.setattr(sources, "fetch_institutional", boom)
    world["big"] = 60_000_000
    assert world["run"]() == 1  # 要讓人知道有問題
    assert "【大戶持股達標】" in world["sent"][0]


def test_stale_holders_data_is_an_error(world, monkeypatch):
    monkeypatch.setattr(sources, "fetch_holders", lambda: Holders(date(2020, 1, 1), {"1111": {15: 1}}))
    with pytest.raises(sources.SourceError, match="停止更新"):
        world["run"]()


# ---- 設定檔 ----

@pytest.mark.parametrize(
    "change",
    [
        {"stocks": [{"code": 2330}]},
        {"holders_percent": 0},
        {"holders_percent": 120},
        {"big_holder_lots": 500},
        {"holder_percent": 50},
        {"stocks": []},
        {"stocks": [{"code": "2330", "holders": 50}]},
    ],
)
def test_bad_config_is_rejected(change):
    with pytest.raises(config.ConfigError):
        config.parse(RAW | change)


def test_stock_threshold_overrides_default():
    c = config.parse(RAW | {"stocks": [{"code": "1111", "holders_percent": 70}, {"code": "2222"}]})
    assert (c.watchlist["1111"].holders_percent, c.watchlist["2222"].holders_percent) == (70, 50)


# ---- 通知 ----

def test_one_failing_channel_does_not_stop_others(monkeypatch):
    for k in ("TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "LINE_CHANNEL_TOKEN", "LINE_USER_ID"):
        monkeypatch.setenv(k, "SECRET")
    monkeypatch.delenv("GITHUB_TOKEN", raising=False)
    posts = []

    class R:
        def __init__(self, ok):
            self.ok, self.status_code, self.text = ok, 401, "Unauthorized"

    def post(url, **kw):
        posts.append((url, kw["json"]))
        return R("line" in url)

    monkeypatch.setattr(notify.requests, "post", post)
    ok, failed = notify.send("標題", "x" * 9000)
    assert ok == ["LINE"] and failed == ["Telegram：HTTP 401：Unauthorized"]
    assert len(posts[0][1]["text"]) == 4096 and len(posts[1][1]["messages"][0]["text"]) == 5000


# ---- 下載 ----

def test_get_retries_when_site_returns_a_block_page(monkeypatch):
    class R:
        def __init__(self, body):
            self.body = body

        def raise_for_status(self):
            pass

        def json(self):
            if self.body is None:
                raise ValueError("not json")
            return self.body

    replies, waits = [R(None), R(None), R([1])], []
    monkeypatch.setattr(sources.requests, "get", lambda *a, **k: replies.pop(0))
    monkeypatch.setattr(sources.time, "sleep", waits.append)
    assert sources._get("https://x") == [1] and waits == [5, 20]

    monkeypatch.setattr(sources.requests, "get", lambda *a, **k: R(None))
    with pytest.raises(sources.SourceError, match="抓取失敗"):
        sources._get("https://x")
