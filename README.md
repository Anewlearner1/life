# life

## 台股籌碼監控（chipwatch）

一檔股票被主力持有到「流通籌碼」的一定比例時，自動通知。

```
流通籌碼 = 總發行張數 − 董監持股
比例     = 主力持有張數 ÷ 流通籌碼
```

### 兩種「主力」

| 訊號 | 主力是誰 | 更新頻率 | 範圍 |
|---|---|---|---|
| 大戶持股 `holders_percent` | 集保資料中持股超過 1000 張的股東，已扣除董監 | 每週 | 全部上市櫃或自選股 |
| 法人買超 `accumulation_percent` | 外資、投信、自營商（不含避險）近 90 天累計淨買超 | 每日 | 自選股 |

同一次達標只通知一次。跌回「門檻 − `rearm_gap`」以下後再次突破，才會再通知。

自選股第一次檢查就已達標會立刻通知。全市場掃描第一次只記錄基準，之後新突破的才通知。

### 設定

改 [`config.toml`](config.toml)，可以調整門檻、大戶張數，以及加入自選股：

```toml
[[stocks]]
code = "2330"
holders_percent = 85
accumulation_percent = 3
```

### 自動執行

GitHub Actions 會在週一到週六 22:17（台灣時間）執行。排程只有在程式合併到 `main` 之後才會啟動。

也可以到 Actions →「台股籌碼監控」→ Run workflow 手動執行，或選「測試通知」確認通知管道。

### 通知管道

GitHub Issue 不用設定就能用。GitHub 會依你的通知設定寄 email 或推播。

要加 Telegram 或 LINE，到 Settings → Secrets and variables → Actions 新增：

| 管道 | Secrets |
|---|---|
| Telegram | `TELEGRAM_BOT_TOKEN`、`TELEGRAM_CHAT_ID` |
| LINE（Messaging API） | `LINE_CHANNEL_TOKEN`、`LINE_USER_ID` |
| FinMind（選用，自選股很多時提高查詢額度） | `FINMIND_TOKEN` |

### 在自己電腦執行

需要 Python 3.11 以上。

```bash
pip install -r requirements.txt
python -m chipwatch --dry-run   # 只看結果
python -m chipwatch             # 正式檢查，會通知並更新 state/state.json
```

### 看數字時要注意

- **大戶不等於在買進的主力。** 外資保管銀行、母公司、公司派的投資公司都算大戶，所以大型股的比例長期就很高。
- **資料有時間差。** 集保是每週資料，董監持股是每月申報，月中才更新上個月的數字。
- **董監持股**包含法人代表人自己的持股，不含配偶、子女等關係人的持股。法人占多席時只算一次。
- **總發行**以公司登記的股數為準。集保庫存較多時（登記落後）改用集保庫存。
- ETF、TDR 沒有董監持股資料，無法計算。

資料來源：證交所、櫃買中心、集保結算所開放資料，以及 FinMind。
