"""Posture (pose) drawing helpers for render.py: skeleton, joint angles, phase strip,
form card, posture replay freeze frames and the serve-form report page."""
import math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from serve_form import ang, SPEC, NOSE, LSH, RSH, LEL, REL, LWR, RWR, LHIP, RHIP, LKN, RKN, LAN, RAN

ACCENT = (198, 255, 46)
WHITE = (255, 255, 255)
PANEL = (12, 16, 24)
WARN = (255, 178, 40)
GOOD = (90, 230, 120)
EDGES = [(LSH, LEL), (LEL, LWR), (RSH, REL), (REL, RWR), (LSH, RSH), (LSH, LHIP), (RSH, RHIP),
         (LHIP, RHIP), (LHIP, LKN), (LKN, LAN), (RHIP, RKN), (RKN, RAN)]
PHASES = [('拋球', 'release_frame'), ('獎盃姿勢', 'trophy_frame'), ('擊球', 'contact_frame'), ('收拍', None)]
KIND_ZH = {'serve': '發球', 'smash': '扣殺'}


class Posture:
    def __init__(self, poses, forms, fonts, compare=None):
        self.compare = [m for m in (compare or []) if m['kind'] == 'serve']   # previous session's serves
        self.P = {int(k): v for k, v in (poses or {}).items()}
        self.forms = forms or []
        self.font = fonts            # callable (kind, size) -> ImageFont; kind in {'cjk','lat','latr'}

    # -------------------------------------------------- helpers
    def form_at(self, f, before=45, after=120):
        for m in self.forms:
            if m['release_frame'] - before <= f <= m['contact_frame'] + after:
                return m
        return None

    def phase(self, m, f):
        fin = m['contact_frame'] + 10
        if f >= fin:
            return 3
        if f >= m['contact_frame'] - 1:
            return 2
        if f >= m.get('trophy_frame', m['contact_frame'] - 8) - 2:
            return 1
        return 0

    def chip(self, d, x, y, text, col, size=22):
        fz = self.font('lat', size)
        tw = d.textlength(text, font=fz)
        d.rounded_rectangle((x - tw / 2 - 10, y - size * 0.75, x + tw / 2 + 10, y + size * 0.75), 10, fill=PANEL + (215,),
                            outline=col + (255,), width=2)
        d.text((x, y), text, font=fz, fill=col + (255,), anchor='mm')

    def arc(self, d, a, b, c, col, r=34):
        a1 = math.degrees(math.atan2(a[1] - b[1], a[0] - b[0]))
        a2 = math.degrees(math.atan2(c[1] - b[1], c[0] - b[0]))
        lo, hi = sorted((a1, a2))
        if hi - lo > 180:
            lo, hi = hi, lo + 360
        d.arc((b[0] - r, b[1] - r, b[0] + r, b[1] + r), lo, hi, fill=col + (255,), width=4)

    # -------------------------------------------------- live overlay
    def draw(self, d, f, big=False, tf=None):
        p = self.P.get(f)
        if not p:
            return
        if tf:                                   # zoomed view: map keypoints (angles are scale-invariant)
            p = [[*tf(x, y), c] for x, y, c in p]
        m = self.form_at(f, 45, 20)
        w = 6 if big else 3
        for a, b in EDGES:
            if p[a][2] > 0.35 and p[b][2] > 0.35:
                d.line((*p[a][:2], *p[b][:2]), fill=(255, 255, 255, 215), width=w)
        for i in range(5, 17):
            if p[i][2] > 0.35:
                r = 6 if big else 4
                d.ellipse((p[i][0] - r, p[i][1] - r, p[i][0] + r, p[i][1] + r), fill=ACCENT + (255,))
        if not m:
            return
        # joint angles: front knee + hitting elbow (only around serves / smashes)
        right = m.get('hit_arm') == '右手'
        SH, EL, WR = (RSH, REL, RWR) if right else (LSH, LEL, LWR)
        if all(p[i][2] > 0.4 for i in (SH, EL, WR)):
            e = ang(p[SH], p[EL], p[WR])
            col = GOOD if e >= 155 or self.phase(m, f) < 2 else WARN
            self.arc(d, p[SH], p[EL], p[WR], col, 40 if big else 24)
            self.chip(d, p[EL][0] + (70 if big else 48) * (1 if right else -1), p[EL][1], f'{e:.0f}°', col, 30 if big else 18)
        for HIP, KN, AN, sgn in ((LHIP, LKN, LAN, -1), (RHIP, RKN, RAN, 1)):
            if all(p[i][2] > 0.4 for i in (HIP, KN, AN)):
                k = ang(p[HIP], p[KN], p[AN])
                col = GOOD if 105 <= k <= 150 or self.phase(m, f) != 1 else WARN
                self.arc(d, p[HIP], p[KN], p[AN], col, 40 if big else 22)
                self.chip(d, p[KN][0] + sgn * (78 if big else 50), p[KN][1], f'{k:.0f}°', col, 30 if big else 18)

    def draw_phase_strip(self, d, f, W):
        m = self.form_at(f, 45, 60)
        if not m:
            return
        ph = self.phase(m, f)
        x1 = W - 40
        x0 = x1 - 420
        y0 = 250
        d.rounded_rectangle((x0, y0, x1, y0 + 64), 20, fill=PANEL + (200,))
        for i, (zh, _) in enumerate(PHASES):
            if m['kind'] != 'serve' and i == 0:
                zh = '準備'
            cx = x0 + 52 + i * 105
            on = i == ph
            col = ACCENT if on else (110, 120, 130)
            d.ellipse((cx - 13, y0 + 12, cx + 13, y0 + 38), fill=col + (255,) if on else None, outline=col + (255,), width=2)
            d.text((cx, y0 + 25), str(i + 1), font=self.font('lat', 16), fill=(15, 15, 15) if on else col, anchor='mm')
            d.text((cx, y0 + 52), zh, font=self.font('cjk', 15), fill=(WHITE if on else (150, 158, 166)) + (255,), anchor='mm')
            if i < 3:
                d.line((cx + 20, y0 + 25, cx + 85, y0 + 25), fill=(90, 100, 110, 255), width=2)

    def draw_form_card(self, d, f, ease):
        m = None
        for mm in self.forms:
            if mm['contact_frame'] + 6 <= f <= mm['contact_frame'] + 130:
                m = mm
        if not m:
            return
        age = f - m['contact_frame'] - 6
        s = ease(age / 10) if age < 110 else 1 - ease((age - 110) / 14)
        a = int(235 * s)
        x0, y0 = 36 - (1 - s) * 520, 250
        keys = [k for k in SPEC if k in m]
        h = 112 + 42 * len(keys)
        d.rounded_rectangle((x0, y0, x0 + 470, y0 + h), 24, fill=PANEL + (a,))
        title = f"{KIND_ZH.get(m['kind'], '')}姿勢分析"
        d.text((x0 + 26, y0 + 18), title, font=self.font('cjk', 30), fill=WHITE + (int(255 * s),))
        d.text((x0 + 26, y0 + 58), 'FORM ANALYSIS', font=self.font('latr', 15), fill=(150, 160, 170, int(255 * s)))
        sc = m['score']
        col = GOOD if sc >= 80 else (WARN if sc >= 50 else (255, 90, 90))
        d.text((x0 + 444, y0 + 16), f'{sc}', font=self.font('lat', 52), fill=col + (int(255 * s),), anchor='ra')
        d.text((x0 + 444, y0 + 74), '姿勢分數', font=self.font('cjk', 15), fill=(150, 160, 170, int(255 * s)), anchor='ra')
        for i, k in enumerate(keys):
            y = y0 + 104 + i * 42
            good = m['grades'][k][0] == 'good'
            c = GOOD if good else WARN
            d.ellipse((x0 + 26, y + 6, x0 + 44, y + 24), fill=c + (int(255 * s),))
            d.text((x0 + 35, y + 15), '✓' if good else '!', font=self.font('lat', 13), fill=(15, 15, 15, int(255 * s)), anchor='mm')
            d.text((x0 + 58, y + 3), SPEC[k][0], font=self.font('cjk', 21), fill=WHITE + (int(255 * s),))
            v = m[k]
            unit = SPEC[k][1]
            txt = f'{v:.2f} {unit}' if unit == 'm' else f'{v} {unit}'.replace(' °', '°')
            d.text((x0 + 444, y + 2), txt, font=self.font('lat', 22), fill=c + (int(255 * s),), anchor='ra')

    # -------------------------------------------------- posture replay freeze frame annotation
    def freeze_label(self, d, W, H, title, sub):
        d.rounded_rectangle((W / 2 - 300, 40, W / 2 + 300, 150), 26, fill=PANEL + (225,))
        d.text((W / 2, 80), title, font=self.font('cjk', 40), fill=ACCENT, anchor='mm')
        d.text((W / 2, 125), sub, font=self.font('cjk', 22), fill=WHITE, anchor='mm')

    # -------------------------------------------------- report page
    def report(self, base, t, ease, W, H, frames_reader):
        img = base.filter(ImageFilter.GaussianBlur(14)).convert('RGBA')
        img.alpha_composite(Image.new('RGBA', (W, H), (6, 10, 16, int(205 * ease(t)))))
        ov = Image.new('RGBA', (W, H), (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        a = int(255 * ease(t * 1.5))
        serves = [m for m in self.forms if m['kind'] == 'serve']
        group = serves or self.forms
        name = '發球' if serves else KIND_ZH.get(group[0]['kind'], '') if group else ''
        d.text((100, 60), f'{name}姿勢報告', font=self.font('cjk', 58), fill=WHITE + (a,))
        sub = f'{"SERVE" if serves else "OVERHEAD"} FORM REPORT · {len(group)} '
        d.text((102, 135), sub, font=self.font('lat', 24), fill=ACCENT + (a,))
        d.text((104 + d.textlength(sub, font=self.font('lat', 24)), 133), '球', font=self.font('cjk', 24), fill=ACCENT + (a,))
        # key-phase thumbnails of the best-scored one
        best = max(group, key=lambda m: m['score'])
        ph = [('拋球' if best['kind'] == 'serve' else '準備', best['release_frame']), ('獎盃姿勢', best.get('trophy_frame')),
              ('擊球', best['contact_frame']), ('收拍', best['contact_frame'] + 10)]
        tt = ease((t - 0.15) * 2)
        for i, (zh, fr) in enumerate(ph):
            if fr is None:
                continue
            im = frames_reader(fr)
            p = self.P.get(fr) or self.P.get(fr + 1) or self.P.get(fr - 1)
            if p:
                ys = [q[1] for q in p if q[2] > 0.3]
                xs = [q[0] for q in p if q[2] > 0.3]
                cy, cx = (min(ys) + max(ys)) / 2, (min(xs) + max(xs)) / 2
                s = (max(ys) - min(ys)) * 1.7
            else:
                cx, cy, s = W / 2, H / 2, 400
            s = max(s, 260)
            crop = im.crop((int(cx - s * 0.4), int(cy - s * 0.55), int(cx + s * 0.4), int(cy + s * 0.45)))
            cd = ImageDraw.Draw(crop, 'RGBA')
            if p:
                ox, oy = int(cx - s * 0.4), int(cy - s * 0.55)
                for u, v in EDGES:
                    if p[u][2] > 0.35 and p[v][2] > 0.35:
                        cd.line((p[u][0] - ox, p[u][1] - oy, p[v][0] - ox, p[v][1] - oy), fill=(255, 255, 255, 230), width=3)
                for q in p[5:]:
                    if q[2] > 0.35:
                        cd.ellipse((q[0] - ox - 4, q[1] - oy - 4, q[0] - ox + 4, q[1] - oy + 4), fill=ACCENT + (255,))
            crop = crop.resize((250, 312))
            x = 100 + i * 270
            ov.paste(crop.convert('RGBA'), (x, 200 + int((1 - tt) * 30)))
            d.rounded_rectangle((x, 200, x + 250, 512), 18, outline=(255, 255, 255, int(90 * tt)), width=2)
            d.rounded_rectangle((x + 10, 470, x + 130, 504), 12, fill=PANEL + (int(220 * tt),))
            d.text((x + 70, 487), f'{i + 1} {zh}', font=self.font('cjk', 18), fill=ACCENT + (int(255 * tt),), anchor='mm')
        d.text((100, 525), f'▲ 最佳一球（{best["score"]} 分）的四個關鍵動作', font=self.font('cjk', 20),
               fill=(170, 180, 190, int(255 * tt)))
        # per-metric table: average over all + how many were in range
        tt2 = ease((t - 0.35) * 2)
        keys = [k for k in SPEC if any(k in m for m in group)]
        d.text((100, 580), '項目', font=self.font('cjk', 22), fill=(150, 160, 170, int(255 * tt2)))
        d.text((560, 580), '平均', font=self.font('cjk', 22), fill=(150, 160, 170, int(255 * tt2)), anchor='ra')
        d.text((720, 580), '建議範圍', font=self.font('cjk', 22), fill=(150, 160, 170, int(255 * tt2)), anchor='ra')
        d.text((880, 580), '達標', font=self.font('cjk', 22), fill=(150, 160, 170, int(255 * tt2)), anchor='ra')
        if self.compare:
            d.text((1040, 580), '上一球', font=self.font('cjk', 22), fill=(150, 160, 170, int(255 * tt2)), anchor='ra')
        for i, k in enumerate(keys):
            vals = [m[k] for m in group if k in m]
            good = sum(1 for m in group if k in m and m['grades'][k][0] == 'good')
            y = 622 + i * 44
            name, unit, (lo, hi) = SPEC[k][0], SPEC[k][1], SPEC[k][2]
            c = GOOD if good == len(vals) else WARN
            avg = sum(vals) / len(vals)
            d.text((100, y), name, font=self.font('cjk', 24), fill=WHITE + (int(255 * tt2),))
            d.text((560, y), (f'{avg:.2f}' if unit in ('m', 's') else f'{avg:.0f}') + f' {unit}', font=self.font('lat', 24),
                   fill=c + (int(255 * tt2),), anchor='ra')
            rng = f'{lo}–{hi if hi < 180 else 180}'
            d.text((720, y + 2), rng, font=self.font('latr', 20), fill=(150, 160, 170, int(255 * tt2)), anchor='ra')
            d.text((880, y), f'{good}/{len(vals)}', font=self.font('lat', 24), fill=c + (int(255 * tt2),), anchor='ra')
            pv = [m[k] for m in self.compare if k in m]
            if pv:
                p = sum(pv) / len(pv)
                off = lambda v: 0 if lo <= v <= hi else min(abs(v - lo), abs(v - hi))
                pc = GOOD if off(p) == 0 else WARN
                d.text((1040, y), (f'{p:.2f}' if unit in ('m', 's') else f'{p:.0f}') + f' {unit}', font=self.font('lat', 22),
                       fill=pc + (int(200 * tt2),), anchor='ra')
                tag = '進步' if off(avg) < off(p) - 1e-6 else ('退步' if off(avg) > off(p) + 1e-6 else '')
                if tag:
                    tc = GOOD if tag == '進步' else (255, 90, 90)
                    d.rounded_rectangle((1052, y + 2, 1112, y + 30), 8, fill=tc + (int(230 * tt2),))
                    d.text((1082, y + 16), tag, font=self.font('cjk', 17), fill=(15, 15, 15, int(255 * tt2)), anchor='mm')
        # right column: consistency + coaching tips
        tt3 = ease((t - 0.55) * 2)
        x = 1180 if not self.compare else 1200
        d.text((x, 200), '穩定度', font=self.font('cjk', 30), fill=WHITE + (int(255 * tt3),))
        y = 250
        stats = []
        mixed = len(group) < 2 and bool(self.compare)
        if mixed:          # one serve here: measure consistency together with the earlier session
            group = group + self.compare
            serves = serves + self.compare
        if len(group) >= 2:
            ch = [m['contact'] for m in group]
            stats.append(('擊球點高度差異', f'±{np.std(ch) * 100:.0f} cm'))
            if serves:
                if not mixed:   # lateral offset depends on camera angle: only within one clip
                    tl = [m['toss_lateral_cm'] for m in serves]
                    stats.append(('拋球左右偏差', f'±{np.std(tl):.0f} cm'))
                stats.append(('拋球高度差異', f'±{np.std([m["toss"] for m in serves]):.0f} cm'))
                stats.append(('拋球節奏差異', f'±{np.std([m["rhythm"] for m in serves]):.2f} s'))
            sp = [m['speed'] for m in group if m.get('speed')]
            if len(sp) >= 2:
                stats.append(('球速範圍', f'{min(sp)}–{max(sp)} km/h'))
        else:
            stats.append(('樣本數', '1 球（需 2 球以上才能算穩定度）'))
        if mixed:
            stats.insert(0, ('樣本', f'本段＋上一段，共 {len(group)} 球'))
        for name, v in stats:
            d.text((x, y), name, font=self.font('cjk', 22), fill=(170, 180, 190, int(255 * tt3)))
            d.text((x + 640, y), v, font=self.font('cjk', 24), fill=ACCENT + (int(255 * tt3),), anchor='ra')
            y += 44
        y += 30
        d.text((x, y), '教練建議', font=self.font('cjk', 30), fill=WHITE + (int(255 * tt3),))
        y += 52
        tips = {}
        for m in group:
            for k, (g, tip) in m['grades'].items():
                if g != 'good' and tip:
                    tips[tip] = tips.get(tip, 0) + 1
        tips = sorted(tips.items(), key=lambda kv: -kv[1])[:4]
        if not tips:
            tips = [('各項指標都在建議範圍內，繼續保持！', len(group))]
        for tip, n in tips:
            d.rounded_rectangle((x, y, x + 640, y + 74), 16, fill=(255, 255, 255, int(18 * tt3)))
            d.rectangle((x, y + 12, x + 5, y + 62), fill=WARN + (int(255 * tt3),))
            lines = [tip[i:i + 24] for i in range(0, len(tip), 24)]
            for j, ln in enumerate(lines[:2]):
                d.text((x + 22, y + 12 + j * 28), ln, font=self.font('cjk', 22), fill=WHITE + (int(255 * tt3),))
            d.text((x + 625, y + 37), f'{n}/{len(group)} 球', font=self.font('cjk', 17), fill=(150, 160, 170, int(255 * tt3)),
                   anchor='rm')
            y += 88
        d.text((100, 1020), '角度為 2D 畫面量測（受拍攝角度影響），長度以身高 175 cm 換算，僅供參考',
               font=self.font('cjk', 20), fill=(140, 150, 160, int(255 * tt)))
        img.alpha_composite(ov)
        return img.convert('RGB')
