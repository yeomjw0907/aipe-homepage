// AIPE 홈페이지 문의 폼 → Resend 메일 발송 Worker
// 비밀값: RESEND_API_KEY (wrangler secret put RESEND_API_KEY)
// 설정값: MAIL_TO, MAIL_FROM, ALLOWED_ORIGINS (wrangler.toml [vars])

const WHO_OPTIONS = ['원장님 · 기관 담당자', '학부모', '체육 업체', '지자체 · 공공기관'];
const LIMITS = { name: 40, phone: 30, org: 80, msg: 2000 };

function cors(origin, allowed) {
  const ok = allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0],
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function json(body, status, headers) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
  });
}

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);

export default {
  async fetch(request, env) {
    const allowed = String(env.ALLOWED_ORIGINS || 'https://aipe.kr').split(',').map((s) => s.trim());
    const origin = request.headers.get('Origin') || '';
    const h = cors(origin, allowed);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    if (request.method !== 'POST') return json({ ok: false, error: 'method' }, 405, h);
    if (!allowed.includes(origin)) return json({ ok: false, error: 'origin' }, 403, h);

    let d;
    try {
      d = await request.json();
    } catch {
      return json({ ok: false, error: 'bad_json' }, 400, h);
    }
    if (!d || typeof d !== 'object' || Array.isArray(d)) return json({ ok: false, error: 'bad_json' }, 400, h);

    // 스팸 의심: 숨김 칸(website)이 채워졌거나 페이지를 연 지 3초 안에 보낸 경우.
    // 실제 신청이 버려지지 않도록 메일은 보내되 제목에 [스팸 의심]을 붙인다.
    const suspect = Boolean(d.website) || (typeof d.elapsed === 'number' && d.elapsed < 3000);

    if (!WHO_OPTIONS.includes(d.who)) return json({ ok: false, error: 'who' }, 400, h);
    const who = d.who;
    const name = clean(d.name, LIMITS.name);
    const phone = clean(d.phone, LIMITS.phone);
    const org = clean(d.org, LIMITS.org);
    const msg = clean(d.msg, LIMITS.msg);

    if (!name || !phone) return json({ ok: false, error: 'required' }, 400, h);
    const digits = phone.replace(/\D/g, '').length;
    if (!/^[0-9+\-\s()]+$/.test(phone) || digits < 9 || digits > 15) return json({ ok: false, error: 'phone' }, 400, h);
    if (d.consent !== true) return json({ ok: false, error: 'consent' }, 400, h);

    const now = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
    const rows = [
      ['문의 구분', who],
      ['성함', name],
      ['연락처', phone],
      ['기관 · 업체 이름', org || '-'],
      ['지역 · 문의 내용', msg || '-'],
      ['접수 시각', now],
    ];
    const html = `<div style="font-family:'Malgun Gothic',sans-serif;color:#14213D;max-width:560px">
<h2 style="margin:0 0 4px">AIPE 홈페이지 새 상담 신청</h2>
<p style="margin:0 0 16px;color:#5A6478">aipe.kr 문의 폼으로 접수된 내용입니다.</p>
<table style="border-collapse:collapse;width:100%">${rows
      .map(
        ([k, v]) =>
          `<tr><th style="text-align:left;background:#F4F7FD;border:1px solid #E3E7EF;padding:10px;width:34%">${esc(k)}</th><td style="border:1px solid #E3E7EF;padding:10px;white-space:pre-wrap">${esc(v)}</td></tr>`
      )
      .join('')}</table></div>`;
    const text = rows.map(([k, v]) => `${k}: ${v}`).join('\n');

    let res;
    try {
      res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: env.MAIL_FROM,
        to: String(env.MAIL_TO).split(',').map((s) => s.trim()),
        subject: `${suspect ? '[스팸 의심] ' : ''}[AIPE 상담 신청] ${who} · ${name}`,
        html,
        text,
      }),
      });
    } catch (e) {
      console.log('resend fetch failed', String(e));
      return json({ ok: false, error: 'send' }, 502, h);
    }

    if (!res.ok) {
      console.log('resend error', res.status, await res.text());
      return json({ ok: false, error: 'send' }, 502, h);
    }
    return json({ ok: true }, 200, h);
  },
};
