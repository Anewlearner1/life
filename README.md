# life

用 Claude 做的各種作品：網頁遊戲、小工具、短片、電子書。每個作品一個資料夾，彼此不相干。遊戲和工具先做成網頁，之後把其中一些做成手機 app。

- **給誰用**：在這裡寫程式的 Claude。每次對話都是從頭開始，它不記得上次的標準。
- **解決什麼問題**：把標準寫下來，再用一個指令檢查，讓不同對話做出來的東西品質一致。
- **不做什麼**：不做所有作品共用的框架或程式庫。網頁版還沒穩定的作品，不做手機 app。

## 檢查一個作品

```bash
./check 作品資料夾                        # 檢查程式碼和畫面
./check http://localhost:3000 / /about    # 檢查跑起來的網站，後面列出要看的頁面
```

它會列出沒做到的準則、在哪一行、怎麼修，並把手機和電腦的截圖放在 `.check/`。

需要 Node.js 22.18 以上，第一次執行會自己安裝工具。Claude 的雲端環境已經有瀏覽器；在自己的電腦上用，要先在 `tools/check` 裡執行一次 `npm ci` 和 `npx playwright install chromium`。

檢查速度時，網站要用正式版跑，例如 `npm run build` 之後再 `npm start`。開發模式比較慢，數字不準。

## 這裡有什麼

| 位置 | 內容 |
|---|---|
| [docs/code-guidelines.md](docs/code-guidelines.md) | 程式碼準則，由大到小分成系統、架構、功能、驗證、使用者體驗五層 |
| [docs/decisions/](docs/decisions/) | 難回頭的決定，和當時的理由 |
| `check`、`tools/check/` | 檢查指令 |

## 新增一個作品

1. 開一個資料夾，在 README 寫下給誰用、解決什麼問題、不做什麼。
2. 照[先做網頁，再做 app](docs/decisions/0001-web-first.md) 選最簡單的做法。
3. commit 前執行 `./check <資料夾>`，修到全部通過。
