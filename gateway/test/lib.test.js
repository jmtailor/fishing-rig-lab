import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kmaGrid, kmaBase, kmaUltraBase, dirToDeg, nearest, normalizeTide, normalizeKma, normalizeUltra, meanOf, todayKst } from '../src/lib.js';

test('kmaGrid: 수치항은 점검 스크립트와 같은 격자(91,74)', () => {
  assert.deepEqual(kmaGrid(35.09991, 128.69702), { nx: 91, ny: 74 });
  assert.deepEqual(kmaGrid(37.5665, 126.978), { nx: 60, ny: 127 }); // 서울시청 (기상청 표 기준)
});

test('kmaBase: 발표시각 선택과 자정 넘김', () => {
  // 2026-12-04 07:14 KST = 2026-12-03 22:14 UTC → 05시 발표
  assert.deepEqual(kmaBase(Date.UTC(2026, 11, 3, 22, 14)), { base_date: '20261204', base_time: '0500' });
  // 2026-12-04 01:00 KST → 전날 23시 발표
  assert.deepEqual(kmaBase(Date.UTC(2026, 11, 3, 16, 0)), { base_date: '20261203', base_time: '2300' });
  assert.equal(todayKst(Date.UTC(2026, 11, 3, 16, 0)), '20261204');
});

test('dirToDeg: 16방위', () => {
  assert.equal(dirToDeg('북'), 0);
  assert.equal(dirToDeg('남남동'), 157.5);
  assert.equal(dirToDeg('북북서'), 337.5);
  assert.equal(dirToDeg('엉뚱'), null);
});

test('nearest: 가까운 순', () => {
  const st = [{ code: 'A', lat: 35.0, lon: 128.7 }, { code: 'B', lat: 35.1, lon: 128.7 }];
  assert.equal(nearest(st, 35.09, 128.7, 1)[0].code, 'B');
});

test('normalizeTide: 만조·간조', () => {
  const items = [54, 108, 136, 76, 56, 109].map((h, i) => ({ predcDt: `t${i}`, tdlvHgt: h }));
  const { extremes } = normalizeTide(items);
  assert.deepEqual(extremes.map((e) => [e.type, e.heightCm]), [['high', 136], ['low', 56]]);
});

test('normalizeKma: 시각별 묶음', () => {
  const rows = normalizeKma([
    { category: 'WSD', fcstDate: '20261204', fcstTime: '0600', fcstValue: '1.6' },
    { category: 'VEC', fcstDate: '20261204', fcstTime: '0600', fcstValue: '338' },
    { category: 'SKY', fcstDate: '20261204', fcstTime: '0600', fcstValue: '1' },
  ]);
  assert.deepEqual(rows, [{ time: '2026-12-04 06:00', windMs: 1.6, windDeg: 338, sky: 1 }]);
});

test('kmaUltraBase: 매시 30분 발표, 45분 여유', () => {
  // 10:12 KST → 09:30 발표
  assert.deepEqual(kmaUltraBase(Date.UTC(2026, 11, 4, 1, 12)), { base_date: '20261204', base_time: '0930' });
  // 00:20 KST → 전날 23:30 발표
  assert.deepEqual(kmaUltraBase(Date.UTC(2026, 11, 3, 15, 20)), { base_date: '20261203', base_time: '2330' });
});

test('normalizeUltra: 낙뢰·강수형태', () => {
  const rows = normalizeUltra([
    { category: 'LGT', fcstDate: '20261204', fcstTime: '1100', fcstValue: '0' },
    { category: 'PTY', fcstDate: '20261204', fcstTime: '1100', fcstValue: '1' },
    { category: 'T1H', fcstDate: '20261204', fcstTime: '1100', fcstValue: '12' },
  ]);
  assert.deepEqual(rows, [{ time: '2026-12-04 11:00', lightning: 0, pty: 1 }]);
});

test('meanOf: null 제외 평균', () => {
  assert.equal(meanOf([1, null, 2, undefined, 3]), 2);
  assert.equal(meanOf([null]), null);
});
