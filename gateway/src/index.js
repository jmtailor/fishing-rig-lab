// 해양 데이터 게이트웨이 (Cloudflare Worker)
// 공공데이터포털 인증키를 서버에만 두고, 여러 앱이 같은 주소로 조류·조석·조위·날씨를 받아 가도록 중계한다.
//
// GET /v1/stations?type=current|tide&lat=&lon=&limit=   가까운 예보지점
// GET /v1/current?obsCode=&date=yyyyMMdd               조류예보(시계열)
// GET /v1/tide?obsCode=&date=                          조석예보(시계열) + 만조·간조
// GET /v1/tidebed?lat=&lon=&date=                      좌표 기준 예측 조위 (육지 좌표면 바다 쪽으로 보정)
// GET /v1/weather?lat=&lon=                            기상청 단기예보 (풍속·풍향·파고·기온·강수확률)
// GET /v1/spot?lat=&lon=&date=                         위 데이터를 한 번에 (앱 핀 조회용)
// 모든 요청은 X-App-Id 헤더(또는 ?app=)가 ALLOWED_APPS 안에 있어야 한다.

import stations from './stations.json';
import {
  nearest, kmaGrid, kmaBase, kmaUltraBase, todayKst, meanOf,
  normalizeCurrent, normalizeTide, normalizeTidebed, normalizeKma, normalizeUltra,
} from './lib.js';

const API = 'https://apis.data.go.kr';
const ATTRIBUTION = {
  khoa: '국립해양조사원 (공공데이터포털, 공공누리 제1유형)',
  kma: '기상청 (공공데이터포털)',
};

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'X-App-Id, Content-Type',
  'Access-Control-Max-Age': '86400',
};

function json(body, status = 200, maxAge = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
      ...CORS,
    },
  });
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function num(v, name) {
  const n = Number(v);
  if (v === null || v === '' || !Number.isFinite(n)) throw new HttpError(400, `${name} 값이 필요해요`);
  return n;
}

function keyParam(env) {
  const k = (env.DATA_GO_KR_KEY || '').trim();
  if (!k) throw new HttpError(500, '게이트웨이에 인증키가 설정되지 않았어요');
  return k.includes('%') ? k : encodeURIComponent(k); // Encoding 키/Decoding 키 모두 허용
}

/** 공공데이터포털 호출 + Cloudflare 캐시 */
async function upstream(env, ctx, path, params, ttl) {
  const qs = new URLSearchParams(params).toString();
  const cacheKey = new Request(`https://cache.marine-gateway/${path}?${qs}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return { data: await hit.json(), cached: true };

  let res;
  try {
    res = await fetch(`${API}/${path}?serviceKey=${keyParam(env)}&${qs}`, { cf: { cacheTtl: 0 }, signal: AbortSignal.timeout(12000) });
  } catch (e) {
    throw new HttpError(504, '상위 API 응답이 늦어요 (12초 초과)');
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new HttpError(502, `상위 API 응답을 해석하지 못했어요 (HTTP ${res.status})`);
  }
  const header = data.header || data.response?.header || {};
  if (header.resultCode && header.resultCode !== '00') {
    return { data, cached: false, error: `${header.resultCode} ${header.resultMsg}` };
  }
  ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), {
    headers: { 'Cache-Control': `public, max-age=${ttl}` },
  })));
  return { data, cached: false };
}

function itemsOf(data) {
  const it = data.body?.items?.item ?? data.response?.body?.items?.item ?? [];
  return Array.isArray(it) ? it : [it];
}

// ---------------------------------------------------------------- handlers

async function getCurrent(env, ctx, obsCode, date) {
  const r = await upstream(env, ctx, '1192136/crntFcstTime/GetCrntFcstTimeApiService',
    { obsCode, reqDate: date, min: 30, numOfRows: 48, pageNo: 1, type: 'json' }, 12 * 3600);
  if (r.error) throw new HttpError(502, `조류예보 오류: ${r.error}`);
  const items = itemsOf(r.data);
  const st = stations.current.find((s) => s.code === obsCode);
  return {
    station: st || { code: obsCode, name: items[0]?.obsvtrNm },
    unit: { speed: 'cm/s', dir: '흐르는 방향(°)' },
    series: normalizeCurrent(items),
    source: ATTRIBUTION.khoa,
  };
}

async function getTide(env, ctx, obsCode, date) {
  const r = await upstream(env, ctx, '1192136/tideFcstTime/GetTideFcstTimeApiService',
    { obsCode, reqDate: date, min: 30, numOfRows: 48, pageNo: 1, type: 'json' }, 12 * 3600);
  if (r.error) throw new HttpError(502, `조석예보 오류: ${r.error}`);
  const items = itemsOf(r.data);
  const st = stations.tide.find((s) => s.code === obsCode);
  return {
    station: st || { code: obsCode, name: items[0]?.obsvtrNm },
    unit: { height: 'cm' },
    ...normalizeTide(items),
    source: ATTRIBUTION.khoa,
  };
}

async function getTidebed(env, ctx, lat, lon, date) {
  // 방파제·육지 좌표는 거부되므로, 실패하면 가까운 조류 지점(바다) 방향으로 조금씩 옮겨 재시도
  const sea = nearest(stations.current, lat, lon, 1)[0];
  // 여러 보정 좌표를 동시에 조회하고, 원래 좌표에 가장 가까운 성공 결과를 쓴다 (순차 재시도는 느림)
  const tries = sea ? [0, 0.15, 0.3, 0.5] : [0];
  const results = await Promise.all(tries.map(async (t) => {
    const qLat = sea ? lat + (sea.lat - lat) * t : lat;
    const qLon = sea ? lon + (sea.lon - lon) * t : lon;
    try {
      const r = await upstream(env, ctx, '1192136/tidebed/GetTidebedApiService',
        { lat: qLat.toFixed(5), lot: qLon.toFixed(5), reqDate: date, min: 30, numOfRows: 48, pageNo: 1, type: 'json' }, 12 * 3600);
      return r.error ? null : { t, qLat, qLon, data: r.data };
    } catch { return null; }
  }));
  const ok = results.find(Boolean);
  if (!ok) throw new HttpError(502, 'TideBED: 이 좌표 근처에서 조위를 계산하지 못했어요');
  return {
    query: { lat: Number(ok.qLat.toFixed(5)), lon: Number(ok.qLon.toFixed(5)), shifted: ok.t > 0 },
    unit: { height: 'cm' },
    series: normalizeTidebed(itemsOf(ok.data)),
    source: ATTRIBUTION.khoa,
  };
}

async function getWeather(env, ctx, lat, lon) {
  const { nx, ny } = kmaGrid(lat, lon);
  const base = kmaBase();
  const r = await upstream(env, ctx, '1360000/VilageFcstInfoService_2.0/getVilageFcst',
    { ...base, nx, ny, numOfRows: 1000, pageNo: 1, dataType: 'JSON' }, 30 * 60);
  if (r.error) throw new HttpError(502, `단기예보 오류: ${r.error}`);
  let nowcast = [];
  try {
    const u = await upstream(env, ctx, '1360000/VilageFcstInfoService_2.0/getUltraSrtFcst',
      { ...kmaUltraBase(), nx, ny, numOfRows: 60, pageNo: 1, dataType: 'JSON' }, 10 * 60);
    if (!u.error) nowcast = normalizeUltra(itemsOf(u.data));
  } catch { /* 낙뢰 정보는 선택 */ }
  return {
    grid: { nx, ny, ...base },
    unit: { wind: 'm/s', windDir: '불어오는 방향(°)', wave: 'm', temp: '°C', rain: '%', sky: '1 맑음 3 구름많음 4 흐림', pty: '0 없음 1 비 2 비/눈 3 눈 4 소나기', lightning: 'kA (0 없음)' },
    series: normalizeKma(itemsOf(r.data)),
    nowcast,
    source: ATTRIBUTION.kma,
  };
}

/** Open-Meteo 해양 모델: 동해처럼 조류 예보지점이 없는 곳의 보조 데이터 (해안 정확도 제한, 상업 이용 시 유료) */
async function getOpenMeteo(ctx, lat, lon) {
  const qs = new URLSearchParams({
    latitude: lat.toFixed(4), longitude: lon.toFixed(4), timezone: 'Asia/Seoul', forecast_days: '3', past_days: '30',
    hourly: 'wave_height,wave_period,ocean_current_velocity,ocean_current_direction',
  }).toString();
  const cacheKey = new Request(`https://cache.marine-gateway/openmeteo2?${qs}`);
  let data = await (await caches.default.match(cacheKey))?.json();
  if (!data) {
    let res;
    for (let attempt = 0; attempt < 2; attempt++) {  // 일시 오류 대비 1회 재시도
      try {
        res = await fetch(`https://marine-api.open-meteo.com/v1/marine?${qs}`, { signal: AbortSignal.timeout(7000) });
        if (res.ok) break;
      } catch { res = null; }
    }
    if (!res || !res.ok) throw new HttpError(502, `Open-Meteo 응답 실패${res ? ' HTTP ' + res.status : ' (시간 초과)'}`);
    data = await res.json();
    ctx.waitUntil(caches.default.put(cacheKey, new Response(JSON.stringify(data), { headers: { 'Cache-Control': 'public, max-age=3600' } })));
  }
  // 같은 바다 격자점의 바람·돌풍·기온 (Open-Meteo 예보 API)
  let wx = null;
  try {
    const qw = new URLSearchParams({
      latitude: lat.toFixed(4), longitude: lon.toFixed(4), timezone: 'Asia/Seoul', forecast_days: '3',
      hourly: 'temperature_2m,wind_speed_10m,wind_gusts_10m,wind_direction_10m', wind_speed_unit: 'ms',
    }).toString();
    const wKey = new Request(`https://cache.marine-gateway/openmeteo-wx?${qw}`);
    wx = await (await caches.default.match(wKey))?.json();
    if (!wx) {
      const rw = await fetch(`https://api.open-meteo.com/v1/forecast?${qw}`, { signal: AbortSignal.timeout(7000) });
      if (rw.ok) {
        wx = await rw.json();
        ctx.waitUntil(caches.default.put(wKey, new Response(JSON.stringify(wx), { headers: { 'Cache-Control': 'public, max-age=1800' } })));
      }
    }
  } catch { wx = null; }
  const wxIdx = new Map(((wx && wx.hourly && wx.hourly.time) || []).map((t, i) => [t.replace('T', ' '), i]));
  const wh = (wx && wx.hourly) || {};
  const h = data.hourly || {};
  const nowKey = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 13).replace('T', ' ');
  const times = (h.time || []).map((t) => t.replace('T', ' '));
  const pastIdx = times.map((t, i) => (t.slice(0, 13) < nowKey ? i : -1)).filter((i) => i >= 0);
  const firstFuture = times.findIndex((t) => t.slice(0, 10) >= nowKey.slice(0, 10));
  const keepFrom = firstFuture < 0 ? 0 : firstFuture;
  return {
    grid: { lat: data.latitude, lon: data.longitude },
    waveMean30d: meanOf(pastIdx.map((i) => h.wave_height?.[i])),
    unit: { wave: 'm', period: 's', current: 'cm/s', currentDir: '흐르는 방향(°)', temp: '°C', wind: 'm/s', gust: 'm/s (순간)' },
    series: times.slice(keepFrom).map((t, j) => { const i = j + keepFrom; return {
      time: t,
      waveM: h.wave_height?.[i] ?? null,
      wavePeriodS: h.wave_period?.[i] ?? null,
      currentCms: h.ocean_current_velocity?.[i] == null ? null : Math.round(h.ocean_current_velocity[i] / 0.036 * 10) / 10,
      currentDeg: h.ocean_current_direction?.[i] ?? null,
      ...(wxIdx.has(t) ? {
        tempC: wh.temperature_2m?.[wxIdx.get(t)] ?? null,
        windMs: wh.wind_speed_10m?.[wxIdx.get(t)] ?? null,
        gustMs: wh.wind_gusts_10m?.[wxIdx.get(t)] ?? null,
        windDeg: wh.wind_direction_10m?.[wxIdx.get(t)] ?? null,
      } : {}),
    }; }),
    source: 'Open-Meteo Marine (모델 추정, 연안 정확도 제한)',
  };
}

async function settle(p) {
  try { return await p; } catch (e) { return { error: e.message }; }
}

async function route(request, env, ctx) {
  const url = new URL(request.url);
  const q = url.searchParams;
  const date = q.get('date') || todayKst();
  if (!/^\d{8}$/.test(date)) throw new HttpError(400, 'date는 yyyyMMdd 형식이에요');

  switch (url.pathname) {
    case '/':
    case '/v1':
      return json({ name: 'marine-gateway', version: 1, stations: { current: stations.current.length, tide: stations.tide.length, generatedAt: stations.generatedAt } });
    case '/v1/stations': {
      const type = q.get('type') === 'tide' ? 'tide' : 'current';
      const lat = num(q.get('lat'), 'lat'), lon = num(q.get('lon'), 'lon');
      const limit = Math.min(20, Math.max(1, Number(q.get('limit') || 5)));
      return json({ type, stations: nearest(stations[type], lat, lon, limit) }, 200, 86400);
    }
    case '/v1/current':
      return json(await getCurrent(env, ctx, q.get('obsCode') || '', date), 200, 3600);
    case '/v1/tide':
      return json(await getTide(env, ctx, q.get('obsCode') || '', date), 200, 3600);
    case '/v1/tidebed':
      return json(await getTidebed(env, ctx, num(q.get('lat'), 'lat'), num(q.get('lon'), 'lon'), date), 200, 3600);
    case '/v1/weather':
      return json(await getWeather(env, ctx, num(q.get('lat'), 'lat'), num(q.get('lon'), 'lon')), 200, 600);
    case '/v1/spot': {
      const lat = num(q.get('lat'), 'lat'), lon = num(q.get('lon'), 'lon');
      const cur = nearest(stations.current, lat, lon, 1)[0];
      const tide = nearest(stations.tide, lat, lon, 1)[0];
      // 조류 예보지점이 25km 넘게 떨어져 있으면(동해 등) 조류는 Open-Meteo 모델값을 대신 안내
      const curFar = !cur || cur.distanceKm > 25;
      const [current, tideData, tidebed, weather, model] = await Promise.all([
        !curFar ? settle(getCurrent(env, ctx, cur.code, date)) : { error: '25km 안에 조류 예보지점이 없어요', station: cur ? { code: cur.code, name: cur.name } : null },
        tide ? settle(getTide(env, ctx, tide.code, date)) : { error: '가까운 조석 지점 없음' },
        settle(getTidebed(env, ctx, lat, lon, date)),
        settle(getWeather(env, ctx, lat, lon)),
        settle(getOpenMeteo(ctx, lat, lon)),
      ]);
      if (current.station && cur) current.station.distanceKm = cur.distanceKm;
      if (curFar) current.station = null;
      if (tideData.station && tide) tideData.station.distanceKm = tide.distanceKm;
      // 일부라도 실패하면 브라우저가 오류 결과를 캐시하지 않도록 (다시 불러오면 바로 재시도)
      const partial = [current.error && !curFar, tideData.error, weather.error, model.error].some(Boolean);
      return json({
        spot: { lat, lon, date },
        currentSource: curFar ? 'model' : 'station',
        current, tide: tideData, tidebed, weather, model,
      }, 200, partial ? 0 : 600);
    }
    default:
      throw new HttpError(404, '없는 경로예요');
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'GET') return json({ error: 'GET만 지원해요' }, 405);
    const url = new URL(request.url);
    const allowed = (env.ALLOWED_APPS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const app = request.headers.get('X-App-Id') || url.searchParams.get('app') || '';
    if (!['/', '/v1'].includes(url.pathname) && allowed.length && !allowed.includes(app)) {
      return json({ error: '등록되지 않은 앱이에요 (X-App-Id)' }, 403);
    }
    try {
      return await route(request, env, ctx);
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      return json({ error: e.message || '알 수 없는 오류' }, status);
    }
  },
};
