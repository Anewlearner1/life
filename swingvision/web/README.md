# 發球動作分析（網頁版）

整個分析都在瀏覽器裡跑，影片不上傳。

- `core.js`：純計算（找拋球、關鍵時刻、八項數字、重力拋物線找球、落地時間換算球速）
- `engine.js`：讀影片畫面、MediaPipe Pose、球的偵測
- `app.js` / `index.html` / `style.css`：介面
- `demo/`：兩顆示範發球（由這個網頁自己的引擎分析出來）
- `vendor/`、`models/`：MediaPipe Tasks Vision 0.10.14 與 pose_landmarker_full（Apache 2.0）。
  `pose_full.txt` 是模型的 base64，因為頁面主機不提供 `.bin` / `.task` 檔。

本機試跑：在這個資料夾執行 `python3 -m http.server 8000`，打開 http://localhost:8000 。
