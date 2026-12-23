# 下一球（網頁版發球教練）

手機靠在圍網上，打一球，它當場說出下一球改什麼。整個分析都在瀏覽器裡跑，影片不上傳。
錄好的影片也能分析和倒回去看。介面是英文；中文版介面在 git 歷史（加入英文版之前的版本）。

- `core.js`：純計算（找拋球、關鍵時刻、八項數字、重力拋物線找球、落地時間換算球速）
- `engine.js`：讀影片畫面、MediaPipe Pose、球的偵測
- `live.js`：看相機、自己認出發球，用最近 3.4 秒的畫面量數字
- `coach.js`：一次只練一項的教練規則、大字畫面、語音
- `pose-worker.js`：在背景執行姿勢模型
- `app.js` / `index.html` / `style.css`：介面
- `demo/`：兩顆示範發球（由這個網頁自己的引擎分析出來）
- `vendor/`、`models/`：MediaPipe Tasks Vision 0.10.14 與 pose_landmarker_full（Apache 2.0）。
  `pose_full.txt` 是模型的 base64，因為頁面主機不提供 `.bin` / `.task` 檔。

本機試跑：在這個資料夾執行 `python3 -m http.server 8000`，打開 http://localhost:8000 。

## 上線（GitHub Pages）

repo 的 Settings → Pages → Deploy from a branch，選這個分支和 `/ (root)`。網址是 https://anewlearner1.github.io/life/ ，根目錄的 `index.html` 會轉到這個資料夾。改了 `models/`、`vendor/` 或 `demo/` 裡的檔案，要把 `sw.js` 的 `V` 加一，手機才會抓新的。

## 和偶像的風格比對

`style.js` 量六個特徵並和 `style-data.js` 的參考值比，`match.js` 畫出結果。參考值也是用同一套程式量的。
風格 1 來自 Wikimedia Commons 上三顆 CC BY-SA 4.0 影片裡的發球（出處和每顆的數字寫在 `style-data.js`），只存測量值和自己畫的人形，不含影片畫面。
分數公式和容許差距是我們自訂的。檢查結果：三顆參考發球互比 95–97 分；同一顆練習發球從檔案和現場相機量到 60–63 分；同場對手約 87 分，所以分不出是哪位職業選手。
