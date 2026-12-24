
// 부정클릭방지 — 광고 유입 전용 정밀 판정 (v2 식별 엔진)
// 원칙: 광고를 경유하지 않은 방문은 절대 경고/차단하지 않는다.
// 기존 D1 데이터(구형 해시 fp 등)를 유지한 상태에서 신규 방문자부터 v2 난수 ID + 서버 서명 쿠키로 식별한다.

export const RETENTION_DAYS = 365;
export const WINDOW_MIN = 30;
export const VID_COOKIE = 'sl_vid';

// 기본값 (불변 원본) — 요청마다 DB에서 새로 읽어 병합하므로 isolate 간 상태 오염을 방지
export const DEFAULT_STAGE = Object.freeze({ watch: 55, warn: 75, block: 105 });
export const DEFAULT_RULE  = Object.freeze({
  d7: Object.freeze({ warn: 2, block: 3 }),
  d30: Object.freeze({ warn: 4, block: 5 })
});
export const DEFAULT_RULEX = Object.freeze({ autoWhitelist: 1 });
export const DEFAULT_PHONE = '1644-9637';
export const DEFAULT_MESSAGES = Object.freeze({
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
});

// 하위 호환 export (요청별 config 객체 사용 권장)
export const STAGE = { ...DEFAULT_STAGE };
export const RULE  = { d7: { ...DEFAULT_RULE.d7 }, d30: { ...DEFAULT_RULE.d30 } };
export const RULEX = { ...DEFAULT_RULEX };

function cleanText(v, maxLen, allowNewline) {
  let s = String(v == null ? '' : v);
  s = allowNewline
    ? s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    : s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ');
  return s.trim().slice(0, maxLen);
}

export function sanitizeMessages(raw, defaults = DEFAULT_MESSAGES) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const d = defaults;
  const pick = (k, maxLen, nl = false) => {
    if (src[k] === undefined || src[k] === null) return d[k];
    const v = cleanText(src[k], maxLen, nl);
    return v === '' && k !== 's2Legal' && k !== 's3Legal' && k !== 's3Sub' && k !== 's3Phone' ? d[k] : v;
  };
  let phone = src.s3Phone === undefined || src.s3Phone === null ? d.s3Phone : cleanText(src.s3Phone, 30, false);
  phone = phone.replace(/[^0-9+\-() ]/g, '').trim();
  return {
    showDeviceInfo: src.showDeviceInfo === undefined ? d.showDeviceInfo : (src.showDeviceInfo ? 1 : 0),
    s1Title: pick('s1Title', 120, false),
    s1Body:  pick('s1Body', 1000, true),
    s1Btn:   pick('s1Btn', 60, false),
    s2Title: pick('s2Title', 120, false),
    s2Body:  pick('s2Body', 1000, true),
    s2Legal: pick('s2Legal', 500, true),
    s2Btn:   pick('s2Btn', 60, false),
    s3Title: pick('s3Title', 120, false),
    s3Body:  pick('s3Body', 1000, true),
    s3Legal: pick('s3Legal', 500, true),
    s3Btn:   pick('s3Btn', 60, false),
    s3Phone: phone,
    s3Sub:   pick('s3Sub', 300, true)
  };
}

export function validateRuleInput(body) {
  const toInt = (v) => {
    if (v === '' || v === null || v === undefined) return NaN;
    const n = Number(v);
    return Number.isFinite(n) ? Math.floor(n) : NaN;
  };
  const d7w = toInt(body && body.d7 && body.d7.warn);
  const d7b = toInt(body && body.d7 && body.d7.block);
  const d30w = toInt(body && body.d30 && body.d30.warn);
  const d30b = toInt(body && body.d30 && body.d30.block);
  const watch = toInt(body && body.stage && body.stage.watch);
  const warn = toInt(body && body.stage && body.stage.warn);
  const block = toInt(body && body.stage && body.stage.block);
  const all = [d7w, d7b, d30w, d30b, watch, warn, block];
  if (all.some((n) => !Number.isFinite(n) || n < 1)) {
    return { ok: false, error: '모든 기준값은 1 이상의 숫자여야 합니다. (빈칸·0 입력 불가)' };
  }
  if (d7w > d7b) return { ok: false, error: '7일 경고 값은 차단 값보다 클 수 없습니다.' };
  if (d30w > d30b) return { ok: false, error: '30일 경고 값은 차단 값보다 클 수 없습니다.' };
  if (d30w < d7w || d30b < d7b) return { ok: false, error: '30일 기준은 7일 기준 이상이어야 합니다.' };
  if (!(watch < warn && warn < block)) return { ok: false, error: '점수 기준은 주시 < 경고 < 차단 순서여야 합니다.' };
  return {
    ok: true,
    value: {
      d7: { warn: d7w, block: d7b },
      d30: { warn: d30w, block: d30b },
      stage: { watch, warn, block },
      x: { autoWhitelist: body && body.x && body.x.autoWhitelist ? 1 : 0 }
    }
  };
}

export async function loadRules(env) {
  const cfg = {
    rule: { d7: { ...DEFAULT_RULE.d7 }, d30: { ...DEFAULT_RULE.d30 } },
    stage: { ...DEFAULT_STAGE },
    x: { ...DEFAULT_RULEX },
    messages: { ...DEFAULT_MESSAGES }
  };
  try {
    const rows = await env.DB.prepare(
      "SELECT key, val FROM app_settings WHERE key IN ('rules', 'overlay_messages')"
    ).all();
    for (const r of (rows.results || [])) {
      if (!r || !r.val) continue;
      if (r.key === 'rules') {
        const j = JSON.parse(r.val);
        if (j.d7) {
          const w = Number(j.d7.warn), b = Number(j.d7.block);
          if (Number.isFinite(w) && w >= 1) cfg.rule.d7.warn = Math.floor(w);
          if (Number.isFinite(b) && b >= 1) cfg.rule.d7.block = Math.floor(b);
        }
        if (j.d30) {
          const w = Number(j.d30.warn), b = Number(j.d30.block);
          if (Number.isFinite(w) && w >= 1) cfg.rule.d30.warn = Math.floor(w);
          if (Number.isFinite(b) && b >= 1) cfg.rule.d30.block = Math.floor(b);
        }
        if (j.stage) {
          const wt = Number(j.stage.watch), wn = Number(j.stage.warn), bl = Number(j.stage.block);
          if (Number.isFinite(wt) && wt >= 1) cfg.stage.watch = Math.floor(wt);
          if (Number.isFinite(wn) && wn >= 1) cfg.stage.warn = Math.floor(wn);
          if (Number.isFinite(bl) && bl >= 1) cfg.stage.block = Math.floor(bl);
        }
        if (j.x && j.x.autoWhitelist !== undefined) {
          cfg.x.autoWhitelist = j.x.autoWhitelist ? 1 : 0;
        }
      } else if (r.key === 'overlay_messages') {
        cfg.messages = sanitizeMessages(JSON.parse(r.val), DEFAULT_MESSAGES);
      }
    }
  } catch (e) {}
  return cfg;
}

/* ── v2 식별자 (난수 UUIDv4 + 서버 HMAC 서명 쿠키) ── */
const V2_UUID_RE = /^v2-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isV2Fp(v) {
  return V2_UUID_RE.test(String(v || ''));
}

export function genV2Fp() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'v2-' + crypto.randomUUID().toLowerCase();
  }
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  a[6] = (a[6] & 0x0f) | 0x40;
  a[8] = (a[8] & 0x3f) | 0x80;
  const h = [...a].map(b => b.toString(16).padStart(2, '0')).join('');
  return `v2-${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}

function b64url(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function ctEq(a, b) {
  const x = String(a || ''), y = String(b || '');
  if (x.length !== y.length) return false;
  let r = 0;
  for (let i = 0; i < x.length; i++) r |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return r === 0;
}

async function vidSign(env, vid) {
  const secret = 'sl-vid-v2:' + String((env && (env.VID_SECRET || env.ADMIN_PASSWORD)) || 'soony-vid-default-key');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(vid)));
  return b64url(sig.slice(0, 16));
}

export function getCookie(request, name) {
  const raw = request.headers.get('cookie') || '';
  const parts = raw.split(';');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    const eq = p.indexOf('=');
    if (eq > 0 && p.slice(0, eq) === name) {
      try { return decodeURIComponent(p.slice(eq + 1)); } catch { return p.slice(eq + 1); }
    }
  }
  return '';
}

export async function resolveVisitorId(env, request, clientFp) {
  const rawCookie = getCookie(request, VID_COOKIE);
  if (rawCookie) {
    const dot = rawCookie.indexOf('.');
    if (dot > 0) {
      const cv = rawCookie.slice(0, dot);
      const cs = rawCookie.slice(dot + 1);
      if (isV2Fp(cv)) {
        const expected = await vidSign(env, cv);
        if (ctEq(cs, expected)) {
          return { fp: cv, fromCookie: true, setCookie: null };
        }
      }
    }
  }
  const cand = String(clientFp || '').trim().toLowerCase();
  const fp = isV2Fp(cand) ? cand : genV2Fp();
  const sig = await vidSign(env, fp);
  let isHttps = true;
  try { isHttps = new URL(request.url).protocol === 'https:'; } catch {}
  const cookie = `${VID_COOKIE}=${encodeURIComponent(fp + '.' + sig)}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${isHttps ? '; Secure' : ''}`;
  return { fp, fromCookie: false, setCookie: cookie };
}

/* ── IPv6 /64 정규화 ── */
function expandIPv6(ip) {
  const clean = String(ip || '').split('%')[0].split('/')[0].toLowerCase().trim();
  if (!clean.includes(':')) return null;
  const halves = clean.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - (left.length + right.length);
  if (halves.length === 2 ? fill < 0 : fill !== 0) return null;
  const parts = halves.length === 2 ? left.concat(Array(fill).fill('0'), right) : left;
  if (parts.length !== 8) return null;
  const out = [];
  for (const p of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
    out.push(p.padStart(4, '0'));
  }
  return out;
}

export function normalizeIpKey(ip) {
  const s = String(ip || '').trim();
  if (!s) return '0.0.0.0';
  if (s.includes(':')) {
    const groups = expandIPv6(s);
    if (groups) return groups.slice(0, 4).join(':') + '::/64';
  }
  return s;
}

function ipv6InPrefix32(groups, hi16, lo16) {
  return !!groups && groups[0] === hi16 && groups[1] === lo16;
}

/* ── 한국 통신사 ASN · IPv6 · 프라이버시 프록시 · 호스팅 분류 ── */
const KR_MOBILE_ASNS = new Set(['9644', '17853']); // SKT, LG U+ 모바일
const KR_MIXED_ASNS  = new Set(['4766', '3559']);  // KT 유무선 혼용
const KR_FIXED_ASNS  = new Set(['9318', '17849', '9689', '3786', '17858']); // SKB, LG 유선
const PRIVACY_PROXY_ASNS = new Set(['13335']); // Cloudflare (WARP / iCloud Private Relay)

const KR_MOBILE_ORG_RE = /(sktelecom|sk telecom|\bskt\b|lgtelecom|lg telecom|lg u\+|lgu\+|\blgu\b|lg uplus|uplus mobile)/i;
const KR_MIXED_ORG_RE  = /(korea telecom|\bkt\s*corp\b|\bkt\b|\bolleh\b|\bskylife\b)/i;
const KR_FIXED_ORG_RE  = /(sk broadband|skbroadband|hanaro|dacom|powercomm|lg hellovision|cj hellovision|hellovision|tbroad|\bhcn\b|d'?live|dlive|\bcmb\b|sk telink|sktelink|\bkct\b|tplus|sejong telecom|dreamline)/i;
const PRIVACY_PROXY_RE = /(icloud|private relay|cloudflare warp|apple relay|mask-h2|warp\+?|fastly.*relay|akamai.*relay)/i;

const HOSTING = [
  'google cloud','google llc','amazon','aws','digitalocean','vultr','ovh','hetzner','microsoft','azure',
  'oracle','alibaba','aliyun','tencent','contabo','linode','m247','leaseweb','colocrossing',
  'datacamp','zenlayer','kaopu','choopa','godaddy','hostwinds','ionos','scaleway','upcloud',
  'packethub','kamatera','hostinger','namecheap','sakura','gmo','idc','fastly','akamai',
  'mullvad','nordvpn','expressvpn','surfshark','cyberghost','private internet','proxy','vpn'
];

export function classifyNetwork(asn, org, ip) {
  const a = String(asn || '').replace(/^AS/i, '').trim();
  const o = String(org || '').toLowerCase();
  const v6 = expandIPv6(ip);

  // 1) IPv6 /32 및 ASN 우선 (가장 신뢰도 높음)
  if (KR_MOBILE_ASNS.has(a) || ipv6InPrefix32(v6, '2001', '02d8') || ipv6InPrefix32(v6, '2001', '0f28') || ipv6InPrefix32(v6, '2001', '4430')) {
    return { kind: 'kr_mobile', carrier: true, mobileOrMixed: true, privacyProxy: false, hosting: false };
  }
  if (KR_MIXED_ASNS.has(a) || ipv6InPrefix32(v6, '2001', '0e60')) {
    return { kind: 'kr_mixed', carrier: true, mobileOrMixed: true, privacyProxy: false, hosting: false };
  }
  if (KR_FIXED_ASNS.has(a) || ipv6InPrefix32(v6, '2406', '5900')) {
    return { kind: 'kr_fixed', carrier: true, mobileOrMixed: false, privacyProxy: false, hosting: false };
  }

  // 2) 프라이버시 프록시 (iCloud Private Relay / Cloudflare WARP) — IDC 봇으로 오탐 방지
  if (PRIVACY_PROXY_RE.test(o) || (PRIVACY_PROXY_ASNS.has(a) && /(apple|icloud|relay|warp|cloudflare)/i.test(o))) {
    return { kind: 'privacy_proxy', carrier: false, mobileOrMixed: false, privacyProxy: true, hosting: false };
  }

  // 3) 국내 통신사/MVNO/케이블 조직명 보조 판별 (공백 없는 LGTELECOM 포함)
  if (KR_MOBILE_ORG_RE.test(o)) {
    return { kind: 'kr_mobile', carrier: true, mobileOrMixed: true, privacyProxy: false, hosting: false };
  }
  if (KR_MIXED_ORG_RE.test(o)) {
    return { kind: 'kr_mixed', carrier: true, mobileOrMixed: true, privacyProxy: false, hosting: false };
  }
  if (KR_FIXED_ORG_RE.test(o)) {
    return { kind: 'kr_fixed', carrier: true, mobileOrMixed: false, privacyProxy: false, hosting: false };
  }

  // 4) 호스팅 / VPN / IDC
  const hosting = HOSTING.some(k => o.includes(k));
  return { kind: hosting ? 'hosting' : 'other', carrier: false, mobileOrMixed: false, privacyProxy: false, hosting };
}

export function isHosting(org, asn, ip) {
  return classifyNetwork(asn, org, ip).hosting;
}

export function isCarrier(org, asn, ip) {
  return classifyNetwork(asn, org, ip).carrier;
}

/* ── 봇 판별 (광고 심사봇·정상 검색봇 예외 처리) ── */
const AD_REVIEW_BOT_UA = /(AdsBot-Google|Mediapartners-Google|Google-Adwords|Googlebot|Yeti|NaverBot|Daumoa|facebookexternalhit|kakaotalk-scrap|Bingbot|Slackbot|Twitterbot|LinkedInBot)/i;
const BOT_UA = /(bot|crawl|spider|headless|phantom|selenium|puppeteer|playwright|curl|wget|python-requests|okhttp|scrapy|httpclient|java\/)/i;

export function isBadBot(ua, cf) {
  const u = String(ua || '');
  if (cf && (cf.clientBot === true || (cf.botManagement && cf.botManagement.verifiedBot === true))) return false;
  if (AD_REVIEW_BOT_UA.test(u)) return false;
  return BOT_UA.test(u);
}

/* ── 광고 유입 분류 · 클릭 ID 파싱 · 비유료 제외 ── */
export const NAVER_AD_PARAMS = [
  'n_media','n_query','n_rank','n_ad','n_ad_group','n_keyword',
  'n_keyword_id','n_match','n_campaign_type','n_ad_group_type','NaPm','napm'
];
const UNIQUE_CLICK_PARAMS = ['gclid', 'gbraid', 'wbraid', 'dclid', 'ttclid', 'msclkid', 'NaPm', 'napm'];
const PAID_MEDIUM_RE = /^(cpc|ppc|paid|cpm|ad|ads|paidsocial|paid_social|display|search|powerlink|moment|shopping)$/i;
const NON_PAID_SOURCE_RE = /^(blog|cafe|sms|lms|mms|qr|email|mail|newsletter|kakao_share|share|direct|organic)$/i;

function parseQs(qs) {
  const raw = String(qs || '');
  try {
    return new URLSearchParams(raw.startsWith('?') ? raw.slice(1) : raw);
  } catch {
    return new URLSearchParams();
  }
}

export function extractClickKey(qs, isAdFlag) {
  const sp = parseQs(qs);
  for (const k of UNIQUE_CLICK_PARAMS) {
    const v = sp.get(k);
    if (v && v.trim().length >= 4) {
      return (k.toLowerCase() + ':' + v.trim()).slice(0, 512);
    }
  }
  // fbclid는 유료 광고로 분류된 경우에만 클릭 키로 사용
  if (isAdFlag) {
    const fb = sp.get('fbclid');
    if (fb && fb.trim().length >= 6) return ('fbclid:' + fb.trim()).slice(0, 512);
  }
  return '';
}

export function detectSource(ref, kw, qs) {
  let host = '';
  try { host = new URL(ref).hostname.toLowerCase(); } catch {}
  const sp = parseQs(qs);
  const utmSrc = String(sp.get('utm_source') || '').trim().toLowerCase();
  const utmMed = String(sp.get('utm_medium') || '').trim().toLowerCase();
  const utmCamp = String(sp.get('utm_campaign') || '').trim();
  const hasPaidMed = PAID_MEDIUM_RE.test(utmMed);

  // 비유료 명시 태그는 광고로 오분류하지 않음
  if (NON_PAID_SOURCE_RE.test(utmSrc) && !hasPaidMed) return 'non-ad-' + utmSrc;

  // 1) 네이버 검색광고 / 파워링크 / 쇼핑검색
  const hasNaverAd = NAVER_AD_PARAMS.some(k => {
    const v = sp.get(k);
    return v !== null && v !== '';
  });
  if (hasNaverAd) return 'naver';
  if (utmSrc === 'naver' && (hasPaidMed || utmCamp)) return 'naver';

  // 2) 구글 광고
  if (sp.get('gclid') || sp.get('gbraid') || sp.get('wbraid') || sp.get('dclid')) return 'google';

  // 3) 틱톡 / 빙 / 카카오 광고
  if (sp.get('ttclid')) return 'tiktok';
  if (sp.get('msclkid')) return 'bing';
  if (sp.get('k_campaign') || (utmSrc === 'kakao' && (hasPaidMed || utmCamp))) return 'kakao';

  // 4) 메타/인스타그램 — fbclid 단독 공유는 비유료로 분류
  if (sp.get('fbclid')) {
    if (hasPaidMed || (/(meta|facebook|fb|instagram|ig)/i.test(utmSrc) && (hasPaidMed || utmCamp))) {
      return 'meta';
    }
    return 'social-fb';
  }

  // 5) 자연검색
  if (host.includes('search.naver') || host === 'naver.com' || host.endsWith('.naver.com')) return 'organic-naver';
  if (host.includes('google')) return 'organic-google';
  if (host.includes('daum') || host.includes('kakao')) return 'organic-daum';
  return '';
}

export function isAdSource(src) {
  return src === 'naver' || src === 'google' || src === 'kakao' || src === 'meta' || src === 'tiktok' || src === 'bing';
}

export function srcLabel(src) {
  if (isAdSource(src)) return '광고';
  if (String(src || '').startsWith('organic')) return '자연검색';
  if (String(src || '').startsWith('social') || String(src || '').startsWith('non-ad')) return '비광고/외부';
  if (!src) return '직접방문';
  return '직접방문';
}

export function clientIP(request) {
  const h = request.headers;
  return h.get('cf-connecting-ip') || (h.get('x-forwarded-for') || '').split(',')[0].trim() || '0.0.0.0';
}

export async function uaHash(ua) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ua || ''));
  return [...new Uint8Array(buf)].slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function blockState(env, ip) {
  const r = await env.DB.prepare('SELECT * FROM blocked_ips WHERE ip = ?').bind(ip).first();
  if (!r) return { mode: 'none' };
  if (r.mode === 'allow') return { mode: 'allow', row: r };
  if (r.blocked_until) {
    const t = new Date(r.blocked_until.replace(' ', 'T') + '+09:00').getTime();
    if (t && t < Date.now()) return { mode: 'expired', row: r };
  }
  return { mode: 'block', row: r };
}

export async function maybePurge(env) {
  if (Math.random() > 0.03) return;
  try {
    await env.DB.prepare(`DELETE FROM click_logs WHERE created_at < datetime('now','+9 hours','-${RETENTION_DAYS} days')`).run();
    await env.DB.prepare(`DELETE FROM visits WHERE started_at < datetime('now','+9 hours','-${RETENTION_DAYS} days')`).run();
    await env.DB.prepare(`DELETE FROM blocked_ips WHERE manual = 0 AND blocked_until IS NOT NULL AND blocked_until < datetime('now','+9 hours')`).run();
  } catch (e) {}
}

export const VERDICT_LABEL = { normal: '정상', watch: '주의', warn: '의심', block: '차단' };

export function judgeSession(c, stageCfg) {
  const st = stageCfg || DEFAULT_STAGE;
  const why = [];
  let s = 0;

  // ── 위험도: 반복성 (광고 세션만 센다)
  if (c.isAd) {
    if (c.ipAd >= 10) { s += 100; why.push(`같은 IP 광고 ${c.ipAd}회`); }
    else if (c.ipAd >= 6) { s += 75; why.push(`같은 IP 광고 ${c.ipAd}회`); }
    else if (c.ipAd >= 4) { s += 55; why.push(`같은 IP 광고 ${c.ipAd}회`); }
    else if (c.ipAd >= 3) { s += 35; why.push(`같은 IP 광고 ${c.ipAd}회`); }

    if (c.fpAd >= 8) { s += 110; why.push(`같은 기기 광고 ${c.fpAd}회`); }
    else if (c.fpAd >= 5) { s += 80; why.push(`같은 기기 광고 ${c.fpAd}회`); }
    else if (c.fpAd >= 4) { s += 55; why.push(`같은 기기 광고 ${c.fpAd}회`); }
    else if (c.fpAd >= 3) { s += 35; why.push(`같은 기기 광고 ${c.fpAd}회`); }

    // 국내 모바일/유무선 혼용망(SKT/LGU+/KT)은 IP가 수시로 바뀌므로 단독 '기기당 IP' 가점 제외
    if (!c.mobileOrMixed) {
      if (c.fpIps >= 3) { s += 80; why.push(`기기당 IP ${c.fpIps}개`); }
      else if (c.fpIps >= 2) { s += 45; why.push(`기기당 IP ${c.fpIps}개`); }
    }
  }

  // ── IP 대역(ASN) 반복 — 통신사·프라이버시 프록시 제외
  if (c.isAd && c.asnAd >= 3 && !c.carrier && !c.privacyProxy) {
    if (c.asnAd >= 8) { s += 65; why.push(`같은 대역 광고 ${c.asnAd}회`); }
    else if (c.asnAd >= 5) { s += 45; why.push(`같은 대역 광고 ${c.asnAd}회`); }
    else { s += 25; why.push(`같은 대역 광고 ${c.asnAd}회`); }
  }

  // ── 환경
  if (c.bot) { s += 60; why.push('자동화 프로그램'); }
  if (c.hosting && !c.privacyProxy) { s += 50; why.push('호스팅/VPN 대역'); }
  else if (c.carrier) { s -= 25; why.push('국내 통신사(감점)'); }

  if (c.replay) { why.push('클릭ID 재사용 감지'); }

  s = Math.max(0, Math.round(s));

  let verdict = 'normal';
  if (s >= st.block) verdict = 'block';
  else if (s >= st.warn) verdict = 'warn';
  else if (s >= st.watch) verdict = 'watch';

  if (c.converted) { verdict = 'normal'; s = Math.min(s, 40); }

  return { score: s, verdict, reasons: why };
}

/* 스키마 보장 — 기존 테이블/데이터 유지, 신규 식별 컬럼만 안전 추가 */
let _schemaReady = false;

async function ensureCol(env, table, col, type) {
  try {
    const info = await env.DB.prepare(`PRAGMA table_info(${table})`).all();
    const has = (info.results || []).some((r) => String(r.name).toLowerCase() === col.toLowerCase());
    if (!has) await env.DB.prepare(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`).run();
  } catch (e) {}
}

export async function repairSchema(env) {
  if (!env || !env.DB) return false;
  await ensureCol(env, 'click_logs', 'sid', 'TEXT');
  await ensureCol(env, 'click_logs', 'act_ms', 'INTEGER');
  await ensureCol(env, 'click_logs', 'qs', 'TEXT');
  await ensureCol(env, 'click_logs', 'ip_prefix', 'TEXT');
  await ensureCol(env, 'click_logs', 'click_key', 'TEXT');
  await ensureCol(env, 'click_logs', 'soft_sig', 'TEXT');
  await ensureCol(env, 'visits', 'asn', 'TEXT');
  await ensureCol(env, 'visits', 'kw', 'TEXT');
  await ensureCol(env, 'visits', 'ip_prefix', 'TEXT');
  await ensureCol(env, 'visits', 'click_key', 'TEXT');
  await ensureCol(env, 'visits', 'soft_sig', 'TEXT');
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_click_ckey ON click_logs (click_key, created_at DESC)').run().catch(() => null);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_ippref ON visits (ip_prefix, started_at DESC)').run().catch(() => null);
  _schemaReady = true;
  return true;
}

export async function ensureSchema(env) {
  if (_schemaReady || !env || !env.DB) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS visits (
      sid TEXT PRIMARY KEY, fp TEXT, ip TEXT, ip_prefix TEXT, src TEXT, is_ad INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL, last_at TEXT, total_ms INTEGER NOT NULL DEFAULT 0,
      pages INTEGER NOT NULL DEFAULT 1, moved INTEGER NOT NULL DEFAULT 0,
      depth INTEGER NOT NULL DEFAULT 1, asn TEXT, region TEXT, org TEXT, country TEXT, ua TEXT, kw TEXT,
      click_key TEXT, soft_sig TEXT,
      score INTEGER NOT NULL DEFAULT 0, verdict TEXT NOT NULL DEFAULT 'normal', reasons TEXT)`).run().catch(() => null);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_time ON visits (started_at DESC)').run().catch(() => null);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_ip ON visits (ip, started_at DESC)').run().catch(() => null);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_fp ON visits (fp, started_at DESC)').run().catch(() => null);
  await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_visits_ad ON visits (is_ad, started_at DESC)').run().catch(() => null);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, val TEXT, updated_at TEXT)').run().catch(() => null);
  await repairSchema(env);
}

export async function getSet(env, key, dflt) {
  try {
    const r = await env.DB.prepare('SELECT val FROM app_settings WHERE key = ?').bind(key).first();
    return r && r.val != null ? r.val : dflt;
  } catch (e) { return dflt; }
}
export async function setSet(env, key, val) {
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, val TEXT, updated_at TEXT)').run();
    await env.DB.prepare('INSERT INTO app_settings (key,val,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET val=excluded.val, updated_at=excluded.updated_at')
      .bind(key, String(val), new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 19).replace('T', ' ')).run();
  } catch (e) {}
}

export function evalRules(ad7, ad30, ruleCfg) {
  const rl = ruleCfg || DEFAULT_RULE;
  const a7 = Number(ad7) || 0;
  const a30 = Number(ad30) || 0;
  const why = [];
  let state = 'normal';
  if (a7 >= rl.d7.block) { state = 'block'; why.push('7일 광고 ' + a7 + '회'); }
  else if (a30 >= rl.d30.block) { state = 'block'; why.push('30일 광고 ' + a30 + '회'); }
  else if (a7 >= rl.d7.warn) { state = 'warn'; why.push('7일 광고 ' + a7 + '회'); }
  else if (a30 >= rl.d30.warn) { state = 'warn'; why.push('30일 광고 ' + a30 + '회'); }
  else if (a7 >= 1 || a30 >= 1) { state = 'observe'; }
  return { state, ad7: a7, ad30: a30, why, permanent: state === 'block' };
}

export const RANK = { normal: 0, observe: 1, watch: 1, warn: 2, block: 3 };

export function strongerVerdict(scoreVerdict, ruleState) {
  const a = RANK[scoreVerdict] || 0;
  const b = RANK[ruleState] || 0;
  if (b > a) return ruleState === 'observe' ? 'watch' : ruleState;
  return scoreVerdict;
}
