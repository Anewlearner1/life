"""Pass 5: draw the SwingVision-style overlay and encode the final MP4.

Usage: python render.py <frames_dir> <analysis.json> <source_video> <out.mp4> [pose.json form.json]
"""
import json, math, subprocess, sys, glob
import numpy as np
import cv2
sys.path.insert(0, __file__.rsplit('/', 1)[0])
from analyze import court_xy
from posture_overlay import Posture
from PIL import Image, ImageDraw, ImageFont, ImageFilter

frames_dir, ana_path, src, out = sys.argv[1:5]
A = json.load(open(ana_path))
N, FPS = A['n'], A['fps']
ball, near, far = A['ball'], A['near'], A['far']
events, rallies = A['events'], A['rallies']
files = sorted(glob.glob(f'{frames_dir}/all_*.png'))[:N]
W, H = 1920, 1080
POSES = json.load(open(sys.argv[5])) if len(sys.argv) > 5 else {}
FORMS = json.load(open(sys.argv[6]))['serves'] if len(sys.argv) > 6 else []

FONT_LAT = '/usr/share/fonts/opentype/inter/InterDisplay-Bold.otf'
FONT_LAT_R = '/usr/share/fonts/opentype/inter/Inter-Medium.otf'
FONT_CJK = '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc'
_fc = {}


def font(path, size):
    k = (path, size)
    if k not in _fc:
        _fc[k] = ImageFont.truetype(path, size)
    return _fc[k]


ACCENT = (198, 255, 46)      # tennis-ball green
WHITE = (255, 255, 255)
PANEL = (12, 16, 24)
RED = (255, 77, 77)
BLUE = (80, 170, 255)

KIND = {'forehand': ('正手', 'FOREHAND'), 'backhand': ('反手', 'BACKHAND'),
        'volley': ('截擊', 'VOLLEY'), 'serve': ('發球', 'SERVE'),
        'smash': ('扣殺', 'SMASH')}

hits = [e for e in events if e['type'] == 'hit']
bounces = [e for e in events if e['type'] == 'bounce']
for r in rallies:
    r['start'] = min(r['start'], *(s['frame'] for s in r['shots']))


def ease(t):
    t = min(max(t, 0.0), 1.0)
    return 1 - (1 - t) ** 3


def rrect(d, box, r, fill, outline=None, width=1):
    d.rounded_rectangle(box, r, fill=fill, outline=outline, width=width)


# ---------------------------------------------------------------- minimap
MM_W, MM_H = 250, 470               # court drawing size (doubles court 10.97 x 23.77 m + margin)
MM_X, MM_Y = W - MM_W - 40, H - MM_H - 40
SC = 17.0                           # px per metre


def mm(cx, cy):
    """court coords (lateral m, metres from net, + = our side) -> minimap px"""
    return MM_X + MM_W / 2 + cx * SC, MM_Y + MM_H / 2 + cy * SC


def draw_minimap(d, f):
    rrect(d, (MM_X - 18, MM_Y - 48, MM_X + MM_W + 18, MM_Y + MM_H + 18), 22, PANEL + (190,))
    d.text((MM_X, MM_Y - 40), '落點地圖', font=font(FONT_CJK, 22), fill=WHITE)
    d.text((MM_X + 98, MM_Y - 36), 'COURT MAP', font=font(FONT_LAT_R, 16), fill=(170, 180, 190))
    # court surface
    x0, y0 = mm(-5.485, -11.885)
    x1, y1 = mm(5.485, 11.885)
    d.rectangle((x0, y0, x1, y1), fill=(40, 90, 160, 230))
    lc = (235, 240, 245, 255)
    d.rectangle((x0, y0, x1, y1), outline=lc, width=2)
    sx0, _ = mm(-4.115, 0); sx1, _ = mm(4.115, 0)
    d.line((sx0, y0, sx0, y1), fill=lc, width=2); d.line((sx1, y0, sx1, y1), fill=lc, width=2)
    for s in (-6.4, 6.4):
        _, yy = mm(0, s); d.line((sx0, yy, sx1, yy), fill=lc, width=2)
    cx_, ya = mm(0, -6.4); _, yb = mm(0, 6.4)
    d.line((cx_, ya, cx_, yb), fill=lc, width=2)
    _, yn = mm(0, 0)
    d.line((x0 - 8, yn, x1 + 8, yn), fill=(255, 255, 255, 255), width=4)
    # bounces so far
    for e in bounces:
        if e['frame'] <= f:
            bx, by = mm(*e['court'])
            age = f - e['frame']
            c = (120, 255, 120) if e['in'] else RED
            if age < 15:
                rr = 6 + age * 1.2
                d.ellipse((bx - rr, by - rr, bx + rr, by + rr), outline=c + (int(255 * (1 - age / 15)),), width=2)
            d.ellipse((bx - 6, by - 6, bx + 6, by + 6), fill=ACCENT + (255,), outline=(20, 20, 20, 255))
    # our contact points
    for e in hits:
        if e['frame'] <= f:
            hx, hy = mm(*e['player_court'])
            d.ellipse((hx - 9, hy - 9, hx + 9, hy + 9), fill=(255, 255, 255, 235))
            d.text((hx, hy), KIND[e['kind']][1][0], font=font(FONT_LAT, 12), fill=(20, 20, 20), anchor='mm')
    # live players
    for box, col, lab in ((near[f], ACCENT, '你'), (far[f], BLUE, '對手')):
        if box is None:
            continue
        cxm, cym = court_xy((box[0] + box[2]) / 2, box[3])
        if lab == '對手':
            cym = min(max(cym, -13.0), -1.0)
        else:
            cym = min(max(cym, 0.5), 14.0)
        cxm = min(max(cxm, -7.0), 7.0)
        px, py = mm(cxm, cym)
        d.ellipse((px - 11, py - 11, px + 11, py + 11), fill=col + (255,), outline=(15, 15, 15, 255), width=2)


# ---------------------------------------------------------------- HUD
def current_rally(f):
    for i, r in enumerate(rallies):
        if r['start'] - 5 <= f <= r['end']:
            return i, r
    return None, None


def draw_hud(d, f):
    rrect(d, (36, 36, 470, 196), 24, PANEL + (190,))
    d.text((62, 52), 'AI 網球分析', font=font(FONT_CJK, 26), fill=WHITE)
    d.ellipse((410, 60, 426, 76), fill=(255, 60, 60, 255) if (f // 15) % 2 == 0 else (120, 30, 30, 255))
    d.text((376, 68), 'REC', font=font(FONT_LAT, 16), fill=(230, 230, 230), anchor='rm')
    ri, r = current_rally(f)
    done = [s for s in (r['shots'] if r else []) if s['frame'] <= f]
    if r is None:                                # show last finished rally
        prev = [x for x in rallies if x['end'] < f]
        r = prev[-1] if prev else None
        ri = rallies.index(r) if r else None
        done = r['shots'] if r else []
    rally_lbl = f'{ri + 1}' if ri is not None else '-'
    t = (min(f, r['end']) - r['start']) / FPS if r and f >= r['start'] else 0.0
    cols = [('回合', 'RALLY', rally_lbl), ('擊球數', 'SHOTS', str(len(done))), ('時間', 'TIME', f'{t:0.1f}s')]
    for i, (zh, en, val) in enumerate(cols):
        x = 62 + i * 140
        d.text((x, 98), val, font=font(FONT_LAT, 52), fill=ACCENT if i == 1 else WHITE)
        d.text((x, 160), zh, font=font(FONT_CJK, 18), fill=(190, 198, 205))
        d.text((x + 8 + 18 * len(zh), 163), en, font=font(FONT_LAT_R, 13), fill=(130, 140, 150))
    # shot timeline dots for the rally
    if r:
        x = 62
        for s in r['shots']:
            on = s['frame'] <= f
            c = (ACCENT if s['who'] == 'me' else BLUE) + ((255,) if on else (70,))
            d.ellipse((x, 210, x + 14, 224), fill=c)
            x += 22


def draw_shot_card(d, f):
    last = [e for e in hits if e['frame'] <= f and f - e['frame'] < 75]
    if not last:
        return
    e = last[-1]
    age = f - e['frame']
    slide = ease(age / 8) if age < 60 else 1 - ease((age - 60) / 15)
    x1 = W - 40
    x0 = x1 - 420
    off = (1 - slide) * 460
    x0 += off; x1 += off
    a = int(230 * slide)
    rrect(d, (x0, 36, x1, 236), 24, PANEL + (a,))
    d.rectangle((x0, 60, x0 + 6, 212), fill=ACCENT + (a,))
    zh, en = KIND[e['kind']]
    d.text((x0 + 32, 52), zh, font=font(FONT_CJK, 44), fill=WHITE + (int(255 * slide),))
    d.text((x0 + 40 + 44 * len(zh), 66), en, font=font(FONT_LAT, 22), fill=(170, 180, 190, int(255 * slide)))
    sp = e.get('speed')
    shown = '—' if not sp else str(int(round(sp * ease(age / 18))))
    d.text((x0 + 30, 112), shown, font=font(FONT_LAT, 92), fill=ACCENT + (int(255 * slide),))
    tw = d.textlength(shown, font=font(FONT_LAT, 92))
    d.text((x0 + 44 + tw, 168), 'km/h', font=font(FONT_LAT, 30), fill=WHITE + (int(255 * slide),))
    d.text((x0 + 44 + tw, 140), '估計球速', font=font(FONT_CJK, 18), fill=(170, 180, 190, int(255 * slide)))


def corner_box(d, box, col, label, sub=None):
    x0, y0, x1, y1 = box
    L = max(14, (x1 - x0) * 0.22)
    w = 4
    for (ax, ay, sx, sy) in ((x0, y0, 1, 1), (x1, y0, -1, 1), (x0, y1, 1, -1), (x1, y1, -1, -1)):
        d.line((ax, ay, ax + sx * L, ay), fill=col + (255,), width=w)
        d.line((ax, ay, ax, ay + sy * L), fill=col + (255,), width=w)
    fz = font(FONT_CJK, 22)
    tw = d.textlength(label, font=fz) + (d.textlength(sub, font=font(FONT_LAT, 18)) + 10 if sub else 0)
    cx = (x0 + x1) / 2
    rrect(d, (cx - tw / 2 - 12, y0 - 44, cx + tw / 2 + 12, y0 - 12), 14, col + (235,))
    d.text((cx - tw / 2, y0 - 40), label, font=fz, fill=(15, 15, 15))
    if sub:
        d.text((cx - tw / 2 + d.textlength(label, font=fz) + 10, y0 - 37), sub, font=font(FONT_LAT, 18), fill=(15, 15, 15))


def draw_players(d, f):
    if near[f]:
        last = [e for e in hits if e['frame'] <= f]
        sub = f"{last[-1]['speed']} km/h" if last and last[-1].get('speed') else None
        corner_box(d, near[f], ACCENT, '你', sub)
    if far[f]:
        b = far[f]
        pad = 6
        corner_box(d, (b[0] - pad, b[1] - pad, b[2] + pad, b[3] + pad), BLUE, '對手')


def draw_ball(layer, f, trail=14):
    d = ImageDraw.Draw(layer)
    pts = [(k, ball[k]) for k in range(max(0, f - trail), f + 1) if ball[k] is not None]
    seg = []
    for (k0, p0), (k1, p1) in zip(pts, pts[1:]):
        if k1 - k0 > 1 or any(h['frame'] in (k0, k1) and False for h in hits):
            continue
        a = (k1 - (f - trail)) / trail
        seg.append((p0, p1, a))
    glow = Image.new('RGBA', layer.size, (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for p0, p1, a in seg:
        gd.line((*p0, *p1), fill=ACCENT + (int(160 * a),), width=int(4 + 12 * a))
    glow = glow.filter(ImageFilter.GaussianBlur(6))
    layer.alpha_composite(glow)
    for p0, p1, a in seg:
        d.line((*p0, *p1), fill=(240, 255, 190, int(255 * a)), width=int(2 + 5 * a))
    if ball[f] is not None:
        x, y = ball[f]
        d.ellipse((x - 9, y - 9, x + 9, y + 9), outline=ACCENT + (255,), width=3)
        d.ellipse((x - 3, y - 3, x + 3, y + 3), fill=WHITE + (255,))


def draw_events(d, f):
    for e in bounces:
        age = f - e['frame']
        if 0 <= age < 36:
            x, y = e['x'], e['y'] + 6
            for k in range(2):
                rr = 10 + (age + k * 8) * 2.2
                al = max(0, int(255 * (1 - (age + k * 8) / 44)))
                d.ellipse((x - rr, y - rr * 0.28, x + rr, y + rr * 0.28), outline=ACCENT + (al,), width=3)
            if age < 30:
                tag = 'IN' if e['in'] else 'OUT'
                c = (90, 230, 120) if e['in'] else RED
                al = int(255 * min(1, (30 - age) / 8))
                rrect(d, (x - 34, y - 70, x + 34, y - 36), 12, c + (al,))
                d.text((x, y - 53), tag, font=font(FONT_LAT, 22), fill=(10, 10, 10, al), anchor='mm')
    for e in hits:
        age = f - e['frame']
        if 0 <= age < 14:
            x, y = e['x'], e['y']
            rr = 12 + age * 6
            d.ellipse((x - rr, y - rr, x + rr, y + rr), outline=WHITE + (int(255 * (1 - age / 14)),), width=4)


def overlay(img, f, extra=None, big=False):
    layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    draw_ball(layer, f)
    d = ImageDraw.Draw(layer)
    draw_events(d, f)
    draw_players(d, f)
    POSTURE.draw(d, f, big=big)
    draw_hud(d, f)
    draw_shot_card(d, f)
    POSTURE.draw_phase_strip(d, f, W)
    POSTURE.draw_form_card(d, f, ease)
    draw_minimap(d, f)
    if extra:
        extra(d)
    base = Image.fromarray(cv2.cvtColor(img, cv2.COLOR_BGR2RGB)).convert('RGBA')
    base.alpha_composite(layer)
    return base.convert('RGB')


# ---------------------------------------------------------------- summary card
def summary(base_img, t):
    me = [e for e in hits]
    speeds = [e['speed'] for e in me if e.get('speed')]
    gs = [e['speed'] for e in me if e.get('speed') and e['kind'] != 'serve']
    longest = max(len(r['shots']) for r in rallies) if rallies else 0
    img = base_img.filter(ImageFilter.GaussianBlur(14)).convert('RGBA')
    dark = Image.new('RGBA', (W, H), (6, 10, 16, int(200 * ease(t))))
    img.alpha_composite(dark)
    ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    a = int(255 * ease(t * 1.5))
    d.text((120, 90), '本段分析總結', font=font(FONT_CJK, 64), fill=WHITE + (a,))
    d.text((122, 172), 'SESSION SUMMARY', font=font(FONT_LAT, 28), fill=ACCENT + (a,))
    cards = [
        ('總擊球', 'TOTAL SHOTS', str(len(me)), ''),
        ('最長回合', 'LONGEST RALLY', str(longest), '拍'),
        ('最快球速', 'TOP SPEED', str(max(speeds)) if speeds else '—', 'km/h'),
        ('平均抽球', 'AVG GROUNDSTROKE', str(round(sum(gs) / len(gs))) if gs else '—', 'km/h'),
    ]
    for i, (zh, en, v, unit) in enumerate(cards):
        x = 120 + i * 300
        tt = ease((t - 0.1 * i) * 2)
        y = 260 + (1 - tt) * 40
        rrect(d, (x, y, x + 270, y + 200), 24, (255, 255, 255, int(22 * tt)), outline=(255, 255, 255, int(60 * tt)), width=2)
        d.text((x + 24, y + 20), zh, font=font(FONT_CJK, 26), fill=WHITE + (int(255 * tt),))
        d.text((x + 24, y + 54), en, font=font(FONT_LAT_R, 15), fill=(160, 170, 180, int(255 * tt)))
        d.text((x + 24, y + 86), v, font=font(FONT_LAT, 78), fill=ACCENT + (int(255 * tt),))
        tw = d.textlength(v, font=font(FONT_LAT, 78))
        d.text((x + 34 + tw, y + 140), unit, font=font(FONT_CJK if unit == '拍' else FONT_LAT, 26), fill=WHITE + (int(255 * tt),))
    # shot breakdown bars
    kinds = [k for k in KIND if any(e['kind'] == k for e in me)] or ['forehand']
    tt = ease((t - 0.4) * 2)
    d.text((120, 520), '擊球類型', font=font(FONT_CJK, 30), fill=WHITE + (int(255 * tt),))
    for i, k in enumerate(kinds):
        cnt = sum(1 for e in me if e['kind'] == k)
        sp = [e['speed'] for e in me if e['kind'] == k and e.get('speed')]
        y = 580 + i * 78
        zh, en = KIND[k]
        d.text((120, y), zh, font=font(FONT_CJK, 30), fill=WHITE + (int(255 * tt),))
        d.text((190, y + 8), en, font=font(FONT_LAT_R, 16), fill=(160, 170, 180, int(255 * tt)))
        bw = 520 * cnt / max(1, len(me)) * tt
        rrect(d, (330, y + 2, 330 + 520, y + 40), 12, (255, 255, 255, int(25 * tt)))
        if bw > 1:
            rrect(d, (330, y + 2, 330 + max(bw, 24), y + 40), 12, ACCENT + (int(255 * tt),))
        d.text((870, y), f'{cnt}', font=font(FONT_LAT, 34), fill=WHITE + (int(255 * tt),))
        d.text((920, y + 6), (f'{sp[0]} km/h' if sp else '—'), font=font(FONT_LAT_R, 24), fill=(180, 190, 200, int(255 * tt)))
    d.text((120, 1000), '球速為單鏡頭估計值（依球體大小與球員位置推算），僅供參考',
           font=font(FONT_CJK, 22), fill=(150, 160, 170, int(255 * tt)))
    img.alpha_composite(ov)
    # big court with all events
    global MM_X, MM_Y, SC
    sv = (MM_X, MM_Y, SC)
    MM_X, MM_Y = 1380, 300
    tt2 = ease((t - 0.3) * 2)
    if tt2 > 0:
        layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        draw_minimap(ImageDraw.Draw(layer), N - 1)
        layer.putalpha(layer.getchannel('A').point(lambda v: int(v * tt2)))
        img.alpha_composite(layer)
    MM_X, MM_Y, SC = sv
    return img.convert('RGB')


def replay_banner(d, text='精彩重播  REPLAY  0.3x'):
    rrect(d, (W / 2 - 220, 960, W / 2 + 220, 1030), 20, (255, 60, 60, 230))
    d.text((W / 2, 995), text, font=font(FONT_CJK, 30), fill=WHITE, anchor='mm')


_cmp = __import__('os').environ.get('COMPARE')          # form.json of an earlier session to compare against
POSTURE = Posture(POSES, FORMS, lambda k, sz: font({'cjk': FONT_CJK, 'lat': FONT_LAT, 'latr': FONT_LAT_R}[k], sz),
                  json.load(open(_cmp))['serves'] if _cmp else None)


def read_frame_pil(f):
    return Image.fromarray(cv2.cvtColor(cv2.imread(files[max(0, min(N - 1, f))]), cv2.COLOR_BGR2RGB))


def posture_replay(write):
    """0.5x replay of the best-scored serve/smash with skeleton; freezes on trophy & contact."""
    if not FORMS:
        return
    serves = [m for m in FORMS if m['kind'] == 'serve'] or FORMS
    m = max(serves, key=lambda m: (m['score'], m.get('speed') or 0))
    zh = '發球' if m['kind'] == 'serve' else '扣殺'
    banner = lambda d: replay_banner(d, f'{zh}姿勢重播  0.5x')
    freeze = {m.get('trophy_frame'): ('獎盃姿勢', f"膝蓋 {m.get('knee', '-')}°  ·  蓄力最低點"),
              m['contact_frame']: ('擊球點', f"手肘 {m.get('elbow', '-')}°  ·  高度 {m['contact']:.2f} m")}
    a, b = max(0, m['release_frame'] - 8), min(N, m['contact_frame'] + 16)
    # fixed zoom window around the player (+ ball apex) for the whole replay, 16:9
    boxes = [near[f] for f in range(a, b) if near[f]]
    x0 = min(bb[0] for bb in boxes); x1 = max(bb[2] for bb in boxes)
    y0 = min(bb[1] for bb in boxes); y1 = max(bb[3] for bb in boxes)
    ch = max((y1 - y0) * 1.75, 300); cw = ch * W / H          # player fills ~55 % of the height
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2 - (y1 - y0) * 0.15  # leave room above for racket / contact
    zx0 = min(max(cx - cw / 2, 0), W - cw); zy0 = min(max(cy - ch / 2, 0), H - ch)
    sc = W / cw
    tf = lambda x, y: ((x - zx0) * sc, (y - zy0) * sc)

    def zoomed(f, label=None):
        img = read_frame_pil(f).crop((int(zx0), int(zy0), int(zx0 + cw), int(zy0 + ch))).resize((W, H), Image.LANCZOS)
        layer = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(layer)
        POSTURE.draw(d, f, big=True, tf=tf)
        if ball[f]:
            bx, by = tf(*ball[f])
            d.ellipse((bx - 16, by - 16, bx + 16, by + 16), outline=ACCENT + (255,), width=4)
        POSTURE.draw_phase_strip(d, f, W)
        banner(d)
        if label:
            POSTURE.freeze_label(d, W, H, *label)
        img = img.convert('RGBA'); img.alpha_composite(layer)
        return img.convert('RGB').tobytes()

    for f in range(a, b):
        fr = zoomed(f)
        write(fr); write(fr)
        if f in freeze:
            fz = zoomed(f, freeze[f])
            for _ in range(int(FPS * 1.4)):
                write(fz)


# ---------------------------------------------------------------- encode
if __import__('os').environ.get('PREVIEW'):
    for f in map(int, __import__('os').environ['PREVIEW'].split(',')):
        overlay(cv2.imread(files[f]), f).save(f'{out}_{f}.jpg', quality=85)
    summary(overlay(cv2.imread(files[N - 1]), N - 1), 2.0).save(f'{out}_summary.jpg', quality=85)
    if FORMS and __import__('os').environ.get('ZOOM'):
        class _W:
            n = 0
            def __call__(self, b):
                self.n += 1
                if self.n in (20, 40, 75, 120):
                    Image.frombytes('RGB', (W, H), b).save(f'{out}_zoom{self.n}.jpg', quality=85)
        posture_replay(_W())
    if FORMS:
        POSTURE.report(overlay(cv2.imread(files[N - 1]), N - 1), 2.0, ease, W, H, read_frame_pil).save(f'{out}_report.jpg', quality=85)
    sys.exit()
# first AAC audio track of the source (iPhone clips also carry an undecodable spatial-audio track)
_aud = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=index,codec_name',
                       '-of', 'csv=p=0', src], capture_output=True, text=True).stdout.split()
_aac = [l.split(',')[0] for l in _aud if l.endswith(',aac')]
proc = subprocess.Popen(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}',
                         '-r', f'{FPS}', '-i', '-', '-i', src, '-map', '0:v', '-map', f'1:{_aac[0]}' if _aac else '1:a:0',
                         '-c:v', 'libx264', '-preset', 'medium', '-crf', '21', '-pix_fmt', 'yuv420p',
                         '-c:a', 'aac', '-b:a', '160k', '-af', 'apad', '-shortest',
                         '-movflags', '+faststart', out], stdin=subprocess.PIPE)
last = None
for f in range(N):
    img = cv2.imread(files[f])
    last = overlay(img, f)
    proc.stdin.write(last.tobytes())
    if f % 100 == 0:
        print('frame', f, flush=True)

# slow-motion replay of the fastest groundstroke (frame-repeat 3x, with 1-frame blending)
best = max([e for e in hits if e.get('speed') and e['kind'] != 'serve'], key=lambda e: e['speed'], default=None)
if best:
    a, b = max(0, best['frame'] - 22), min(N - 1, best['frame'] + 26)
    prev = None
    for f in range(a, b + 1):
        cur = np.asarray(overlay(cv2.imread(files[f]), f, replay_banner)).astype(np.float32)
        if prev is None:
            prev = cur
        for k in range(3):
            w = (k + 1) / 3
            fr = (prev * (1 - w) + cur * w).astype(np.uint8)
            proc.stdin.write(fr.tobytes())
        prev = cur

posture_replay(proc.stdin.write)

# summary card (4.5 s) + posture report (6 s)
for k in range(int(FPS * 4.5)):
    proc.stdin.write(summary(last, k / FPS / 1.2).tobytes())
if FORMS:
    for k in range(int(FPS * 6)):
        proc.stdin.write(POSTURE.report(last, k / FPS / 1.2, ease, W, H, read_frame_pil).tobytes())
proc.stdin.close()
proc.wait()
print('done', out)
