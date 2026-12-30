"""執行一次檢查：python -m chipwatch [--dry-run]"""

from __future__ import annotations

import argparse
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from pathlib import Path

from . import metrics, monitor, notify, sources
from .config import ConfigError, load

# 集保每週更新一次；春節等長假可能隔兩週，超過這個天數就當作來源壞掉
MAX_HOLDERS_AGE = timedelta(days=21)


def run(config_path: Path, state_path: Path, dry_run: bool, test_notify: bool = False) -> int:
    cfg = load(config_path)
    if test_notify:
        ok, failed = notify.send("台股籌碼監控：測試通知", "收到這則訊息代表通知設定成功。")
        print("成功：" + ("、".join(ok) or "無"), *failed, sep="\n")
        return 0 if ok and not failed else 1

    state = json.loads(state_path.read_text("utf-8")) if state_path.exists() else {}
    tracker = monitor.Tracker(state, cfg.rearm_gap)

    # 公司與董監資料來自同樣兩個網站，依序抓，不對同一個網站同時開多條連線
    with ThreadPoolExecutor() as pool:
        pending = pool.submit(sources.fetch_holders)
        companies = sources.fetch_companies()
        directors = sources.fetch_directors()
        holders = pending.result()
    print(f"公司 {len(companies)} 家，集保資料日 {holders.as_of}")
    if date.today() - holders.as_of > MAX_HOLDERS_AGE:
        raise sources.SourceError(f"集保資料停在 {holders.as_of}，來源可能已停止更新")

    metrics.reconcile_issued(companies, holders)
    holder_alerts, problems, skipped = monitor.check_holders(cfg, companies, directors, holders, tracker)

    # 法人資料來自另一個站，掛掉時不該擋住大戶訊號
    net, last_day = {}, None
    start = date.today() - timedelta(days=cfg.accumulation_days)
    for code in cfg.watchlist:
        try:
            net[code], day = sources.fetch_institutional(code, start, os.environ.get("FINMIND_TOKEN"))
            if day is None:
                problems.append(f"{code}：近 {cfg.accumulation_days} 天沒有法人買賣資料")
                del net[code]
            else:
                last_day = max(last_day or day, day)
        except sources.SourceError as e:
            problems.append(f"{code}：{e}")
    acc_alerts = monitor.check_accumulation(cfg, companies, directors, net, tracker)

    for code in cfg.watchlist:
        for signal, label in (("holders", "大戶持股"), ("accumulation", "法人買超")):
            if s := state.get(signal, {}).get(code):
                print(f"{code} {label} {s['percent']}%（門檻 {s['threshold']:g}%）")

    if cfg.scan_all:
        marks = [s for s in state["holders"].values() if not s["watched"]]
        print(f"全市場掃描 {len(marks)} 檔，目前 {sum(s['above'] for s in marks)} 檔在門檻以上")
        if skipped:
            print("股數資料不合理而略過：" + "、".join(skipped))

    failed = []
    if holder_alerts or acc_alerts:
        body = monitor.render(cfg, holder_alerts, holders.as_of, acc_alerts, last_day)
        title = f"台股籌碼監控：{len(holder_alerts) + len(acc_alerts)} 檔達標"
        print(f"\n{title}\n\n{body}\n")
        if not dry_run:
            ok, failed = notify.send(title, body)
            if failed and not ok:
                # 不存狀態，下次執行會再試著通知同一批
                print("所有通知管道都失敗：", *failed, sep="\n", file=sys.stderr)
                return 1
            print("已通知：" + ("、".join(ok) or "未設定通知管道，只顯示在畫面上"))
    else:
        print("沒有新達標的股票")

    if not dry_run:
        state_path.parent.mkdir(parents=True, exist_ok=True)
        state_path.write_text(json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True) + "\n", "utf-8")
    for p in problems + failed:
        print("注意：" + p, file=sys.stderr)
    return 1 if problems or failed else 0


def main() -> int:
    p = argparse.ArgumentParser(prog="chipwatch", description="台股籌碼監控")
    p.add_argument("--config", type=Path, default=Path("config.toml"))
    p.add_argument("--state", type=Path, default=Path("state/state.json"))
    p.add_argument("--dry-run", action="store_true", help="只顯示結果，不通知也不存狀態")
    p.add_argument("--test-notify", action="store_true", help="送一則測試訊息到所有已設定的管道")
    a = p.parse_args()
    try:
        return run(a.config, a.state, a.dry_run, a.test_notify)
    except (ConfigError, sources.SourceError) as e:
        print(f"錯誤：{e}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
