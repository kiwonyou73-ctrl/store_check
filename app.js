/* 매장 점검 앱 — 화면 · 저장(IndexedDB) · 내보내기. 서버 없이 이 기기 안에만 저장한다. */
(function () {
  'use strict';
  const { OK, NG, NA } = Core;
  const RESULTS = [OK, NG, NA];
  const DATA = window.APP_DATA;
  const root = document.getElementById('app');

  /* ───────── 작은 도우미 ───────── */
  function h(tag, props, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) {
      if (c == null || c === false) continue;
      e.append(c.nodeType ? c : document.createTextNode(c));
    }
    return e;
  }
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const pad = n => String(n).padStart(2, '0');
  function today() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
  function lsGet(k) { try { return localStorage.getItem(k) || ''; } catch { return ''; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch { /* 무시 */ } }
  const safeName = s => s.replace(/[\\/:*?"<>|]/g, '_');
  const fmtDate = ts => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  let toastTimer;
  function toast(msg, ms = 2600) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
  }

  /* ───────── 저장소 (IndexedDB) ───────── */
  let dbp;
  function openDB() {
    if (!dbp) dbp = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('이 브라우저는 저장 기능을 지원하지 않습니다'));
      const rq = indexedDB.open('store-check', 1);
      rq.onupgradeneeded = () => {
        const db = rq.result;
        db.createObjectStore('inspections', { keyPath: 'id' });
        db.createObjectStore('photos', { keyPath: 'id' }).createIndex('inspectionId', 'inspectionId');
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
    return dbp;
  }
  function run(stores, mode, make) {
    return openDB().then(db => new Promise((res, rej) => {
      const t = db.transaction(stores, mode);
      const r = make(t);
      t.oncomplete = () => res(r && r.result);
      t.onerror = t.onabort = () => rej(t.error || new Error('저장 실패'));
    }));
  }
  const dbAll = s => run(s, 'readonly', t => t.objectStore(s).getAll());
  const dbGet = (s, k) => run(s, 'readonly', t => t.objectStore(s).get(k));
  const dbPut = (s, v) => run(s, 'readwrite', t => t.objectStore(s).put(v));
  const dbDel = (s, k) => run(s, 'readwrite', t => t.objectStore(s).delete(k));
  const photosOf = id => run('photos', 'readonly', t => t.objectStore('photos').index('inspectionId').getAll(IDBKeyRange.only(id)));
  function deleteInspection(id) {
    return run(['inspections', 'photos'], 'readwrite', t => {
      t.objectStore('inspections').delete(id);
      const ps = t.objectStore('photos');
      ps.index('inspectionId').openKeyCursor(IDBKeyRange.only(id)).onsuccess = e => {
        const c = e.target.result;
        if (c) { ps.delete(c.primaryKey); c.continue(); }
      };
    });
  }

  /* ───────── 현재 점검(편집 중) 상태와 자동 저장 ───────── */
  let cur = null;            // { insp, blobs, urls, busy, flagged, refs, ... }
  let saveTimer = null, dirty = false;

  function setSaveState(s) {
    if (!cur || !cur.saveEl) return;
    cur.saveEl.className = 'save-state' + (s === 'error' ? ' error' : '');
    cur.saveEl.textContent = s === 'saving' ? '저장 중…' : s === 'error' ? '저장 실패!' : '자동 저장됨';
  }
  function touch() {
    if (!cur) return;
    cur.insp.updatedAt = Date.now();
    dirty = true; setSaveState('saving');
    clearTimeout(saveTimer); saveTimer = setTimeout(flush, 300);
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (!cur || !dirty) return true;
    const insp = cur.insp;
    dirty = false;
    try { await dbPut('inspections', insp); setSaveState('saved'); return true; }
    catch (e) { dirty = true; setSaveState('error'); toast('저장하지 못했습니다. 저장 공간을 확인하세요.'); return false; }
  }
  function releaseCur() {
    if (cur && cur.urls) for (const u of cur.urls.values()) URL.revokeObjectURL(u);
    cur = null;
  }
  const urlOf = id => {
    if (!cur.urls.has(id)) cur.urls.set(id, URL.createObjectURL(cur.blobs.get(id)));
    return cur.urls.get(id);
  };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', flush);

  /* ───────── 라우터 ───────── */
  let token = 0, onResize = null;
  { let t; window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => onResize && onResize(), 150); }); }
  async function route() {
    const my = ++token;
    await flush();
    releaseCur();
    onResize = null; Charts.hideTip();
    window.scrollTo(0, 0);
    const parts = (location.hash || '#/').replace(/^#\/?/, '').split('/');
    const view = parts[0] || 'home';
    const arg = decodeURIComponent(parts[1] || '');
    try {
      if (view === 'new') await viewPick(my);
      else if (view === 'inspect') await viewInspect(arg, my);
      else if (view === 'result') await viewResult(arg, my);
      else if (view === 'history') await viewHistory(my);
      else if (view === 'stats') await viewStats(my);
      else if (view === 'export') await viewExport(my);
      else await viewHome(my);
    } catch (e) {
      console.error(e);
      if (my === token) root.replaceChildren(h('div', { class: 'wrap' },
        h('div', { class: 'card' }, h('h2', { text: '문제가 생겼습니다' }), h('p', { text: String(e.message || e) }),
          h('button', { class: 'btn', onclick: () => { location.hash = '#/'; location.reload(); }, text: '처음으로' }))));
    }
  }
  const go = hash => { location.hash = hash; };
  window.addEventListener('hashchange', route);

  function appbar(title, backHash, right) {
    return h('div', { class: 'appbar' }, h('div', { class: 'wrap' },
      backHash ? h('button', { class: 'back', 'aria-label': '뒤로', onclick: () => go(backHash), text: '‹' }) : null,
      h('h1', { text: title }), right));
  }

  /* ───────── 공통: 하단 탭 · 예시 데이터 ───────── */
  function tabbar(active) {
    const tabs = [['home', '#/', '✎', '점검'], ['history', '#/history', '☰', '기록'], ['stats', '#/stats', '▥', '현황']];
    return [h('div', { class: 'tab-space' }),
      h('nav', { class: 'tabbar', 'aria-label': '주 메뉴' }, tabs.map(([k, href, ic, name]) =>
        h('a', { href, 'aria-current': k === active ? 'page' : null }, h('span', { class: 'ic', 'aria-hidden': 'true', text: ic }), name)))];
  }

  async function addSample() {
    toast('예시 데이터를 만드는 중…', 6000);
    try {
      const { inspections, photos } = await Sample.generate(DATA, new Date());
      await run(['inspections', 'photos'], 'readwrite', t => {
        for (const i of inspections) t.objectStore('inspections').put(i);
        for (const p of photos) t.objectStore('photos').put(p);
      });
      toast(`예시 점검 ${inspections.length}건을 넣었습니다`);
    } catch (e) { console.error(e); toast('예시 데이터를 넣지 못했습니다: ' + (e.message || e), 4000); return; }
    route();
  }
  async function removeSample() {
    const all = await dbAll('inspections');
    const ids = all.filter(i => i.sample).map(i => i.id);
    if (!ids.length || !confirm(`예시 데이터 ${ids.length}건을 지울까요?\n직접 입력한 점검은 그대로 남습니다.`)) return;
    const set = new Set(ids);
    await run(['inspections', 'photos'], 'readwrite', t => {
      for (const id of ids) t.objectStore('inspections').delete(id);
      const ps = t.objectStore('photos');
      ps.openCursor().onsuccess = e => { const c = e.target.result; if (c) { if (set.has(c.value.inspectionId)) c.delete(); c.continue(); } };
    });
    toast('예시 데이터를 지웠습니다'); route();
  }
  const sampleNote = all => {
    const n = all.filter(i => i.sample).length;
    return n ? h('div', { class: 'samplenote' }, h('span', { class: 'grow', text: `예시 데이터 ${n}건이 들어 있습니다` }),
      h('button', { class: 'btn small', onclick: removeSample, text: '예시 데이터 지우기' })) : null;
  };
  const emptyCard = text => h('div', { class: 'card emptycard' },
    h('p', { text }), h('button', { class: 'btn primary', onclick: addSample, text: '예시 데이터 넣기' }),
    h('p', { class: 'note', style: 'margin:10px 0 0', text: '최근 8주 동안 매장 40곳을 점검한 가상의 기록이 들어갑니다. 언제든 지울 수 있습니다.' }));

  /* ───────── 점검 탭(홈): 새 점검 · 진행 중 ───────── */
  async function viewHome(my) {
    const all = await dbAll('inspections');
    if (my !== token) return;
    const drafts = all.filter(i => i.status !== 'done').sort((a, b) => b.updatedAt - a.updatedAt);

    const card = i => {
      const st = Core.stats(i.items, i.answers);
      return h('div', { class: 'card' },
        h('div', { class: 'row' },
          h('div', { class: 'grow' },
            h('div', { style: 'font-weight:700;font-size:17px' }, i.storeName, h('span', { class: 'tag draft', text: '진행 중' })),
            h('div', { style: 'color:var(--sub);font-size:14px', text: `${i.date} · ${i.inspector} · ${st.answered}/${st.total} 입력` })),
          h('button', { class: 'btn small primary', onclick: () => go('#/inspect/' + encodeURIComponent(i.id)), text: '이어서' }),
          h('button', { class: 'btn small danger', 'aria-label': '삭제', text: '삭제', onclick: async () => {
            if (!confirm(`${i.storeName} (${i.date}) 점검을 삭제할까요?\n사진도 함께 지워지며 되돌릴 수 없습니다.`)) return;
            await deleteInspection(i.id); toast('삭제했습니다'); route();
          } })));
    };

    root.replaceChildren(
      appbar('매장 점검'),
      h('div', { class: 'wrap' },
        h('button', { class: 'btn primary', style: 'width:100%;min-height:60px;font-size:19px;margin-top:16px', onclick: () => go('#/new'), text: '＋ 새 점검 시작' }),
        h('div', { class: 'sec-title' }, h('h2', { text: `진행 중 (${drafts.length})` })),
        drafts.length ? drafts.map(card) : h('div', { class: 'empty', text: '진행 중인 점검이 없습니다' }),
        h('div', { class: 'card', id: 'install-card' }),
        h('p', { class: 'note', text:
          '점검 내용과 사진은 이 휴대폰의 브라우저 안에만 저장됩니다. 브라우저 데이터를 지우거나 앱을 삭제하면 함께 사라지니, 점검을 마치면 기록 탭에서 "내보내기"로 파일을 따로 보관하세요. ' +
          `(항목 ${DATA.items.length}개 · 매장 ${DATA.stores.length}곳 · 데이터 기준일 ${DATA.builtAt})` })),
      ...tabbar('home'));
    paintInstall();
  }

  /* ───────── 새 점검: 점검자 · 매장 선택 ───────── */
  async function viewPick(my) {
    const all = await dbAll('inspections');
    if (my !== token) return;
    let region = '', q = '';
    const nameIn = h('input', { class: 'input', id: 'inspector', placeholder: '이름', autocomplete: 'name', value: lsGet('inspector'), enterkeyhint: 'next' });
    const dateIn = h('input', { class: 'input', type: 'date', value: today(), oninput: renderList });
    const searchIn = h('input', { class: 'input', type: 'search', placeholder: '매장명 · 매장코드 검색 (예: 잠실, 1003)', enterkeyhint: 'search',
      oninput: e => { q = e.target.value; renderList(); } });
    const regions = [...new Set(DATA.stores.map(s => s.region))];
    const chipBox = h('div', { class: 'chips' });
    const listBox = h('div');

    function renderChips() {
      chipBox.replaceChildren(...['', ...regions].map(r =>
        h('button', { class: 'chip', 'aria-pressed': String(region === r), text: r || '전체',
          onclick: () => { region = r; renderChips(); renderList(); } })));
    }
    const norm = s => s.toLowerCase().replace(/\s+/g, '');
    function renderList() {
      const nq = norm(q);
      const date = dateIn.value;
      const found = DATA.stores.filter(s => (!region || s.region === region) &&
        (!nq || norm(`${s.name}${s.code}${s.region}${s.sv}`).includes(nq)));
      if (!found.length) { listBox.replaceChildren(h('div', { class: 'empty', text: '검색 결과가 없습니다' })); return; }
      listBox.replaceChildren(...found.map(s => {
        const ex = all.filter(i => i.storeCode === s.code && i.date === date).sort((a, b) => b.updatedAt - a.updatedAt)[0];
        return h('button', { class: 'list-item', onclick: () => pickStore(s) },
          h('div', { class: 't' }, s.name,
            ex ? h('span', { class: 'tag ' + (ex.status === 'done' ? 'done' : 'draft'), text: ex.status === 'done' ? '이 날짜 완료' : '이 날짜 진행 중' }) : null),
          h('div', { class: 's', text: `${s.code} · ${s.region} · ${s.type} · 좌석 ${s.seats}` }));
      }));
    }

    async function pickStore(s) {
      const inspector = nameIn.value.trim();
      if (!inspector) { toast('점검자 이름을 먼저 입력하세요'); nameIn.focus(); nameIn.scrollIntoView({ block: 'center' }); return; }
      if (!dateIn.value) { toast('점검일을 선택하세요'); return; }
      lsSet('inspector', inspector);
      const date = dateIn.value;
      const ex = all.filter(i => i.storeCode === s.code && i.date === date).sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (ex && ex.status !== 'done') { go('#/inspect/' + encodeURIComponent(ex.id)); return; }   // 진행 중인 점검 이어서
      if (ex && !confirm(`${s.name}은(는) ${date}에 이미 완료한 점검이 있습니다.\n새 점검을 또 시작할까요?`)) return;
      const base = `IN-${date.replaceAll('-', '')}-${s.code.replace(/^\D+-?/, '') || s.code}`;
      const ids = new Set(all.map(i => i.id));
      let id = base, n = 2;
      while (ids.has(id)) id = `${base}-${n++}`;
      const now = Date.now();
      const insp = {
        id, inspector, date, storeCode: s.code, storeName: s.name, region: s.region,
        items: DATA.items.map(x => ({ ...x })),      // 이 시점의 항목표를 함께 보관
        answers: {}, status: 'draft', createdAt: now, updatedAt: now,
      };
      try { await dbPut('inspections', insp); } catch { toast('저장하지 못했습니다. 저장 공간을 확인하세요.'); return; }
      go('#/inspect/' + encodeURIComponent(id));
    }

    root.replaceChildren(
      appbar('새 점검', '#/'),
      h('div', { class: 'wrap' },
        h('label', { class: 'field', for: 'inspector', text: '점검자' }), nameIn,
        h('label', { class: 'field', text: '점검일' }), dateIn,
        h('label', { class: 'field', text: '매장 찾기' }), searchIn,
        chipBox, listBox));
    renderChips(); renderList();
    if (!nameIn.value) nameIn.focus();
  }

  /* ───────── 사진 처리: 줄여서 저장 (폰 사진은 수 MB) ───────── */
  async function shrink(file, maxSide = 1600, quality = 0.75) {
    let src, w, h2, cleanup = () => {};
    try {
      src = await createImageBitmap(file, { imageOrientation: 'from-image' });
      w = src.width; h2 = src.height; cleanup = () => src.close && src.close();
    } catch {
      const url = URL.createObjectURL(file);
      src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('사진을 읽을 수 없습니다')); im.src = url; });
      w = src.naturalWidth; h2 = src.naturalHeight; cleanup = () => URL.revokeObjectURL(url);
    }
    const k = Math.min(1, maxSide / Math.max(w, h2));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h2 * k));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    cleanup();
    const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', quality));
    if (!blob) throw new Error('사진을 변환할 수 없습니다');
    return blob;
  }

  function openViewer(url) {
    const close = () => { v.remove(); document.removeEventListener('keydown', esc); };
    const esc = e => { if (e.key === 'Escape') close(); };
    const v = h('div', { class: 'viewer', onclick: close }, h('img', { src: url, alt: '점검 사진' }), h('button', { 'aria-label': '닫기', text: '✕' }));
    document.addEventListener('keydown', esc);
    document.body.append(v);
  }

  /* ───────── 점검 화면 ───────── */
  async function viewInspect(id, my) {
    const insp = await dbGet('inspections', id);
    if (my !== token) return;
    if (!insp) { toast('점검 기록을 찾을 수 없습니다'); go('#/'); return; }
    if (insp.status === 'done') { location.replace('#/result/' + encodeURIComponent(id)); return; }
    const photos = await photosOf(id);
    if (my !== token) return;

    cur = { insp, blobs: new Map(photos.map(p => [p.id, p.blob])), urls: new Map(), busy: new Set(), flagged: new Set(), refs: {}, saveEl: null };
    const itemsBy = Object.fromEntries(insp.items.map(i => [i.code, i]));
    const ans = code => (insp.answers[code] ||= { result: null, memo: '', photos: [] });

    /* 머리 영역 */
    const scoreEl = h('b', { text: '–' });
    const progressFill = h('i');
    const progressTxt = h('span');
    const critEl = h('span', { class: 'critbadge', hidden: true });
    const areaNav = h('div', { class: 'chips' });
    const areaBtns = {};
    const areas = [...new Set(insp.items.map(i => i.area))];

    /* 항목 카드 */
    function buildCard(it) {
      const refs = cur.refs[it.code] = { btns: {} };
      const file = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: async e => {
        const files = [...e.target.files]; e.target.value = '';
        if (files.length) await addPhotos(it.code, files);
      } });
      refs.addBtn = h('button', { class: 'btn addphoto', onclick: () => file.click(), text: '📷 사진 추가' });
      refs.thumbs = h('div', { class: 'thumbs' });
      refs.hint = h('p', { class: 'hint' });
      refs.memo = h('textarea', { class: 'input', id: 'memo-' + it.code, rows: 3, placeholder: '부적합 내용 (선택)', maxlength: 500,
        oninput: e => { ans(it.code).memo = e.target.value; touch(); } });
      refs.memo.value = (insp.answers[it.code] && insp.answers[it.code].memo) || '';
      refs.detail = h('div', { class: 'detail', hidden: true },
        h('label', { for: 'memo-' + it.code, text: '메모' }), refs.memo,
        h('label', { style: 'margin-top:10px', text: '사진' }), refs.hint, refs.thumbs, refs.addBtn, file);
      refs.emptyHint = h('p', { class: 'hint err', hidden: true, text: '점검 결과를 선택하세요' });
      for (const v of RESULTS) {
        refs.btns[v] = h('button', { class: 'choice', 'data-v': v, 'aria-pressed': 'false', text: v, onclick: () => setResult(it.code, v) });
      }
      refs.root = h('article', { class: 'item', id: 'item-' + it.code },
        h('div', { class: 'code' }, it.code,
          it.critical ? h('span', { class: 'tag crit', text: '중대' }) : null,
          it.photoRequired ? h('span', { class: 'tag photo', text: '사진필수' }) : null,
          h('span', { class: 'tag pts', text: it.points + '점' })),
        h('h3', { text: it.name }),
        it.method ? h('p', { class: 'method', text: it.method }) : null,
        h('div', { class: 'choices', role: 'group', 'aria-label': it.name + ' 결과' }, RESULTS.map(v => refs.btns[v])),
        refs.emptyHint, refs.detail);
      return refs.root;
    }

    function updateCard(code) {
      const it = itemsBy[code], a = insp.answers[code] || {}, r = cur.refs[code], res = a.result;
      for (const v of RESULTS) r.btns[v].setAttribute('aria-pressed', String(res === v));
      const ng = res === NG;
      r.detail.hidden = !ng;
      const need = Core.needsPhoto(it, a);
      if (ng) {
        const ids = (a.photos || []).filter(p => cur.blobs.has(p));
        r.thumbs.replaceChildren(...ids.map(pid => h('div', { class: 'thumb' },
          h('img', { src: urlOf(pid), alt: '점검 사진', onclick: () => openViewer(urlOf(pid)) }),
          h('button', { class: 'x', 'aria-label': '사진 삭제', text: '✕', onclick: () => removePhoto(code, pid) }))));
        r.hint.hidden = !it.photoRequired;
        r.hint.className = 'hint' + (!need ? ' good' : cur.flagged.has(code) ? ' err' : '');
        r.hint.textContent = need ? '사진 필수 항목입니다. 사진을 1장 이상 추가해야 저장됩니다.' : '사진이 첨부되었습니다.';
        const busy = cur.busy.has(code);
        r.addBtn.disabled = busy;
        r.addBtn.textContent = busy ? '사진 처리 중…' : '📷 사진 추가';
      }
      const bad = cur.flagged.has(code) && (!res || need);
      r.emptyHint.hidden = !(cur.flagged.has(code) && !res);
      r.root.classList.toggle('has-error', bad);
    }

    function updateHeader() {
      const st = Core.stats(insp.items, insp.answers);
      scoreEl.textContent = Core.fmtPct(st.pct);
      progressFill.style.width = (st.answered / st.total * 100) + '%';
      progressTxt.textContent = `${st.answered}/${st.total}`;
      critEl.hidden = !st.critical.length;
      critEl.textContent = `중대 부적합 ${st.critical.length}`;
      for (const a of st.areas) {
        const b = areaBtns[a.area];
        b.textContent = `${a.area} ${a.answered}/${a.total}`;
        b.classList.toggle('complete', a.answered === a.total);
      }
    }

    function setResult(code, v) {
      const a = ans(code);
      if (a.result === v) return;
      a.result = v;
      touch(); updateCard(code); updateHeader();
    }

    async function addPhotos(code, files) {
      const mine = cur;
      mine.busy.add(code); updateCard(code);
      let failed = 0;
      for (const f of files) {
        try {
          const blob = await shrink(f);
          if (cur !== mine) return;           // 그 사이 다른 화면으로 이동함
          const pid = uid();
          await dbPut('photos', { id: pid, inspectionId: insp.id, code, blob, createdAt: Date.now() });
          if (cur !== mine) return;
          mine.blobs.set(pid, blob);
          ans(code).photos.push(pid);
          touch(); updateCard(code);
        } catch (e) { console.error(e); failed++; }
      }
      if (cur !== mine) return;
      mine.busy.delete(code); updateCard(code);
      if (failed) toast(`사진 ${failed}장을 저장하지 못했습니다.\n(저장 공간이 부족하거나 지원하지 않는 형식일 수 있습니다)`, 4200);
    }

    async function removePhoto(code, pid) {
      if (!confirm('이 사진을 삭제할까요?')) return;
      try { await dbDel('photos', pid); } catch { toast('삭제하지 못했습니다'); return; }
      const a = ans(code);
      a.photos = a.photos.filter(p => p !== pid);
      const u = cur.urls.get(pid); if (u) { URL.revokeObjectURL(u); cur.urls.delete(pid); }
      cur.blobs.delete(pid);
      touch(); updateCard(code); updateHeader();
    }

    async function complete() {
      const probs = Core.problems(insp.items, insp.answers);
      cur.flagged = new Set(probs.map(p => p.code));
      for (const it of insp.items) updateCard(it.code);
      if (probs.length) {
        const nEmpty = probs.filter(p => p.kind === 'empty').length, nPhoto = probs.filter(p => p.kind === 'photo').length;
        const msg = ['저장할 수 없습니다.'];
        if (nEmpty) msg.push(`결과를 선택하지 않은 항목 ${nEmpty}개`);
        if (nPhoto) msg.push(`사진이 없는 사진필수 항목 ${nPhoto}개`);
        toast(msg.join('\n'), 5000);
        const first = document.getElementById('item-' + probs[0].code);
        if (first) first.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      if (cur.busy.size) { toast('사진 처리가 끝난 뒤 다시 눌러 주세요'); return; }
      insp.status = 'done'; insp.completedAt = Date.now(); dirty = true;
      if (await flush()) go('#/result/' + encodeURIComponent(insp.id));
      else insp.status = 'draft';
    }

    /* 조립 */
    const cards = [];
    for (const area of areas) {
      const its = insp.items.filter(i => i.area === area);
      areaBtns[area] = h('button', { class: 'chip', onclick: () => {
        const el = document.getElementById('area-' + area); if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
      } });
      areaNav.append(areaBtns[area]);
      cards.push(h('h2', { class: 'area-h', id: 'area-' + area }, area, h('small', { text: `${its.length}개 항목` })));
      for (const it of its) cards.push(buildCard(it));
    }

    cur.saveEl = h('span', { class: 'save-state', text: '자동 저장됨' });
    root.replaceChildren(
      h('div', { class: 'sticky' },
        h('div', { class: 'appbar' }, h('div', { class: 'wrap' },
          h('button', { class: 'back', 'aria-label': '목록으로', text: '‹', onclick: () => go('#/') }),
          h('div', { class: 'ttl' }, h('strong', { text: insp.storeName }), h('small', { text: `${insp.storeCode} · ${insp.inspector} · ${insp.date}` })),
          h('div', { class: 'scorepill' }, scoreEl, h('span', { text: '점' })))),
        h('div', { class: 'summary' }, h('div', { class: 'wrap' }, h('div', { class: 'bar' }, progressFill), progressTxt, critEl)),
        h('div', { class: 'areanav' }, areaNav)),
      h('div', { class: 'wrap' }, cards, h('div', { class: 'footer-space' })),
      h('div', { class: 'bottombar' }, h('div', { class: 'wrap' }, cur.saveEl,
        h('button', { class: 'btn primary', onclick: complete, text: '점검 완료 · 저장' }))));

    for (const it of insp.items) updateCard(it.code);
    updateHeader();
  }

  /* ───────── 결과 화면: 요약 + 항목별 결과 + 사진 ───────── */
  const WEEKDAY = '일월화수목금토';
  async function viewResult(id, my) {
    const insp = await dbGet('inspections', id);
    if (my !== token) return;
    if (!insp) { toast('점검 기록을 찾을 수 없습니다'); go('#/history'); return; }
    const photos = await photosOf(id);
    if (my !== token) return;
    cur = { insp, blobs: new Map(photos.map(p => [p.id, p.blob])), urls: new Map() };
    const st = Core.stats(insp.items, insp.answers);

    const thumbs = a => h('div', { class: 'thumbs' }, (a.photos || []).filter(p => cur.blobs.has(p)).map(pid =>
      h('div', { class: 'thumb' }, h('img', { src: urlOf(pid), alt: '점검 사진', onclick: () => openViewer(urlOf(pid)) }))));
    const RES = { [OK]: ['res-ok', '✓ 적합'], [NG]: ['res-ng', '✕ 부적합'], [NA]: ['res-na', '– 해당없음'] };
    const itemRow = it => {
      const a = insp.answers[it.code] || {};
      const [cls, txt] = RES[a.result] || ['res-na', '미입력'];
      const ng = a.result === NG;
      return h('div', { class: 'resrow' + (ng ? ' ng' : '') },
        h('div', { class: 'resline' },
          h('div', { class: 'grow' }, h('span', { class: 'code', text: it.code + ' ' }), it.name,
            it.critical ? h('span', { class: 'tag crit', text: '중대' }) : null, h('span', { class: 'tag pts', text: it.points + '점' })),
          h('span', { class: 'res ' + cls, text: txt })),
        ng && (a.memo || '').trim() ? h('p', { class: 'memo', text: a.memo.trim() }) : null,
        ng && (a.photos || []).length ? thumbs(a) : null);
    };

    const critBox = st.critical.length
      ? h('div', { class: 'critbox' }, h('h2', { text: `⚠ 중대 항목 부적합 ${st.critical.length}건` }),
          st.critical.map(it => h('div', { class: 'critline' }, h('span', { class: 'code', text: it.code + ' ' }), it.name)))
      : h('div', { class: 'critbox clear' }, h('h2', { text: '✓ 중대 항목 부적합 없음' }));
    const d = Core.parseDate(insp.date);

    root.replaceChildren(
      appbar('점검 결과', insp.status === 'done' ? '#/history' : '#/'),
      h('div', { class: 'wrap' },
        h('div', { class: 'card' },
          h('div', { style: 'font-weight:700;font-size:18px' }, insp.storeName, insp.sample ? h('span', { class: 'tag pts', text: '예시' }) : null),
          h('div', { style: 'color:var(--sub);font-size:14px', text: `${insp.storeCode} · ${insp.region} · ${insp.date}(${WEEKDAY[d.getDay()]}) · 점검자 ${insp.inspector}` })),
        h('div', { class: 'card scorebox' },
          h('div', { class: 'big' }, Core.fmtPct(st.pct), h('small', { text: '점' })),
          h('p', { text: st.possible ? `적용 배점 ${st.possible}점 중 ${st.earned}점 · 해당없음 ${st.naCount}개 제외` : '적용 배점이 없습니다 (모두 해당없음)' })),
        critBox,
        h('div', { class: 'card' }, h('strong', { text: '영역별 점수' }),
          st.areas.map(a => h('div', { class: 'arearow' },
            h('span', { text: a.area }),
            h('span', { class: 'v', text: a.possible ? `${Core.fmtPct(a.pct)}점 (${a.earned}/${a.possible})` : '해당없음' }),
            h('div', { class: 'meter' }, h('i', { style: `width:${a.pct || 0}%` }))))),
        h('div', { class: 'sec-title' }, h('h2', { text: `항목별 결과 (부적합 ${st.fails.length}건)` })),
        [...new Set(insp.items.map(i => i.area))].map(area => {
          const a = st.areas.find(x => x.area === area);
          return h('div', { class: 'card', style: 'padding:6px 14px 4px' },
            h('div', { class: 'row', style: 'padding:8px 0 2px' }, h('strong', { class: 'grow', text: area }),
              h('span', { style: 'color:var(--sub);font-size:14px', text: a.possible ? `${Core.fmtPct(a.pct)}점` : '해당없음' })),
            insp.items.filter(i => i.area === area).map(itemRow));
        }),
        h('div', { class: 'row wrap-row', style: 'margin:14px 0' },
          h('button', { class: 'btn primary grow', onclick: () => exportAndSend([insp], 'download'), text: '내보내기 (파일 저장)' }),
          navigator.share ? h('button', { class: 'btn grow', onclick: () => exportAndSend([insp], 'share'), text: '공유' }) : null),
        h('div', { class: 'row', style: 'margin-bottom:30px' },
          h('button', { class: 'btn grow', text: '수정하기', onclick: async () => {
            insp.status = 'draft'; insp.updatedAt = Date.now();
            try { await dbPut('inspections', insp); } catch { toast('저장하지 못했습니다'); return; }
            go('#/inspect/' + encodeURIComponent(id));
          } }),
          h('button', { class: 'btn danger', text: '삭제', onclick: async () => {
            if (!confirm(`${insp.storeName} (${insp.date}) 점검 기록을 삭제할까요?\n사진도 함께 지워지며 되돌릴 수 없습니다.`)) return;
            await deleteInspection(id); toast('삭제했습니다'); go('#/history');
          } }),
          h('button', { class: 'btn grow', text: '목록으로', onclick: () => go('#/history') }))));
  }

  /* ───────── 기록 탭: 날짜별 ───────── */
  async function viewHistory(my) {
    const all = await dbAll('inspections');
    if (my !== token) return;
    const done = all.filter(i => i.status === 'done')
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.completedAt - a.completedAt));
    const groups = new Map();
    for (const i of done) { if (!groups.has(i.date)) groups.set(i.date, []); groups.get(i.date).push(i); }

    const rowOf = i => {
      const st = Core.stats(i.items, i.answers);
      return h('button', { class: 'list-item hrow', onclick: () => go('#/result/' + encodeURIComponent(i.id)) },
        h('div', { class: 'grow' },
          h('div', { class: 't' }, i.storeName, i.sample ? h('span', { class: 'tag pts', text: '예시' }) : null,
            st.critical.length ? h('span', { class: 'tag crit', text: `중대 ${st.critical.length}` }) : null),
          h('div', { class: 's', text: `${i.region} · 점검자 ${i.inspector} · 부적합 ${st.fails.length}건` })),
        h('div', { class: 'hscore' }, Core.fmtPct(st.pct), h('small', { text: '점' })));
    };

    root.replaceChildren(
      appbar('점검 기록'),
      h('div', { class: 'wrap' },
        done.length ? [
          h('div', { class: 'sec-title' }, h('h2', { text: `완료 ${done.length}건` }),
            h('button', { class: 'btn small primary', text: '내보내기 (CSV)', onclick: () => go('#/export') })),
          sampleNote(all),
          [...groups].map(([date, list]) => {
            const d = Core.parseDate(date);
            return h('section', {}, h('h3', { class: 'dategroup' }, `${date} (${WEEKDAY[d.getDay()]})`, h('small', { text: `${list.length}건` })), list.map(rowOf));
          }),
        ] : [h('div', { style: 'height:16px' }), emptyCard('저장된 점검 기록이 없습니다.')]),
      ...tabbar('history'));
  }

  /* ───────── 현황 탭 ───────── */
  async function viewStats(my) {
    const all = await dbAll('inspections');
    if (my !== token) return;
    const done = all.filter(i => i.status === 'done');
    if (!done.length) {
      root.replaceChildren(appbar('점검 현황'), h('div', { class: 'wrap' }, h('div', { style: 'height:16px' }), emptyCard('아직 점검 기록이 없어 현황을 보여 줄 수 없습니다.')), ...tabbar('stats'));
      return;
    }
    const PERIODS = [['4', '최근 4주', 4], ['8', '최근 8주', 8], ['all', '전체', 0]];
    let period = lsGet('statsPeriod'); if (!PERIODS.some(p => p[0] === period)) period = '8';
    const body = h('div');
    const seg = h('div', { class: 'seg', role: 'group', 'aria-label': '기간' });
    const renderSeg = () => seg.replaceChildren(...PERIODS.map(([k, name]) =>
      h('button', { 'aria-pressed': String(k === period), text: name, onclick: () => { period = k; lsSet('statsPeriod', k); renderSeg(); draw(); } })));

    const fmtMD = s => { const d = Core.parseDate(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
    const kpi = (label, value, unit, sub, warn) => h('div', { class: 'kpi' + (warn ? ' warn' : '') },
      h('div', { class: 'kl', text: label }), h('div', { class: 'kv' }, value, h('small', { text: unit })), h('div', { class: 'ks', text: sub }));
    const chartCard = (title, sub) => {
      const chart = h('div', { class: 'chart' }), tv = h('div');
      return { chart, tv, el: h('section', { class: 'card chartcard' }, h('h2', { text: title }), h('p', { class: 'csub', text: sub }), chart, tv) };
    };

    function draw() {
      const weeks = PERIODS.find(p => p[0] === period)[2];
      const d = Core.dashboard(done, weeks, new Date());
      if (!d.count) {
        body.replaceChildren(h('div', { class: 'card empty', text: '이 기간에는 완료한 점검이 없습니다. 기간을 "전체"로 바꿔 보세요.' }));
        return;
      }
      const c1 = chartCard('영역별 부적합률', '적용 항목 중 부적합 비율 (해당없음 제외)');
      const c2 = chartCard('주별 평균 점수', '주 시작일(월요일) 기준, 점검별 점수의 평균');
      const c3 = chartCard('자주 나온 부적합 항목 TOP 5', '기간 내 부적합 건수');
      body.replaceChildren(
        h('div', { class: 'kpis' },
          kpi('점검 수', d.count, '건', `매장 ${d.stores}곳`),
          kpi('평균 점수', Core.fmtPct(d.avg), '점', '해당없음 제외 배점 기준'),
          kpi('부적합률', d.failRate === null ? '–' : d.failRate, '%', `적용 ${d.applied}개 중 ${d.fails}개`),
          kpi('⚠ 중대 부적합 매장', d.critStores, '곳', `점검한 ${d.stores}곳 중`, d.critStores > 0)),
        c1.el, c2.el, c3.el);

      const areas = [...d.byArea].sort((a, b) => (b.rate ?? -1) - (a.rate ?? -1));
      Charts.hbars(c1.chart, { rows: areas.map(a => ({
        label: a.area, value: a.rate ?? 0, valueText: a.rate === null ? '–' : a.rate + '%',
        tip: [a.rate === null ? '–' : a.rate + '%', a.area, `적용 ${a.applied}개 중 부적합 ${a.fails}개`] })) });
      Charts.table(c1.tv, ['영역', '부적합률', '부적합', '적용 항목'], areas.map(a => [a.area, a.rate === null ? '–' : a.rate + '%', a.fails, a.applied]));

      const pts = d.weekly.map(w => ({ label: fmtMD(w.start), title: `${fmtMD(w.start)} ~ ${fmtMD(w.end)} 주`, value: w.avg, n: w.n }));
      Charts.line(c2.chart, { points: pts, unit: '점', label: '주별 평균 점수' });
      Charts.table(c2.tv, ['주(월~일)', '평균 점수', '점검 수'], d.weekly.map(w => [`${w.start} ~ ${w.end}`, w.avg === null ? '점검 없음' : w.avg + '점', w.n + '건']));

      Charts.hbars(c3.chart, { empty: '이 기간에는 부적합이 없습니다', rows: d.top.map(t => ({
        label: `${t.code} ${t.name}`, badge: t.critical ? '중대' : null, value: t.count, valueText: t.count + '건',
        tip: [t.count + '건', `${t.code} ${t.name}`, `점검 ${t.applied}건 중 ${t.rate}%`] })) });
      Charts.table(c3.tv, ['항목', '영역', '부적합 건수', '발생률'], d.top.map(t => [`${t.code} ${t.name}`, t.area, t.count + '건', t.rate + '%']));
    }

    renderSeg();
    root.replaceChildren(appbar('점검 현황'), h('div', { class: 'wrap' }, h('div', { style: 'margin-top:14px' }, seg), body, sampleNote(all)), ...tabbar('stats'));
    draw();
    onResize = draw;
  }

  /* ───────── 설치 · 오프라인 상태 카드 ───────── */
  let installPrompt = null, swReady = false;
  const isStandalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const canSW = 'serviceWorker' in navigator && /^https?:$/.test(location.protocol);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; paintInstall(); });
  window.addEventListener('appinstalled', () => { installPrompt = null; paintInstall(); toast('홈 화면에 설치했습니다'); });

  function paintInstall() {
    const box = document.getElementById('install-card');
    if (!box) return;
    const line = (ok, text) => h('div', { class: 'stline' + (ok ? ' ok' : '') }, h('span', { class: 'sticon', text: ok ? '✓' : '•' }), h('span', { text }));
    const kids = [h('strong', { text: '설치 · 오프라인' })];
    kids.push(swReady ? line(true, '오프라인 준비 완료 — 신호가 없는 곳에서도 열립니다')
      : canSW ? line(false, '오프라인 준비 중… 인터넷이 연결된 상태로 한 번 열어 두세요')
        : line(false, '이 주소에서는 오프라인 설치가 안 됩니다. https 주소로 열어야 합니다'));
    if (isStandalone()) kids.push(line(true, '홈 화면 앱으로 실행 중'));
    else if (installPrompt) kids.push(h('button', { class: 'btn primary', style: 'width:100%;margin-top:8px', text: '홈 화면에 설치', onclick: async () => {
      installPrompt.prompt(); try { await installPrompt.userChoice; } catch { /* 무시 */ } installPrompt = null; paintInstall();
    } }));
    else kids.push(line(false, isIOS ? 'Safari 아래쪽 공유 버튼(□↑) → "홈 화면에 추가"를 누르세요'
      : 'Chrome 메뉴(⋮) → "홈 화면에 추가" 또는 "앱 설치"를 누르세요'));
    box.replaceChildren(...kids);
  }
  if (canSW) navigator.serviceWorker.ready.then(() => { swReady = true; paintInstall(); }).catch(() => {});

  /* ───────── 내보내기: 상세 CSV · 요약 CSV · 사진 ZIP ─────────
     상세 CSV 는 점검이력_2026Q3.csv 와 열 · 줄바꿈 · 정렬이 같다. */
  const quarterOf = ymd => `${ymd.slice(0, 4)}Q${Math.floor((Number(ymd.slice(5, 7)) - 1) / 3) + 1}`;
  function periodLabel(list) {
    const ds = list.map(i => i.date).sort();
    const a = ds[0], b = ds[ds.length - 1];
    return quarterOf(a) === quarterOf(b) ? quarterOf(a) : `${a.replaceAll('-', '')}-${b.replaceAll('-', '')}`;
  }

  async function buildExport(list, o) {
    const opt = { detail: true, summary: false, photos: true, header: true, ...o };
    const label = periodLabel(list);
    const csvs = [];
    if (opt.detail) csvs.push({ name: `점검이력_${label}.csv`, text: Core.toCSV(list, { header: opt.header }) });
    if (opt.summary) csvs.push({ name: `점검요약_${label}.csv`, text: Core.summaryCSV(list, { header: opt.header }) });
    const photos = [];
    if (opt.photos) {
      for (const insp of [...list].sort((x, y) => (x.id < y.id ? -1 : 1))) {
        const byId = new Map((await photosOf(insp.id)).map(p => [p.id, p.blob]));
        for (const it of insp.items) {
          const a = insp.answers[it.code];
          if (!a || a.result !== NG) continue;
          let n = 0;
          for (const pid of a.photos || []) {
            const blob = byId.get(pid);
            if (!blob) continue;
            photos.push({ name: `사진/${insp.id}_${it.code}_${++n}.jpg`, data: new Uint8Array(await blob.arrayBuffer()) });
          }
        }
      }
    }
    const single = list.length === 1;
    const stem = single ? `점검_${safeName(list[0].storeName)}_${list[0].date}` : `점검_${label}`;
    if (!photos.length && csvs.length === 1) {
      return { blob: new Blob([csvs[0].text], { type: 'text/csv;charset=utf-8' }), name: single ? stem + '.csv' : csvs[0].name, photos: 0 };
    }
    const enc = new TextEncoder();
    const files = [...csvs.map(c => ({ name: c.name, data: enc.encode(c.text) })), ...photos];
    return { blob: Core.zip(files), name: stem + '.zip', photos: photos.length };
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  async function exportAndSend(list, mode, opt) {
    toast('파일을 만드는 중…', 8000);
    let out;
    try { out = await buildExport(list, opt); } catch (e) { console.error(e); toast('내보내지 못했습니다: ' + (e.message || e)); return; }
    if (mode === 'share') {
      const file = new File([out.blob], out.name, { type: out.blob.type });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: out.name }); toast('공유했습니다'); return; }
        catch (e) { if (e.name === 'AbortError') { toast('취소했습니다'); return; } }
      }
      toast('공유할 수 없어 파일로 저장합니다');
    }
    download(out.blob, out.name);
    toast(`저장했습니다\n${out.name}`, 4500);
  }

  async function viewExport(my) {
    const all = await dbAll('inspections');
    if (my !== token) return;
    const done = all.filter(i => i.status === 'done');
    if (!done.length) {
      root.replaceChildren(appbar('내보내기', '#/history'), h('div', { class: 'wrap' },
        h('div', { class: 'card empty', style: 'margin-top:16px', text: '내보낼 완료 점검이 없습니다.' })), ...tabbar('history'));
      return;
    }
    const hasSample = done.some(i => i.sample);
    const S = { from: '', to: '', withSample: false, detail: true, summary: false, photos: true, header: true };
    const now = new Date();
    const qStart = Core.ymd(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3, 1));
    const qEnd = Core.ymd(new Date(now.getFullYear(), Math.floor(now.getMonth() / 3) * 3 + 3, 0));
    const PRESETS = [['전체', '', ''], ['이번 분기', qStart, qEnd], ['최근 4주', Core.ymd(Core.addDays(now, -27)), Core.ymd(now)]];

    const fromIn = h('input', { class: 'input', type: 'date', 'aria-label': '시작일', oninput: e => { S.from = e.target.value; refresh(); } });
    const toIn = h('input', { class: 'input', type: 'date', 'aria-label': '종료일', oninput: e => { S.to = e.target.value; refresh(); } });
    const presetBox = h('div', { class: 'chips' });
    const info = h('p', { class: 'exinfo' });
    const previews = h('div');
    const saveBtn = h('button', { class: 'btn primary grow', text: '파일로 저장', onclick: () => doSend('download') });
    const shareBtn = navigator.share ? h('button', { class: 'btn grow', text: '공유', onclick: () => doSend('share') }) : null;

    const chk = (label, sub, key, extra) => {
      const input = h('input', { type: 'checkbox', onchange: e => { S[key] = e.target.checked; refresh(); } });
      input.checked = S[key];
      const row = h('label', { class: 'chk' }, input, h('span', {}, h('b', { text: label }), sub ? h('small', { text: sub }) : null));
      return { row, input };
    };
    const cDetail = chk('항목별 상세 CSV', '점검이력_2026Q3.csv 와 같은 13개 열 · 점검 1건 = 항목 수만큼의 행', 'detail');
    const cSummary = chk('점검별 요약 CSV', '점검 1건 = 1행 (점수 · 부적합 수 · 중대 부적합 · 영역별 점수)', 'summary');
    const cPhotos = chk('부적합 사진 포함', 'ZIP 으로 묶입니다 (사진 파일명 = 점검ID_항목코드_번호)', 'photos');
    const cHeader = chk('머리글 줄 포함', '끄면 머리글 · BOM 없이 저장 → 지난 분기 파일 뒤에 바로 붙일 수 있음', 'header');
    const cSample = hasSample ? chk('예시 데이터도 포함', '예시 데이터는 보통 제외하세요', 'withSample') : null;

    const selected = () => done.filter(i => (S.withSample || !i.sample) && (!S.from || i.date >= S.from) && (!S.to || i.date <= S.to))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const options = () => ({ detail: S.detail, summary: S.summary, photos: S.photos, header: S.header });

    function refresh() {
      presetBox.replaceChildren(...PRESETS.map(([name, f, t]) => h('button', { class: 'chip', 'aria-pressed': String(S.from === f && S.to === t), text: name,
        onclick: () => { S.from = f; S.to = t; fromIn.value = f; toIn.value = t; refresh(); } })));
      const sel = selected();
      const nPhotos = sel.reduce((n, i) => n + i.items.reduce((m, it) => { const a = i.answers[it.code]; return m + (a && a.result === NG ? (a.photos || []).length : 0); }, 0), 0);
      const rows = sel.reduce((n, i) => n + i.items.length, 0);
      cPhotos.input.disabled = nPhotos === 0;
      cHeader.input.disabled = !S.detail && !S.summary;
      const ok = sel.length > 0 && (S.detail || S.summary);
      saveBtn.disabled = !ok; if (shareBtn) shareBtn.disabled = !ok;
      info.textContent = sel.length ? `점검 ${sel.length}건 · 상세 ${rows.toLocaleString()}행 · 요약 ${sel.length}행 · 사진 ${nPhotos}장 · 기간 ${sel[0].date} ~ ${sel[sel.length - 1].date}`
        : '선택한 기간에 완료한 점검이 없습니다';
      previews.replaceChildren();
      if (ok) {
        const show = (title, text) => {
          const lines = text.replace(/^\uFEFF/, '').split('\r\n').filter(Boolean).slice(0, 3);
          previews.append(h('div', { class: 'pvtitle', text: title }), h('pre', { class: 'pv', text: lines.join('\n') + (lines.length ? '\n…' : '') }));
        };
        const head = S.header ? '' : ' (머리글 없음)';
        if (S.detail) show('상세 CSV 미리보기' + head, Core.toCSV(sel.slice(0, 1), { header: S.header }));
        if (S.summary) show('요약 CSV 미리보기' + head, Core.summaryCSV(sel.slice(0, 3), { header: S.header }));
      }
    }
    async function doSend(mode) {
      const sel = selected();
      if (!sel.length) return;
      await exportAndSend(sel, mode, options());
    }

    root.replaceChildren(
      appbar('내보내기', '#/history'),
      h('div', { class: 'wrap' },
        h('label', { class: 'field', text: '기간 (점검일 기준)' }), presetBox,
        h('div', { class: 'row' }, fromIn, h('span', { text: '~' }), toIn),
        h('div', { class: 'sec-title' }, h('h2', { text: '파일 종류' })),
        h('div', { class: 'card', style: 'padding:4px 14px' }, cDetail.row, cSummary.row, cPhotos.row, cHeader.row, cSample && cSample.row),
        info, previews,
        h('div', { class: 'row', style: 'margin:14px 0' }, saveBtn, shareBtn),
        h('p', { class: 'note', text:
          '상세 CSV 는 지난 분기 파일과 열 이름 · 순서, 줄바꿈, 정렬(점검ID순 → 항목코드순)이 같습니다. 엑셀에서 한글이 깨지지 않도록 UTF-8(BOM)로 저장합니다. ' +
          '지난 분기 파일 뒤에 이어 붙이려면 "머리글 줄 포함"을 끄고 저장한 뒤, 두 파일의 내용을 차례로 합치세요 (엑셀에서는 새 파일의 행만 복사해 붙여 넣으면 됩니다).' })),
      ...tabbar('history'));
    refresh();
  }

  /* ───────── 시작 ───────── */
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  route();
})();
