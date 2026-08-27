#!/usr/bin/env python3
"""
데스크탑 앱 아이콘을 만든다 — `apps/desktop/build/icon.png`.

색은 제품 팔레트에서 온다. 이전 판은 «zinc 바탕 + 앰버»를 팔레트라고 적어 두었지만
design-system/styles.css 에 앰버는 없다 — accent 는 인디고(#4f46e5)다. 그래서 독에 뜬
아이콘과 앱을 열었을 때의 화면이 서로 다른 물건처럼 보였다. 바탕을 그 인디고로 깔고
표식을 흰색으로 오려 낸다. 대비도 여기서 벌어진다(흰색 대 인디고 ≈ 7:1) — 앰버를 어두운
zinc 위에 올렸던 2.5:1 로는 16px 에서 뭉갠다.

표식은 **벌집 한 칸(육각) 안의 W** 다. 육각은 벌이 사는 자리, W 는 제품 이름이면서
동시에 waggle run 의 지그재그 그 자체다 — 두 읽기가 같은 획에 겹친다.

이 자리에서 두 번 실패했다. 남겨 둔다, 다시 그리지 않도록.
  · **세로 3단 지그재그**(첫 판): 획 간격이 획 두께보다 좁아 낙서로 읽혔고, 선 끝에
    «벌»이라고 붙인 밝은 점이 머리로 읽혀 사람 형상이 됐다.
  · **sine 곡선 한 주기**(둘째 판): 간격은 벌었지만 곡선 자체가 아무 뜻도 지고 있지
    않아 애벌레로 읽혔다. 진폭·기울기·주기를 넷으로 바꿔 봐도 전부 애벌레였다.
문자는 그 함정이 없다 — 읽는 법이 이미 정해져 있다.

획을 얹지 않고 **파낸다**. 흰 육각 위에 흰 W 를 얹을 수는 없고, 다른 색을 하나 더
들이면 팔레트에 없는 색이 또 생긴다. 파내면 실루엣은 육각 하나로 남고 결만 생긴다 —
32px 에서 먼저 읽히는 것이 실루엣이므로 이게 작은 크기에 유리하다.

작은 크기에서 먼저 읽혀야 하므로 획을 두껍게 두고, 4배로 그린 뒤 줄여 계단을 없앤다.
"""
import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

OUT = Path(__file__).resolve().parent.parent / "apps/desktop/build/icon.png"

S = 1024          # 최종 크기 — electron-builder 가 여기서 icns·ico 를 만든다
SS = 4            # 4배로 그린 뒤 줄인다(안티에일리어싱)
W = S * SS

INDIGO_HI = (99, 102, 241)     # indigo-500 — 왼쪽 위
INDIGO_LO = (67, 56, 202)      # indigo-700 = --w-accent-strong — 오른쪽 아래
                               # 두 색의 중간이 --w-accent(#4f46e5) 근처에 떨어진다
WHITE = (255, 255, 255, 255)
CLEAR = (0, 0, 0, 0)

# macOS 아이콘은 여백을 안고 있어야 독에서 다른 앱과 크기가 맞는다.
# 규격은 1024 캔버스에 몸통 824 · 모서리 반지름 185.4 — 아래 비율이 그것이다.
MARGIN = W * (100 / 1024)
RADIUS = W * (185.4 / 1024)


def stroke(draw, pts, width, fill, closed=False):
    """둥근 이음매·둥근 끝으로 선을 긋는다. PIL 은 둥근 끝을 못 그리므로
    꺾이는 자리와 양 끝에 원을 얹어 각진 자국을 없앤다.

    점이 촘촘한 곡선에는 쓰지 않는다 — joint="curve" 가 이음매마다 폴리곤을 얹는데,
    간격이 좁으면 그것들이 서로 삐져나와 가장자리가 털처럼 일어난다."""
    draw.line(pts + [pts[0]] if closed else pts, fill=fill,
              width=int(width), joint="curve")
    r = width / 2
    for x, y in (pts if closed else [pts[0], pts[-1]]):
        draw.ellipse([x - r, y - r, x + r, y + r], fill=fill)


def rounded_hexagon(draw, cx, cy, R, corner, fill):
    """꼭짓점이 위로 선 정육각. 벌집이 그렇게 서 있다.

    안쪽으로 민 육각을 채운 뒤 그 위를 2*corner 두께로 두르면 원래 크기가 되면서
    모서리만 둥글어진다 — 안으로 미는 거리는 변두리 기준이라 R 로는 2d/√3 이다."""
    inner = R - 2 * corner / math.sqrt(3)
    pts = [(cx + inner * math.cos(math.radians(a)),
            cy - inner * math.sin(math.radians(a)))
           for a in (90, 150, 210, 270, 330, 30)]
    draw.polygon(pts, fill=fill)
    stroke(draw, pts, 2 * corner, fill, closed=True)


# ── 바탕: 인디고 대각 그라디언트를 모서리 둥근 사각으로 오려낸다.
#
# 작은 판에 픽셀을 채우고 키운다 — 4096²을 파이썬 루프로 도는 것보다 빠르고,
# 확대하면서 보간이 되므로 띠(banding)도 생기지 않는다.
N = 256
ramp = Image.new("RGB", (N, N))
px = ramp.load()
for y in range(N):
    for x in range(N):
        t = (x + y) / (2 * (N - 1))
        px[x, y] = tuple(
            round(hi + (lo - hi) * t) for hi, lo in zip(INDIGO_HI, INDIGO_LO)
        )

squircle = Image.new("L", (W, W), 0)
ImageDraw.Draw(squircle).rounded_rectangle(
    [MARGIN, MARGIN, W - MARGIN, W - MARGIN], radius=RADIUS, fill=255)

img = Image.new("RGBA", (W, W), CLEAR)
img.paste(ramp.resize((W, W), Image.BICUBIC), (0, 0), squircle)

# 위쪽 모서리만 아주 옅게 밝힌다 — 평면이 아니게 만드는 정도이고, 보이면 과하다.
gloss = Image.new("RGBA", (W, W), CLEAR)
gd = ImageDraw.Draw(gloss)
span = W * 0.42
for y in range(int(MARGIN), int(MARGIN + span)):
    t = 1 - (y - MARGIN) / span
    gd.line([(0, y), (W, y)], fill=(255, 255, 255, int(26 * t * t)))
gloss.putalpha(Image.composite(gloss.getchannel("A"),
                               Image.new("L", (W, W), 0), squircle))
img = Image.alpha_composite(img, gloss)

# ── 표식: 벌집 한 칸 안의 W.
mark = Image.new("RGBA", (W, W), CLEAR)
md = ImageDraw.Draw(mark)
cx = cy = W / 2

rounded_hexagon(md, cx, cy, R=W * 0.305, corner=W * 0.038, fill=WHITE)

# W 는 기울이지 않는다. 기울인 문자는 뜻이 아니라 실수로 읽힌다.
# 가운데 봉우리는 팔보다 낮게 둔다(0.66) — 같은 높이로 올리면 위쪽이 빽빽해지고,
# 너무 낮추면 W 가 아니라 물결이 된다.
ARM = W * 0.150          # 좌우로 뻗는 폭
RISE = W * 0.106         # 팔 높이 = 골 깊이
LW = W * 0.060           # 획 — 32px 로 줄었을 때 2px 아래로 내려가지 않는 두께
MID = 0.66

w_pts = [(cx - ARM, cy - RISE),
         (cx - ARM / 2, cy + RISE),
         (cx, cy - RISE * MID),
         (cx + ARM / 2, cy + RISE),
         (cx + ARM, cy - RISE)]
# ImageDraw 는 합성이 아니라 값을 덮어쓴다 — 투명으로 그으면 그대로 파인다.
stroke(md, w_pts, LW, CLEAR)

# 표식을 바탕에서 살짝 떼어 놓는다 — 그림자가 보이면 과하고, 없으면 스티커처럼 붙는다.
shadow = Image.new("RGBA", (W, W), CLEAR)
shadow.putalpha(mark.getchannel("A").point(lambda v: v * 22 // 100))
shadow = shadow.filter(ImageFilter.GaussianBlur(W * 0.012))
shadow = shadow.transform((W, W), Image.AFFINE, (1, 0, 0, 0, 1, -W * 0.009),
                          resample=Image.BILINEAR)
img = Image.alpha_composite(img, shadow)
img = Image.alpha_composite(img, mark)

OUT.parent.mkdir(parents=True, exist_ok=True)
img.resize((S, S), Image.LANCZOS).save(OUT)
print(f"{OUT} · {S}x{S}")
