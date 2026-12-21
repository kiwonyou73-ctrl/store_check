#!/usr/bin/env python3
"""점검항목.csv / 매장목록.csv  ->  data.js 로 변환한다.

CSV 를 고친 뒤 이 스크립트를 다시 실행하면 앱에 반영된다.
    python build-data.py
(폴더 구조: store-check/점검항목.csv, store-check/매장목록.csv, store-check/app/build-data.py)
"""
import csv, json, sys, datetime
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent  # CSV 가 있는 폴더


def read(name, required):
    path = SRC / name
    with open(path, encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    missing = [c for c in required if c not in (rows[0].keys() if rows else [])]
    if missing:
        sys.exit(f"[오류] {name} 에 열이 없습니다: {', '.join(missing)}")
    return rows


def fail(msg):
    sys.exit(f"[오류] {msg}")


items = []
seen = set()
for i, r in enumerate(read("점검항목.csv", ["항목코드", "영역", "점검항목", "점검방법", "배점", "중대항목", "사진필수"]), start=2):
    code = r["항목코드"].strip()
    if not code:
        fail(f"점검항목.csv {i}행: 항목코드가 비어 있습니다")
    if code in seen:
        fail(f"점검항목.csv {i}행: 항목코드 {code} 가 중복입니다")
    seen.add(code)
    try:
        points = int(r["배점"])
    except ValueError:
        fail(f"점검항목.csv {i}행({code}): 배점이 숫자가 아닙니다: {r['배점']!r}")
    if points <= 0:
        fail(f"점검항목.csv {i}행({code}): 배점은 1 이상이어야 합니다")
    for col in ("중대항목", "사진필수"):
        if r[col].strip() not in ("Y", "N"):
            fail(f"점검항목.csv {i}행({code}): {col} 은 Y 또는 N 이어야 합니다: {r[col]!r}")
    items.append({
        "code": code,
        "area": r["영역"].strip(),
        "name": r["점검항목"].strip(),
        "method": r["점검방법"].strip(),
        "points": points,
        "critical": r["중대항목"].strip() == "Y",
        "photoRequired": r["사진필수"].strip() == "Y",
    })

stores = []
seen = set()
for i, r in enumerate(read("매장목록.csv", ["매장코드", "매장명", "권역", "운영형태", "담당SV", "오픈일", "좌석수"]), start=2):
    code = r["매장코드"].strip()
    if not code:
        fail(f"매장목록.csv {i}행: 매장코드가 비어 있습니다")
    if code in seen:
        fail(f"매장목록.csv {i}행: 매장코드 {code} 가 중복입니다")
    seen.add(code)
    stores.append({
        "code": code,
        "name": r["매장명"].strip(),
        "region": r["권역"].strip(),
        "type": r["운영형태"].strip(),
        "sv": r["담당SV"].strip(),
        "open": r["오픈일"].strip(),
        "seats": r["좌석수"].strip(),
    })

if not items or not stores:
    fail("점검 항목 또는 매장이 0개입니다")

data = {"items": items, "stores": stores, "builtAt": datetime.date.today().isoformat()}
out = HERE / "data.js"
out.write_text("window.APP_DATA = " + json.dumps(data, ensure_ascii=False, indent=1) + ";\n", encoding="utf-8")
print(f"data.js 생성: 점검항목 {len(items)}개, 매장 {len(stores)}개, 배점 합계 {sum(x['points'] for x in items)}점")
