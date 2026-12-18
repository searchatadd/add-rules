(function () {
  'use strict';

  var PARTS = window.ADD_PARTS || [];
  var regs = [];
  for (var pi = 0; pi < PARTS.length; pi++) {
    var part = PARTS[pi];
    if (!part) continue;
    if (Array.isArray(part)) {
      for (var pk = 0; pk < part.length; pk++) if (part[pk] && part[pk].id) regs.push(part[pk]);
    } else if (part.id) {
      regs.push(part);
    }
  }
  var COUNTS = {};
  regs.forEach(function (r) { COUNTS[r.tier] = (COUNTS[r.tier] || 0) + 1; });
  var byId = {};
  regs.forEach(function (r) { byId[r.id] = r; });

  var TIERS = ['규정', '요령', '방침', '기타'];
  /* 연혁 표기 이름 — 원문의 '이사회승인'은 '이사회 승인'으로 보여 준다. */
  var KIND_LABEL = { '이사회승인': '이사회 승인' };
  var CATS = ['전체', '정관', '직제', '인사·복무·징계', '보수', '기타'];
  var BM_KEY = 'addRules.lawBookmarks.v2';
  var OLD_BM_KEY = 'addRules.lawBookmarks.v1';
  var Q_KEY = 'addRules.lawQuery.v1';
  // 오류·개선 제보를 받는 Google Apps Script 웹앱 주소. (메일 주소는 앱에 두지 않는다)
  var REPORT_ENDPOINT = 'https://script.google.com/macros/s/AKfycbxEu0AShJ6SXWE8gru_4scQ4gjD8jgZUzHxruA88K-X5H_gXo0hFKZHbggQ6qiKzaZp/exec';

  var LAW_BASE = 'https://www.law.go.kr/법령/';
  var ADM_BASE = 'https://www.law.go.kr/행정규칙/';
  var LAW_SEARCH = 'https://www.law.go.kr/LSW/lsSc.do?menuId=1&subMenuId=15&tabMenuId=81&query=';
  var ADM_SEARCH = 'https://www.law.go.kr/LSW/admRulSc.do?menuId=1&subMenuId=41&tabMenuId=181&query=';

  /* 자주 보는 법령 세트 — law.go.kr 한글주소(법령명 그대로, 띄어쓰기 제거)로 확인한 것만 실었다. */
  var PRESET_LAW = [
    { n: '국방과학연구소법', subs: ['국방과학연구소법 시행령'] },
    { n: '방위사업법', subs: ['방위사업법 시행령', '방위사업법 시행규칙'] },
    { n: '국방과학기술혁신 촉진법', subs: ['국방과학기술혁신 촉진법 시행령', '국방과학기술혁신 촉진법 시행규칙'] },
    { n: '방위산업 발전 및 지원에 관한 법률', subs: ['방위산업 발전 및 지원에 관한 법률 시행령', '방위산업 발전 및 지원에 관한 법률 시행규칙'] },
    { n: '국가연구개발혁신법', subs: ['국가연구개발혁신법 시행령', '국가연구개발혁신법 시행규칙'] },
    { n: '공공기관의 운영에 관한 법률', subs: ['공공기관의 운영에 관한 법률 시행령'] },
    { n: '공공감사에 관한 법률', subs: ['공공감사에 관한 법률 시행령'] },
    { n: '정부조직법', subs: [] },
    { n: '국방부와 그 소속기관 직제', subs: ['국방부와 그 소속기관 직제 시행규칙'] },
    { n: '방위사업청과 그 소속기관 직제', subs: ['방위사업청과 그 소속기관 직제 시행규칙'] }
  ];
  var PRESET_ADM = [
    { n: '국방전력발전업무훈령', subs: [] },
    { n: '방위사업관리규정', subs: [] },
    { n: '국방기술 연구개발 업무처리지침', subs: [] },
    { n: '미래도전국방기술 연구개발 업무처리지침', subs: [] },
    { n: '방위사업청 산하 출연기관 업무감독 규정', subs: [] }
  ];

  function baseOf(kind) { return kind === 'adm' ? ADM_BASE : LAW_BASE; }
  function directUrl(name, kind) {
    var flat = String(name || '').replace(/[\s\u00a0]+/g, '');
    return baseOf(kind) + encodeURIComponent(flat);
  }
  function searchUrlOf(name, kind) {
    return (kind === 'adm' ? ADM_SEARCH : LAW_SEARCH) + encodeURIComponent(String(name || '').trim());
  }
  // 같은 곳을 가리키는 주소인지 비교할 때 쓴다 (한글 주소와 %인코딩 주소를 같게 본다).
  function canon(u) {
    var s = String(u || '').trim();
    if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
    try { s = decodeURIComponent(s); } catch (e) {}
    return s.replace(/[\s\u00a0]+/g, '').replace(/\/$/, '').toLowerCase();
  }

  // 피클 앱 화면이 아닌 곳(웹 브라우저)인지. 웹에서는 prompt: 링크가 아무 일도 하지 않으므로
  // 피클 전용 버튼(DB 업데이트·물어보기)을 숨긴다.
  function isWebPage() {
    var proto = (location.protocol || '').toLowerCase();
    var host = (location.hostname || '').toLowerCase();
    if (/\.github\.io$/.test(host)) return true;          // GitHub Pages
    if (proto === 'file:') return true;                    // 내려받은 파일
    if (proto !== 'http:' && proto !== 'https:') return false; // pickle:// 등 앱 화면
    if (!host || host === 'localhost' || /^127\./.test(host) || /(^|\.)pickle(\.|$)/.test(host)) return false;
    // 앱의 웹뷰(브리지가 있는 화면)면 앱으로 본다.
    if (window.ReactNativeWebView || window.flutter_inappwebview || (window.webkit && window.webkit.messageHandlers)) return false;
    return true;
  }

  // ---------- law.go.kr 주소 → 법령명 ----------
  // https://www.law.go.kr/법령/방위사업법/(17361,20200901)
  // https://www.law.go.kr/행정규칙/국방전력발전업무훈령
  // https://www.law.go.kr/LSW/lsSc.do?...&query=방위사업법
  // law.go.kr/법령/방위사업법  (스킴 없이 붙여넣은 것)
  function isLawUrl(s) {
    var v = String(s || '').trim();
    if (!v) return false;
    return /^(?:https?:\/\/)?(?:www\.)?law\.go\.kr(?:[\/?#]|$)/i.test(v) || /^https?:\/\/\S*law\.go\.kr/i.test(v);
  }

  function cleanLawName(raw) {
    var s = String(raw || '');
    try { s = decodeURIComponent(s); } catch (e) {}
    s = s.replace(/[\u200b\u00ad\ufeff]/g, '');
    s = s.replace(/\s*\(\s*\d{3,}\s*[,，]\s*\d{4,8}\s*\)\s*$/, ''); // (17361,20200901)
    s = s.replace(/\/+$/, '');
    s = s.replace(/\/+/g, ' ');
    s = s.replace(/[\s\u00a0]+/g, ' ').trim();
    return s;
  }

  function parseLawUrl(raw) {
    var src = String(raw || '').trim();
    if (!/law\.go\.kr/i.test(src)) return null;
    var url;
    try {
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(src) ? src : 'https://' + src.replace(/^\/+/, ''));
    } catch (e) { return null; }
    if (!/(^|\.)law\.go\.kr$/i.test(url.hostname || '')) return null;

    var path = url.pathname || '';
    try { path = decodeURIComponent(path); } catch (e) {}
    var segs = path.split('/').filter(Boolean);
    var kind = '';
    var name = '';
    for (var i = 0; i < segs.length; i++) {
      if (segs[i] === '법령') { kind = 'law'; name = segs[i + 1] || ''; break; }
      if (segs[i] === '행정규칙') { kind = 'adm'; name = segs[i + 1] || ''; break; }
    }
    if (!name) {
      var q = url.searchParams.get('query') || url.searchParams.get('searchQuery') || '';
      if (q) {
        name = q;
        kind = /admRul|행정규칙/i.test(url.pathname + url.search) ? 'adm' : 'law';
      }
    }
    name = cleanLawName(name);
    if (!name) return { name: '', kind: kind || 'law', url: url.href };
    kind = kind || 'law';
    return { name: name, kind: kind, url: directUrl(name, kind) };
  }

  var state = {
    tab: 'rules',
    q: '',
    cat: '전체',
    open: null,
    qr: '',              // query used inside the reader
    collapsed: {},
    wide: window.matchMedia('(min-width: 960px)').matches
  };

  var $ = function (s) { return document.querySelector(s); };
  var searchInput = $('#searchInput');
  var searchClear = $('#searchClear');
  var filtersEl = $('#filters');
  var listMeta = $('#listMeta');
  var treeWrap = $('#treeWrap');
  var readerPane = $('#readerPane');
  var readerAskBar = $('#readerAskBar');
  var readerContent = $('#readerContent');
  var lawPane = $('#lawPane');
  var listPane = $('#listPane');
  var backBtn = $('#backBtn');

  // ---------- tiny DOM helper ----------
  function el(tag, attrs) {
    var n = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v === null || v === undefined) return;
        if (k === 'class') n.className = v;
        else if (k === 'text') n.textContent = v;
        else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
        else n.setAttribute(k, v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (kid === null || kid === undefined || kid === false) continue;
      if (Array.isArray(kid)) {
        kid.forEach(function (k2) { if (k2 !== null && k2 !== undefined) n.appendChild(typeof k2 === 'string' ? document.createTextNode(k2) : k2); });
      } else {
        n.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid);
      }
    }
    return n;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  // ---------- text matching (space-insensitive, case-insensitive) ----------
  function stripMap(text) {
    var lower = text.toLowerCase();
    var buf = '', map = [];
    for (var i = 0; i < lower.length; i++) {
      var c = lower.charAt(i);
      if (c === ' ' || c === '\t' || c === '\n' || c === '\u00a0') continue;
      buf += c;
      map.push(i);
    }
    return { s: buf, map: map };
  }
  function findRange(text, qn) {
    if (!qn) return null;
    var sm = stripMap(text);
    var k = sm.s.indexOf(qn);
    if (k < 0) return null;
    return [sm.map[k], sm.map[k + qn.length - 1] + 1];
  }
  function normalize(q) { return q.toLowerCase().replace(/[\s\u00a0]+/g, ''); }

  function snippetParts(text, qn) {
    var r = findRange(text, qn);
    if (!r) return null;
    var s = Math.max(0, r[0] - 48), e = Math.min(text.length, r[1] + 72);
    return {
      pre: (s > 0 ? '… ' : '') + text.slice(s, r[0]),
      hit: text.slice(r[0], r[1]),
      post: text.slice(r[1], e) + (e < text.length ? ' …' : '')
    };
  }

  function appendHighlighted(node, text, qn) {
    if (!qn) { node.appendChild(document.createTextNode(text)); return; }
    var rest = text, guard = 0;
    while (rest && guard++ < 400) {
      var r = findRange(rest, qn);
      if (!r || r[1] <= r[0]) { node.appendChild(document.createTextNode(rest)); return; }
      node.appendChild(document.createTextNode(rest.slice(0, r[0])));
      var m = document.createElement('mark');
      m.textContent = rest.slice(r[0], r[1]);
      node.appendChild(m);
      rest = rest.slice(r[1]);
    }
  }

  // ---------- tags ----------
  function tierTag(r) {
    return el('span', { class: 'tag t-' + (TIERS.indexOf(r.tier) >= 0 ? r.tier : '기타'), text: r.tier });
  }
  function jgTag(r) { return r.jg ? el('span', { class: 'tag is-jg', text: '정관' }) : null; }

  // ---------- filters ----------
  function renderFilters() {
    clear(filtersEl);
    CATS.forEach(function (c) {
      var n = c === '전체' ? regs.length : regs.filter(function (r) { return r.cat === c; }).length;
      if (n === 0 && c !== '전체') return;
      filtersEl.appendChild(el('button', {
        class: 'chip' + (state.cat === c ? ' is-on' : ''),
        type: 'button',
        text: c === '전체' ? '전체 ' + n : c + ' ' + n,
        onclick: function () {
          state.cat = c;
          renderFilters();
          renderList();
        }
      }));
    });
  }

  // ---------- list ----------
  function visibleRegs() {
    return regs.filter(function (r) { return state.cat === '전체' || r.cat === state.cat; });
  }

  function renderList() {
    clear(treeWrap);
    var list = visibleRegs();
    var counts = {};
    list.forEach(function (r) { counts[r.tier] = (counts[r.tier] || 0) + 1; });

    var summary = TIERS.filter(function (t) { return counts[t]; }).map(function (t) { return t + ' ' + counts[t]; });
    listMeta.textContent = '전체 ' + list.length + '개 · ' + summary.join(' · ');

    TIERS.forEach(function (tier) {
      var items = list.filter(function (r) { return r.tier === tier; });
      if (!items.length) return;
      items = items.slice().sort(function (a, b) {
        if (a.jg !== b.jg) return a.jg ? -1 : 1;
        return a.title.localeCompare(b.title, 'ko');
      });
      var collapsed = !!state.collapsed[tier];
      var group = el('section', { class: 'group' + (collapsed ? ' collapsed' : '') });
      var head = el('button', {
        class: 'group-head', type: 'button',
        onclick: function () {
          state.collapsed[tier] = !state.collapsed[tier];
          group.classList.toggle('collapsed');
          try { sessionStorage.setItem('addRules.collapsed', JSON.stringify(state.collapsed)); } catch (e) {}
        }
      },
        el('span', { class: 'caret', text: '▾' }),
        el('span', { class: 'gname', text: tier }),
        el('span', { class: 'group-count', text: items.length + '개' })
      );
      var box = el('div', { class: 'group-items' });
      items.forEach(function (r) {
        var on = state.open === r.id;
        box.appendChild(el('button', {
          class: 'reg-item' + (on ? ' is-on' : ''), type: 'button',
          onclick: function () { openReg(r.id, { query: '' }); }
        },
          el('span', { class: 'reg-main' },
            el('span', { class: 'reg-title', text: r.title }),
            el('span', { class: 'reg-sub' },
              tierTag(r), (r.cat === '정관' ? null : jgTag(r)),
              el('span', { text: r.cat }),
              el('span', { text: '제·개정 ' + r.amend })
            )
          )
        ));
      });
      group.appendChild(head);
      group.appendChild(box);
      treeWrap.appendChild(group);
    });
    if (!list.length) treeWrap.appendChild(el('div', { class: 'empty', text: '해당 분류의 규정이 없습니다.' }));
  }

  // ---------- search index ----------
  var IDX = null;
  function buildIndex() {
    IDX = regs.map(function (r) {
      return {
        r: r,
        t: r.title.toLowerCase(),
        tFlat: r.title.toLowerCase().replace(/[\s\u00a0]+/g, ''),
        hay: (r.title + '\n' + r.ps.join('\n')).toLowerCase().replace(/[\s\u00a0]+/g, '')
      };
    });
  }

  function articleIndexOf(r, pi) {
    var toc = r.toc, lo = 0, hi = toc.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (toc[mid].i <= pi) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
    }
    return ans;
  }

  function runSearch(q) {
    if (!IDX) buildIndex();
    var qn = normalize(q);
    if (!qn) return [];
    var out = [];
    for (var k = 0; k < IDX.length; k++) {
      var e = IDX[k];
      if (e.hay.indexOf(qn) < 0) continue;
      var r = e.r, hits = [], first = null;
      for (var i = 0; i < r.ps.length; i++) {
        if (findRange(r.ps[i], qn)) {
          hits.push(i);
          if (first === null) first = i;
        }
        if (hits.length > 200) break;
      }
      var artSet = {};
      hits.forEach(function (pi) {
        var ai = articleIndexOf(r, pi);
        if (ai >= 0 && r.toc[ai].k === '조') artSet[r.toc[ai].n] = 1;
      });
      out.push({
        r: r,
        titleHit: e.tFlat.indexOf(qn) >= 0,
        nHits: hits.length,
        nArts: Object.keys(artSet).length,
        snip: first === null ? null : snippetParts(r.ps[first], qn),
        first: first
      });
    }
    out.sort(function (a, b) {
      if (a.titleHit !== b.titleHit) return a.titleHit ? -1 : 1;
      if (a.nArts !== b.nArts) return b.nArts - a.nArts;
      return a.r.title.localeCompare(b.r.title, 'ko');
    });
    return out;
  }

  function renderResults(q) {
    clear(treeWrap);
    var res = runSearch(q);
    listMeta.textContent = '검색 결과 ' + res.length + '건';
    if (!res.length) {
      treeWrap.appendChild(el('div', { class: 'empty' },
        el('div', { text: '“' + q + '”에 해당하는 규정이 없습니다.' }),
        el('div', { text: '규정명의 일부만 넣어 보세요. 예: 휴가, 계약, 소규' })
      ));
      return;
    }
    res.forEach(function (x) {
      var head = el('div', { class: 'result-head' },
        el('span', { class: 'result-title', text: x.r.title }),
        tierTag(x.r), jgTag(x.r)
      );
      var snip = null;
      if (x.snip) {
        snip = el('div', { class: 'result-snip' },
          el('span', { text: x.snip.pre }),
          el('mark', { text: x.snip.hit }),
          el('span', { text: x.snip.post })
        );
      }
      var meta = [];
      if (x.titleHit) meta.push('규정명 일치');
      if (x.nArts) meta.push('본문 ' + x.nArts + '개 조항');
      else if (x.nHits) meta.push('본문 ' + x.nHits + '곳');
      meta.push('제·개정 ' + x.r.amend);
      treeWrap.appendChild(el('button', {
        class: 'result', type: 'button',
        onclick: function () { openReg(x.r.id, { query: q }); }
      }, el('div', null, head, snip, el('div', { class: 'result-meta', text: meta.join(' · ') }))));
    });
  }

  function updateList() {
    if (state.q.trim()) renderResults(state.q.trim());
    else renderList();
  }

  // =====================================================================
  //  reader — 머리말 접기 + 조·항·호·목 위계
  // =====================================================================
  var parEls = [];

  var ART_LABEL = /^(제\s*\d+조(?:\s*의\s*\d+)?\s*(?:\([^)]{0,90}\))?)\s*/;
  var BODY_START = /^제\s*\d+\s*(?:장|절|조)/;
  var TOC_DOTS = /(?:·|ㆍ|…){3,}/;
  var TOC_NUMLINE = /^제\s*\d+\s*(?:장|절|조)\s+\S[^\n]{0,50}\s+\d{1,3}\s*$/;
  var CHAP_LINE = /^제\s*\d+\s*장/;
  // '제N장' 없이 '보 칙'만 있는 장(예: 기술료 징수 및 사용 요령 제17조 앞).
  // 본문 문장이 걸리지 않도록 한 줄 전체가 보 칙인 경우만 장 제목으로 본다.
  var BOCHIK_LINE = /^\s*보\s*칙\s*$/;
  var SECT_LINE = /^제\s*\d+\s*절/;
  var META_LINE = /^(?:[(\[]\s*(?:삭제|본조신설|전문개정|일부개정|전부개정|개정|신설|제목개정|타법개정)|삭제\s|본조신설\s)/;
  var CIRC_MK = /^([①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚])\s*/;
  var BUCHIK_SPLIT = /^부\s*칙\s*(.*)$/;

  function isTocish(t) {
    return TOC_DOTS.test(t) || TOC_NUMLINE.test(t) || /^목\s*차\s*$/.test(t.trim());
  }

  function bodyStartIndex(r) {
    for (var i = 1; i < r.ps.length; i++) {
      var t = r.ps[i];
      if (BODY_START.test(t) && !isTocish(t)) return i;
    }
    return -1;
  }

  // ①  1.  가.  1)  가)  — 앞머리 기호만 떼어 낸다
  function takeMarker(text) {
    var m = text.match(CIRC_MK);
    if (m) return { lv: 1, mk: m[1], rest: text.slice(m[0].length) };
    m = text.match(/^(\d{1,3})\.\s+/);
    if (m && !/^\d{4}\s*\./.test(text)) return { lv: 2, mk: m[1] + '.', rest: text.slice(m[0].length) };
    m = text.match(/^([가-히])\.\s+/);
    if (m) return { lv: 3, mk: m[1] + '.', rest: text.slice(m[0].length) };
    m = text.match(/^(\d{1,3})\)\s*/);
    if (m) return { lv: 4, mk: m[1] + ')', rest: text.slice(m[0].length) };
    m = text.match(/^([가-히])\)\s*/);
    if (m) return { lv: 4, mk: m[1] + ')', rest: text.slice(m[0].length) };
    return null;
  }

  function markerPara(text, qn) {
    var mk = takeMarker(text);
    var p = el('p', { class: 'lv' + mk.lv });
    p.appendChild(el('span', { class: 'mk', text: mk.mk }));
    appendHighlighted(p, mk.rest, qn);
    return p;
  }

  function isByeolpyoHeading(text) {
    if (!/^(\[?\s*별표|\[?\s*별지|별표\s*제|별지\s*제)/.test(text)) return false;
    if (text.charAt(0) === '[') {
      if (/^\[[^\]]+\](?:\s*(?:에|를|을|에서|와|과|으로|로|은|는|이|가|이나|만|까지|부터)(?:\s|$)|(?:에|를|을|에서|와|과|으로|로|은|는|이|가|이나|만|까지|부터))/.test(text)) return false;
      if (/^\[[^\]]+\]의(?!\s*붙임)/.test(text)) return false;
      return true;
    }
    if (/^(?:별표|별지)\s*(?:제?\s*\d+(?:-\d+)?\s*(?:호|호의\s*\d+)?(?:\s*서식)?)\s*(?:\)?\s*(?:[에의를을와과은는이가로만]|에서|으로|이나|까지|부터|또는|및|내(?:\s|$)|,\s*별)|“)/.test(text)) {
      return false;
    }
    return true;
  }

  function docClassFor(r, i, text, tocIndex) {
    if (tocIndex >= 0) {
      var k = r.toc[tocIndex].k;
      if (k === '장') return 'h-장';
      if (k === '절') return 'h-절';
      if (k === '조') return 'a-조';
    }
    if (CHAP_LINE.test(text) || BOCHIK_LINE.test(text)) return 'h-장';
    if (SECT_LINE.test(text)) return 'h-절';
    if (/^제\s*\d+\s*조/.test(text)) return 'a-조';
    if (/^부\s*칙/.test(text)) return 'h-부칙';
    if (isByeolpyoHeading(text)) return 'h-별표';
    if (META_LINE.test(text)) return 'meta';
    return '';
  }

  // 피클 안에서만 쓰는 '물어보기' 링크. prompt: 뒤의 문장이 그대로 저에게 오는 메시지가 된다.
  function askHref(r) {
    return 'prompt:ADD 소규·법령 앱에서 「' + r.title + '」의 최근 제·개정 내용이나 주요 조항을 설명해 주세요.';
  }

  function renderReader(r) {
    clear(readerContent);
    parEls = [];
    lastSelection = null;
    if (readerAskBar) readerAskBar.hidden = isWebPage();
    try {
      localStorage.setItem('add_rules_current_rule', JSON.stringify({ id: r.id, title: r.title, amend: r.amend }));
    } catch (e) {}
    var qn = normalize(state.qr);

    var head = el('div', { class: 'reader-head' },
      el('h1', { class: 'reader-title', text: r.title }),
      el('div', { class: 'reader-tags' }, tierTag(r), el('span', { class: 'tag' + (r.jg || r.cat === '정관' ? ' is-jg' : ''), text: r.cat })),
      el('div', { class: 'reader-dates' },
        el('span', { text: '제·개정일 ' + r.amend }),
        el('span', { text: '최종 수정일 ' + r.mod }),
        el('span', { text: (r.src === 'pdf' ? 'PDF' : 'HWP') + ' 원문' })
      ),
      el('div', { class: 'reader-tools' },
        el('button', {
          class: 'btn', type: 'button', id: 'tocBtn', text: '목차 · ' + r.toc.filter(function (t) { return t.k === '조'; }).length + '조',
          onclick: function () { togglePanel('toc'); }
        }),
        el('button', {
          class: 'btn', type: 'button', text: '제·개정 ' + r.hist.length + '건',
          onclick: function () { togglePanel('hist'); }
        }),
        r.alio ? el('a', { class: 'btn', href: r.alio, text: 'ALIO 원문' }) : null,
        el('button', {
          class: 'btn report-tool', type: 'button', id: 'readerReportBtn', text: '🛠️ 오류 제보',
          onclick: function () { openReport(r); }
        })
      )
    );

    // TOC panel
    var tocPanel = el('div', { class: 'toc-panel', id: 'tocPanel', hidden: '' });
    var tocScroll = el('div', { class: 'toc-scroll' });
    if (!r.toc.length) tocScroll.appendChild(el('div', { class: 'empty', text: '조문 목차를 찾지 못했습니다. 아래 본문을 참고하세요.' }));
    r.toc.forEach(function (t) {
      var row = el('button', {
        class: 'toc-row k-' + t.k, type: 'button',
        onclick: function () { jumpTo(t.i); }
      });
      if (t.k === '장') {
        row.appendChild(document.createTextNode(t.n + ' ' + (t.t || '')));
      } else {
        row.appendChild(el('span', { class: 'toc-n', text: t.n }));
        row.appendChild(el('span', { class: 'toc-t', text: t.t || '' }));
      }
      tocScroll.appendChild(row);
    });
    tocPanel.appendChild(tocScroll);

    // history panel
    var histPanel = el('div', { class: 'hist-panel', id: 'histPanel', hidden: '' });
    if (r.hist.length) {
      // 승인·인가 이력이 한 건이라도 있으면 왼쪽 컬럼을 만들어
      // 승인이 없는 행도 '개정'이 같은 자리에서 시작하도록 세로로 맞춘다.
      var hasLead = r.hist.some(function (x) { return x.appr_date || x.inga_date; });
      var ul = el('ul', { class: hasLead ? 'hist-list hist-list--lead' : 'hist-list' });
      // 연혁 줄을 세로로 맞춘다. 판이 접혀 있으면 잴 수 없으므로 펌을 열 때(togglePanel)와
      // 창 너비가 바뀔 때, 행을 더 그릴 때 다시 잰다.
      //  · 구분 라벨(개정·전부개정…)과 날짜의 칸 너비를 가장 넓은 값에 고정해, 글자 수나
      //    숫자 폭(1·0)이 달라도 라벨의 오른쪽 끝·날짜·호수가 같은 세로선에서 시작한다.
      //  · 승인 칸(--hist-lead-w)은 승인이 없는 행도 같은 자리에서 시작하도록 빈 공간으로 쓴다.
      function fitLead() {
        var PROPS = ['--hist-lead-w', '--hist-lead-label-w', '--hist-lead-date-w', '--hist-kind-w', '--hist-date-w'];
        for (var pi = 0; pi < PROPS.length; pi++) ul.style.removeProperty(PROPS[pi]);
        function maxW(sel) {
          var w = 0;
          var ns = ul.querySelectorAll(sel);
          for (var ni = 0; ni < ns.length; ni++) w = Math.max(w, ns[ni].getBoundingClientRect().width);
          return w;
        }
        function setW(name, w) { if (w > 0) ul.style.setProperty(name, Math.ceil(w) + 'px'); }
        // 승인·인가가 없는 규정도 구분 라벨·날짜 칸은 맞춘다.
        setW('--hist-kind-w', maxW('.hist-body .hist-kind'));
        setW('--hist-date-w', maxW('.hist-body .hist-date'));
        if (!hasLead) return;
        setW('--hist-lead-label-w', maxW('.hist-lead .hist-kind'));
        setW('--hist-lead-date-w', maxW('.hist-lead .hist-date'));
        setW('--hist-lead-w', maxW('.hist-lead'));
      }
      var shown = 0;
      function addRows(n) {
        var end = Math.min(r.hist.length, shown + n);
        for (; shown < end; shown++) {
          var h = r.hist[shown];
          // 이사회 승인일 다음에 그 승인으로 확정된 개정일을 나란히 적는다.
          var lead = el('span', { class: 'hist-lead' });
          if (h.appr_date) {
            lead.appendChild(el('span', { class: 'hist-kind', text: '이사회 승인' }));
            lead.appendChild(el('span', { class: 'hist-date', text: h.appr_date }));
          }
          if (h.inga_date) {
            lead.appendChild(el('span', { class: 'hist-kind', text: '개정인가' }));
            lead.appendChild(el('span', { class: 'hist-date', text: h.inga_date }));
          }
          if (h.appr_date || h.inga_date) lead.appendChild(el('span', { class: 'hist-sep', text: '·' }));
          var body = el('span', { class: 'hist-body' });
          body.appendChild(el('span', { class: 'hist-kind', text: KIND_LABEL[h.kind] || h.kind }));
          body.appendChild(el('span', { class: 'hist-date', text: h.date }));
          if (h.issue) body.appendChild(el('span', { class: 'hist-issue', text: h.issue }));
          ul.appendChild(el('li', null, hasLead ? [lead, body] : [body]));
        }
      }
      addRows(25);
      fitLead();
      histPanel._fitLead = fitLead;
      histPanel.appendChild(ul);
      if (r.hist.length > 25) {
        var moreBtn = el('button', {
          class: 'btn', type: 'button', text: '나머지 ' + (r.hist.length - 25) + '건 더 보기',
          onclick: function () {
            addRows(r.hist.length);
            fitLead();
            moreBtn.remove();
          }
        });
        histPanel.appendChild(el('div', { style: 'margin-top:10px' }, moreBtn));
      }
      var top = r.hist[0];
      if (top.fromAlio || top.date !== r.amend) {
        histPanel.appendChild(el('p', {
          class: 'card-desc',
          style: 'margin:10px 0 0;font-size:11.5px',
          text: '※ ALIO 공시 기준 제·개정일은 ' + r.amend + '입니다. 문서에 적힌 이력과 차이가 날 수 있습니다.'
        }));
      }
    } else {
      histPanel.appendChild(el('div', { class: 'empty', text: '본문에서 제·개정 이력을 찾지 못했습니다. 위의 제·개정일을 참고하세요.' }));
    }

    var doc = el('div', { class: 'doc' });
    var tocPtr = 0;
    // 머리말·목차·연혁은 읽기 화면에 넣지 않는다. 제·개정 이력은 위의 버튼(histPanel)에 있으니
    // 본문은 제1장/제1조부터 바로 시작한다.
    var bStart = bodyStartIndex(r);
    var firstBody = bStart > 1 ? bStart : 1;

    for (var i = 0; i < r.ps.length; i++) {
      var text = r.ps[i];
      while (tocPtr < r.toc.length && r.toc[tocPtr].i < i) tocPtr++;
      var tocIndex = (tocPtr < r.toc.length && r.toc[tocPtr].i === i) ? tocPtr : -1;

      if (i < firstBody) { parEls.push(null); continue; }

      var cls = docClassFor(r, i, text, tocIndex);

      if (cls === 'a-조') {
        var wrap = el('div', { class: 'art' });
        wrap.setAttribute('data-i', String(i));
        var m = ART_LABEL.exec(text);
        var headP = el('p', { class: 'a-조' });
        if (m) {
          headP.appendChild(el('span', { class: 'art-no', text: m[1] }));
        } else {
          appendHighlighted(headP, text, qn);
        }
        wrap.appendChild(headP);
        if (m && text.length > m[0].length) {
          var body = text.slice(m[0].length);
          if (takeMarker(body)) wrap.appendChild(markerPara(body, qn));
          else {
            var bp = el('p', { class: 'art-txt' });
            appendHighlighted(bp, body, qn);
            wrap.appendChild(bp);
          }
        }
        doc.appendChild(wrap);
        parEls.push(wrap);
        continue;
      }

      var p = el('p', { class: cls || null });
      p.setAttribute('data-i', String(i));

      if (cls === 'h-장') {
        p.appendChild(el('span', { class: 'chap-bar' }));
        appendHighlighted(p, text, qn);
      } else if (cls === 'h-절') {
        p.appendChild(el('span', { class: 'sect-dot' }));
        appendHighlighted(p, text, qn);
      } else if (cls === 'h-부칙') {
        // '부 칙' 머리글과 (규제962호, 2026. 10. 30.) 같은 고시부분을 나누어 한 줄로 보여준다.
        var bm = BUCHIK_SPLIT.exec(text);
        var bIssue = bm && bm[1] ? bm[1].trim() : '';
        p.appendChild(el('span', { class: 'bc-label', text: '부칙' }));
        if (bIssue) p.appendChild(el('span', { class: 'bc-issue', text: bIssue }));
      } else if (cls === 'h-별표') {
        appendHighlighted(p, text, qn);
      } else if (cls === 'meta') {
        p.className = 'meta';
        appendHighlighted(p, text, qn);
      } else if (!cls) {
        var mk = takeMarker(text);
        if (mk) {
          p.className = 'lv' + mk.lv;
          p.appendChild(el('span', { class: 'mk', text: mk.mk }));
          appendHighlighted(p, mk.rest, qn);
        } else {
          appendHighlighted(p, text, qn);
        }
      } else {
        appendHighlighted(p, text, qn);
      }
      doc.appendChild(p);
      parEls.push(p);
    }

    var foot = el('div', { class: 'doc-foot' });
    if (r.files && r.files.length) {
      foot.appendChild(el('h3', { text: '원문 파일 (ALIO)' }));
      r.files.forEach(function (f) {
        foot.appendChild(el('a', { class: 'file-link', href: f.u, text: '📄 ' + f.n }));
      });
    }

    readerContent.appendChild(head);
    readerContent.appendChild(tocPanel);
    readerContent.appendChild(histPanel);
    readerContent.appendChild(doc);
    if (r.files && r.files.length) readerContent.appendChild(foot);

    readerPane.scrollTop = 0;
  }

  function togglePanel(which) {
    var tocPanel = $('#tocPanel'), histPanel = $('#histPanel');
    if (!tocPanel || !histPanel) return;
    if (which === 'toc') {
      tocPanel.hidden = !tocPanel.hidden;
      histPanel.hidden = true;
    } else {
      histPanel.hidden = !histPanel.hidden;
      tocPanel.hidden = true;
    }
    if (!histPanel.hidden && histPanel._fitLead) histPanel._fitLead();
  }

  // 창 너비가 바뀌면 승인 칸을 다시 잰다(좁은 화면에서 잰 값이 남지 않도록).
  window.addEventListener('resize', function () {
    var hp = $('#histPanel');
    if (hp && !hp.hidden && hp._fitLead) hp._fitLead();
  });

  function jumpTo(i) {
    // 머리말·목차에서 검색된 자리처럼 화면에 없는 문단이면 그 뒤 첫 문단으로 보낸다.
    while (i < parEls.length && !parEls[i]) i++;
    var p = parEls[i];
    if (!p) return;
    var head = readerPane.querySelector('.reader-head');
    var offset = head ? head.getBoundingClientRect().height : 0;
    var top = p.getBoundingClientRect().top - readerPane.getBoundingClientRect().top + readerPane.scrollTop - offset - 12;
    readerPane.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    p.classList.remove('is-target');
    void p.offsetWidth;
    p.classList.add('is-target');
    setTimeout(function () { p.classList.remove('is-target'); }, 2400);
  }

  function renderHome() {
    if (readerAskBar) readerAskBar.hidden = true;
    lastSelection = null;
    clear(readerContent);
    readerContent.appendChild(el('div', { class: 'empty-pick' },
      el('div', null,
        el('div', { style: 'font-size:15px;font-weight:700;color:var(--text);margin-bottom:8px', text: '국방과학연구소 내부규정 ' + regs.length + '건' }),
        el('div', { text: '왼쪽 목록에서 규정을 고르거나, 검색창에 규정명·본문 낱말을 넣어 보세요.' }),
        el('div', { style: 'margin-top:14px;font-size:12.5px', text: TIERS.filter(function (t) { return COUNTS[t]; }).map(function (t) { return t + ' ' + COUNTS[t]; }).join(' · ') })
      )
    ));
  }

  function openReg(id, opts) {
    var r = byId[id];
    if (!r) return;
    opts = opts || {};
    state.open = id;
    state.qr = opts.query || '';
    document.body.classList.add('reader-open');
    renderReader(r);
    if (typeof opts.para === 'number') setTimeout(function () { jumpTo(opts.para); }, 60);
    var items = treeWrap.querySelectorAll('.reg-item');
    Array.prototype.forEach.call(items, function (b) { b.classList.remove('is-on'); });
    updateList();
  }

  backBtn.addEventListener('click', function () {
    document.body.classList.remove('reader-open');
    state.open = null;
    state.qr = '';
    if (state.wide) renderHome();
    updateList();
  });

  // ---------- search wiring ----------
  var timer = null;
  searchInput.addEventListener('input', function () {
    state.q = searchInput.value;
    searchClear.hidden = !state.q;
    clearTimeout(timer);
    timer = setTimeout(updateList, 110);
  });
  searchInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      var res = runSearch(state.q.trim());
      if (res.length) openReg(res[0].r.id, { query: state.q.trim(), para: res[0].first });
    }
  });
  searchClear.addEventListener('click', function () {
    searchInput.value = '';
    state.q = '';
    searchClear.hidden = true;
    updateList();
    searchInput.focus();
  });

  // ---------- tabs ----------
  function setTab(tab) {
    state.tab = tab;
    document.body.classList.toggle('tab-laws', tab === 'laws');
    $('#tabRules').classList.toggle('is-on', tab === 'rules');
    $('#tabLaws').classList.toggle('is-on', tab === 'laws');
    $('#tabRules').setAttribute('aria-selected', tab === 'rules' ? 'true' : 'false');
    $('#tabLaws').setAttribute('aria-selected', tab === 'laws' ? 'true' : 'false');
    lawPane.hidden = tab !== 'laws';
    if (tab === 'laws') {
      backBtn.style.display = 'none';
      renderBookmarks();
      syncLawLinks();
    } else {
      backBtn.style.display = '';
      document.body.classList.toggle('reader-open', !!state.open);
    }
    try { sessionStorage.setItem('addRules.tab', tab); } catch (e) {}
  }
  $('#tabRules').addEventListener('click', function () { setTab('rules'); });
  $('#tabLaws').addEventListener('click', function () { setTab('laws'); });

  // =====================================================================
  //  law bookmarks
  // =====================================================================
  function lawItem(name) { return { t: name, k: 'law', u: directUrl(name, 'law'), s: searchUrlOf(name, 'law') }; }
  function admItem(name) { return { t: name, k: 'adm', u: directUrl(name, 'adm'), s: searchUrlOf(name, 'adm') }; }

  function allPresetUrls() {
    var out = [];
    PRESET_LAW.forEach(function (g) {
      out.push(directUrl(g.n, 'law'));
      g.subs.forEach(function (s) { out.push(directUrl(s, 'law')); });
    });
    PRESET_ADM.forEach(function (g) { out.push(directUrl(g.n, 'adm')); });
    return out;
  }

  function loadStore() {
    try {
      var raw = localStorage.getItem(BM_KEY);
      if (raw) {
        var o = JSON.parse(raw);
        if (o && typeof o === 'object') {
          return {
            custom: Array.isArray(o.custom) ? o.custom : [],
            hidden: Array.isArray(o.hidden) ? o.hidden : []
          };
        }
      }
    } catch (e) {}

    // v1(이름+주소 직접 입력 시절)에서 옮겨 온다. 새 기본 세트와 겹치는 것은 버린다.
    var store = { custom: [], hidden: [] };
    try {
      var old = localStorage.getItem(OLD_BM_KEY);
      if (old) {
        var arr = JSON.parse(old);
        if (Array.isArray(arr)) {
          var known = {};
          allPresetUrls().forEach(function (u) { known[canon(u)] = 1; });
          arr.forEach(function (b) {
            if (!b || !b.u) return;
            if (known[canon(b.u)]) return;
            store.custom.push({
              t: b.t || b.u,
              k: /law\.go\.kr\/행정규칙/.test(b.u) ? 'adm' : 'law',
              u: b.u,
              s: ''
            });
          });
        }
      }
    } catch (e) {}
    return store;
  }

  function saveStore(store) {
    try { localStorage.setItem(BM_KEY, JSON.stringify(store)); } catch (e) {}
  }

  var pendingKey = null;
  var pendingTimer = null;

  function bmMessage(t) {
    var m = $('#bmMsg');
    if (m) m.textContent = t;
  }

  function linkOut(cls, href, label) {
    // 미니앱에서는 파일에 적힌 <a href> 하나만 바깥으로 나간다. target/rel 없이 둔다.
    return el('a', { class: cls, href: href, text: label });
  }

  function setRow(item, store) {
    var li = el('li', { class: 'bm-set' });
    var row = el('div', { class: 'bm-row' });
    row.appendChild(linkOut('bm-name', item.u, item.t));
    var del = el('button', {
      class: 'del-btn', type: 'button',
      onclick: function () {
        if (pendingKey === canon(item.u)) {
          var s = loadStore();
          if (item.preset) {
            if (s.hidden.indexOf(canon(item.u)) < 0) s.hidden.push(canon(item.u));
          } else {
            s.custom = s.custom.filter(function (c) { return canon(c.u) !== canon(item.u); });
          }
          saveStore(s);
          pendingKey = null;
          bmMessage('삭제했습니다.');
          renderBookmarks();
          return;
        }
        pendingKey = canon(item.u);
        del.textContent = '확인';
        del.classList.add('is-armed');
        bmMessage('한 번 더 누르면 삭제됩니다.');
        clearTimeout(pendingTimer);
        pendingTimer = setTimeout(function () {
          pendingKey = null;
          renderBookmarks();
          bmMessage('');
        }, 3500);
      }
    }, '삭제');
    row.appendChild(del);
    li.appendChild(row);
    if (item.subs && item.subs.length) {
      var subRow = el('div', { class: 'bm-sub-row' });
      item.subs.forEach(function (sub) {
        subRow.appendChild(linkOut('bm-sub', sub.u, sub.label));
      });
      li.appendChild(subRow);
    }
    return li;
  }

  function renderBookmarks() {
    var store = loadStore();
    var hidden = {};
    store.hidden.forEach(function (u) { hidden[canon(u)] = 1; });

    var lawUl = $('#bmLawList');
    var admUl = $('#bmAdmList');
    clear(lawUl); clear(admUl);

    PRESET_LAW.forEach(function (g) {
      var item = lawItem(g.n);
      item.preset = true;
      item.subs = g.subs.map(function (s) { return { u: directUrl(s, 'law'), label: s }; });
      if (hidden[canon(item.u)]) return;
      lawUl.appendChild(setRow(item, store));
    });

    PRESET_ADM.forEach(function (g) {
      var item = admItem(g.n);
      item.preset = true;
      if (hidden[canon(item.u)]) return;
      admUl.appendChild(setRow(item, store));
    });

    // 사용자가 추가한 항목은 따로 모으지 않고 종류에 따라 두 목록 맨 아래에 붙인다.
    store.custom.forEach(function (c) {
      if (!c || !c.u) return;
      if (hidden[canon(c.u)]) return;
      var kind = c.k === 'adm' ? 'adm' : 'law';
      var subs = (Array.isArray(c.subs) ? c.subs : []).map(function (s) {
        return { u: directUrl(s, kind), label: s };
      });
      var item = { t: c.t || c.u, u: c.u, s: c.s || '', k: kind, subs: subs };
      (kind === 'adm' ? admUl : lawUl).appendChild(setRow(item, store));
    });
  }

  // ---------- 즐겨찾기 추가 (법률·시행령·시행규칙 세트 묶기) ----------
  // ‘국가재정법 시행령’처럼 시행령·시행규칙이 붙은 이름에서 모법 이름만 뽑는다.
  function baseLawName(name) {
    var n = String(name || '').replace(/[\s\u00a0]+/g, ' ').trim();
    var m = n.match(/^(.*?\S)\s*(시행령|시행규칙)$/);   // 띄어쓰기가 빠져 있어도 떼어 낸다
    return m ? m[1].trim() : '';
  }
  // 하나만 넣어도 함께 묶을 세트. …직제는 시행규칙만, 그 밖의 법률은 시행령·시행규칙.
  function setNamesOf(base) {
    return /직제$/.test(base) ? [base + ' 시행규칙'] : [base + ' 시행령', base + ' 시행규칙'];
  }

  function findCustom(store, url) {
    var key = canon(url);
    for (var i = 0; i < store.custom.length; i++) {
      if (store.custom[i] && canon(store.custom[i].u) === key) return store.custom[i];
    }
    return null;
  }

  // 이미 기본 목록이나 사용자 목록에 있는지 (주소 기준)
  function knownGroups(store) {
    var m = {};
    PRESET_LAW.forEach(function (g) { m[canon(directUrl(g.n, 'law'))] = { preset: true, name: g.n }; });
    PRESET_ADM.forEach(function (g) { m[canon(directUrl(g.n, 'adm'))] = { preset: true, name: g.n }; });
    store.custom.forEach(function (c) {
      if (c && c.u) m[canon(c.u)] = { preset: false, name: c.t || c.u };
    });
    return m;
  }

  function addLawBookmark(name, url) {
    var store = loadStore();
    var disp = String(name || '').replace(/[\s\u00a0]+/g, ' ').trim();
    if (!disp) return { ok: false, msg: '법령 이름을 넣어 주세요.' };

    // 시행령·시행규칙을 넣으면 끝의 표기를 떼어 모법을 구하고, 법률 이름을 넣으면 그 이름이 모법이다.
    var base = baseLawName(disp) || disp;
    var setNames = setNamesOf(base);
    var entry = lawItem(base);

    // 지웠던 기본 항목이면 숨김만 풀어 다시 보이게 한다.
    var hi = store.hidden.indexOf(canon(entry.u));
    if (hi >= 0) {
      store.hidden.splice(hi, 1);
      saveStore(store);
      return { ok: true, msg: '‘' + base + '’을(를) 다시 목록에 보이게 했습니다.' };
    }

    var hit = knownGroups(store)[canon(entry.u)];
    if (hit) {
      // 이미 있는 모법은 새로 만들지 않는다. 사용자가 넣은 항목이면 빠진 시행령·시행규칙 칩만 채운다.
      var c = hit.preset ? null : findCustom(store, entry.u);
      if (c) {
        var subs = Array.isArray(c.subs) ? c.subs.slice() : [];
        var added = [];
        setNames.forEach(function (s) { if (subs.indexOf(s) < 0) { subs.push(s); added.push(s); } });
        if (added.length) {
          c.subs = subs;
          if (!c.k) c.k = 'law';
          saveStore(store);
          return { ok: true, msg: '‘' + base + '’에 ' + added.join(' · ') + '을(를) 더했습니다.' };
        }
      }
      return { ok: false, msg: '‘' + hit.name + '’은(는) 이미 목록에 있습니다.' };
    }

    store.custom.push({ t: base, k: 'law', u: entry.u, s: entry.s, subs: setNames });
    saveStore(store);
    return { ok: true, msg: '‘' + base + '’을(를) 세트로 추가했습니다. (' + [base].concat(setNames).join(' · ') + ')' };
  }

  function addAdmBookmark(name, url) {
    var store = loadStore();
    var disp = String(name || '').replace(/[\s\u00a0]+/g, ' ').trim();
    if (!disp) return { ok: false, msg: '행정규칙 이름을 넣어 주세요.' };
    var entryUrl = url || admItem(disp).u;

    var hi = store.hidden.indexOf(canon(entryUrl));
    if (hi >= 0) {
      store.hidden.splice(hi, 1);
      saveStore(store);
      return { ok: true, msg: '‘' + disp + '’을(를) 다시 목록에 보이게 했습니다.' };
    }
    if (knownGroups(store)[canon(entryUrl)]) return { ok: false, msg: '‘' + disp + '’은(는) 이미 목록에 있습니다.' };

    store.custom.push({ t: disp, k: 'adm', u: entryUrl, s: searchUrlOf(disp, 'adm'), subs: [] });
    saveStore(store);
    return { ok: true, msg: '행정규칙 목록에 추가했습니다.' };
  }

  // law.go.kr이 아닌 주소를 그대로 저장하는 경우
  function addUrlBookmark(kind, name, url) {
    var store = loadStore();
    var key = canon(url);
    var hi = store.hidden.indexOf(key);
    if (hi >= 0) {
      store.hidden.splice(hi, 1);
      saveStore(store);
      return { ok: true, msg: '‘' + name + '’을(를) 다시 목록에 보이게 했습니다.' };
    }
    if (knownGroups(store)[key]) return { ok: false, msg: '이미 목록에 있습니다.' };

    store.custom.push({ t: name, k: kind, u: url, s: '', subs: [] });
    saveStore(store);
    return { ok: true, msg: '추가했습니다.' };
  }

  // ---------- law search ----------
  var lawQuery = $('#lawQuery');

  function syncLawLinks() {
    var q = lawQuery.value.trim();
    if (isLawUrl(q)) {
      var p = parseLawUrl(q);
      if (p && p.name) q = p.name;
    }
    $('#lawSearchLaw').setAttribute('href', q ? LAW_SEARCH + encodeURIComponent(q) : LAW_SEARCH);
    $('#lawSearchAdm').setAttribute('href', q ? ADM_SEARCH + encodeURIComponent(q) : ADM_SEARCH);
  }

  lawQuery.addEventListener('input', function () {
    syncLawLinks();
    try { localStorage.setItem(Q_KEY, lawQuery.value); } catch (e) {}
  });
  lawQuery.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); syncLawLinks(); }
  });

  // ---------- add form ----------
  var addKind = 'law';
  var bmName = $('#bmName');
  var bmUrl = $('#bmUrl');
  var urlBox = $('#urlBox');

  function setAddKind(kind) {
    addKind = kind;
    $('#kindLaw').classList.toggle('is-on', kind === 'law');
    $('#kindAdm').classList.toggle('is-on', kind === 'adm');
    $('#kindLaw').setAttribute('aria-pressed', kind === 'law' ? 'true' : 'false');
    $('#kindAdm').setAttribute('aria-pressed', kind === 'adm' ? 'true' : 'false');
  }
  $('#kindLaw').addEventListener('click', function () { setAddKind('law'); });
  $('#kindAdm').addEventListener('click', function () { setAddKind('adm'); });

  $('#urlToggle').addEventListener('click', function () {
    var on = urlBox.hidden;
    urlBox.hidden = !on;
    $('#urlToggle').textContent = on ? '주소 직접 입력 닫기' : '직접 주소로 추가';
    if (on) bmUrl.focus();
  });

  // 이름 칸이든 주소 칸이든 law.go.kr 주소를 붙여넣으면 이름과 종류를 채운다.
  function absorbLawUrl(raw) {
    var p = parseLawUrl(raw);
    if (!p) return false;
    if (!p.name) {
      bmMessage('주소에서 법령·행정규칙 이름을 찾지 못했습니다. 이름을 직접 넣어 주세요.');
      return false;
    }
    setAddKind(p.kind);
    bmName.value = p.name;
    bmUrl.value = p.url;
    if (urlBox.hidden) {
      urlBox.hidden = false;
      $('#urlToggle').textContent = '주소 직접 입력 닫기';
    }
    bmMessage('‘' + p.name + '’ ' + (p.kind === 'adm' ? '행정규칙' : '법령') + '으로 인식했습니다. [추가]를 누르세요.');
    return true;
  }

  function onMaybeUrl(input, which) {
    var v = input.value.trim();
    if (!isLawUrl(v)) return;
    if (which === 'name') { absorbLawUrl(v); return; }
    // 주소 칸: 이미 적어 둔 이름은 그대로 두고 비어 있을 때만 채운다.
    if (!bmName.value.trim()) { absorbLawUrl(v); return; }
    var p = parseLawUrl(v);
    if (p && p.name) {
      setAddKind(p.kind);
      bmMessage('주소를 ‘' + p.name + '’ ' + (p.kind === 'adm' ? '행정규칙' : '법령') + '으로 인식했습니다.');
    }
  }

  function watchUrlInput(input, which) {
    ['paste', 'blur'].forEach(function (ev) {
      input.addEventListener(ev, function () {
        setTimeout(function () { onMaybeUrl(input, which); }, 0);
      });
    });
  }
  watchUrlInput(bmName, 'name');
  watchUrlInput(bmUrl, 'url');

  $('#bmForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var name = bmName.value.trim();
    var raw = bmUrl.value.trim();
    var urlText = isLawUrl(raw) ? raw : (!raw && isLawUrl(name) ? name : '');
    var parsed = urlText ? parseLawUrl(urlText) : null;
    var res;

    if (parsed && parsed.name) {
      setAddKind(parsed.kind);
      res = parsed.kind === 'adm' ? addAdmBookmark(parsed.name, parsed.url) : addLawBookmark(parsed.name, parsed.url);
    } else if (parsed) {
      bmMessage('주소에서 법령·행정규칙 이름을 찾지 못했습니다. 이름을 직접 넣어 주세요.');
      return;
    } else if (raw) {
      if (!/^https?:\/\//i.test(raw)) {
        bmMessage('주소는 https:// 로 시작해야 합니다.');
        return;
      }
      res = addUrlBookmark(addKind, name || raw, raw);
    } else if (/^https?:\/\//i.test(name)) {
      // law.go.kr이 아닌 주소를 이름 칸에 그대로 넣은 경우: 주소 그대로 저장
      res = addUrlBookmark(addKind, name, name);
    } else {
      if (!name) {
        bmMessage('법령·행정규칙 이름이나 law.go.kr 주소를 넣어 주세요.');
        return;
      }
      res = addKind === 'adm' ? addAdmBookmark(name) : addLawBookmark(name);
    }

    renderBookmarks();
    if (res.ok) {
      bmName.value = '';
      bmUrl.value = '';
    }
    bmMessage(res.msg);
  });

  // ---------- 사용법 모달 ----------
  var helpModal = $('#helpModal');
  var reportModal = $('#reportModal');
  function syncModalOpen() {
    document.body.classList.toggle('modal-open', !helpModal.hidden || !reportModal.hidden);
  }
  function openHelp() {
    reportModal.hidden = true;
    helpModal.hidden = false;
    syncModalOpen();
  }
  function closeHelp() {
    helpModal.hidden = true;
    syncModalOpen();
  }
  $('#helpBtn').addEventListener('click', openHelp);
  $('#helpClose').addEventListener('click', closeHelp);
  $('#helpBackdrop').addEventListener('click', closeHelp);

  // ---------- 오류·개선 제보 모달 ----------
  var reportCtx = { mode: 'app', rule: null, section: '', selectedText: '' };
  var reportBusy = false;
  var lastSelection = null;
  var reportCtxBox = $('#reportCtx');
  var reportCtxNote = $('#reportCtxNote');
  var reportCtxRule = $('#reportCtxRule');
  var reportCtxSecRow = $('#reportCtxSecRow');
  var reportCtxSec = $('#reportCtxSec');
  var reportCtxSelRow = $('#reportCtxSelRow');
  var reportCtxSel = $('#reportCtxSel');
  var reportTitle = $('#reportTitle');
  var reportContent = $('#reportContent');
  var reportSend = $('#reportSend');
  var reportMsg = $('#reportMsg');

  function cleanOne(s, max) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || 300);
  }
  function reportHeadingBlocks() {
    return readerContent.querySelectorAll('.doc .art, .doc p.h-장, .doc p.h-절, .doc p.h-부칙, .doc p.h-별표');
  }
  function reportHeadingText(node) {
    if (!node) return '';
    if (node.classList && node.classList.contains('art')) {
      var h = node.querySelector('.a-조');
      return cleanOne(h ? h.textContent : node.textContent, 200);
    }
    return cleanOne(node.textContent, 200);
  }
  function reportSectionLabel(target) {
    if (!target) return '';
    var blocks = reportHeadingBlocks();
    var chap = '', sect = '';
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b === target) break;
      if (b.classList.contains('h-장')) { chap = reportHeadingText(b); sect = ''; }
      else if (b.classList.contains('h-절')) { sect = reportHeadingText(b); }
    }
    var label = reportHeadingText(target);
    var isChap = target.classList.contains('h-장');
    var isSect = target.classList.contains('h-절');
    var parts = [];
    if (!isChap && chap && chap !== label) parts.push(chap);
    if (!isChap && !isSect && sect && sect !== label) parts.push(sect);
    if (label) parts.push(label);
    return cleanOne(parts.join(' › '), 240);
  }
  function reportHeadingTarget(el) {
    if (!el || !readerContent.contains(el)) return null;
    var blocks = reportHeadingBlocks();
    var i, rel;
    for (i = 0; i < blocks.length; i++) {
      if (blocks[i].contains(el)) return blocks[i];
    }
    var found = null;
    for (i = 0; i < blocks.length; i++) {
      rel = blocks[i].compareDocumentPosition(el);
      if (rel & Node.DOCUMENT_POSITION_FOLLOWING) found = blocks[i];
      else if (rel & Node.DOCUMENT_POSITION_PRECEDING) break;
    }
    return found;
  }
  function reportVisibleHeading() {
    var blocks = reportHeadingBlocks();
    if (!blocks.length) return null;
    var paneRect = readerPane.getBoundingClientRect();
    var headEl = readerPane.querySelector('.reader-head');
    var headH = headEl ? headEl.getBoundingClientRect().height : 0;
    var topLine = paneRect.top + headH + 6;
    var cand = null, i, r;
    for (i = 0; i < blocks.length; i++) {
      r = blocks[i].getBoundingClientRect();
      if (r.top <= topLine) cand = blocks[i];
      else break;
    }
    if (cand) return cand;
    for (i = 0; i < blocks.length; i++) {
      r = blocks[i].getBoundingClientRect();
      if (r.bottom >= topLine) return blocks[i];
    }
    return blocks[0];
  }
  function reportCollect() {
    var out = { section: '', selectedText: '' };
    var selEl = null;
    try {
      var sel = window.getSelection();
      if (sel && sel.rangeCount && !sel.isCollapsed) {
        var t = cleanOne(sel.toString(), 1000);
        var node = sel.getRangeAt(0).commonAncestorContainer;
        var e = node.nodeType === 1 ? node : node.parentElement;
        if (t && e && readerContent.contains(e)) {
          out.selectedText = t;
          selEl = e;
        }
      }
    } catch (err) {}
    if (!out.selectedText && lastSelection && lastSelection.text) {
      out.selectedText = lastSelection.text;
      selEl = lastSelection.el || null;
    }
    var target = selEl ? reportHeadingTarget(selEl) : null;
    if (!target) target = reportVisibleHeading();
    out.section = reportSectionLabel(target);
    return out;
  }
  function openReport(rule) {
    reportBusy = false;
    reportCtx = { mode: rule ? 'rule' : 'app', rule: rule || null, section: '', selectedText: '' };
    if (rule) {
      var got = reportCollect();
      reportCtx.section = got.section;
      reportCtx.selectedText = got.selectedText;
    }
    var isRule = reportCtx.mode === 'rule';
    reportCtxBox.hidden = !isRule;
    reportCtxNote.hidden = isRule;
    if (isRule) {
      reportTitle.textContent = '오류 제보';
      reportCtxRule.textContent = rule.title;
      reportCtxSecRow.hidden = !reportCtx.section;
      reportCtxSec.textContent = reportCtx.section;
      reportCtxSelRow.hidden = !reportCtx.selectedText;
      reportCtxSel.textContent = reportCtx.selectedText ? '“' + reportCtx.selectedText + '”' : '';
      reportContent.placeholder = '예: 띄어쓰기가 붙어 있어요 / 별표가 끊겼어요 / 이 조항의 오류';
    } else {
      reportTitle.textContent = '개선 제보';
      reportContent.placeholder = '예: 불편한 점 / 있으면 좋겠는 기능 / 개선 의견';
    }
    reportContent.value = '';
    reportContent.disabled = false;
    reportSend.hidden = false;
    reportSend.disabled = false;
    reportSend.textContent = '제보 보내기';
    reportMsg.textContent = '';
    reportMsg.className = 'report-msg';
    helpModal.hidden = true;
    reportModal.hidden = false;
    syncModalOpen();
    setTimeout(function () { try { reportContent.focus(); } catch (err) {} }, 30);
  }
  function closeReport() {
    reportModal.hidden = true;
    syncModalOpen();
  }
  $('#reportBtn').addEventListener('click', function () { openReport(null); });
  $('#helpReportBtn').addEventListener('click', function () { openReport(null); });
  $('#reportClose').addEventListener('click', closeReport);
  $('#reportClose2').addEventListener('click', closeReport);
  $('#reportBackdrop').addEventListener('click', closeReport);

  function reportPayload() {
    var text = String(reportContent.value || '').replace(/\s+$/, '');
    var ctx = reportCtx;
    var isRule = ctx.mode === 'rule' && !!ctx.rule;
    return {
      type: isRule ? 'rule' : 'app',
      ruleTitle: isRule ? String(ctx.rule.title || '') : '',
      section: isRule ? String(ctx.section || '') : '',
      selectedText: isRule ? String(ctx.selectedText || '') : '',
      message: text,
      pageUrl: String(location.href || '').slice(0, 500),
      userAgent: String(navigator.userAgent || '').slice(0, 300)
    };
  }
  function reportFetch(url, opts, ms) {
    if (typeof AbortController === 'undefined' || !window.fetch) return Promise.reject(new Error('unsupported'));
    var ac = new AbortController();
    var timer = setTimeout(function () { try { ac.abort(); } catch (err) {} }, ms || 15000);
    var o = {};
    Object.keys(opts || {}).forEach(function (k) { o[k] = opts[k]; });
    o.signal = ac.signal;
    return fetch(url, o).then(function (res) {
      clearTimeout(timer);
      return res;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }
  function reportPostDirect(payload) {
    return reportFetch(REPORT_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload),
      redirect: 'follow'
    }, 15000).then(function (res) {
      return res.text().then(function (txt) {
        var j = null;
        try { j = JSON.parse(txt); } catch (err) {}
        if (res.ok && j && j.ok) return true;
        throw new Error('report_send_failed');
      });
    });
  }
  function reportPostMiniApp(payload) {
    return reportFetch('api/report', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }, 15000).then(function (res) {
      if (!res.ok) throw new Error('report_backend_failed');
      return res.json().then(function (j) {
        if (j && j.ok) return true;
        throw new Error('report_send_failed');
      });
    });
  }
  function reportSendRequest(payload) {
    if (isWebPage()) return reportPostDirect(payload);
    return reportPostMiniApp(payload).catch(function () { return reportPostDirect(payload); });
  }
  reportSend.addEventListener('click', function () {
    if (reportBusy) return;
    var payload = reportPayload();
    if (!payload.message.trim() && !payload.selectedText) {
      reportMsg.textContent = '제보 내용을 적어 주세요.';
      reportMsg.className = 'report-msg is-err';
      try { reportContent.focus(); } catch (err) {}
      return;
    }
    reportBusy = true;
    reportSend.disabled = true;
    reportSend.textContent = '보내는 중…';
    reportMsg.textContent = '';
    reportMsg.className = 'report-msg';
    reportSendRequest(payload).then(function () {
      reportBusy = false;
      reportSend.hidden = true;
      reportContent.disabled = true;
      reportMsg.textContent = '제보가 접수되었습니다. 확인 후 반영하겠습니다!';
      reportMsg.className = 'report-msg is-ok';
      lastSelection = null;
    }, function () {
      reportBusy = false;
      reportSend.disabled = false;
      reportSend.textContent = '제보 보내기';
      reportMsg.textContent = '제보를 보내지 못했습니다. 잠시 후 다시 시도해 주세요.';
      reportMsg.className = 'report-msg is-err';
    });
  });

  // 독서 화면에서 드래그한 문장을 기억해 둔다(버튼을 누르는 사이 선택이 풀려도 살리기 위해).
  document.addEventListener('selectionchange', function () {
    try {
      var sel = window.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed) return;
      var t = cleanOne(sel.toString(), 1000);
      if (!t) return;
      var node = sel.getRangeAt(0).commonAncestorContainer;
      var e = node.nodeType === 1 ? node : node.parentElement;
      if (!e || !readerContent.contains(e)) return;
      lastSelection = { text: t, el: e };
    } catch (err) {}
  });

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!reportModal.hidden) closeReport();
    else if (!helpModal.hidden) closeHelp();
  });

  // ---------- wide layout handling ----------
  var mq = window.matchMedia('(min-width: 960px)');
  function onWideChange() {
    state.wide = mq.matches;
    if (state.wide && !state.open && state.tab === 'rules') renderHome();
  }
  try { mq.addEventListener('change', onWideChange); } catch (e) { mq.addListener(onWideChange); }

  // ---------- boot ----------
  try {
    var c = sessionStorage.getItem('addRules.collapsed');
    if (c) state.collapsed = JSON.parse(c) || {};
    var tab = sessionStorage.getItem('addRules.tab');
    if (tab === 'laws') state.tab = 'laws';
    var qsaved = localStorage.getItem(Q_KEY);
    if (qsaved) lawQuery.value = qsaved;
  } catch (e) {}

  // 웹 브라우저에서는 피클 전용 DB 업데이트 버튼을 숨긴다. DB 기준 날짜는 그대로 둔다.
  if (isWebPage()) {
    document.body.classList.add('is-web');
    var dbUpdateBtn = document.querySelector('.db-strip a.db-update');
    if (dbUpdateBtn && dbUpdateBtn.parentNode) dbUpdateBtn.parentNode.removeChild(dbUpdateBtn);
  }

  renderFilters();
  renderList();
  setTimeout(function () { if (!IDX) { try { buildIndex(); } catch (e) {} } }, 900);
  document.body.classList.remove('tab-laws');
  if (state.wide) renderHome();
  if (state.tab === 'laws') setTab('laws');
})();
