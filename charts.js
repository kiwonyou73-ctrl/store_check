/* 차트 — 외부 라이브러리 없이 HTML/SVG 로 그린다. (단일 계열이라 범례 없음, 값은 툴팁 · 표 보기로도 제공)
   텍스트는 항상 글자색, 데이터 색은 막대 · 선에만 쓴다. */
(function (g) {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';

  /* ── 툴팁 (값이 먼저, 이름은 그 아래) ── */
  let tip = null;
  function showTip(lines, x, y) {
    if (!tip) {
      tip = document.createElement('div'); tip.className = 'tip'; tip.setAttribute('role', 'tooltip');
      document.body.append(tip);
      window.addEventListener('scroll', hideTip, { passive: true });
      document.addEventListener('pointerdown', e => { if (!e.target.closest || !e.target.closest('[data-tip]')) hideTip(); });
    }
    tip.replaceChildren(...lines.map((t, i) => {
      const d = document.createElement('div'); d.className = i === 0 ? 'tip-v' : 'tip-s'; d.textContent = t; return d;
    }));
    tip.style.display = 'block';
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, x - w / 2)) + 'px';
    tip.style.top = (y - h - 14 < 8 ? y + 18 : y - h - 14) + 'px';
  }
  function hideTip() { if (tip) tip.style.display = 'none'; }

  /* ── 가로 막대: 항목 이름은 막대 위, 값은 막대 끝 ── */
  function hbars(host, { rows, max, empty }) {
    host.replaceChildren();
    if (!rows.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = empty || '데이터가 없습니다'; host.append(p); return; }
    const top = max || Math.max(1, ...rows.map(r => r.value));
    for (const r of rows) {
      const row = document.createElement('div'); row.className = 'hb-row'; row.tabIndex = 0; row.dataset.tip = '1';
      row.setAttribute('aria-label', r.tip.join(', '));
      const label = document.createElement('div'); label.className = 'hb-label'; label.textContent = r.label;
      if (r.badge) { const b = document.createElement('span'); b.className = 'tag crit'; b.textContent = r.badge; label.append(b); }
      const track = document.createElement('div'); track.className = 'hb-track';
      const pct = Math.max(0, r.value) / top * 100;
      const bar = document.createElement('div'); bar.className = 'hb-bar';
      bar.style.width = r.value > 0 ? `max(2px, ${pct}%)` : '0';
      const val = document.createElement('span'); val.className = 'hb-val'; val.textContent = r.valueText;
      val.style.left = r.value > 0 ? `calc(max(2px, ${pct}%) + 6px)` : '6px';
      track.append(bar, val); row.append(label, track);
      const show = e => {
        const b = bar.getBoundingClientRect();
        showTip(r.tip, e && e.clientX != null && e.type !== 'focus' ? e.clientX : b.left + Math.max(b.width, 20), b.top);
      };
      row.addEventListener('pointerenter', show); row.addEventListener('pointermove', show);
      row.addEventListener('pointerdown', show); row.addEventListener('focus', show);
      row.addEventListener('pointerleave', hideTip); row.addEventListener('blur', hideTip);
      host.append(row);
    }
  }

  /* ── 꺾은선: 주별 평균 점수. 점검이 없는 주는 선을 끊는다 ── */
  function el(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    if (parent) parent.append(e);
    return e;
  }

  function line(host, { points, unit, label, empty }) {
    host.replaceChildren();
    const have = points.filter(p => p.value !== null);
    if (!have.length) { const p = document.createElement('p'); p.className = 'empty'; p.textContent = empty || '데이터가 없습니다'; host.append(p); return; }
    const W = Math.max(260, host.clientWidth || 320), H = 200, L = 36, R = 40, T = 16, B = 30;
    const lo0 = Math.min(...have.map(p => p.value)), hi0 = Math.max(...have.map(p => p.value));
    let lo = Math.max(0, Math.floor((lo0 - 3) / 5) * 5), hi = Math.min(100, Math.ceil((hi0 + 3) / 5) * 5);
    if (hi - lo < 10) { lo = Math.max(0, hi - 10); hi = lo + 10; }
    const step = (hi - lo) > 30 ? 10 : 5;
    const n = points.length;
    const X = i => n === 1 ? (L + W - R) / 2 : L + (W - L - R) * i / (n - 1);
    const Y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));

    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', tabindex: 0, 'data-tip': 1,
      'aria-label': `${label}: ` + points.map(p => `${p.label} ${p.value === null ? '점검 없음' : p.value + unit}`).join(', ') });
    svg.style.display = 'block'; svg.style.maxWidth = '100%'; svg.style.touchAction = 'pan-y';

    for (let v = lo; v <= hi; v += step) {          // 가는 실선 격자 + 눈금
      el('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), stroke: '#e3e6ea', 'stroke-width': 1 }, svg);
      const t = el('text', { x: L - 6, y: Y(v) + 4, 'text-anchor': 'end', fill: '#5b6472', 'font-size': 11 }, svg); t.textContent = v;
    }
    const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((W - L - R) / 46))));
    points.forEach((p, i) => {
      if (i % every) return;
      const t = el('text', { x: X(i), y: H - 9, 'text-anchor': 'middle', fill: '#5b6472', 'font-size': 11 }, svg); t.textContent = p.label;
    });

    // 선 (연속 구간별로)
    let seg = [];
    const flush = () => {
      if (seg.length > 1) el('polyline', { points: seg.map(i => `${X(i)},${Y(points[i].value)}`).join(' '), fill: 'none',
        stroke: 'var(--series)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }, svg);
      seg = [];
    };
    points.forEach((p, i) => { if (p.value === null) flush(); else seg.push(i); }); flush();

    const showDots = n <= 14;
    let lastIdx = -1;
    points.forEach((p, i) => { if (p.value !== null) lastIdx = i; });
    points.forEach((p, i) => {
      if (p.value === null || !(showDots || i === lastIdx)) return;
      el('circle', { cx: X(i), cy: Y(p.value), r: 4, fill: 'var(--series)', stroke: '#fff', 'stroke-width': 2 }, svg);
    });
    const end = el('text', { x: X(lastIdx), y: Y(points[lastIdx].value) - 10, 'text-anchor': lastIdx === n - 1 && n > 1 ? 'end' : 'middle',
      fill: '#111827', 'font-size': 12, 'font-weight': 700 }, svg);
    end.textContent = points[lastIdx].value + unit;

    // 십자선 + 강조 점 + 툴팁
    const cross = el('line', { y1: T, y2: H - B, stroke: '#9aa3af', 'stroke-width': 1, visibility: 'hidden' }, svg);
    const hot = el('circle', { r: 6, fill: 'var(--series)', stroke: '#fff', 'stroke-width': 2, visibility: 'hidden' }, svg);
    let cur = -1;
    function focusIdx(i, clientY) {
      cur = Math.max(0, Math.min(n - 1, i)); const p = points[cur];
      cross.setAttribute('x1', X(cur)); cross.setAttribute('x2', X(cur)); cross.setAttribute('visibility', 'visible');
      if (p.value === null) hot.setAttribute('visibility', 'hidden');
      else { hot.setAttribute('cx', X(cur)); hot.setAttribute('cy', Y(p.value)); hot.setAttribute('visibility', 'visible'); }
      const r = svg.getBoundingClientRect();
      showTip([p.value === null ? '점검 없음' : p.value + unit, p.title, `점검 ${p.n}건`], r.left + X(cur) * (r.width / W),
        clientY != null ? clientY : r.top + (p.value === null ? T : Y(p.value)));
    }
    const clear = () => { cross.setAttribute('visibility', 'hidden'); hot.setAttribute('visibility', 'hidden'); hideTip(); cur = -1; };
    const nearest = e => { const r = svg.getBoundingClientRect(); const x = (e.clientX - r.left) * (W / r.width);
      return n === 1 ? 0 : Math.round((x - L) / ((W - L - R) / (n - 1))); };
    svg.addEventListener('pointermove', e => focusIdx(nearest(e), e.clientY));
    svg.addEventListener('pointerdown', e => focusIdx(nearest(e), e.clientY));
    svg.addEventListener('pointerleave', clear);
    svg.addEventListener('blur', clear);
    svg.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') { focusIdx(cur < 0 ? 0 : cur + 1); e.preventDefault(); }
      else if (e.key === 'ArrowLeft') { focusIdx(cur < 0 ? n - 1 : cur - 1); e.preventDefault(); }
      else if (e.key === 'Escape') clear();
    });
    host.append(svg);
  }

  /* ── 표 보기: 차트의 모든 값을 표로도 제공 ── */
  function table(host, headers, rows) {
    host.replaceChildren();
    const d = document.createElement('details'); d.className = 'tv';
    const s = document.createElement('summary'); s.textContent = '표로 보기'; d.append(s);
    const t = document.createElement('table');
    const thead = t.createTHead().insertRow();
    headers.forEach(x => { const th = document.createElement('th'); th.textContent = x; thead.append(th); });
    const tb = t.createTBody();
    rows.forEach(r => { const tr = tb.insertRow(); r.forEach(c => { tr.insertCell().textContent = c; }); });
    d.append(t); host.append(d);
  }

  g.Charts = { hbars, line, table, hideTip };
})(window);
