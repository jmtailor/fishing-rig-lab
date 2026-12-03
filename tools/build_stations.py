#!/usr/bin/env python3
"""국립해양조사원 조류·조석 예보지점 목록(코드, 이름, 좌표)을 만들어 gateway/src/stations.json 에 저장.

1) 공공데이터포털 활용가이드(HWP/HWPX)에서 '코드 다음 줄 = 지점명' 패턴으로 후보 추출
2) 각 코드로 API를 1건씩 호출해 응답의 lat/lot 으로 좌표를 확정 (응답 없는 코드는 제외)
"""
import json, os, re, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

sys.path.insert(0, os.path.dirname(__file__))
from hwp_text import hwp_text

KEY = os.environ["DATA_GO_KR_KEY"].strip()
KST = timezone(timedelta(hours=9))
TODAY = f"{datetime.now(KST):%Y%m%d}"
UA = {"User-Agent": "Mozilla/5.0", "Referer": "https://www.data.go.kr/"}

SOURCES = {
    "current": ("FILE_000000003610995", "crntFcstTime/GetCrntFcstTimeApiService"),
    "tide": ("FILE_000000007758630", "tideFcstTime/GetTideFcstTimeApiService"),
}
CODE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_\-]{3,14}$")
HANGUL = re.compile(r"[가-힣]")


def fetch(url, timeout=60):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
        return r.read()


def candidates(text):
    lines = [l.strip() for l in text.split("\n")]
    seen, out = set(), []
    for a, b in zip(lines, lines[1:]):
        if CODE.match(a) and re.search(r"\d", a) and HANGUL.search(b) and len(b) <= 30 and a not in seen:
            seen.add(a); out.append((a, b))
    return out


def locate(path, code):
    q = urllib.parse.urlencode({"serviceKey": KEY, "obsCode": code, "reqDate": TODAY, "min": 60,
                                "numOfRows": 1, "pageNo": 1, "type": "json"}, safe="%")
    try:
        j = json.loads(fetch(f"https://apis.data.go.kr/1192136/{path}?{q}", 30))
        it = j["body"]["items"]["item"]
        it = it[0] if isinstance(it, list) else it
        return {"code": code, "name": it.get("obsvtrNm"), "lat": float(it["lat"]), "lon": float(it["lot"])}
    except Exception:
        return None


result = {"generatedAt": datetime.now(KST).isoformat(timespec="minutes"), "source": "국립해양조사원 (공공데이터포털)"}
for kind, (fid, path) in SOURCES.items():
    text = hwp_text(fetch(f"https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId={fid}&fileDetailSn=1"))
    cands = candidates(text)
    print(f"[{kind}] 가이드 후보 {len(cands)}개")
    found, missed = [], []
    for code, name in cands:
        loc = locate(path, code)
        (found.append(loc) if loc else missed.append(f"{code}({name})"))
        time.sleep(0.05)
    print(f"[{kind}] 좌표 확인 {len(found)}개, 응답 없음 {len(missed)}개: {', '.join(missed[:30])}")
    result[kind] = sorted(found, key=lambda s: (-s["lat"], s["lon"]))

os.makedirs("gateway/src", exist_ok=True)
with open("gateway/src/stations.json", "w", encoding="utf-8") as f:
    json.dump(result, f, ensure_ascii=False, indent=1)
print("saved gateway/src/stations.json")
