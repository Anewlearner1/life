# 愛的十六種模樣：MBTI 人格 × 戀愛與人際相處指南

成品：[`mbti-ebook.pdf`](mbti-ebook.pdf)（A5，72 頁）

## 重新產生 PDF

需要 python3 + `pypdf`、node + `playwright`、Noto CJK 字型（`fonts-noto-cjk`）。

```bash
cd mbti-ebook && python3 build.py
```

## 檔案

- `types_nt_nf.py`、`types_sj_sp.py`：16 型人格內容（在愛裡的樣子、相處地雷、溝通技巧、自我成長建議）
- `chapters.py`：前言、族群介紹、應用篇（戀愛、朋友）、練習頁、結語
- `build.py`：排版與目錄頁碼；`render.js`：用 Chromium 輸出 PDF
