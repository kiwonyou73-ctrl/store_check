/* 점수 계산 · 저장 검증 · CSV · ZIP — 화면과 무관한 순수 로직 */
(function (g) {
  'use strict';

  const OK = '적합', NG = '부적합', NA = '해당없음';

  /* ── 점수 ─────────────────────────────────────────────
     점수 = 적합 배점 합 ÷ (해당없음을 뺀 배점 합) × 100
     중대 항목이 부적합이면 점수와 별개로 critical 목록에 모은다. */
  function pct(earned, possible) {
    return possible > 0 ? Math.round((earned / possible) * 1000) / 10 : null;
  }

  function stats(items, answers) {
    let earned = 0, possible = 0, answered = 0, naCount = 0;
    const fails = [], critical = [], areas = new Map();
    for (const it of items) {
      let ar = areas.get(it.area);
      if (!ar) { ar = { area: it.area, earned: 0, possible: 0, answered: 0, total: 0, applied: 0, fails: 0 }; areas.set(it.area, ar); }
      ar.total++;
      const r = answers[it.code] && answers[it.code].result;
      if (!r) continue;
      answered++; ar.answered++;
      if (r === NA) { naCount++; continue; }
      possible += it.points; ar.possible += it.points; ar.applied++;
      if (r === OK) { earned += it.points; ar.earned += it.points; }
      else { ar.fails++; fails.push(it); if (it.critical) critical.push(it); }
    }
    const areaList = [...areas.values()].map(a => ({ ...a, pct: pct(a.earned, a.possible) }));
    return {
      earned, possible, answered, naCount, total: items.length,
      pct: pct(earned, possible), fails, critical, areas: areaList,
    };
  }

  function fmtPct(p) {
    if (p === null || p === undefined) return '–';
    return Number.isInteger(p) ? String(p) : p.toFixed(1);
  }

  /* ── 저장 검증 ────────────────────────────────────────
     · 모든 항목에 결과가 있어야 한다
     · 사진필수 항목이 부적합이면 사진이 1장 이상 있어야 한다 */
  function needsPhoto(item, ans) {
    return !!(item.photoRequired && ans && ans.result === NG && (ans.photos || []).length === 0);
  }

  function problems(items, answers) {
    const out = [];
    for (const it of items) {
      const a = answers[it.code];
      if (!a || !a.result) out.push({ code: it.code, kind: 'empty' });
      else if (needsPhoto(it, a)) out.push({ code: it.code, kind: 'photo' });
    }
    return out;
  }

  /* ── CSV (점검이력_2026Q3.csv 와 같은 13개 열) ────────── */
  const HEADER = ['점검ID', '점검일', '매장코드', '매장명', '권역', '점검자', '항목코드', '영역', '점검항목', '배점', '결과', '메모', '사진수'];

  function cell(v) {
    let s = v == null ? '' : String(v);
    s = s.replace(/\r\n|\r|\n/g, ' ');
    // 엑셀이 수식으로 읽지 않도록 (예: 메모가 "-14℃" 로 시작하는 경우)
    if (/^[=+\-@\t]/.test(s)) s = ' ' + s;
    return /[",]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const byCode = (a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

  // 지난 분기 파일과 같은 순서: 점검ID 오름차순 → 항목코드 오름차순 (항목표 CSV 의 순서가 아님)
  function csvRows(insp) {
    return [...insp.items].sort(byCode).map(it => {
      const a = insp.answers[it.code] || {};
      const ng = a.result === NG;   // 메모·사진은 부적합일 때만 내보낸다
      return [
        insp.id, insp.date, insp.storeCode, insp.storeName, insp.region, insp.inspector,
        it.code, it.area, it.name, it.points, a.result || '',
        ng ? (a.memo || '').trim() : '', ng ? (a.photos || []).length : 0,
      ];
    });
  }

  /* 상세 CSV (점검 1건 = 항목 수만큼의 행). opts.header=false 면 머리글 줄과 BOM 을 빼서
     지난 분기 파일 뒤에 그대로 붙일 수 있다. */
  function toCSV(inspections, opts) {
    const header = !opts || opts.header !== false;
    const lines = header ? [HEADER.map(cell).join(',')] : [];
    for (const insp of [...inspections].sort(byId)) for (const row of csvRows(insp)) lines.push(row.map(cell).join(','));
    if (!lines.length) return '';
    return (header ? '\uFEFF' : '') + lines.join('\r\n') + '\r\n';   // BOM: 엑셀에서 한글이 깨지지 않게
  }

  /* 요약 CSV (점검 1건 = 1행) */
  const SUMMARY_HEAD = ['점검ID', '점검일', '매장코드', '매장명', '권역', '점검자', '점수', '획득배점', '적용배점',
    '적합', '부적합', '해당없음', '중대부적합', '중대부적합항목', '사진수'];

  function summaryCSV(inspections, opts) {
    const header = !opts || opts.header !== false;
    const list = [...inspections].sort(byId);
    const areas = [];
    for (const i of list) for (const it of i.items) if (!areas.includes(it.area)) areas.push(it.area);
    const lines = header ? [[...SUMMARY_HEAD, ...areas.map(a => '점수_' + a)].map(cell).join(',')] : [];
    for (const i of list) {
      const st = stats(i.items, i.answers);
      let photos = 0;
      for (const it of i.items) { const a = i.answers[it.code]; if (a && a.result === NG) photos += (a.photos || []).length; }
      const byArea = new Map(st.areas.map(a => [a.area, a.pct]));
      const row = [i.id, i.date, i.storeCode, i.storeName, i.region, i.inspector,
        st.pct === null ? '' : st.pct, st.earned, st.possible,
        st.answered - st.naCount - st.fails.length, st.fails.length, st.naCount,
        st.critical.length, st.critical.map(x => x.code).sort().join('/'), photos,
        ...areas.map(a => (byArea.has(a) && byArea.get(a) !== null ? byArea.get(a) : ''))];
      lines.push(row.map(cell).join(','));
    }
    if (!lines.length) return '';
    return (header ? '\uFEFF' : '') + lines.join('\r\n') + '\r\n';
  }

  /* ── ZIP (무압축 저장 방식) ─────────────────────────── */
  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(u8) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  /* files: [{name: string, data: Uint8Array}] → Blob */
  function zip(files) {
    const enc = new TextEncoder();
    const d = new Date();
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    const parts = [], central = [];
    let offset = 0;
    for (const f of files) {
      const name = enc.encode(f.name);
      const crc = crc32(f.data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true);
      lh.setUint16(8, 0, true); lh.setUint16(10, time, true); lh.setUint16(12, date, true);
      lh.setUint32(14, crc, true); lh.setUint32(18, f.data.length, true); lh.setUint32(22, f.data.length, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, f.data);

      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true);
      ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true); ch.setUint16(12, time, true); ch.setUint16(14, date, true);
      ch.setUint32(16, crc, true); ch.setUint32(20, f.data.length, true); ch.setUint32(24, f.data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + f.data.length;
    }
    let cdSize = 0;
    for (const p of central) cdSize += p.length;
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], { type: 'application/zip' });
  }


  /* ── 현황(대시보드) 집계 ───────────────────────────────
     · 부적합률 = 부적합 항목 수 ÷ 적용 항목 수(해당없음 제외)
     · 평균 점수 = 점검별 점수(해당없음 제외 배점 기준)의 단순 평균
     · 주 = 월요일 시작. 4주/8주는 이번 주를 포함해 거슬러 센다. weeks=0 이면 전체 */
  const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
  const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const mondayOf = d => addDays(d, -((d.getDay() + 6) % 7));
  const r1 = x => Math.round(x * 10) / 10;
  const DAY = 864e5;

  function dashboard(done, weeks, today) {
    const thisMon = mondayOf(today);
    const periodStart = weeks ? addDays(thisMon, -7 * (weeks - 1)) : null;
    const list = done.filter(i => !periodStart || parseDate(i.date) >= periodStart);
    const out = { count: 0, stores: 0, avg: null, failRate: null, fails: 0, applied: 0, critStores: 0, byArea: [], weekly: [], top: [] };
    if (!list.length) return out;

    const times = list.map(i => +parseDate(i.date));
    const first = periodStart || mondayOf(new Date(Math.min(...times)));
    const lastMon = new Date(Math.max(+thisMon, +mondayOf(new Date(Math.max(...times)))));
    const nWeeks = Math.round((lastMon - first) / (7 * DAY)) + 1;
    const buckets = Array.from({ length: nWeeks }, (_, k) => {
      const s = addDays(first, 7 * k);
      return { start: ymd(s), end: ymd(addDays(s, 6)), sum: 0, scored: 0, count: 0 };
    });

    const stores = new Set(), crit = new Set(), areaMap = new Map(), itemMap = new Map();
    let sumPct = 0, nPct = 0, fails = 0, applied = 0;
    for (const insp of list) {
      const st = stats(insp.items, insp.answers);
      stores.add(insp.storeCode);
      if (st.critical.length) crit.add(insp.storeCode);
      fails += st.fails.length; applied += st.answered - st.naCount;
      const k = Math.min(nWeeks - 1, Math.max(0, Math.floor(Math.round((parseDate(insp.date) - first) / DAY) / 7)));
      buckets[k].count++;
      if (st.pct !== null) { sumPct += st.pct; nPct++; buckets[k].sum += st.pct; buckets[k].scored++; }
      for (const a of st.areas) {
        const m = areaMap.get(a.area) || { area: a.area, fails: 0, applied: 0 };
        m.fails += a.fails; m.applied += a.applied; areaMap.set(a.area, m);
      }
      for (const it of insp.items) {
        const res = insp.answers[it.code] && insp.answers[it.code].result;
        if (res !== OK && res !== NG) continue;
        const m = itemMap.get(it.code) || { code: it.code, name: it.name, area: it.area, critical: it.critical, count: 0, applied: 0 };
        m.applied++; if (res === NG) m.count++;
        itemMap.set(it.code, m);
      }
    }
    out.count = list.length; out.stores = stores.size; out.critStores = crit.size;
    out.fails = fails; out.applied = applied;
    out.avg = nPct ? r1(sumPct / nPct) : null;
    out.failRate = applied ? r1(fails / applied * 100) : null;
    out.byArea = [...areaMap.values()].map(m => ({ ...m, rate: m.applied ? r1(m.fails / m.applied * 100) : null }));
    out.weekly = buckets.map(b => ({ start: b.start, end: b.end, n: b.count, avg: b.scored ? r1(b.sum / b.scored) : null }));
    out.top = [...itemMap.values()].filter(m => m.count > 0)
      .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1)).slice(0, 5)
      .map(m => ({ ...m, rate: r1(m.count / m.applied * 100) }));
    return out;
  }

  g.Core = { OK, NG, NA, dashboard, parseDate, ymd, addDays, mondayOf, stats, fmtPct, needsPhoto, problems, toCSV, summaryCSV, csvRows, zip, crc32, HEADER };
})(window);
