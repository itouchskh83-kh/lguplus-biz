(function(){
  /* ADMIN_SKIP */ if (/\/admin(\.html)?$/i.test(location.pathname)) return;
  "use strict";
  var K = 'slf', K2 = 'sl_fp';
  var V2_RE = /^v2-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  var DEFAULT_PHONE = '1833-7353';
  var DEFAULT_MSG = {
    showDeviceInfo: 1,
    s1Title: '즐겨찾기를 추가해 주세요',
    s1Body: '같은 기기에서 짧은 시간에 여러 번 방문하셨습니다.\n즐겨찾기에 추가하시면 광고를 거치지 않고 바로 접속할 수 있습니다.',
    s1Btn: '확인했습니다',
    s2Title: '동일 기기에서 반복 접속이 확인되었습니다',
    s2Body: '같은 기기로 광고를 통해 여러 번 방문하셨습니다.\n반복 접속이 계속되면 접속이 자동으로 제한됩니다.',
    s2Legal: '본 접속 기록은 서버에 저장되었으며, 광고비 부정 집행에 대한 민·형사상 법적 조치의 증거자료로 사용될 수 있습니다.',
    s2Btn: '확인했습니다',
    s3Title: '부정클릭으로 판단되어 접속이 차단되었습니다',
    s3Body: '동일 기기에서 반복적으로 광고를 경유한 접속이 확인되었습니다.\n해당 접속 기록과 IP는 서버에 보관되며, 광고비 환수 및 법적 조치의 근거로 사용됩니다.',
    s3Legal: '본 접속 기록은 서버에 저장되었으며, 광고비 부정 집행에 대한 민·형사상 법적 조치의 증거자료로 사용될 수 있습니다.',
    s3Btn: DEFAULT_PHONE + ' 상담 후 해제',
    s3Phone: DEFAULT_PHONE,
    s3Sub: '정상 방문이 차단되었다면 위 번호로 연락 주시면 즉시 해제해 드립니다.'
  };

  /* ---------- 1. v2 난수 기기 식별자 (UUIDv4) + 다중 저장소 동기화 ---------- */
  function isV2(v){ return V2_RE.test(String(v || '')); }
  function genV2(){
    try{
      if(window.crypto && typeof crypto.randomUUID === 'function'){
        return 'v2-' + crypto.randomUUID().toLowerCase();
      }
      var a = new Uint8Array(16);
      crypto.getRandomValues(a);
      a[6] = (a[6] & 0x0f) | 0x40;
      a[8] = (a[8] & 0x3f) | 0x80;
      var h = Array.prototype.map.call(a, function(x){ return ('0' + x.toString(16)).slice(-2); }).join('');
      return 'v2-' + h.slice(0,8) + '-' + h.slice(8,12) + '-' + h.slice(12,16) + '-' + h.slice(16,20) + '-' + h.slice(20);
    }catch(e){
      var s = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c){
        var r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
      });
      return 'v2-' + s;
    }
  }
  function getCookie(name){
    try{
      var m = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
      return m ? decodeURIComponent(m[1]) : '';
    }catch(e){ return ''; }
  }
  function readSyncV2(){
    var v = '';
    try{ v = localStorage.getItem(K) || ''; if(isV2(v)) return v; }catch(e){}
    try{ v = getCookie(K); if(isV2(v)) return v; }catch(e){}
    try{ v = sessionStorage.getItem(K2) || ''; if(isV2(v)) return v; }catch(e){}
    return '';
  }
  function writeSyncV2(id){
    var sec = location.protocol === 'https:' ? ';Secure' : '';
    try{ localStorage.setItem(K, id); }catch(e){}
    try{ sessionStorage.setItem(K2, id); }catch(e){}
    try{ document.cookie = K + '=' + encodeURIComponent(id) + ';path=/;max-age=31536000;SameSite=Lax' + sec; }catch(e){}
  }
  function idbOpen(cb){
    try{
      if(!window.indexedDB){ cb(null); return; }
      var req = indexedDB.open('sl_vid_db', 1);
      req.onupgradeneeded = function(){ try{ req.result.createObjectStore('kv'); }catch(e){} };
      req.onsuccess = function(){ cb(req.result); };
      req.onerror = function(){ cb(null); };
    }catch(e){ cb(null); }
  }
  function idbGet(cb){
    var done = false;
    var timer = setTimeout(function(){ if(!done){ done = true; cb(''); } }, 120);
    idbOpen(function(db){
      if(!db){ if(!done){ done = true; clearTimeout(timer); cb(''); } return; }
      try{
        var tx = db.transaction('kv', 'readonly');
        var rq = tx.objectStore('kv').get(K);
        rq.onsuccess = function(){ if(!done){ done = true; clearTimeout(timer); cb(rq.result || ''); } };
        rq.onerror = function(){ if(!done){ done = true; clearTimeout(timer); cb(''); } };
      }catch(e){ if(!done){ done = true; clearTimeout(timer); cb(''); } }
    });
  }
  function idbSet(id){
    idbOpen(function(db){
      if(!db) return;
      try{
        var tx = db.transaction('kv', 'readwrite');
        tx.objectStore('kv').put(id, K);
      }catch(e){}
    });
  }

  // 보조 환경 힌트 (단독 차단·경고·화이트리스트 키로 사용하지 않음, 참고용)
  function softHash(s){
    var h = 5381, i = s.length;
    while(i) h = (h * 33) ^ s.charCodeAt(--i);
    return (h >>> 0).toString(36);
  }
  function getSoftSig(){
    try{
      var p = [
        navigator.platform || '', navigator.language || '',
        screen.width + 'x' + screen.height, window.devicePixelRatio || 1,
        (new Date()).getTimezoneOffset(), navigator.hardwareConcurrency || 0
      ].join('|');
      return softHash(p);
    }catch(e){ return ''; }
  }
  var softSig = getSoftSig();

  // 기존 저장소 먼저 조회 → 없으면 신규 v2 발급 (isKnown 버그 수정)
  var fp = '';
  var isKnown = 0;
  function initVisitorId(cb){
    var existing = readSyncV2();
    if(existing){
      fp = existing;
      isKnown = 1;
      writeSyncV2(fp);
      idbSet(fp);
      cb();
      return;
    }
    idbGet(function(idbVal){
      if(isV2(idbVal)){
        fp = idbVal;
        isKnown = 1;
      } else {
        fp = genV2();
        isKnown = 0;
      }
      writeSyncV2(fp);
      idbSet(fp);
      cb();
    });
  }

  /* ---------- 1-b. 방문 세션 ID (탭 단위, 30분 무활동이면 갱신) ---------- */
  function rnd(){
    try{ var a=new Uint8Array(8); crypto.getRandomValues(a); return Array.prototype.map.call(a,function(x){return ('0'+x.toString(16)).slice(-2);}).join(''); }
    catch(e){ return Math.random().toString(36).slice(2,14); }
  }
  function getSid(){
    try{
      var s=sessionStorage.getItem('sl_sid'), t=+(sessionStorage.getItem('sl_sid_t')||0), now=Date.now();
      if(!s || now-t > 30*60*1000){ s='S'+rnd(); sessionStorage.setItem('sl_sid', s); }
      sessionStorage.setItem('sl_sid_t', String(now));
      return s;
    }catch(e){ return ''; }
  }
  var sid = getSid();

  /* ---------- 1-c. 새로고침 / bfcache / prerender 감지 ---------- */
  function isReloadNav(){
    try{
      if(window.performance && performance.getEntriesByType){
        var nav = performance.getEntriesByType('navigation');
        if(nav && nav[0] && nav[0].type === 'reload') return true;
      }
      if(window.performance && performance.navigation && performance.navigation.type === 1) return true;
    }catch(e){}
    return false;
  }
  var reloadFlag = isReloadNav() ? 1 : 0;

  /* ---------- 1-d. 활성 체류시간 (탭이 숨겨진 구간 제외) ---------- */
  var actMs=0, lastT=Date.now(), hidden=false;
  document.addEventListener('visibilitychange', function(){
    if(document.hidden){ actMs += Date.now()-lastT; hidden=true; }
    else { lastT=Date.now(); hidden=false; }
  });
  window.addEventListener('pagehide', function(){ if(!hidden){ actMs += Date.now()-lastT; lastT=Date.now(); } });
  function actNow(){ return Math.max(0, Math.round(actMs + (hidden?0:(Date.now()-lastT)))); }

  /* ---------- 2. 활동 분석 ---------- */
  var t0 = Date.now(), depth = 1, moved = false, scrolled = 0;
  try{
    var seen = sessionStorage.getItem('sl_pv');
    depth = seen ? (+seen + 1) : 1;
    sessionStorage.setItem('sl_pv', String(depth));
  }catch(e){}
  window.addEventListener('scroll', function(){ scrolled += 1; if(scrolled > 3) moved = true; }, {passive:true});
  window.addEventListener('mousemove', function(){ moved = true; }, {once:true, passive:true});
  window.addEventListener('touchstart', function(){ moved = true; }, {once:true, passive:true});

  /* ---------- 3. 단말 표시 + HTML 이스케이프 ---------- */
  function escHtml(s){
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function deviceName(){
    var ua = navigator.userAgent;
    var m = ua.match(/(SM-[A-Z0-9]+|iPhone\d*|Pixel \d+|Galaxy [A-Za-z0-9]+)/);
    if(m) return m[1];
    if(/iPhone/.test(ua)) return 'iPhone';
    if(/iPad/.test(ua)) return 'iPad';
    if(/Android/.test(ua)) return 'Android';
    if(/Macintosh/.test(ua)) return 'Mac';
    if(/Windows/.test(ua)) return 'Windows PC';
    return 'PC';
  }
  function fmtText(tpl, vars){
    var s = String(tpl == null ? '' : tpl)
      .replace(/\{device\}/g, vars.device || '')
      .replace(/\{region\}/g, vars.region || '')
      .replace(/\{org\}/g, vars.org || '')
      .replace(/\{phone\}/g, vars.phone || '');
    return escHtml(s).replace(/\n/g, '<br>');
  }

  /* ---------- 4. 배지 ---------- */
  var badge = document.getElementById('slBadge');
  function setState(state, hits){
    if(!badge) return;
    badge.classList.remove('is-detect','is-block');
    var n = badge.querySelector('.sl-n');
    if(state === 'warn'){ badge.classList.add('is-detect'); }
    if(state === 'block'){ badge.classList.add('is-block'); }
    if(n){ n.textContent = hits > 1 ? String(hits) : ''; n.style.display = hits > 1 ? '' : 'none'; }
  }

  /* ---------- 5. 3단계 경고·차단 오버레이 (관리자 문구 연동) ---------- */
  function overlay(stage, data){
    if(document.getElementById('slOv')) return;
    var d = data || {};
    var m = Object.assign({}, DEFAULT_MSG, d.messages || {});
    var vars = {
      device: deviceName(),
      region: d.region ? String(d.region) : '',
      org: d.org ? String(d.org) : '',
      phone: m.s3Phone ? String(m.s3Phone) : ''
    };
    var box = document.createElement('div');
    box.id = 'slOv';
    box.className = 'sl-ov';
    var dev = m.showDeviceInfo ? (
      '<p class="sl-dev">접속 기기 <b>' + escHtml(vars.device) + '</b>'
      + (vars.region ? ' · 지역 <b>' + escHtml(vars.region) + '</b>' : '')
      + (vars.org ? ' · 통신 <b>' + escHtml(vars.org) + '</b>' : '') + '</p>'
    ) : '';
    var h = '';

    if(stage >= 3){
      box.className += ' sl-ov--block';
      var telClean = String(m.s3Phone || '').replace(/[^0-9+]/g, '');
      var btnHtml = telClean
        ? '<a class="sl-btn" href="tel:' + escHtml(telClean) + '">' + fmtText(m.s3Btn, vars) + '</a>'
        : '<button type="button" class="sl-btn" id="slClose">' + fmtText(m.s3Btn || '확인했습니다', vars) + '</button>';
      h = '<div class="sl-card">'
        + '<div class="sl-ic danger">!</div>'
        + '<h3>' + fmtText(m.s3Title, vars) + '</h3>'
        + '<p class="sl-p">' + fmtText(m.s3Body, vars) + '</p>'
        + dev
        + (m.s3Legal ? '<p class="sl-legal">' + fmtText(m.s3Legal, vars) + '</p>' : '')
        + btnHtml
        + (m.s3Sub ? '<p class="sl-small">' + fmtText(m.s3Sub, vars) + '</p>' : '')
        + '</div>';
    } else if(stage === 2){
      h = '<div class="sl-card">'
        + '<div class="sl-ic danger">!</div>'
        + '<h3>' + fmtText(m.s2Title, vars) + '</h3>'
        + '<p class="sl-p">' + fmtText(m.s2Body, vars) + '</p>'
        + dev
        + (m.s2Legal ? '<p class="sl-legal">' + fmtText(m.s2Legal, vars) + '</p>' : '')
        + '<button type="button" class="sl-btn ghost" id="slClose">' + fmtText(m.s2Btn, vars) + '</button></div>';
    } else {
      h = '<div class="sl-card">'
        + '<div class="sl-ic warn">i</div>'
        + '<h3>' + fmtText(m.s1Title, vars) + '</h3>'
        + '<p class="sl-p">' + fmtText(m.s1Body, vars) + '</p>'
        + '<p class="sl-tip">' + (/Mac|iPhone|iPad/.test(navigator.platform + navigator.userAgent) ? '⌘ + D' : 'Ctrl + D') + ' 를 눌러 즐겨찾기 추가</p>'
        + '<button type="button" class="sl-btn" id="slClose">' + fmtText(m.s1Btn, vars) + '</button></div>';
    }
    box.innerHTML = h;
    document.body.appendChild(box);
    if(stage >= 3) document.documentElement.style.overflow = 'hidden';
    var c = document.getElementById('slClose');
    if(c) c.addEventListener('click', function(){
      box.classList.add('is-out');
      setTimeout(function(){ box.remove(); }, 220);
    });
  }

  /* ---------- 6. 전송 (sendBeacon 실패 시 fetch keepalive 폴백) ---------- */
  var path = location.pathname || '/';
  if(/\/(admin|_)/.test(path)) return;
  var TEST = /[?&]sl_test=1/.test(location.search) ? 1 : 0;
  var ref = document.referrer || '', kw = '';
  try{
    var sp = new URLSearchParams(location.search);
    kw = sp.get('n_query') || sp.get('query') || sp.get('q') || sp.get('keyword') || sp.get('n_keyword') || '';
  }catch(e){}

  var lastId = null, sentOnce = false, fromBfcache = false;

  function beaconOrFetch(payload){
    if(navigator.sendBeacon){
      try{
        if(navigator.sendBeacon('/api/track', new Blob([payload], {type:'application/json'}))) return true;
      }catch(e){}
    }
    try{
      fetch('/api/track', { method:'POST', headers:{'content-type':'application/json'}, body: payload, keepalive:true, credentials:'same-origin' }).catch(function(){});
      return true;
    }catch(e){ return false; }
  }

  function makeBody(){
    return JSON.stringify({
      p: path, r: ref, q: kw, qs: location.search.slice(0, 1024),
      f: fp, ss: softSig, n: isKnown, rl: (reloadFlag || fromBfcache) ? 1 : 0,
      s: sid, a: actNow(),
      d: Math.round((Date.now() - t0) / 1000), v: depth,
      m: moved ? 1 : 0, sc: scrolled, w: screen.width, h: screen.height, t: TEST
    });
  }

  function send(beacon, isExit){
    if(!fp) return;
    if(isExit && lastId){
      var ub = JSON.stringify({ op:'upd', id:lastId, s:sid, a:actNow(), d:Math.round((Date.now()-t0)/1000), v:depth, m:moved?1:0 });
      beaconOrFetch(ub);
      return;
    }
    var body = makeBody();
    if(beacon){
      beaconOrFetch(body);
      return;
    }
    fetch('/api/track', { method:'POST', headers:{'content-type':'application/json'},
      body: body, keepalive:true, credentials:'same-origin' })
      .then(function(r){ return r.json(); })
      .then(function(d){
        if(!d || !d.ok) return;
        if(d.id) lastId = d.id;
        if(sentOnce) return;
        sentOnce = true;
        if(d.action === 'block'){ setState('block', d.hits); overlay(3, d); }
        else if(d.action === 'warn'){ setState('warn', d.hits); overlay(d.stage || 1, d); }
      }).catch(function(){});
  }

  function startTracking(){
    initVisitorId(function(){
      send(false);
      setTimeout(function(){ if(!lastId && !sentOnce) send(false); }, 1500);
    });
  }

  function boot(){
    if(document.prerendering){
      document.addEventListener('prerenderingchange', startTracking, {once:true});
      return;
    }
    startTracking();
  }
  if(document.readyState === 'complete') boot();
  else window.addEventListener('load', boot);

  window.addEventListener('pageshow', function(e){
    if(e && e.persisted){ fromBfcache = true; }
  });

  /* 하트비트 — 페이지가 열려 있는 동안 45초마다 last_at만 갱신 (체류시간 증가 없음) */
  setInterval(function(){
    if(document.hidden || !lastId) return;
    try{ fetch('/api/track',{method:'POST',headers:{'content-type':'application/json'},keepalive:true,body:JSON.stringify({op:'hb',s:sid,id:lastId})}); }catch(e){}
  }, 45000);

  /* 창/탭 종료 — 닫히는 순간 종료를 알린다 (내부 이동이면 서버가 10초 내 재개로 판단) */
  function sendEnd(){
    if(!lastId) return;
    try{
      var eb = JSON.stringify({op:'end',s:sid,id:lastId});
      beaconOrFetch(eb);
    }catch(e){}
  }

  window.addEventListener('pagehide', function(){
    if(!fp) return;
    if (lastId) { sendEnd(); send(true, true); }
    else if(!sentOnce){
      beaconOrFetch(makeBody());
      sentOnce = true;
    }
  });
})();
