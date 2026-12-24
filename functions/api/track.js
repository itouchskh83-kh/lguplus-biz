
import { json } from './_lib.js';
import { notifyBlock } from './_notify.js';
import {
  clientIP, normalizeIpKey, uaHash, detectSource, isAdSource, extractClickKey,
  classifyNetwork, isBadBot, isV2Fp, resolveVisitorId,
  blockState, maybePurge, loadRules, srcLabel, judgeSession,
  evalRules, strongerVerdict, ensureSchema, repairSchema, setSet
} from './_smartlog.js';

const MAX_ACT = 30 * 60 * 1000; // 페이지당 활성 체류 상한 30분

function kst(offsetMs) {
  return new Date(Date.now() + 9 * 3600000 + (offsetMs || 0)).toISOString().slice(0, 19).replace('T', ' ');
}

function jsonWithCookie(obj, setCookie, status = 200) {
  const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
  if (setCookie) headers['set-cookie'] = setCookie;
  return new Response(JSON.stringify(obj), { status, headers });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const waitUntil = context.waitUntil ? context.waitUntil.bind(context) : (p) => { p && p.catch && p.catch(() => {}); };
  if (!env.DB) return json({ ok: true, action: 'allow', score: 0 });

  let b = {};
  try { b = await request.json(); } catch {}
  await ensureSchema(env);
  const cfg = await loadRules(env);

  const ip = clientIP(request);
  const ipPrefix = normalizeIpKey(ip);
  const cf = request.cf || {};
  const ua = request.headers.get('user-agent') || '';
  const ref = String(b.r || '').slice(0, 500);
  const kw = String(b.q || '').slice(0, 80);
  const qs = String(b.qs || '').slice(0, 1024);
  const path = String(b.p || '/').slice(0, 200);
  const softSig = String(b.ss || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const vid = await resolveVisitorId(env, request, b.f);
  const fp = vid.fp;
  let sid = String(b.s || '').slice(0, 48);
  if (!sid) {
    const bucket = Math.floor((Date.now() + 9 * 3600000) / (30 * 60 * 1000));
    sid = ('srv' + bucket.toString(36) + ':' + (fp || ip || 'x')).slice(0, 48);
  }
  const isKnown = vid.fromCookie || b.n === 1 ? 1 : 0;
  const isReload = b.rl === 1;
  const actMs = Math.max(0, Math.min(MAX_ACT, Number(b.a) || 0));

  const asn = String(cf.asn || '');
  const region = [cf.region, cf.city].filter(Boolean).join(' ') || String(cf.colo || '');
  const org = String(cf.asOrganization || '');
  const country = String(cf.country || '');
  const net = classifyNetwork(asn, org, ip);

  /* ── 1) 페이지 이탈/하트비트: 활성 체류 갱신 (증가분만 세션에 더한다) */
  if (b.op === 'upd' && b.id) {
    try {
      const prev = await env.DB.prepare('SELECT act_ms, sid FROM click_logs WHERE id = ? AND ip = ?')
        .bind(b.id, ip).first();
      if (prev) {
        const oldMs = Number(prev.act_ms) || 0;
        const delta = Math.max(0, actMs - oldMs);
        await env.DB.prepare(
          'UPDATE click_logs SET act_ms = ?, dwell = ?, depth = MAX(COALESCE(depth,1), ?), moved = MAX(COALESCE(moved,0), ?) WHERE id = ?'
        ).bind(actMs, Math.round(actMs / 1000), typeof b.v === 'number' ? b.v : 1, b.m === 1 ? 1 : 0, b.id).run();
        if (delta > 0) {
          const vsid = prev.sid || sid;
          if (vsid) {
            await env.DB.prepare(
              'UPDATE visits SET total_ms = total_ms + ?, last_at = ?, moved = MAX(COALESCE(moved,0), ?) WHERE sid = ?'
            ).bind(delta, kst(0), b.m === 1 ? 1 : 0, vsid).run();
          }
        }
      }
    } catch (e) {}
    return jsonWithCookie({ ok: true, action: 'allow', stage: 0, updated: true }, vid.setCookie);
  }

  const depth = typeof b.v === 'number' ? b.v : 1;
  const moved = b.m === 1 ? 1 : 0;

  /* ── 2) 진입/내부이동 및 광고·클릭ID 판별 */
  const selfHost = new URL(request.url).host;
  let refHost = '';
  try { refHost = ref ? new URL(ref).host : ''; } catch {}
  const isEntry = !ref || refHost !== selfHost;

  let src = detectSource(ref, kw, qs);
  let testMode = b.t === 1;
  try { if (new URL(request.url).searchParams.get('sl_test') === '1') testMode = true; } catch {}
  if (testMode) src = 'naver';
  const isAd = isAdSource(src);
  const clickKey = isAd ? extractClickKey(qs, true) : '';
  const uh = await uaHash(ua);

  /* 테스트 모드 — 집계·차단 제외 (qs TDZ 버그 수정 완료) */
  if (testMode) {
    const r = await env.DB.prepare(
      `INSERT INTO click_logs (ip, ip_prefix, fp, soft_sig, click_key, ua, ua_hash, ref, keyword, path, qs, is_naver, score, action, reason, asn, org, country, region, dwell, depth, moved, is_known, sid, act_ms)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'0',0,'test','테스트',?,?,?,?,0,?,?,?,?,0)`
    ).bind(ip, ipPrefix, fp, softSig, clickKey, ua.slice(0,300), uh, ref, kw, path, qs, asn, org, country, region, depth, moved, isKnown, sid).run();
    return jsonWithCookie({ ok: true, action: 'allow', stage: 0, score: 0, src: 'naver', testMode: true,
      id: r.meta ? r.meta.last_row_id : null }, vid.setCookie);
  }

  /* ── 3) 수동 차단/허용 */
  const st = await blockState(env, ip);
  const whitelisted = st.mode === 'allow';
  if (st.mode === 'block') {
    return jsonWithCookie({ ok: true, action: 'block', stage: 3, score: st.row.score || 100,
      reason: st.row.reason || '차단된 접속', blockedUntil: st.row.blocked_until,
      hits: st.row.hit_count || 0, region, org, messages: cfg.messages }, vid.setCookie);
  }

  /* ── 3-1) 클릭ID 중복 / 재사용(replay) 판별 (서버 파싱 기준) */
  let isDupClick = false;
  let isReplay = false;
  if (isAd && clickKey) {
    try {
      const ck = await env.DB.prepare(
        `SELECT fp, ip_prefix FROM click_logs WHERE click_key = ? AND action <> 'test'
           AND created_at >= datetime('now','+9 hours','-24 hours') ORDER BY id DESC LIMIT 1`
      ).bind(clickKey).first();
      if (ck) {
        if (ck.fp === fp || ck.ip_prefix === ipPrefix) isDupClick = true;
        else isReplay = true;
      }
    } catch (e) {}
  }
  const countedAd = isAd && !isReload && !isDupClick;

  /* ── 4) 로그 1행 (페이지뷰) */
  let logReason = isEntry ? srcLabel(src) : '내부 이동';
  if (isAd && isReload) logReason = '광고(새로고침 중복제외)';
  else if (isAd && isDupClick) logReason = '광고(클릭ID 중복제외)';
  else if (isReplay) logReason = logReason + '·클릭ID재사용';

  const ins = await env.DB.prepare(
    `INSERT INTO click_logs (ip, ip_prefix, fp, soft_sig, click_key, ua, ua_hash, ref, keyword, path, qs, is_naver, score, action, reason, asn, org, country, region, dwell, depth, moved, is_known, sid, act_ms)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0,?,?,?,?,?,?,0,?,?,?,?,0)`
  ).bind(ip, ipPrefix, fp, softSig, clickKey, ua.slice(0, 300), uh, ref, kw, path, qs, countedAd ? 1 : 0,
         'allow', logReason, asn, org, country, region, depth, moved, isKnown, sid).run();
  const logId = ins && ins.meta ? ins.meta.last_row_id : null;

  /* ── 5) 내부 이동 또는 새로고침/중복 클릭ID: 새 방문으로 중복 집계하지 않는다 */
  if (!isEntry || (isAd && (isReload || isDupClick))) {
    if (sid) {
      await env.DB.prepare(
        'UPDATE visits SET pages = pages + 1, last_at = ?, moved = MAX(COALESCE(moved,0), ?), depth = MAX(COALESCE(depth,1), ?) WHERE sid = ?'
      ).bind(kst(0), moved, depth, sid).run().catch(() => null);
    }
    return jsonWithCookie({ ok: true, action: 'allow', stage: 0, score: 0, internal: !isEntry, dup: isReload || isDupClick, src, id: logId }, vid.setCookie);
  }

  /* ── 6) 새 방문(세션) 집계 — IPv6는 /64 prefix, fp는 v2 난수 ID만 교차 매칭 */
  let ipAd = countedAd ? 1 : 0, fpAd = countedAd ? 1 : 0, fpIps = 1, asnAd = countedAd ? 1 : 0;
  let existingSidAd = 0;
  if (countedAd) {
    try {
      const ex = await env.DB.prepare('SELECT is_ad FROM visits WHERE sid = ?').bind(sid).first();
      if (ex && ex.is_ad) existingSidAd = 1;
    } catch (e) {}
    const bump = existingSidAd ? 0 : 1;

    if (asn && !net.carrier && !net.privacyProxy) {
      const e = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM visits WHERE asn = ? AND is_ad = 1 AND started_at >= datetime('now','+9 hours','-30 minutes')`
      ).bind(asn).first();
      asnAd = ((e || {}).n || 0) + bump;
    }
    if (isV2Fp(fp)) {
      const a = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM visits WHERE fp = ? AND is_ad = 1 AND started_at >= datetime('now','+9 hours','-30 minutes')`
      ).bind(fp).first();
      fpAd = ((a || {}).n || 0) + bump;
      const c = await env.DB.prepare(
        `SELECT COUNT(DISTINCT COALESCE(NULLIF(ip_prefix,''), ip)) AS n FROM visits WHERE fp = ? AND is_ad = 1 AND started_at >= datetime('now','+9 hours','-24 hours')`
      ).bind(fp).first();
      fpIps = ((c || {}).n || 0) + bump;
    }
    const d = await env.DB.prepare(
      `SELECT COUNT(*) AS n FROM visits WHERE COALESCE(NULLIF(ip_prefix,''), ip) = ? AND is_ad = 1 AND started_at >= datetime('now','+9 hours','-30 minutes')`
    ).bind(ipPrefix).first();
    ipAd = ((d || {}).n || 0) + bump;
  }

  /* ── 6-1) 접속 횟수 규칙 집계 (7일 / 30일, Off-by-1 정합성 반영) ── */
  let ip7 = 0, ip30 = 0, fp7 = 0, fp30 = 0;
  if (countedAd) {
    const bump = existingSidAd ? 0 : 1;
    try {
      const r1 = await env.DB.prepare(
        `SELECT SUM(CASE WHEN started_at >= datetime('now','+9 hours','-7 days') THEN 1 ELSE 0 END) AS d7,
                COUNT(*) AS d30
           FROM visits WHERE COALESCE(NULLIF(ip_prefix,''), ip) = ? AND is_ad = 1 AND started_at >= datetime('now','+9 hours','-30 days')`
      ).bind(ipPrefix).first();
      ip7 = (Number((r1 || {}).d7) || 0) + bump;
      ip30 = (Number((r1 || {}).d30) || 0) + bump;
      if (isV2Fp(fp)) {
        const r2 = await env.DB.prepare(
          `SELECT SUM(CASE WHEN started_at >= datetime('now','+9 hours','-7 days') THEN 1 ELSE 0 END) AS d7,
                  COUNT(*) AS d30
             FROM visits WHERE fp = ? AND is_ad = 1 AND started_at >= datetime('now','+9 hours','-30 days')`
        ).bind(fp).first();
        fp7 = (Number((r2 || {}).d7) || 0) + bump;
        fp30 = (Number((r2 || {}).d30) || 0) + bump;
      }
    } catch (e) {}
  }
  const rr = evalRules(Math.max(ip7, fp7), Math.max(ip30, fp30), cfg.rule);

  const ev = judgeSession({
    isAd: countedAd, ipAd, fpAd, fpIps, asnAd,
    totalSec: Math.round(actMs / 1000), pages: 1, moved: moved === 1,
    bot: isBadBot(ua, cf), hosting: net.hosting, carrier: net.carrier,
    mobileOrMixed: net.mobileOrMixed, privacyProxy: net.privacyProxy,
    replay: isReplay, converted: false
  }, cfg.stage);

  /* ── 6-2) 최종 판정: 점수 판정과 접속횟수 규칙 중 강한 쪽 */
  const finalVerdict = strongerVerdict(ev.verdict, rr.state);
  const finalReasons = [ev.reasons.join(' / '), rr.why.join(' / ')].filter(Boolean).join(' / ');

  let dbErr = null;
  const _vi = () => env.DB.prepare(
      `INSERT INTO visits (sid, fp, ip, ip_prefix, src, is_ad, started_at, last_at, total_ms, pages, moved, depth, asn, region, org, country, ua, kw, click_key, soft_sig, score, verdict, reasons)
       VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?)
       ON CONFLICT(sid) DO UPDATE SET
         last_at = excluded.last_at,
         pages = pages + 1,
         moved = MAX(COALESCE(visits.moved,0), excluded.moved),
         score = MAX(COALESCE(visits.score,0), excluded.score),
         verdict = CASE
           WHEN (CASE excluded.verdict WHEN 'block' THEN 3 WHEN 'warn' THEN 2 WHEN 'watch' THEN 1 ELSE 0 END)
              > (CASE visits.verdict WHEN 'block' THEN 3 WHEN 'warn' THEN 2 WHEN 'watch' THEN 1 ELSE 0 END)
           THEN excluded.verdict ELSE visits.verdict END,
         reasons = CASE
           WHEN (CASE excluded.verdict WHEN 'block' THEN 3 WHEN 'warn' THEN 2 WHEN 'watch' THEN 1 ELSE 0 END)
              >= (CASE visits.verdict WHEN 'block' THEN 3 WHEN 'warn' THEN 2 WHEN 'watch' THEN 1 ELSE 0 END)
              AND excluded.reasons <> ''
           THEN excluded.reasons ELSE visits.reasons END,
         kw = CASE WHEN visits.kw IS NULL OR visits.kw = '' THEN excluded.kw ELSE visits.kw END`
    ).bind(sid, fp, ip, ipPrefix, src, countedAd ? 1 : 0, kst(0), kst(0), actMs, moved, depth, asn,
           region, org, country, ua.slice(0, 200), kw, clickKey, softSig, ev.score, finalVerdict, finalReasons);
  try {
    await _vi().run();
  } catch (e) {
    dbErr = String((e && e.message) || e).slice(0, 200);
    try {
      await repairSchema(env);
      await _vi().run();
      dbErr = null;
    } catch (e2) {
      dbErr = String((e2 && e2.message) || e2).slice(0, 200);
      await setSet(env, 'last_db_err', dbErr + ' @ ' + kst(0));
    }
  }

  /* ── 7) 차단 등록 (광고 유입 + 차단 판정만) */
  let action = whitelisted ? 'allow' : (finalVerdict === 'block' ? 'block' : finalVerdict === 'warn' ? 'warn' : 'allow');
  let stage = finalVerdict === 'block' ? 3 : finalVerdict === 'warn' ? 2 : finalVerdict === 'watch' ? 1 : 0;
  let blockedUntil = null;

  if (action === 'block' && countedAd) {
    blockedUntil = null; /* 기존 운영방식 유지: 모든 차단은 영구 */
    const prev = await env.DB.prepare('SELECT mode, blocked_until FROM blocked_ips WHERE ip = ?').bind(ip).first();
    const isNew = !prev || prev.mode === 'allow' || (prev.blocked_until && prev.blocked_until < kst(0));
    await env.DB.prepare(
      `INSERT INTO blocked_ips (ip, mode, reason, score, hit_count, blocked_until, manual, fp)
       VALUES (?, 'block', ?, ?, ?, ?, 0, ?)
       ON CONFLICT(ip) DO UPDATE SET reason=excluded.reason, score=excluded.score,
         hit_count=COALESCE(blocked_ips.hit_count,0)+1, blocked_until=excluded.blocked_until
       WHERE blocked_ips.manual = 0`
    ).bind(ip, finalReasons || '반복 접속', ev.score, ipAd, blockedUntil, fp).run();

    if (isNew) {
      waitUntil(notifyBlock(env, {
        ip, score: ev.score, hits: ipAd, reason: finalReasons || '반복 접속',
        region, org, country, blockedUntil, path, keyword: kw
      }));
    }
  }

  await maybePurge(env);
  const resp = {
    ok: true, action, stage, score: ev.score, hits: ipAd, verdict: finalVerdict,
    reason: finalReasons, blockedUntil, rule: rr.state, ad7: Math.max(ip7, fp7), ad30: Math.max(ip30, fp30),
    region, org, src, id: logId, sid, kw, dbErr
  };
  if (action === 'warn' || action === 'block') resp.messages = cfg.messages;
  return jsonWithCookie(resp, vid.setCookie);
}
