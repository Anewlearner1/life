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
