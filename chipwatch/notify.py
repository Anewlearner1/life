"""通知管道。設好對應的環境變數就會啟用，可同時啟用多個。"""

from __future__ import annotations

import os

import requests


def _post(url: str, **kw) -> None:
    r = requests.post(url, timeout=30, **kw)
    if not r.ok:
        # 不用 raise_for_status：它的訊息含網址，Telegram 的網址裡有 token，會印進執行紀錄
        raise RuntimeError(f"HTTP {r.status_code}：{r.text[:200]}")


def _clip(text: str, limit: int) -> str:
    note = "\n…（內容過長，已截斷）"
    return text if len(text) <= limit else text[: limit - len(note)] + note


def github_issue(title: str, body: str) -> None:
    _post(
        f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}/issues",
        headers={
            "Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}",
            "Accept": "application/vnd.github+json",
        },
        json={"title": title, "body": f"```\n{_clip(body, 60000)}\n```"},
    )


def telegram(title: str, body: str) -> None:
    _post(
        f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}/sendMessage",
        json={"chat_id": os.environ["TELEGRAM_CHAT_ID"], "text": _clip(f"{title}\n\n{body}", 4096)},
    )


def line(title: str, body: str) -> None:
    _post(
        "https://api.line.me/v2/bot/message/push",
        headers={"Authorization": f"Bearer {os.environ['LINE_CHANNEL_TOKEN']}"},
        json={
            "to": os.environ["LINE_USER_ID"],
            "messages": [{"type": "text", "text": _clip(f"{title}\n\n{body}", 5000)}],
        },
    )


CHANNELS = {
    "GitHub Issue": (github_issue, ("GITHUB_TOKEN", "GITHUB_REPOSITORY")),
    "Telegram": (telegram, ("TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID")),
    "LINE": (line, ("LINE_CHANNEL_TOKEN", "LINE_USER_ID")),
}


def send(title: str, body: str) -> tuple[list[str], list[str]]:
    """回傳 (成功的管道, 失敗訊息)。單一管道失敗不影響其他管道。"""
    ok, failed = [], []
    for name, (func, needs) in CHANNELS.items():
        if not all(os.environ.get(k) for k in needs):
            continue
        try:
            func(title, body)
            ok.append(name)
        except requests.RequestException as e:
            failed.append(f"{name}：連線失敗（{type(e).__name__}）")
        except RuntimeError as e:
            failed.append(f"{name}：{e}")
    return ok, failed
