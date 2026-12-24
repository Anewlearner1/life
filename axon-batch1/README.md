# AXON 核心訓練 Batch 1–5（EP01–EP50）

AXON Engine V1.0 的延伸模組，產生 50 支直式核心訓練短片：1080 × 1920、30 fps、45–60 秒、英文女聲、英中雙語字幕。腳本與分鏡見 [EP01–10](STORYBOARD.md)、[EP11–20](STORYBOARD-batch2.md)、[EP21–30](STORYBOARD-batch3.md)、[EP31–40](STORYBOARD-batch4.md)、[EP41–50](STORYBOARD-batch5.md)，字幕檔在 `srt/`。

## 重新產生

需要 Node.js、Chromium、FFmpeg、Noto Sans CJK、Liberation Sans，以及解壓後的 AXON Engine V1.0（本資料夾沒有包含它）。

```sh
ln -s /path/to/AXON axon          # 解壓後的引擎根目錄
(cd axon && npm ci)
ln -s axon/node_modules node_modules
python3 -m venv .venv && .venv/bin/pip install edge-tts numpy

node tools/plan.mjs lines
.venv/bin/python -I tools/voice.py build/lines.json build/voice   # 英文台詞會傳到微軟語音服務
node tools/plan.mjs docs          # 分鏡、SRT、時間軸
node tools/verify.mjs             # 逐格驗收；加上 EP11,EP12 可只驗部分集數並平行執行
node tools/render.mjs stills      # 每個鏡頭一張靜態圖
node tools/render.mjs video EP01  # 無聲影片
.venv/bin/python -I tools/audio.py EP01   # 配音、配樂、封裝到 output/
.venv/bin/python -I tools/probe.py        # 50 支都完成後檢查規格
```

Chromium 路徑可用 `AXON_CHROMIUM` 指定。若在攔截 TLS 的代理後面，配音前設定 `SSL_CERT_FILE`。

## 修改內容

- 台詞、鏡頭、動作目標：`src/episodes.mjs`（EP01–10）、`src/batch2.mjs`（EP11–20）、`src/batch3.mjs`（EP21–30）、`src/batch4.mjs`（EP31–40）、`src/batch5.mjs`（EP41–50）。改台詞後從 `plan.mjs lines` 重跑，長度會跟著配音自動調整。
- 姿勢與呼吸、骨盆、腿部動作：`src/rig.mjs`；捲腹與臀橋在 `src/poses-b4.mjs`，熊式、登山者與斜拉在 `src/poses-b5.mjs`。
- 版面、材質、鏡位：`src/scene.mjs`。

## 解剖模型

`assets/core-muscles.glb`（橫膈膜、腹橫肌、腹直肌、腹內外斜肌、多裂肌、腰方肌、臀大肌、豎脊肌）由 `tools/extract_core_muscles.py` 從 [Z-Anatomy](https://github.com/LluisV/Z-Anatomy) 提交 `6c7f9016` 的 `MuscularSystem100.fbx` 萃取並簡化（需 `bpy`）。作者 Gauthier Kervyn 與貢獻者，授權 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。該 GLB 與用它算出的影片沿用相同授權：發布時請在貼文附上署名與授權連結。

## 限制

- 動作與台詞尚未經物理治療師或醫師審核。
- 肌肉亮色是教學示意，不代表肌電或用力程度。呼吸、腹壁內收、肋骨擴張為示意性變形，幅度有放大。
- 手指為固定姿勢；驗收不含全身網格自交。
