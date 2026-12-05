# -*- coding: utf-8 -*-
"""產生《愛的十六種模樣》PDF 電子書。

需求：python3、pypdf、node + playwright、Noto CJK 字型。
用法：python3 build.py   → 產出 mbti-ebook.pdf
"""
import html
import os
import re
import subprocess
import sys

from pypdf import PdfReader, PdfWriter

from chapters import (BOOK_SUBTITLE, BOOK_TITLE, ENDING, EXERCISES, FRIEND_CH,
                      GROUP_ORDER, GROUPS, HOW_TO, LOVE_CH, PREFACE)
from types_nt_nf import TYPES_NT_NF
from types_sj_sp import TYPES_SJ_SP

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, "build")
OUT = os.path.join(HERE, "mbti-ebook.pdf")
TYPES = TYPES_NT_NF + TYPES_SJ_SP

FRIEND_ROWS = {
    "INTJ": "話不多但句句到位，會幫你分析人生難題", "INTP": "能陪你聊最奇怪的話題，從不評判你",
    "ENTJ": "會推你一把，替你爭取機會", "ENTP": "點子王、氣氛製造機，總能帶你玩新花樣",
    "INFJ": "深夜談心的最佳對象，懂你沒說出口的事", "INFP": "溫柔的傾聽者，永遠站在你的感受這邊",
    "ENFJ": "記得每個人的生日，是朋友圈的凝聚者", "ENFP": "熱情的啦啦隊，讓你相信自己做得到",
    "ISTJ": "最守約的朋友，需要幫忙時一定到", "ISFJ": "默默記得你的喜好，照顧你的小細節",
    "ESTJ": "會幫大家把聚會安排得妥妥當當", "ESFJ": "熱心招呼每個人，讓大家都有歸屬感",
    "ISTP": "平常低調，出事時第一個捲袖子幫忙", "ISFP": "溫和好相處，帶你發現生活的小美好",
    "ESTP": "說走就走的冒險夥伴，跟他出門從不無聊", "ESFP": "派對靈魂，讓每個聚會都充滿笑聲",
}

e = html.escape


def mk(key):
    """隱形標記：用來在 PDF 中找出各章節所在頁碼。"""
    return f'<span class="mk">@@{key}@@</span>'


def li(items):
    return "".join(f"<li>{e(x)}</li>" for x in items)


# ─────────────────────────── 樣式 ───────────────────────────
CSS = """
@page { size: A5; }
* { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: 'Noto Serif CJK TC', serif; font-size: 10pt; line-height: 1.8;
       color: #4a3f47; text-align: justify; }
h1, h2, h3, .sans, th, .tag, .chip { font-family: 'Noto Sans CJK TC', sans-serif; }
h1 { font-size: 19pt; color: #6d5566; margin: 0 0 4mm; letter-spacing: .05em; line-height: 1.4; }
h2 { font-size: 12.5pt; color: #8a6b80; margin: 5mm 0 2mm; padding-bottom: 1mm;
     border-bottom: 1.2px dashed #e5cfdc; }
h3 { font-size: 10.5pt; color: #8a6b80; margin: 4mm 0 1mm; }
p { margin: 0 0 2.6mm; }
b, strong { color: #6d5566; }
ul, ol { margin: 0 0 3mm; padding-left: 5mm; }
li { margin-bottom: 1mm; }
.page { break-before: page; }
.mk { font-size: 1px; color: #fff; line-height: 0; }
.pull { font-size: 11pt; color: #9b7290; text-align: center; margin: 5mm 0; line-height: 1.9; }
.sign { text-align: right; color: #a89aa3; margin-top: 8mm; }
.note { background: #fbf3f7; border-radius: 3mm; padding: 3mm 4mm; margin: 4mm 0; font-size: 9.3pt; }
.note b { color: #b07a9d; margin-right: 1mm; }
ul.soft { list-style: none; padding-left: 0; }
ul.soft li { padding-left: 4.5mm; position: relative; }
ul.soft li::before { content: '✿'; position: absolute; left: 0; color: #d9aac6; font-size: 8pt; }
ol.steps { padding-left: 5mm; }
table { width: 100%; border-collapse: separate; border-spacing: 0; margin: 3mm 0 4mm; font-size: 8.8pt;
        line-height: 1.6; text-align: left; border-radius: 2.5mm; overflow: hidden; }
th { background: #f3e4ec; color: #6d5566; font-weight: 700; padding: 1.8mm 2.2mm; }
td { padding: 1.8mm 2.2mm; border-bottom: 1px solid #f1e6ec; vertical-align: top; }
tr:nth-child(odd) td { background: #fdf9fb; }
.tag { display: inline-block; font-size: 7.5pt; padding: .3mm 2mm; border-radius: 5mm; color: #fff;
       white-space: nowrap; }
.tag.NT { background: #8E9CC9; } .tag.NF { background: #C99AB6; }
.tag.SJ { background: #8DB8A5; } .tag.SP { background: #E3B07E; }

/* 目錄 */
.toc h1 { text-align: center; margin-bottom: 6mm; }
.toc .part { font-family: 'Noto Sans CJK TC', sans-serif; font-weight: 700; color: #9b7290;
             margin: 3.5mm 0 1mm; font-size: 9.5pt; }
.toc .row { display: flex; align-items: baseline; font-size: 9pt; line-height: 1.75; }
.toc .row .t { flex: none; }
.toc .row .dots { flex: 1; border-bottom: 1px dotted #d8c4cf; margin: 0 1.5mm; transform: translateY(-1mm); }
.toc .row .n { flex: none; font-family: 'Noto Sans CJK TC', sans-serif; color: #9b7290; }
.toc .row.sub { padding-left: 4mm; font-size: 8.6pt; }

/* 篇章扉頁 */
.divider { height: 160mm; display: flex; flex-direction: column; justify-content: center;
           align-items: center; text-align: center; border-radius: 6mm;
           background: linear-gradient(160deg, #fbeef4, #eef0f9 55%, #eaf4ef); }
.divider .no { font-family: 'Noto Sans CJK TC', sans-serif; letter-spacing: .4em; color: #b591a9;
               font-size: 9pt; }
.divider h1 { font-size: 22pt; margin: 3mm 0 4mm; }
.divider p { max-width: 82mm; color: #7d6b77; font-size: 9.5pt; text-align: center; }

/* 族群頁 */
.group-head { border-radius: 5mm; padding: 9mm 7mm 7mm; margin-bottom: 5mm; color: #fff; }
.group-head .en { font-family: 'Noto Sans CJK TC', sans-serif; letter-spacing: .3em; font-size: 8pt;
                  opacity: .9; }
.group-head h1 { color: #fff; font-size: 21pt; margin: 1mm 0 0; }
.group-cards { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; margin-top: 4mm; }
.gcard { border-radius: 3mm; padding: 3mm 3.5mm; }
.gcard .c { font-family: 'Noto Sans CJK TC', sans-serif; font-weight: 700; font-size: 13pt; }
.gcard .n { font-size: 8.5pt; color: #7d6b77; }
.gcard .tl { font-size: 8.3pt; line-height: 1.55; margin-top: 1mm; }
.kv { display: flex; gap: 3mm; margin-top: 4mm; }
.kv div { flex: 1; border-radius: 3mm; padding: 2.5mm 3mm; font-size: 9pt; text-align: center; }
.kv span { display: block; font-family: 'Noto Sans CJK TC', sans-serif; font-size: 7.5pt; color: #8b7a86; }

/* 類型章節 */
.type-head { position: relative; border-radius: 5mm; padding: 6mm 6mm 5mm; margin-bottom: 4mm; }
.type-head .code { font-family: 'Noto Sans CJK TC', sans-serif; font-weight: 900; font-size: 32pt;
                   line-height: 1; letter-spacing: .06em; color: #fff; }
.type-head .nick { font-family: 'Noto Sans CJK TC', sans-serif; font-size: 12pt; color: #fff;
                   font-weight: 700; margin-top: 1.5mm; }
.type-head .grp { position: absolute; right: 6mm; top: 6mm; font-family: 'Noto Sans CJK TC', sans-serif;
                  font-size: 7.5pt; color: #fff; border: 1px solid rgba(255,255,255,.8);
                  border-radius: 5mm; padding: .3mm 2.5mm; }
.type-head .tl { color: #fff; font-size: 9.5pt; margin-top: 2mm; }
.chips { margin: 0 0 3mm; }
.chip { display: inline-block; font-size: 8pt; padding: .4mm 2.6mm; border-radius: 5mm; margin-right: 1.5mm; }
.cols { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm; margin-top: 3mm; }
.box { border-radius: 3mm; padding: 2.8mm 3.2mm; font-size: 9pt; line-height: 1.65; }
.box h3 { margin: 0 0 1.5mm; font-size: 9.5pt; }
.box ul { padding-left: 4mm; margin: 0; }
.sec-title { font-family: 'Noto Sans CJK TC', sans-serif; font-weight: 700; font-size: 12.5pt;
             margin: 0 0 2.5mm; display: flex; align-items: center; gap: 2mm; }
.sec-title::before { content: ''; width: 2.2mm; height: 5mm; border-radius: 1mm; background: var(--c); }
.needs { border-left: 3px solid var(--c); background: var(--s); padding: 3mm 4mm; border-radius: 0 3mm 3mm 0;
         margin: 3mm 0 2mm; font-size: 9.3pt; }
.needs b { display: block; font-family: 'Noto Sans CJK TC', sans-serif; color: #6d5566; }
.say { margin: 2mm 0 4mm; }
.say div { background: var(--s); border-radius: 4mm 4mm 4mm 1mm; padding: 2mm 3.5mm; margin-bottom: 2mm;
           display: inline-block; font-size: 9.3pt; }
.quote { margin-top: 5mm; text-align: center; color: #8a6b80; font-size: 10.5pt; padding: 5mm 4mm;
         border-top: 1px dashed #e5cfdc; border-bottom: 1px dashed #e5cfdc; }
.quote::before { content: '❝'; display: block; color: var(--c); font-size: 16pt; line-height: 1; }

/* 練習頁 */
.ex { border: 1.2px solid #ecd9e4; border-radius: 3mm; padding: 2.5mm 3.5mm; margin-bottom: 3mm;
      font-size: 9.2pt; break-inside: avoid; }
.ex .q { font-family: 'Noto Sans CJK TC', sans-serif; color: #8a6b80; font-weight: 700; }
.ex .lines { height: 16mm; background: repeating-linear-gradient(transparent 0 7.5mm, #f0e2ea 7.5mm 8mm); }
"""

COVER_CSS = """
@page { size: A5; margin: 0; }
html, body { margin: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.cover { width: 148mm; height: 210mm; position: relative; overflow: hidden;
         background: linear-gradient(165deg, #fdf1f5 0%, #f5eefa 45%, #ecf4f0 100%);
         font-family: 'Noto Sans CJK TC', sans-serif; color: #6d5566; }
.blob { position: absolute; border-radius: 50%; filter: blur(.5mm); opacity: .55; }
.grid16 { position: absolute; left: 50%; top: 40mm; transform: translateX(-50%);
          display: grid; grid-template-columns: repeat(4, 22mm); gap: 2.6mm; }
.grid16 div { height: 13mm; border-radius: 3mm; display: flex; align-items: center; justify-content: center;
              color: #fff; font-weight: 700; font-size: 9.5pt; letter-spacing: .08em; }
.title { position: absolute; left: 0; right: 0; top: 118mm; text-align: center; }
.title .en { font-size: 7.5pt; letter-spacing: .5em; color: #b591a9; }
.title h1 { font-family: 'Noto Serif CJK TC', serif; font-size: 30pt; margin: 3mm 0 2mm; letter-spacing: .12em;
            font-weight: 700; color: #6d5566; }
.title .sub { font-size: 10pt; color: #8a6b80; letter-spacing: .08em; }
.title .line { width: 18mm; height: 1px; background: #d9aac6; margin: 6mm auto; }
.title .desc { font-family: 'Noto Serif CJK TC', serif; font-size: 8.8pt; color: #9a8592; line-height: 1.9; }
.heart { position: absolute; bottom: 14mm; left: 0; right: 0; text-align: center; font-size: 8pt;
         color: #b591a9; letter-spacing: .3em; }
"""


# ─────────────────────────── 組版 ───────────────────────────
def type_section(t):
    g = GROUPS[t["group"]]
    style = f'--c:{g["color"]};--s:{g["soft"]}'
    chips = "".join(f'<span class="chip" style="background:{g["soft"]};color:#6d5566">#{e(k)}</span>'
                    for k in t["keywords"])
    intro = "".join(f"<p>{e(p)}</p>" for p in t["intro"])
    say = "".join(f"<div>{e(s)}</div><br>" for s in t["say"])
    return f"""
<section class="page" style="{style}">{mk(t["code"])}
  <div class="type-head" style="background:linear-gradient(135deg,{g["color"]},{g["color"]}cc)">
    <span class="grp">{g["name"]} {t["group"]}</span>
    <div class="code">{t["code"]}</div>
    <div class="nick">{e(t["nick"])}</div>
    <div class="tl">{e(t["tagline"])}</div>
  </div>
  <div class="chips">{chips}</div>
  {intro}
  <div class="cols">
    <div class="box" style="background:{g["soft"]}"><h3>閃閃發光的地方</h3><ul>{li(t["strengths"])}</ul></div>
    <div class="box" style="background:#f7f3f5"><h3>需要留意的盲點</h3><ul>{li(t["blindspots"])}</ul></div>
  </div>
</section>
<section class="page" style="{style}">
  <div class="sec-title">在愛裡的樣子</div>
  <p>{e(t["love_intro"])}</p>
  <h3>{t["code"]} 表達愛的方式</h3>
  <ul class="soft">{li(t["love_points"])}</ul>
  <div class="needs"><b>他們需要的安全感</b>{e(t["needs"])}</div>
  <div class="sec-title" style="margin-top:5mm">相處地雷</div>
  <ul class="soft">{li(t["landmines"])}</ul>
</section>
<section class="page" style="{style}">
  <div class="sec-title">溝通技巧</div>
  <ul class="soft">{li(t["tips"])}</ul>
  <h3>試著對 {t["code"]} 說</h3>
  <div class="say">{say}</div>
  <div class="sec-title">給 {t["code"]} 的自我成長建議</div>
  <ul class="soft">{li(t["growth"])}</ul>
  <div class="quote">{e(t["quote"])}</div>
</section>"""


def group_section(gk):
    g = GROUPS[gk]
    members = [t for t in TYPES if t["group"] == gk]
    cards = "".join(
        f'<div class="gcard" style="background:{g["soft"]}"><div class="c" style="color:{g["color"]}">{t["code"]}</div>'
        f'<div class="n">{e(t["nick"])}</div><div class="tl">{e(t["tagline"])}</div></div>' for t in members)
    return f"""
<section class="page">{mk("G" + gk)}
  <div class="group-head" style="background:linear-gradient(135deg,{g["color"]},{g["color"]}bb)">
    <div class="en">{g["en"].upper()} · {gk}</div><h1>{g["name"]}</h1>
  </div>
  <p>{e(g["desc"])}</p>
  <div class="kv">
    <div style="background:{g["soft"]}"><span>愛的核心</span>{e(g["love"])}</div>
    <div style="background:{g["soft"]}"><span>相處關鍵字</span>{e(g["key"])}</div>
  </div>
  <div class="group-cards">{cards}</div>
</section>""" + "".join(type_section(t) for t in members)


def divider(key, no, title, desc):
    return f"""<section class="page">{mk(key)}<div class="divider">
  <div class="no">{no}</div><h1>{title}</h1><p>{desc}</p></div></section>"""


def toc_html(pages):
    def row(title, key, sub=False):
        n = pages.get(key, "")
        return (f'<div class="row{" sub" if sub else ""}"><span class="t">{title}</span>'
                f'<span class="dots"></span><span class="n">{n}</span></div>')
    out = ['<section class="page toc"><h1>目錄</h1>',
           row("前言　寫給想更懂彼此的你", "PREFACE"),
           '<div class="part">第一部　認識 MBTI</div>', row("四個字母，四種偏好", "HOWTO", True),
           '<div class="part">第二部　十六型人格在愛裡的樣子</div>']
    for gk in GROUP_ORDER:
        g = GROUPS[gk]
        out.append(row(f'{g["name"]}（{gk}）', "G" + gk, True))
        for t in TYPES:
            if t["group"] == gk:
                out.append(row(f'　{t["code"]}　{t["nick"]}', t["code"], True))
        if gk == "NF":
            out.append('</section><section class="page toc">')
    out.append('<div class="part">第三部　關係應用篇</div>')
    out.append(row("第一章　戀愛與伴侶", "LOVE", True))
    for i, (title, _) in enumerate(LOVE_CH):
        out.append(row(f"　{title}", f"L{i}", True))
    out.append(row("第二章　朋友與社交", "FRIEND", True))
    for i, (title, _) in enumerate(FRIEND_CH):
        out.append(row(f"　{title}", f"F{i}", True))
    out.append(row("第三章　一起寫的練習頁", "EX", True))
    out.append(row("結語　每一種愛，都值得被看見", "END"))
    out.append("</section>")
    return "".join(out)


def friend_table():
    rows = "".join(
        f'<tr><td><span class="tag {t["group"]}">{t["code"]}</span></td><td>{e(t["nick"])}</td>'
        f'<td>{e(FRIEND_ROWS[t["code"]])}</td></tr>' for t in TYPES)
    return (f'<p>每一種類型都是很棒的朋友，只是「好」的方式不一樣。找找看你身邊的朋友是哪一種？</p>'
            f'<table class="grid"><tr><th style="width:17mm">類型</th><th style="width:16mm">暱稱</th>'
            f'<th>當朋友時的樣子</th></tr>{rows}</table>')


def body_html(pages):
    parts = [f'<section>{mk("PREFACE")}<h1>前言</h1><h2 style="border:0;margin-top:0">寫給想更懂彼此的你</h2>{PREFACE}</section>',
             toc_html(pages),
             divider("P1", "PART ONE", "第一部　認識 MBTI", "四個字母不是框架，而是一本翻譯字典。"),
             f'<section class="page">{mk("HOWTO")}<h1>認識 MBTI</h1>{HOW_TO}</section>',
             divider("P2", "PART TWO", "第二部　十六型人格<br>在愛裡的樣子",
                     "分析家、外交家、守護者、探險家——四個族群，十六種愛人的方式。")]
    parts += [group_section(gk) for gk in GROUP_ORDER]
    parts.append(divider("P3", "PART THREE", "第三部　關係應用篇", "把理解變成行動：戀愛、友誼，以及一起寫的練習。"))
    parts.append(f'<section class="page">{mk("LOVE")}<h1>第一章　戀愛與伴侶</h1>')
    for i, (title, content) in enumerate(LOVE_CH):
        cls = ' class="page"' if i else ""
        parts.append(f'<div{cls}>{mk(f"L{i}")}<h2>{title}</h2>{content}</div>')
    parts.append("</section>")
    parts.append(f'<section class="page">{mk("FRIEND")}<h1>第二章　朋友與社交</h1>')
    for i, (title, content) in enumerate(FRIEND_CH):
        cls = ' class="page"' if i else ""
        parts.append(f'<div{cls}>{mk(f"F{i}")}<h2>{title}</h2>{content or friend_table()}</div>')
    parts.append("</section>")
    ex = "".join(f'<div class="ex"><div class="q">{i + 1}. {e(q)}</div><div class="lines"></div></div>'
                 for i, q in enumerate(EXERCISES))
    parts.append(f'<section class="page">{mk("EX")}<h1>第三章　一起寫的練習頁</h1>'
                 f'<p>找一個安靜的時間，和伴侶或好朋友各自寫下答案，再交換閱讀。沒有標準答案，只有更靠近彼此的機會。</p>{ex}</section>')
    parts.append(f'<section class="page">{mk("END")}<h1>結語</h1><h2 style="border:0;margin-top:0">每一種愛，都值得被看見</h2>{ENDING}</section>')
    return f'<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><style>{CSS}</style></head><body>{"".join(parts)}</body></html>'


def cover_html():
    colors = {k: GROUPS[k]["color"] for k in GROUPS}
    tiles = "".join(f'<div style="background:{colors[t["group"]]}">{t["code"]}</div>' for t in TYPES)
    blobs = ('<div class="blob" style="width:70mm;height:70mm;background:#f4cfe0;left:-20mm;top:-15mm"></div>'
             '<div class="blob" style="width:60mm;height:60mm;background:#d5dcf2;right:-18mm;top:85mm"></div>'
             '<div class="blob" style="width:80mm;height:80mm;background:#d4eadf;left:-25mm;bottom:-35mm"></div>')
    return f"""<!DOCTYPE html><html lang="zh-Hant"><head><meta charset="utf-8"><style>{COVER_CSS}</style></head>
<body><div class="cover">{blobs}<div class="grid16">{tiles}</div>
<div class="title"><div class="en">SIXTEEN WAYS OF LOVE</div><h1>{BOOK_TITLE}</h1>
<div class="sub">{BOOK_SUBTITLE}</div><div class="line"></div>
<div class="desc">十六種性格，十六種愛人的方式<br>讀懂彼此的語言，讓愛被好好接住</div></div>
<div class="heart">♡　MBTI RELATIONSHIP GUIDE　♡</div></div></body></html>"""


def render(html_text, name, mode=""):
    hp, pp = os.path.join(BUILD, name + ".html"), os.path.join(BUILD, name + ".pdf")
    with open(hp, "w", encoding="utf-8") as f:
        f.write(html_text)
    subprocess.run(["node", os.path.join(HERE, "render.js"), hp, pp] + ([mode] if mode else []), check=True)
    return pp


def find_pages(pdf_path):
    pages = {}
    for i, page in enumerate(PdfReader(pdf_path).pages, start=1):
        for key in re.findall(r"@@(\w+)@@", page.extract_text() or ""):
            pages.setdefault(key, i)
    return pages


def main():
    os.makedirs(BUILD, exist_ok=True)
    cover = render(cover_html(), "cover", "cover")
    # 第一次排版取得頁碼，第二次把頁碼填進目錄
    pages = find_pages(render(body_html({}), "body"))
    body = render(body_html(pages), "body")
    if find_pages(body) != pages:
        sys.exit("目錄頁碼不一致，請檢查排版")
    missing = [k for k in ["PREFACE", "END"] + [t["code"] for t in TYPES] if k not in pages]
    if missing:
        sys.exit(f"找不到章節標記：{missing}")
    w = PdfWriter()
    for p in (cover, body):
        w.append(p)
    w.add_metadata({"/Title": f"{BOOK_TITLE}：{BOOK_SUBTITLE}", "/Subject": "MBTI 人際與戀愛相處指南"})
    with open(OUT, "wb") as f:
        w.write(f)
    print(f"完成：{OUT}，共 {len(PdfReader(OUT).pages)} 頁")


if __name__ == "__main__":
    main()
