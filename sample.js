/* 예시 데이터: 최근 8주 동안 매장 40곳을 점검한 기록을 만든다.
   · 항상 같은 결과가 나오도록 고정 시드 난수를 쓴다.
   · 모든 기록에 sample:true 를 붙여서, 실제 점검과 섞이지 않고 따로 지울 수 있다.
   · 사진필수 항목이 부적합이면 사진도 붙인다 (실제 저장 규칙과 같게). */
(function (g) {
  'use strict';

  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 자주 걸리는 항목 (기본 부적합 확률)
  const HOT = { ST04: 0.20, FA01: 0.18, SA04: 0.16, ST06: 0.16, FH04: 0.15, CS01: 0.13, FA03: 0.13, FA04: 0.12, ST07: 0.12 };
  // 항목별 메모 예시 (없는 항목은 공통 문구)
  const MEMO_BY_CODE = {
    FH01: '위생모 미착용 1명', FH02: '비누 소진, 즉시 보충', FH04: '행주 교체 기록 누락', FH05: '조리대 배수구 오염', FH07: '쓰레기통 뚜껑 파손',
    ST01: '냉장고 8.4℃, 온도 이상', ST02: '냉동고 -14℃, 성에 과다', ST03: '유통기한 1일 경과품 발견, 폐기', ST04: '개봉일자 라벨 없음',
    ST06: '원두 박스 바닥 적재', ST07: '원산지 표시판 훼손', FA01: '세척 기록 3일 공란', FA02: '제빙기 스쿱 보관 불량', FA03: '필터 교체 시기 경과',
    FA04: '후드 필터 기름때', FA06: '화장실 휴지 미비치', SA01: '소화기 압력 하한', SA02: '비상구 앞 박스 적치', SA04: '멀티탭 3중 연결',
    CS01: '메뉴판 가격 불일치 1건', CS02: '알레르기 안내문 훼손', CS04: '간판 하단 오염', CS05: '좌석 테이블 끈적임',
  };
  const MEMO_GENERIC = ['현장 시정 지시', '재점검 필요', '점장 확인 후 시정 약속'];

  const draw = [
    (x, w, h) => { const g = x.createLinearGradient(0, 0, w, h); g.addColorStop(0, '#cfd6dd'); g.addColorStop(1, '#8e99a5'); x.fillStyle = g; x.fillRect(0, 0, w, h);
      x.fillStyle = '#1f2937'; x.fillRect(190, 130, 260, 150); x.fillStyle = '#ff5a4d'; x.font = 'bold 90px sans-serif'; x.fillText('8.4', 230, 238); },
    (x, w, h) => { x.fillStyle = '#d9cdb8'; x.fillRect(0, 0, w, h); x.fillStyle = '#a89674'; x.fillRect(0, 300, w, 180);
      x.fillStyle = '#6b7a8a'; for (let i = 0; i < 4; i++) x.fillRect(60 + i * 140, 160, 110, 140); },
    (x, w, h) => { x.fillStyle = '#e8ecef'; x.fillRect(0, 0, w, h); x.fillStyle = '#b0b8c0'; x.fillRect(0, 330, w, 150);
      x.fillStyle = '#c0392b'; x.beginPath(); x.arc(320, 220, 90, 0, 7); x.fill(); x.fillStyle = '#fff'; x.fillRect(300, 170, 40, 100); },
  ];

  function templates() {
    return Promise.all(draw.map(fn => new Promise(res => {
      const c = document.createElement('canvas'); c.width = 640; c.height = 480;
      const x = c.getContext('2d'); fn(x, 640, 480);
      x.fillStyle = 'rgba(0,0,0,.6)'; x.fillRect(16, 432, 210, 34);
      x.fillStyle = '#fff'; x.font = '18px sans-serif'; x.fillText('예시 사진 (실제 사진 아님)', 24, 456);
      c.toBlob(res, 'image/jpeg', 0.7);
    })));
  }

  /* data: window.APP_DATA, today: Date → { inspections, photos } */
  async function generate(data, today) {
    const rand = rng(20261221);
    const pick = arr => arr[Math.floor(rand() * arr.length)];
    const blobs = await templates();
    const SPAN = 7 * 7 + ((today.getDay() + 6) % 7);          // 8주 전 월요일부터 오늘까지의 일수
    const stores = [...data.stores].sort(() => rand() - 0.5).slice(0, 40);
    const inspections = [], photos = [];
    let pn = 0;

    for (const store of stores) {
      const visits = rand() < 0.45 ? 2 : 1;
      const mult = 0.5 + rand() * 1.1;                       // 매장별 편차
      const used = [];
      for (let v = 0; v < visits; v++) {
        // 이번 주를 포함한 최근 8개 달력 주(= 현황 탭의 "최근 8주") 안의 평일 중에서 고른다
        let off, tries = 0;
        do {
          off = Math.floor(rand() * (SPAN + 1));
          const wd = new Date(today.getFullYear(), today.getMonth(), today.getDate() - off).getDay();
          if (wd !== 0 && wd !== 6 && used.every(u => Math.abs(u - off) >= 14)) break;
        } while (++tries < 200);
        used.push(off);
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - off, 9 + Math.floor(rand() * 8), Math.floor(rand() * 60));
        const date = Core.ymd(d);
        const factor = 0.75 + 0.9 * (off / SPAN);              // 오래전일수록 부적합이 많았고 점점 개선되는 흐름
        const id = `IN-${date.replaceAll('-', '')}-${store.code.replace(/^\D+-?/, '')}-S`;
        const answers = {};
        for (const it of data.items) {
          const base = HOT[it.code] ?? (it.critical ? 0.03 : 0.07);
          const r = rand();
          let result;
          if (r < Math.min(0.6, base * factor * mult)) result = Core.NG;
          else if (rand() < 0.02) result = Core.NA;
          else result = Core.OK;
          const a = { result, memo: '', photos: [] };
          if (result === Core.NG) {
            if (rand() < 0.6) a.memo = MEMO_BY_CODE[it.code] || pick(MEMO_GENERIC);
            const nPhoto = it.photoRequired ? 1 + (rand() < 0.3 ? 1 : 0) : (rand() < 0.25 ? 1 : 0);
            for (let k = 0; k < nPhoto; k++) {
              const pid = `sp-${id}-${++pn}`;
              photos.push({ id: pid, inspectionId: id, code: it.code, blob: pick(blobs), createdAt: +d });
              a.photos.push(pid);
            }
          }
          answers[it.code] = a;
        }
        inspections.push({
          id, inspector: store.sv, date, storeCode: store.code, storeName: store.name, region: store.region,
          items: data.items.map(x => ({ ...x })), answers, status: 'done', sample: true,
          createdAt: +d, completedAt: +d + 40 * 60000, updatedAt: +d + 40 * 60000,
        });
      }
    }
    return { inspections, photos };
  }

  g.Sample = { generate };
})(window);
