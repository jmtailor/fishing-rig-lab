#!/usr/bin/env python3
"""해양 데이터 API 실데이터 점검 스크립트 (GitHub Actions에서 실행).

- Open-Meteo Marine/Forecast: 인증키 없이 호출 (파고, 해류, 조위, 수온, 바람)
- 공공데이터포털(기상청 단기예보, 국립해양조사원 TideBED·조류예보): DATA_GO_KR_KEY 가 있을 때만 호출
결과: out/report.md (요약), out/raw/*.json (원본 응답)
"""
import json, math, os, sys, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

KST = timezone(timedelta(hours=9))
OUT = "out"; RAW = os.path.join(OUT, "raw")
os.makedirs(RAW, exist_ok=True)

SPOTS = [
    # 이름, 위도, 경도, 비고
    ("수치항(남해·진해)", 35.09991, 128.69702, "MOTIV 노트의 실제 출조 좌표"),
    ("동해 예시(주문진 인근)", 37.89, 128.83, "동해안 비교용 대략 좌표"),
]

report = []
def say(line=""):
    print(line); report.append(line)

def get(url, name, timeout=30):
    req = urllib.request.Request(url, headers={"User-Agent": "fishing-rig-lab-check/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read().decode("utf-8", "replace"); status = r.status
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace"); status = e.code
    except Exception as e:  # 네트워크 오류
        body = repr(e); status = 0
    with open(os.path.join(RAW, name), "w", encoding="utf-8") as f:
        f.write(body)
    return status, body

def km(lat1, lon1, lat2, lon2):
    p = math.pi / 180
    a = 0.5 - math.cos((lat2 - lat1) * p) / 2 + math.cos(lat1 * p) * math.cos(lat2 * p) * (1 - math.cos((lon2 - lon1) * p)) / 2
    return 12742 * math.asin(math.sqrt(a))

def mask_key(text, key):
    return text.replace(key, "***") if key else text

# ---------------------------------------------------------------- Open-Meteo
say("# 해양 데이터 API 점검 결과")
say(f"실행 시각: {datetime.now(KST):%Y-%m-%d %H:%M} KST")
say()
say("## 1. Open-Meteo (인증키 불필요)")
for name, lat, lon, note in SPOTS:
    slug = "suchi" if lat < 36 else "east"
    q = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "timezone": "Asia/Seoul", "forecast_days": 2,
        "hourly": "wave_height,wave_direction,wave_period,ocean_current_velocity,ocean_current_direction,sea_level_height_msl,sea_surface_temperature",
    })
    st, body = get(f"https://marine-api.open-meteo.com/v1/marine?{q}", f"openmeteo_marine_{slug}.json")
    q2 = urllib.parse.urlencode({
        "latitude": lat, "longitude": lon, "timezone": "Asia/Seoul", "forecast_days": 2,
        "hourly": "wind_speed_10m,wind_direction_10m", "wind_speed_unit": "ms",
    })
    st2, body2 = get(f"https://api.open-meteo.com/v1/forecast?{q2}", f"openmeteo_wind_{slug}.json")
    say(f"### {name} ({lat}, {lon}) — {note}")
    if st != 200:
        say(f"- Marine 호출 실패: HTTP {st} {body[:200]}"); continue
    m = json.loads(body); w = json.loads(body2) if st2 == 200 else {"hourly": {}}
    glat, glon = m.get("latitude"), m.get("longitude")
    say(f"- 실제 사용된 격자점: ({glat}, {glon}), 요청 좌표에서 {km(lat, lon, glat, glon):.1f} km")
    h = m["hourly"]; hw = w.get("hourly", {})
    # 요청 시점 이후 14~17시 구간(다음 날 포함) 출력
    say("")
    say("| 시각 | 파고 m | 파주기 s | 해류 km/h | 해류방향 ° | 조위 m | 수온 °C | 풍속 m/s | 풍향 ° |")
    say("|---|---|---|---|---|---|---|---|---|")
    wind_idx = {t: i for i, t in enumerate(hw.get("time", []))}
    nulls = {k: 0 for k in h if k != "time"}
    for i, t in enumerate(h["time"]):
        for k in nulls:
            if h[k][i] is None: nulls[k] += 1
        if t[11:13] not in ("06", "09", "12", "15", "18"): continue
        j = wind_idx.get(t)
        def v(key, src=h, idx=i): 
            x = src.get(key, [None])[idx] if idx is not None and src.get(key) else None
            return "—" if x is None else x
        say(f"| {t[5:16].replace('T',' ')} | {v('wave_height')} | {v('wave_period')} | {v('ocean_current_velocity')} | {v('ocean_current_direction')} | {v('sea_level_height_msl')} | {v('sea_surface_temperature')} | {v('wind_speed_10m', hw, j)} | {v('wind_direction_10m', hw, j)} |")
    say("")
    empty = [k for k, n in nulls.items() if n == len(h["time"])]
    say(f"- 값이 전부 비어 있는 항목: {', '.join(empty) if empty else '없음'}")
    say("")

# ---------------------------------------------------------------- 공공데이터포털
KEY = os.environ.get("DATA_GO_KR_KEY", "").strip()
say("## 2. 공공데이터포털 (인증키 필요)")
if not KEY:
    say("- DATA_GO_KR_KEY 시크릿이 없어 건너뜀. 활용신청 후 저장소 Settings › Secrets › Actions 에 등록하면 다음 실행부터 호출해요.")
else:
    def kma_grid(lat, lon):
        RE, GRID, SLAT1, SLAT2, OLON, OLAT, XO, YO = 6371.00877, 5.0, 30.0, 60.0, 126.0, 38.0, 43, 136
        d = math.pi / 180.0; re = RE / GRID
        s1, s2, olon, olat = SLAT1 * d, SLAT2 * d, OLON * d, OLAT * d
        sn = math.log(math.cos(s1) / math.cos(s2)) / math.log(math.tan(math.pi / 4 + s2 / 2) / math.tan(math.pi / 4 + s1 / 2))
        sf = math.tan(math.pi / 4 + s1 / 2) ** sn * math.cos(s1) / sn
        ro = re * sf / math.tan(math.pi / 4 + olat / 2) ** sn
        ra = re * sf / math.tan(math.pi / 4 + lat * d / 2) ** sn
        th = lon * d - olon
        th = th - 2 * math.pi if th > math.pi else th + 2 * math.pi if th < -math.pi else th
        th *= sn
        return int(ra * math.sin(th) + XO + 0.5), int(ro - ra * math.cos(th) + YO + 0.5)

    now = datetime.now(KST) - timedelta(minutes=20)
    bases = [2, 5, 8, 11, 14, 17, 20, 23]
    hb = max([b for b in bases if b <= now.hour], default=None)
    bdate = now if hb is not None else now - timedelta(days=1)
    hb = 23 if hb is None else hb
    lat, lon = SPOTS[0][1], SPOTS[0][2]
    nx, ny = kma_grid(lat, lon)
    q = urllib.parse.urlencode({"serviceKey": KEY, "pageNo": 1, "numOfRows": 300, "dataType": "JSON",
                                "base_date": f"{bdate:%Y%m%d}", "base_time": f"{hb:02d}00", "nx": nx, "ny": ny}, safe="%")
    st, body = get(f"https://apis.data.go.kr/1360000/VilageFcstInfoService_2.0/getVilageFcst?{q}", "kma_vilage_suchi.json")
    say(f"### 기상청 단기예보 (수치항 격자 nx={nx}, ny={ny})")
    try:
        items = json.loads(body)["response"]["body"]["items"]["item"]
        wsd = [(i["fcstDate"], i["fcstTime"], i["fcstValue"]) for i in items if i["category"] == "WSD"][:6]
        vec = [(i["fcstDate"], i["fcstTime"], i["fcstValue"]) for i in items if i["category"] == "VEC"][:6]
        wav = [(i["fcstDate"], i["fcstTime"], i["fcstValue"]) for i in items if i["category"] == "WAV"][:6]
        say(f"- 성공: 항목 {len(items)}개. 풍속(WSD) {wsd}")
        say(f"- 풍향(VEC) {vec}")
        say(f"- 파고(WAV) {wav if wav else '이 격자는 육상 격자라 파고 없음'}")
    except Exception:
        say(f"- 실패: HTTP {st} {mask_key(body[:300], KEY)}")

    say("### 국립해양조사원 TideBED 예측 조위 (수치항 좌표)")
    ops = [o.strip() for o in os.environ.get("TIDEBED_OPS", "").split(",") if o.strip()] or ["GetTidebedApiService"]
    for op in ops:
        q = urllib.parse.urlencode({"serviceKey": KEY, "lat": lat, "lot": lon, "reqDate": f"{datetime.now(KST):%Y%m%d}",
                                    "min": 60, "numOfRows": 24, "pageNo": 1, "type": "json"}, safe="%")
        st, body = get(f"https://apis.data.go.kr/1192136/tidebed/{op}?{q}", f"khoa_tidebed_{op}.json")
        say(f"- 오퍼레이션 `{op}`: HTTP {st} → {mask_key(body[:300], KEY)}")

    obs = os.environ.get("CURRENT_OBS_CODE", "").strip()
    cur_op = os.environ.get("CURRENT_OP", "").strip()
    say("### 국립해양조사원 조류예보(시계열)")
    if obs and cur_op:
        q = urllib.parse.urlencode({"serviceKey": KEY, "obsCode": obs, "reqDate": f"{datetime.now(KST):%Y%m%d}",
                                    "min": 60, "numOfRows": 24, "pageNo": 1, "type": "json"}, safe="%")
        st, body = get(f"https://apis.data.go.kr/1192136/{cur_op}?{q}", "khoa_current.json")
        say(f"- `{cur_op}` obsCode={obs}: HTTP {st} → {mask_key(body[:300], KEY)}")
    else:
        say("- 지점코드(CURRENT_OBS_CODE)와 오퍼레이션 경로(CURRENT_OP)는 활용가이드·Swagger에서 확인 후 입력 필요")

with open(os.path.join(OUT, "report.md"), "w", encoding="utf-8") as f:
    f.write("\n".join(report) + "\n")
summary = os.environ.get("GITHUB_STEP_SUMMARY")
if summary:
    with open(summary, "a", encoding="utf-8") as f:
        f.write("\n".join(report) + "\n")
