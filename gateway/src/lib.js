// 순수 함수 모음 (Worker와 단위 테스트에서 함께 사용)

export const KST_OFFSET_MS = 9 * 3600 * 1000;

/** 두 좌표 사이 거리(km) */
export function distanceKm(lat1, lon1, lat2, lon2) {
  const p = Math.PI / 180;
  const a = 0.5 - Math.cos((lat2 - lat1) * p) / 2 +
    Math.cos(lat1 * p) * Math.cos(lat2 * p) * (1 - Math.cos((lon2 - lon1) * p)) / 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

/** 가까운 지점 n개 */
export function nearest(stations, lat, lon, n = 3) {
  return stations
    .map((s) => ({ ...s, distanceKm: Math.round(distanceKm(lat, lon, s.lat, s.lon) * 10) / 10 }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, n);
}

/** 16방위 한글 → 도(°, 북=0, 시계방향) */
const DIRS = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서'];
export function dirToDeg(text) {
  if (text === null || text === undefined) return null;
  const t = String(text).trim();
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  const i = DIRS.indexOf(t);
  return i < 0 ? null : i * 22.5;
}

/** 기상청 단기예보 격자 변환 (위경도 → nx, ny, LCC) */
export function kmaGrid(lat, lon) {
  const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0, OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
  const d = Math.PI / 180, re = RE / GRID;
  const s1 = SLAT1 * d, s2 = SLAT2 * d, olon = OLON * d, olat = OLAT * d;
  let sn = Math.tan(Math.PI * 0.25 + s2 * 0.5) / Math.tan(Math.PI * 0.25 + s1 * 0.5);
  sn = Math.log(Math.cos(s1) / Math.cos(s2)) / Math.log(sn);
  let sf = Math.tan(Math.PI * 0.25 + s1 * 0.5);
  sf = Math.pow(sf, sn) * Math.cos(s1) / sn;
  let ro = Math.tan(Math.PI * 0.25 + olat * 0.5);
  ro = re * sf / Math.pow(ro, sn);
  let ra = Math.tan(Math.PI * 0.25 + lat * d * 0.5);
  ra = re * sf / Math.pow(ra, sn);
  let theta = lon * d - olon;
  if (theta > Math.PI) theta -= 2 * Math.PI;
  if (theta < -Math.PI) theta += 2 * Math.PI;
  theta *= sn;
  return { nx: Math.floor(ra * Math.sin(theta) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(theta) + YO + 0.5) };
}

/** 지금(KST) 기준 가장 최근 단기예보 발표시각. 발표 후 약 10분 뒤 제공되므로 15분 여유 */
export function kmaBase(nowMs = Date.now()) {
  const k = new Date(nowMs + KST_OFFSET_MS - 15 * 60 * 1000);
  const bases = [2, 5, 8, 11, 14, 17, 20, 23];
  let h = k.getUTCHours();
  let day = k;
  let base = bases.filter((b) => b <= h).pop();
  if (base === undefined) { base = 23; day = new Date(k.getTime() - 86400000); }
  const ymd = `${day.getUTCFullYear()}${String(day.getUTCMonth() + 1).padStart(2, '0')}${String(day.getUTCDate()).padStart(2, '0')}`;
  return { base_date: ymd, base_time: `${String(base).padStart(2, '0')}00` };
}

/** 오늘(KST) yyyyMMdd */
export function todayKst(nowMs = Date.now()) {
  const k = new Date(nowMs + KST_OFFSET_MS);
  return `${k.getUTCFullYear()}${String(k.getUTCMonth() + 1).padStart(2, '0')}${String(k.getUTCDate()).padStart(2, '0')}`;
}

/** 조류예보 응답 → 정규화 */
export function normalizeCurrent(items) {
  return items.map((it) => ({
    time: it.predcDt,
    dirText: it.crdir,
    dirDeg: dirToDeg(it.crdir),
    speedCms: it.crsp === undefined ? null : Number(it.crsp),
  }));
}

/** 조석예보 응답 → 정규화 + 만조·간조 찾기 */
export function normalizeTide(items) {
  const series = items.map((it) => ({ time: it.predcDt, heightCm: Number(it.tdlvHgt) }));
  const extremes = [];
  for (let i = 1; i < series.length - 1; i++) {
    const a = series[i - 1].heightCm, b = series[i].heightCm, c = series[i + 1].heightCm;
    if (b > a && b >= c) extremes.push({ type: 'high', ...series[i] });
    else if (b < a && b <= c) extremes.push({ type: 'low', ...series[i] });
  }
  return { series, extremes };
}

/** TideBED 응답 → 선택지점 조위 */
export function normalizeTidebed(items) {
  return items.map((it) => ({
    time: it.slctdDt || it.obsrvnDt,
    heightCm: Number(it.slctdHgt ?? it.obsrvnHgt),
    refStation: it.obsvtrNm,
  }));
}

/** 단기예보 항목 → 시각별 묶음 (풍속 WSD, 풍향 VEC, 파고 WAV, 기온 TMP, 강수확률 POP) */
export function normalizeKma(items) {
  // SKY: 1 맑음, 3 구름많음, 4 흐림 / PTY: 0 없음, 1 비, 2 비·눈, 3 눈, 4 소나기
  const keep = { WSD: 'windMs', VEC: 'windDeg', WAV: 'waveM', TMP: 'tempC', POP: 'rainPct', SKY: 'sky', PTY: 'pty' };
  const byTime = new Map();
  for (const it of items) {
    const key = keep[it.category];
    if (!key) continue;
    const t = `${it.fcstDate.slice(0, 4)}-${it.fcstDate.slice(4, 6)}-${it.fcstDate.slice(6, 8)} ${it.fcstTime.slice(0, 2)}:00`;
    if (!byTime.has(t)) byTime.set(t, { time: t });
    byTime.get(t)[key] = Number(it.fcstValue);
  }
  return [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
}

/** 초단기예보 발표시각 (매시 30분 발표, 약 15분 뒤 제공) */
export function kmaUltraBase(nowMs = Date.now()) {
  const k = new Date(nowMs + KST_OFFSET_MS - 45 * 60 * 1000);
  const ymd = `${k.getUTCFullYear()}${String(k.getUTCMonth() + 1).padStart(2, '0')}${String(k.getUTCDate()).padStart(2, '0')}`;
  return { base_date: ymd, base_time: `${String(k.getUTCHours()).padStart(2, '0')}30` };
}

/** 초단기예보 → 시각별 낙뢰(LGT, kA)와 강수형태 */
export function normalizeUltra(items) {
  const byTime = new Map();
  for (const it of items) {
    if (it.category !== 'LGT' && it.category !== 'PTY' && it.category !== 'SKY') continue;
    const t = `${it.fcstDate.slice(0, 4)}-${it.fcstDate.slice(4, 6)}-${it.fcstDate.slice(6, 8)} ${it.fcstTime.slice(0, 2)}:00`;
    if (!byTime.has(t)) byTime.set(t, { time: t });
    byTime.get(t)[{ LGT: 'lightning', PTY: 'pty', SKY: 'sky' }[it.category]] = Number(it.fcstValue);
  }
  return [...byTime.values()].sort((a, b) => a.time.localeCompare(b.time));
}

/** 과거 구간 평균 (null 제외) */
export function meanOf(values) {
  const v = values.filter((x) => x !== null && x !== undefined && Number.isFinite(Number(x))).map(Number);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 100) / 100 : null;
}
