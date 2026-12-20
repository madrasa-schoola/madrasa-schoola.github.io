/* ============================================================
   مدرسة سكولا — تطبيق الحضور والنقاط
   ============================================================ */
const CFG = window.SKOLA_CONFIG || { apiBase: '/rest/v1', anonKey: '' };
const ENTRY = window.SKOLA_ENTRY || 'admin';
const ENTRY_PAGE = ENTRY === 'serve' ? 'serve.html' : 'admin.html';
const S = {
  token: localStorage.getItem('skola_token') || null,
  me: null, settings: {}, tracks: [], route: '', cache: {},
};

/* ---------- tiny helpers ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const todayISO = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const fmtDate = (iso) => {
  if (!iso) return '';
  const d = new Date(iso.length > 10 ? iso : iso + 'T00:00:00');
  return d.toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long' });
};
const fmtShort = (iso) => { if (!iso) return ''; const d = new Date(iso.length > 10 ? iso : iso + 'T00:00:00');
  return d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' }); };
const fmtFullDate = (iso) => { if (!iso) return ''; const d = new Date(iso.length > 10 ? iso : iso + 'T00:00:00');
  return d.toLocaleDateString('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }); };
const initials = (n) => (n || '؟').trim().charAt(0);
const PERMS = [
  ['students.view', 'عرض الطلاب'], ['students.edit', 'إضافة وتعديل الطلاب'],
  ['attendance.take', 'تسجيل الحضور'], ['points.give', 'إضافة النقاط'],
  ['import', 'استيراد من الإكسل'], ['reports.view', 'التقارير'],
  ['tracks.manage', 'إدارة الفصول'], ['staff.manage', 'إدارة الخدام'],
];
const TYPES = [
  { key: 'mass', label: 'القداس' },
  { key: 'assembly', label: 'حضور الطابور' },
  { key: 'class', label: 'حضور الحصة' },
];
const typeLabel = (k) => (TYPES.find(t => t.key === k) || {}).label || k;
const trackLabel = (t) => (t ? t.name : '');
const has = (perm) => S.me && (S.me.role === 'admin' || !!(S.me.perms && S.me.perms[perm]));

/* ---------- QR (بيتولّد في المتصفح، من غير أي خدمة برّه) ---------- */
const studentQrText = (s) => 'SKOLA:' + (s && s.id);
const studentHumanCode = (s) => {
  const code = String((s && s.code) || '').trim();
  return code || ('#' + (s && s.id));
};
function qrSvgTag(text, cellSize, margin) {
  if (typeof qrcode !== 'function') return '';
  try {
    const qr = qrcode(0, 'M');
    qr.addData(String(text == null ? '' : text));
    qr.make();
    return qr.createSvgTag({ cellSize: cellSize || 4, margin: margin == null ? 2 : margin, scalable: true });
  } catch (e) { return ''; }
}

function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (isErr ? ' err' : '');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { t.className = 'toast' + (isErr ? ' err' : ''); }, 2600);
}

async function api(name, body = {}) {
  const payload = S.token ? Object.assign({ p_token: S.token }, body) : Object.assign({}, body);
  const res = await fetch(`${CFG.apiBase}/rpc/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'apikey': CFG.anonKey,
      'authorization': 'Bearer ' + CFG.anonKey,
      ...(CFG.schema ? { 'content-profile': CFG.schema, 'accept-profile': CFG.schema } : {}),
    },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
  if (!res.ok) {
    const msg = (data && (data.message || data.msg)) || 'حصل خطأ، جرّب تاني';
    if (res.status === 401 || /الجلسة/.test(msg)) { logout(true); }
    throw new Error(msg);
  }
  return data;
}

/* ---------- sheets ---------- */
function openSheet(html) {
  const root = $('#sheet-root');
  root.innerHTML = `<div class="sheet-back" data-back="1"><div class="sheet" role="dialog" aria-modal="true">${html}</div></div>`;
  root.querySelector('.sheet-back').addEventListener('click', (e) => {
    if (e.target.dataset.back) closeSheet();
  });
}
function closeSheet() { $('#sheet-root').innerHTML = ''; }

/* ---------- auth ---------- */
function setSession(token, me, settings) {
  S.token = token; S.me = me; S.settings = settings || S.settings;
  localStorage.setItem('skola_token', token);
  if (me) localStorage.setItem('skola_me', JSON.stringify(me));
}
function logout(silent) {
  if (S.token && !silent) api('api_logout', {}).catch(() => {});
  S.token = null; S.me = null;
  localStorage.removeItem('skola_token'); localStorage.removeItem('skola_me');
  location.hash = '#/login';
}

/* ---------- shell ---------- */
const NAV = [
  ['#/', 'الرئيسية', '⌂'],
  ['#/attendance', 'الحضور', '✓'],
  ['#/students', 'الطلاب', '☰'],
  ['#/points', 'النقاط', '★'],
  ['#/more', 'المزيد', '⋯'],
];

function shell(content) {
  const route = S.route;
  const activeTab = NAV.findIndex(([h]) => route === h || (h !== '#/' && route.startsWith(h)));
  return `
  <header class="topbar">
    <div class="brand-logo"><img src="img/logo-full.png" alt="schoola — عقيدتي × كتابي"></div>
    <div>
      <div class="brand-name">${esc(S.settings.name || 'مدرسة سكولا')}</div>
      <div class="brand-sub">${esc(S.me ? S.me.full_name : '')}${S.me && S.me.role === 'admin' && S.me.full_name !== 'المسؤول' ? ' · مسؤول' : ''}</div>
    </div>
    <div class="spacer"></div>
    <button class="icon-btn" data-act="logout" title="خروج">⏻</button>
  </header>
  <main class="page" id="page">${content}</main>
  ${activeTab >= 0 ? `<nav class="tabbar"><div class="inner">
    ${NAV.map(([h, label, ic], i) => `<button class="tab ${i === activeTab ? 'on' : ''}" data-nav="${h}">
      <span class="ic">${ic}</span><span>${label}</span></button>`).join('')}
  </div></nav>` : ''}`;
}

/* ---------- router ---------- */
const routes = {};
function render() {
  const hash = location.hash || '#/';
  S.route = hash;
  closeSheet();
  if (!S.token && hash !== '#/login') { location.hash = '#/login'; return; }
  const parts = hash.replace(/^#\//, '').split('/');
  const name = parts[0] || 'home';
  const view = routes[name] || routes.home;
  const app = $('#app');
  try {
    const out = view(parts.slice(1));
    if (out && out.then) {
      app.innerHTML = shell('<div class="card"><div class="skeleton"></div><div class="skeleton mt" style="width:70%"></div></div>');
      out.then(html => { app.innerHTML = shell(html); bind(); }).catch(err => {
        app.innerHTML = shell(`<div class="card"><div class="empty"><span class="big">!</span>${esc(err.message)}</div></div>`);
        bind();
      });
    } else {
      app.innerHTML = shell(out);
      bind();
    }
  } catch (err) {
    app.innerHTML = shell(`<div class="card"><div class="empty">${esc(err.message)}</div></div>`);
    bind();
  }
  window.scrollTo(0, 0);
}

function bind() {
  $$('[data-nav]').forEach(b => b.onclick = () => { location.hash = b.dataset.nav; });
  if (S.route.startsWith('#/attendance') && $('#roster-card')) loadRoster();
  const lo = $('[data-act="logout"]');
  if (lo) lo.onclick = () => logout();
}

window.addEventListener('hashchange', render);

/* ---------- login / setup ---------- */
routes.login = async () => {
  if (S.token) { location.hash = '#/'; return ''; }
  if (ENTRY === 'serve') return classDoor();
  const boot = await api('api_bootstrap');
  S.settings = boot.settings || {};
  const setup = boot.needs_setup;
  const isServe = ENTRY === 'serve';
  const doorChip = setup ? 'أول مرة' : (isServe ? 'باب الخدام' : 'باب المسؤول');
  const subtitle = setup ? 'إعداد أول مرة — حساب المسؤول'
    : (isServe ? 'باب الخدام — تسجيل الحضور والنقاط' : 'باب المسؤول — إدارة المدرسة');
  const cardTitle = setup ? 'أنشئ حساب المسؤول' : (isServe ? 'دخول الخادم' : 'دخول المسؤول');
  const btnLabel = setup ? 'إنشاء الحساب وبدء' : (isServe ? 'دخول كخادم' : 'دخول كمسؤول');
  const otherDoor = setup ? '' : (isServe
    ? `<p class="hint door-switch">لو انت المسؤول: <a href="admin.html">ادخل من باب المسؤول</a></p>`
    : `<p class="hint door-switch">لو انت خادم: <a href="serve.html">ادخل من باب الخدام</a></p>`);
  return `
  <div style="min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:20px 0">
    <div class="center" style="margin-bottom:22px">
      <div class="logo-plate" style="margin:0 auto 16px"><img src="img/logo-full.png" alt="schoola — عقيدتي × كتابي"></div>
      <div><span class="door-chip ${isServe ? 'door-chip-serve' : ''}">${esc(doorChip)}</span></div>
      <h1 class="display" style="font-size:32px;background:linear-gradient(180deg,#FFF6E2,#C9A45C);-webkit-background-clip:text;background-clip:text;color:transparent;margin-top:10px">${esc(S.settings.name || 'مدرسة سكولا')}</h1>
      <p class="muted small" style="margin-top:4px">${esc(subtitle)}</p>
    </div>
    <div class="card">
      <div class="card-title"><h3>${esc(cardTitle)}</h3><span class="eyebrow">${setup ? 'بداية' : 'أهلاً'}</span></div>
      <form id="login-form">
        <div class="field"><label>اسم المستخدم</label><input class="input" name="username" autocomplete="username" required value="${setup ? 'admin' : ''}"></div>
        ${setup ? `<div class="field"><label>اسمك</label><input class="input" name="full_name" placeholder="مثال: مينا فؤاد"></div>
        <div class="field"><label>اسم المدرسة</label><input class="input" name="school_name" value="${esc(S.settings.name || 'مدرسة سكولا')}"></div>` : ''}
        <div class="field"><label>كلمة السر</label><input class="input" name="password" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required></div>
        <div class="door-error" id="door-error" hidden></div>
        <button class="btn btn-gold btn-block mt" type="submit">${btnLabel}</button>
      </form>
      ${setup ? '<p class="hint">كلمة السر دي بتاعتك انت، وهي اللي بتمنح منها الخدام الصلاحيات بعد كده.</p>' : otherDoor}
    </div>
  </div>`;
};

function showDoorError(html) {
  const box = document.getElementById('door-error');
  if (!box) { toast(html.replace(/<[^>]+>/g, ''), true); return; }
  box.innerHTML = html;
  box.hidden = false;
  const pw = document.querySelector('#login-form input[name=password]');
  if (pw) pw.value = '';
}

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (!form || form.getAttribute('id') !== 'login-form') return;
  e.preventDefault();
  const f = new FormData(form);
  const btn = e.target.querySelector('button'); btn.disabled = true;
  try {
    let out;
    if (S.settings && (await api('api_bootstrap')).needs_setup) {
      out = await api('api_setup', {
        p_username: f.get('username'), p_password: f.get('password'),
        p_full_name: f.get('full_name'), p_school_name: f.get('school_name'),
      });
    } else {
      out = await api('api_login', { p_username: f.get('username'), p_password: f.get('password') });
    }
    if (ENTRY === 'serve' && out.staff.role === 'admin') {
      showDoorError('الحساب ده حساب مسؤول، مش خادم. <a href="admin.html">ادخل من باب المسؤول</a>');
      btn.disabled = false;
      return;
    }
    if (ENTRY === 'admin' && out.staff.role !== 'admin') {
      showDoorError('الحساب ده حساب خادم. <a href="serve.html">ادخل من باب الخدام</a>');
      btn.disabled = false;
      return;
    }
    setSession(out.token, out.staff, out.settings);
    toast('أهلاً ' + out.staff.full_name);
    location.hash = '#/';
    render();
  } catch (err) { toast(err.message, true); btn.disabled = false; }
});

document.addEventListener('click', (e) => {
  const lo = e.target.closest('[data-act="logout"]');
  if (lo) logout();
});

/* ============================================================
   home
   ============================================================ */
routes.home = async () => {
  if (S.me && S.me.role !== 'admin') return servantHome();
  const d = await api('api_dashboard');
  S.settings = d.settings || S.settings;
  const today = todayISO();
  const st = d.students || 0;
  return `
  <section class="hero">
    <div class="eyebrow">${esc(fmtDate(today))}</div>
    <h1>${esc(d.settings.name || 'مدرسة سكولا')}</h1>
    <p>أهلاً ${esc(d.staff.full_name)} — ${d.staff.role === 'admin' ? 'كل حاجة تحت إيدك' : 'ده اللي مخصص ليك'}</p>
    <div class="mt"><button class="btn btn-gold" data-go="#/attendance">تسجيل حضور النهاردة</button></div>
  </section>
  <div class="stats">
    <div class="stat"><div class="k">الطلاب</div><div class="v num">${st}</div><div class="s">طالب مسجّل</div></div>
    <div class="stat"><div class="k">الفصول</div><div class="v num">${d.tracks || 0}</div><div class="s">فصل</div></div>
    <div class="stat"><div class="k">اجتماعات آخر ٣٠ يوم</div><div class="v num">${d.meetings_30 || 0}</div><div class="s">اجتماع</div></div>
    <div class="stat"><div class="k">نقاط آخر ٣٠ يوم</div><div class="v num">${d.points_30 || 0}</div><div class="s">نقطة</div></div>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>آخر الاجتماعات</h3><span class="eyebrow">الحضور</span></div>
    ${(d.recent || []).length ? `<div class="rows">${d.recent.map(m => `
      <div class="row">
        <div class="avatar">${esc(initials(m.track_name))}</div>
        <div class="main"><div class="t">${esc(m.track_name)} — ${esc(typeLabel(m.kind))}</div>
          <div class="m">${esc(fmtShort(m.meeting_date))}</div></div>
        <span class="badge ${m.attended > 0 ? 'ok' : ''}">${m.attended}/${m.total}</span>
      </div>`).join('')}</div>`
      : '<div class="empty"><span class="big">✓</span>لسه مفيش حضور مسجّل</div>'}
  </div>
  <div class="card mt">
    <div class="card-title"><h3>أعلى الطلاب نقاطاً</h3><span class="eyebrow">الترتيب</span></div>
    ${(d.top || []).length ? `<div class="rows">${d.top.map((s, i) => `
      <div class="row">
        <div class="avatar">${i + 1}</div>
        <div class="main"><div class="t">${esc(s.name)}</div><div class="m">${esc(s.track_name || 'بدون فصل')}</div></div>
        <span class="badge">${s.points_total} نقطة</span>
      </div>`).join('')}</div>` : '<div class="empty">مفيش طلاب لسه</div>'}
  </div>
  <div class="mt2"></div>`;
};

async function servantHome() {
  const tracks = await myTracks();
  return `
  <section class="hero">
    <div class="eyebrow">${esc(fmtDate(todayISO()))}</div>
    <h1>${esc(S.settings.name || 'مدرسة سكولا')}</h1>
    <p>أهلاً ${esc(S.me.full_name)} — اختار الفصل بتاعك وادخل بكلمة سرّه</p>
  </section>
  <div class="card mt">
    <div class="card-title"><h3>فصولك</h3><span class="eyebrow">${tracks.length} فصل</span></div>
    <div class="small muted">كل فصل ليه كلمة سر من المسؤول. تدخلها مرة، والفصل يفضل مفتوح معاك.</div>
    <div class="rule"></div>
    ${tracks.length ? `<div class="rows">${tracks.map(t => `
      <div class="row" data-class-open="${t.id}">
        <div class="avatar">${esc(initials(t.name))}</div>
        <div class="main"><div class="t">${esc(t.name)}</div>
          <div class="m">${t.students} طالب · ${t.locked ? 'مقفول بكلمة سر' : 'مفتوح'}</div></div>
        <span class="badge ${t.locked ? 'bad' : 'ok'}">${t.locked ? '🔒 ادخل' : 'ادخل'}</span>
      </div>`).join('')}</div>`
      : '<div class="empty">مفيش فصول متاحة ليك — كلّم المسؤول</div>'}
  </div>
  <div class="mt2"></div>`;
}

/* ============================================================
   attendance
   ============================================================ */
const ATT = { trackId: null, date: todayISO(), kind: 'class', roster: [], meeting: null, dirty: false, rosterTrack: null };

/* ---------- the servant door: pick a فصل, its password, your name ---------- */
let DOOR_TYPED = false, DOOR_NAME = '';
document.addEventListener('click', (e) => {
  const pick = e.target.closest('[data-pick-class]');
  if (pick) {
    const form = document.querySelector('#class-door-form');
    if (form) {
      const hid = form.querySelector('input[name=track_id]');
      if (hid) hid.value = pick.dataset.pickClass;
      [...document.querySelectorAll('[data-pick-class]')].forEach(r => {
        r.style.outline = r === pick ? '1px solid rgba(201,164,92,.55)' : 'none';
        r.style.borderRadius = '14px';
      });
    }
    return;
  }
  const m = e.target.closest('[data-door-mode]');
  if (!m) return;
  e.preventDefault();
  const form = document.querySelector('#class-door-form');
  if (form) { const inp = form.querySelector('[name=class_name]'); if (inp) DOOR_NAME = inp.value; }
  DOOR_TYPED = m.dataset.doorMode === 'type';
  render();
});

async function classDoor() {
  const boot = await api('api_bootstrap');
  S.settings = boot.settings || {};
  let classes = null;
  try { classes = await api('api_class_list'); } catch (e) { classes = null; }
  let savedName = '';
  try { savedName = localStorage.getItem('skola_servant_name') || ''; } catch (e) {}
  return `
  <div style="min-height:100vh;display:flex;flex-direction:column;justify-content:center;padding:20px 0">
    <div class="center" style="margin-bottom:22px">
      <div><div class="logo-plate" style="margin:0 auto 16px"><img src="img/logo-full.png" alt="schoola — عقيدتي × كتابي"></div></div>
      <div><span class="door-chip door-chip-serve">باب الخدام</span></div>
      <h1 class="display" style="font-size:32px;background:linear-gradient(180deg,#FFF6E2,#C9A45C);-webkit-background-clip:text;background-clip:text;color:transparent;margin-top:10px">${esc(S.settings.name || 'مدرسة سكولا')}</h1>
      <p class="muted small" style="margin-top:4px">ادخل بكلمة سر فصلك</p>
    </div>
    <div class="card">
      <div class="card-title"><h3>دخول الفصل</h3><span class="eyebrow">أهلاً</span></div>
      ${classes === null ? `<div class="empty"><span class="big">!</span>مش قادر أجيب القايمة دلوقتي — اكتب اسم الفصل</div>
        <button class="btn btn-soft btn-block mt" onclick="location.reload()">جرّب تاني</button>`
      : ''}
      ${(classes === null || DOOR_TYPED) ? `<form id="class-door-form">
        <div class="field"><label>اسم الفصل</label><input class="input" name="class_name" value="${esc(DOOR_NAME)}" placeholder="زي ما المسؤول سمّاه" required autocapitalize="off" autocorrect="off" spellcheck="false">
          ${classes && classes.length ? '<div class="hint"><a href="#" data-door-mode="pick">أو اختار من القايمة</a></div>' : ''}</div>
        <div class="field"><label>رمز الفصل</label><input class="input" name="class_pw" type="password" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="الرمز اللي المسؤول حاططه للفصل"></div>
        <div class="field"><label>اسمك</label><input class="input" name="name" value="${esc(savedName)}" placeholder="اسمك، عشان يتسجل بيه الحضور" required></div>
        <div class="door-error" id="class-door-error" hidden></div>
        <button class="btn btn-gold btn-block mt" type="submit">دخول الفصل</button>
      </form>`
      : classes.length ? `<form id="class-door-form">
        <div class="field"><label>الفصل</label>
          <input type="hidden" name="track_id" value="${classes[0].id}">
          <div class="rows" id="door-class-list">
            ${classes.map((c, i) => `<div class="row" data-pick-class="${c.id}" style="${i === 0 ? 'outline:1px solid rgba(201,164,92,.55);border-radius:14px' : ''}">
              <div class="avatar">${esc(initials(c.name))}</div>
              <div class="main"><div class="t">${esc(c.name)}</div>
                <div class="m">${c.has_password ? 'مقفول برمز الفصل' : 'من غير رمز'}</div></div>
              <span class="badge ${c.has_password ? 'bad' : 'ok'}">${c.has_password ? '🔒' : 'مفتوح'}</span>
            </div>`).join('')}
          </div>
          <div class="hint"><a href="#" data-door-mode="type">أو اكتب اسم الفصل و رمزه</a></div></div>
        <div class="field"><label>رمز الفصل</label><input class="input" name="class_pw" type="password" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="الرمز اللي المسؤول حاططه للفصل"></div>
        <div class="field"><label>اسمك</label><input class="input" name="name" value="${esc(savedName)}" placeholder="اسمك، عشان يتسجل بيه الحضور" required></div>
        <div class="door-error" id="class-door-error" hidden></div>
        <button class="btn btn-gold btn-block mt" type="submit">دخول الفصل</button>
      </form>` : '<div class="empty">مفيش فصول لسه — كلّم المسؤول</div>'}
      <p class="hint door-switch">لو انت المسؤول: <a href="admin.html">ادخل من باب المسؤول</a></p>
    </div>
  </div>`;
}

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (!form || form.getAttribute('id') !== 'class-door-form') return;
  e.preventDefault();
  const f = new FormData(form);
  const btn = form.querySelector('button[type=submit]');
  if (btn) btn.disabled = true;
  try {
    const typedName = f.get('class_name');
    const payload = {
      p_password: String(f.get('class_pw') || '').trim() || null,
      p_name: String(f.get('name') || '').trim(),
    };
    if (typedName === null) payload.p_track_id = Number(f.get('track_id'));
    else payload.p_class_name = String(typedName || '').trim();
    const out = await api('api_class_login', payload);
    try { localStorage.setItem('skola_servant_name', String(f.get('name') || '').trim()); } catch (err) {}
    setSession(out.token, out.staff, out.settings);
    setClass(out.track.id);
    ATT.trackId = out.track.id;
    location.hash = '#/attendance';
    render();
  } catch (err) {
    const box = document.getElementById('class-door-error');
    if (box) { box.textContent = err.message; box.hidden = false; } else toast(err.message, true);
    if (btn) btn.disabled = false;
  }
});

/* ---------- the class a servant signed in to ---------- */
const setClass = (id) => { S.classId = id || null; try { id ? localStorage.setItem('skola_class', String(id)) : localStorage.removeItem('skola_class'); } catch (e) {} };
S.classId = (() => { try { const v = Number(localStorage.getItem('skola_class')); return v > 0 ? v : null; } catch (e) { return null; } })();
const myTracks = async () => { const t = await api('api_tracks'); S.tracks = t; return t; };
const currentTrack = (tracks) => tracks.find(t => t.id === (S.classId || ATT.trackId)) || tracks[0];

function classGateHTML(cur, tracks, title) {
  return `
  <div class="card">
    <div class="card-title"><h3>${esc(title || 'دخول الفصل')}</h3><span class="eyebrow">مقفول</span></div>
    <div class="chips">${tracks.map(t => `<button class="chip ${t.id === cur.id ? 'on' : ''}" data-class-pick="${t.id}">${esc(t.name)}${t.locked ? ' 🔒' : ''}</button>`).join('')}</div>
    <div class="rule"></div>
    <div class="small muted">الفصل ده ليه كلمة سر من المسؤول. ادخلها عشان تفتحه وتسجّل فيه.</div>
    <form id="class-unlock-form" class="mt">
      <input type="hidden" name="track_id" value="${cur.id}">
      <div class="field"><label>كلمة سر الفصل</label><input class="input" name="password" type="password" autocomplete="off" required autofocus></div>
      <div class="door-error" id="class-error" hidden></div>
      <button class="btn btn-gold btn-block mt" type="submit">دخول الفصل</button>
    </form>
  </div>
  <div class="mt2"></div>`;
}

function classSheet(t) {
  openSheet(`
    <h3>كلمة سر الفصل</h3>
    <p class="small muted">${esc(t.name)}</p>
    <form id="class-unlock-form">
      <input type="hidden" name="track_id" value="${t.id}">
      <div class="field"><label>كلمة السر</label><input class="input" name="password" type="password" autocomplete="off" required autofocus></div>
      <div class="door-error" id="class-error" hidden></div>
      <div class="pill-row"><button class="btn btn-gold" type="submit">دخول</button>
        <button class="btn btn-ghost" type="button" data-close="1">إلغاء</button></div>
    </form>`);
}

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (!form || form.getAttribute('id') !== 'class-unlock-form') return;
  e.preventDefault();
  const f = new FormData(form);
  const btn = form.querySelector('button[type=submit]');
  if (btn) btn.disabled = true;
  try {
    await api('api_track_unlock', { p_track_id: Number(f.get('track_id')), p_password: f.get('password') });
    setClass(Number(f.get('track_id')));
    ATT.trackId = S.classId;
    closeSheet(); toast('الفصل اتفتح');
    if (S.route === '#/students' || location.hash === '#/attendance') render();
    else location.hash = '#/attendance';
  } catch (err) {
    const box = document.getElementById('class-error');
    if (box) { box.textContent = err.message; box.hidden = false; }
    else toast(err.message, true);
    if (btn) btn.disabled = false;
  }
});

document.addEventListener('click', (e) => {
  const pick = e.target.closest('[data-class-pick]');
  if (pick) { const t = (S.tracks || []).find(x => x.id === Number(pick.dataset.classPick)); if (t) { if (t.locked) classSheet(t); else { setClass(t.id); render(); } } return; }
  const op = e.target.closest('[data-class-open]');
  if (op) {
    const t = (S.tracks || []).find(x => x.id === Number(op.dataset.classOpen));
    if (!t) return;
    if (t.locked) classSheet(t);
    else { setClass(t.id); ATT.trackId = t.id; location.hash = '#/attendance'; }
  }
});

routes.attendance = async () => {
  if (!has('attendance.take')) return `<div class="card"><div class="empty">مالكش صلاحية تسجيل الحضور</div></div>`;
  const tracks = await myTracks();
  if (!tracks.length) return `<div class="card"><div class="empty"><span class="big">＋</span>لازم المسؤول يعمل فصل الأول</div></div>`;
  if (S.me.role !== 'admin') {
    const cur = currentTrack(tracks);
    ATT.trackId = cur.id;
    if (cur.locked) return classGateHTML(cur, tracks, 'تسجيل الحضور');
    return attendanceBody(tracks);
  }
  if (!ATT.trackId || !tracks.some(t => t.id === ATT.trackId)) ATT.trackId = tracks[0].id;
  return attendanceBody(tracks);
};

function attendanceBody(tracks) {
  return `
  <div class="card">
    <div class="card-title"><h3>تسجيل الحضور</h3>
      <div class="pill-row">
        <button class="btn btn-sm btn-gold" id="open-scan">▣ مسح QR</button>
        <span class="eyebrow">${esc(fmtShort(ATT.date))}</span>
      </div></div>
    <div class="chips">${tracks.map(t => `<button class="chip ${t.id === ATT.trackId ? 'on' : ''}" data-track="${t.id}">${esc(trackLabel(t))}${t.locked ? ' 🔒' : ''}</button>`).join('')}</div>
    <div class="rule"></div>
    <div class="chips">${TYPES.map(t => `<button class="chip ${t.key === ATT.kind ? 'on' : ''}" data-att-kind="${t.key}">${esc(t.label)}</button>`).join('')}</div>
    <div class="field mt" style="margin-bottom:0"><label>التاريخ</label><input class="input" type="date" id="att-date" value="${ATT.date}"></div>
  </div>
  <div class="card mt" id="roster-card"><div class="skeleton"></div><div class="skeleton mt" style="width:60%"></div></div>
  <div id="att-bar"></div>`;
}

async function loadRoster() {
  const card = $('#roster-card');
  if (!card) return;
  if (typeof closeScanner === 'function') closeScanner();
  card.innerHTML = '<div class="skeleton"></div>';
  const wantTrack = ATT.trackId, wantDate = ATT.date, wantKind = ATT.kind;
  try {
    const out = await api('api_meeting_open', { p_track_id: wantTrack, p_date: wantDate, p_kind: wantKind });
    if (wantTrack !== ATT.trackId || wantDate !== ATT.date || wantKind !== ATT.kind) return;
    ATT.meeting = out.meeting; ATT.roster = out.roster || []; ATT.dirty = false; ATT.rosterTrack = wantTrack;
    renderRoster();
  } catch (err) {
    card.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function renderRoster() {
  const card = $('#roster-card');
  const opts = [['present', 'حاضر'], ['late', 'متأخر'], ['absent', 'غائب'], ['excused', 'إذن']];
  const counted = ATT.roster.filter(r => r.status).length;
  card.innerHTML = `
    <div class="card-title"><h3>${esc(typeLabel(ATT.kind))} <span class="muted small">(${ATT.roster.length})</span></h3>
      <button class="btn btn-sm btn-soft" id="all-present">الكل حاضر</button></div>
    ${ATT.roster.length ? `<div>${ATT.roster.map(r => `
      <div class="stu">
        <div class="avatar">${esc(initials(r.name))}</div>
        <div class="nm">${esc(r.name)}${r.code ? `<div class="m small muted">${esc(r.code)}</div>` : ''}</div>
        <div class="seg" data-student="${r.student_id}">
          ${opts.map(([s, label]) => `<button data-s="${s}" class="${r.status === s ? 'on' : ''}">${label}</button>`).join('')}
        </div>
      </div>`).join('')}</div>`
      : '<div class="empty">مفيش طلاب في الفصل ده — ضيفهم من صفحة الطلاب أو من الإكسل</div>'}
    <div class="rule"></div>
    <div class="small muted">مسجّل: ${counted} من ${ATT.roster.length}</div>`;
  const bar = $('#att-bar');
  bar.innerHTML = `<div class="actionbar"><div class="inner">
    <div class="info">${counted} / ${ATT.roster.length} مسجّل${ATT.dirty ? ' · فيه تغييرات' : ''}</div>
    <button class="btn btn-gold" id="save-att" ${ATT.roster.length ? '' : 'disabled'}>حفظ الحضور</button>
  </div></div>`;
}

document.addEventListener('click', async (e) => {
  const chip = e.target.closest('[data-track]');
  if (chip) {
    const t = (S.tracks || []).find(x => x.id === Number(chip.dataset.track));
    if (t && t.locked) { classSheet(t); return; }
    ATT.trackId = Number(chip.dataset.track);
    $$('.chip').forEach(c => c.classList.toggle('on', c === chip));
    loadRoster(); return;
  }
  const segBtn = e.target.closest('.seg button');
  if (segBtn) {
    const seg = segBtn.closest('.seg');
    const sid = Number(seg.dataset.student);
    const row = ATT.roster.find(r => r.student_id === sid);
    row.status = segBtn.dataset.s;
    $$('button', seg).forEach(b => b.classList.toggle('on', b === segBtn));
    ATT.dirty = true; renderRoster(); return;
  }
  const kchip = e.target.closest('[data-att-kind]');
  if (kchip) { ATT.kind = kchip.dataset.attKind; $$('[data-att-kind]').forEach(c => c.classList.toggle('on', c === kchip)); loadRoster(); return; }
  if (e.target.id === 'all-present') {
    ATT.roster.forEach(r => r.status = 'present'); ATT.dirty = true; renderRoster(); return;
  }
  if (e.target.id === 'save-att') {
    const rows = ATT.roster.filter(r => r.status).map(r => ({ student_id: r.student_id, status: r.status }));
    if (!rows.length) return toast('مفيش حد متسجل', true);
    e.target.disabled = true;
    try {
      const out = await api('api_attendance_save', { p_meeting_id: ATT.meeting.id, p_rows: rows });
      toast('اتحفظ الحضور (' + out.saved + ')');
      ATT.dirty = false; loadRoster();
    } catch (err) { toast(err.message, true); e.target.disabled = false; }
    return;
  }
});

document.addEventListener('change', (e) => {
  if (e.target.id === 'att-date') { ATT.date = e.target.value; loadRoster(); }
});

/* ============================================================
   مسح QR بالكاميرا — بيسجّل «حاضر» للفصل المفتوح
   ============================================================ */
const SCAN = { stream: null, timer: null, running: false, busy: false, last: {}, log: [], canvas: null };

function scannerOverlayHTML() {
  const track = (S.tracks || []).find(t => t.id === ATT.trackId);
  return `
  <div class="scan-back" id="scan-back">
    <div class="scan-panel">
      <div class="scan-top">
        <div>
          <div class="scan-title">مسح كارت QR</div>
          <div class="scan-sub">${esc(track ? track.name : '')} · ${esc(typeLabel(ATT.kind))} · ${esc(fmtShort(ATT.date))}</div>
        </div>
        <button class="icon-btn" id="scan-close" title="إغلاق">✕</button>
      </div>
      <div class="scan-video-wrap">
        <video id="scan-video" playsinline muted autoplay></video>
        <div class="scan-frame"></div>
      </div>
      <div class="scan-status" id="scan-status">بفتح الكاميرا…</div>
      <div class="scan-log" id="scan-log"></div>
      <div class="scan-foot">التسجيل اليدوي زي ما هو تحت. الكاميرا بتسجّل «حاضر» أول ما تقرا كارت، وبتفضل مفتوحة للي بعده.</div>
    </div>
  </div>`;
}

function scanSay(msg, kind) {
  const el = document.getElementById('scan-status');
  if (!el) return;
  el.textContent = msg;
  el.className = 'scan-status' + (kind ? ' ' + kind : '');
}
function scanLog(name, state, bad) {
  const box = document.getElementById('scan-log');
  if (!box) return;
  const top = SCAN.log[0];
  if (top && top.name === name && top.state === state && !!top.bad === !!bad) return;
  SCAN.log.unshift({ name, state, bad: !!bad });
  SCAN.log = SCAN.log.slice(0, 6);
  box.innerHTML = SCAN.log.map(l => `<div class="scan-row ${l.bad ? 'bad' : ''}">
    <span class="scan-dot">${l.bad ? '✕' : '✓'}</span>
    <span class="scan-nm">${esc(l.name)}</span>
    <span class="scan-st">${esc(l.state)}</span></div>`).join('');
}

async function openScanner() {
  if (ATT.rosterTrack !== ATT.trackId || !ATT.meeting) {
    try { await loadRoster(); } catch (e) {}
  }
  if (!ATT.meeting || !(ATT.roster || []).length) { toast('افتح الفصل الأول وبعدين امسح', true); return; }
  if (document.getElementById('scan-back')) return;
  document.body.insertAdjacentHTML('beforeend', scannerOverlayHTML());
  document.getElementById('scan-close').onclick = closeScanner;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    scanSay('المتصفح مش بيسيب الكاميرا تفتح من هنا — الموقع لازم يتفتح على https. التسجيل اليدوي شغال عادي.', 'err');
    return;
  }
  try {
    SCAN.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  } catch (err) {
    const name = (err && err.name) || '';
    if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      scanSay('مفيش إذن للكاميرا. اسمح بالكاميرا من إعدادات المتصفح وجرّب تاني — أو سجّل يدوي زي العادي.', 'err');
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
      scanSay('مفيش كاميرا متاحة على الجهاز ده. سجّل يدوي زي العادي، وكل حاجة شغالة.', 'err');
    } else {
      scanSay('مش قادر أفتح الكاميرا. سجّل يدوي زي العادي، وكل حاجة شغالة.', 'err');
    }
    return;
  }
  const video = document.getElementById('scan-video');
  if (!video) { closeScanner(); return; }
  video.srcObject = SCAN.stream;
  try { await video.play(); } catch (e) {}
  scanSay('وجّه الكاميرا على كارت الطالب…');
  SCAN.running = true;
  scanTick();
}

function closeScanner() {
  SCAN.running = false;
  if (SCAN.timer) { clearTimeout(SCAN.timer); SCAN.timer = null; }
  if (SCAN.stream) { try { SCAN.stream.getTracks().forEach(t => t.stop()); } catch (e) {} SCAN.stream = null; }
  const back = document.getElementById('scan-back');
  if (back) back.remove();
}

function scanTick() {
  if (!SCAN.running) return;
  const video = document.getElementById('scan-video');
  if (!video) { SCAN.running = false; return; }
  if (video.readyState >= 2 && video.videoWidth && typeof jsQR === 'function') {
    if (!SCAN.canvas) SCAN.canvas = document.createElement('canvas');
    const canvas = SCAN.canvas;
    const w = Math.min(720, video.videoWidth);
    const h = Math.max(1, Math.round(video.videoHeight * (w / video.videoWidth)));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    try { ctx.drawImage(video, 0, 0, w, h); } catch (e) {}
    if (!SCAN.busy) {
      let found = null;
      try {
        const img = ctx.getImageData(0, 0, w, h);
        const hit = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
        if (hit && hit.data) found = hit.data;
      } catch (e) {}
      if (found) { SCAN.busy = true; handleScan(found).catch(() => {}).then(() => { SCAN.busy = false; }); }
    }
  }
  SCAN.timer = setTimeout(scanTick, 140);
}

async function handleScan(text) {
  const raw = String(text || '').trim();
  if (!raw) return;
  const idMatch = raw.match(/^SKOLA:(\d+)$/i);
  let row = null;
  if (idMatch) {
    const sid = Number(idMatch[1]);
    row = (ATT.roster || []).find(r => Number(r.student_id) === sid) || null;
    if (!row) { await refuseStudentId(sid); return; }
  } else {
    // كارت قديم بكود بس — بنحلّه جوه الفصل المفتوح لوحده
    const key = raw.toLowerCase();
    const hits = (ATT.roster || []).filter(r => String(r.code || '').trim().toLowerCase() === key);
    if (hits.length > 1) {
      scanSay('فيه أكتر من طالب في الفصل بنفس الكود «' + raw + '» — سجّلهم يدوي عشان منغلطش.', 'err');
      scanLog(raw, 'كود مكرر', true);
      return;
    }
    if (!hits.length) { refuseLegacyCode(raw); return; }
    row = hits[0];
  }
  const now = Date.now();
  if (SCAN.last[row.student_id] && now - SCAN.last[row.student_id] < 4000) return;
  SCAN.last[row.student_id] = now;
  if (row.status === 'present') {
    scanSay(row.name + ' — متسجّل حاضر قبل كده', 'warn');
    scanLog(row.name, 'سبق تسجيله');
    return;
  }
  const before = row.status;
  row.status = 'present';
  renderRoster();
  scanSay(row.name + ' — حاضر ✓', 'ok');
  try {
    await api('api_attendance_save', { p_meeting_id: ATT.meeting.id, p_rows: [{ student_id: row.student_id, status: 'present' }] });
    scanLog(row.name, 'حاضر');
    if (navigator.vibrate) { try { navigator.vibrate(60); } catch (e) {} }
  } catch (err) {
    row.status = before || null;
    renderRoster();
    scanSay(err.message || 'مش قادر أسجّل الحضور', 'err');
  }
}

async function refuseStudentId(sid) {
  const now = Date.now();
  if (SCAN.last['i:' + sid] && now - SCAN.last['i:' + sid] < 4000) return;
  SCAN.last['i:' + sid] = now;
  let st = null, err = null;
  try { const d = await api('api_student', { p_id: sid }); st = d && d.student; } catch (e) { err = e; }
  if (st && Number(st.track_id) !== Number(ATT.trackId)) {
    scanSay('الكارت ده بتاع ' + st.name + ' من فصل «' + (st.track_name || '') + '» — مش الفصل المفتوح. سجّله من فصله.', 'err');
  } else if (st) {
    scanSay(st.name + ' مش ظاهر في الفصل المفتوح — يمكن يكون موقوف. راجعه من صفحة الطلاب.', 'err');
  } else if (err && /مش موجود/.test(err.message || '')) {
    scanSay('الكارت ده مش تبع المدرسة — الطالب رقم ' + sid + ' مش موجود.', 'err');
  } else {
    scanSay('الكارت ده مش في فصلك — سجّله من فصله.', 'err');
  }
  scanLog('طالب #' + sid, 'مرفوض', true);
}

function refuseLegacyCode(text) {
  const now = Date.now();
  const key = 'c:' + text.toLowerCase();
  if (SCAN.last[key] && now - SCAN.last[key] < 4000) return;
  SCAN.last[key] = now;
  scanSay('الكود «' + text + '» مش في الفصل المفتوح. لو الكارت قديم، اطبع كارت جديد من صفحة الطلاب.', 'err');
  scanLog(text, 'مرفوض', true);
}

document.addEventListener('click', (e) => {
  if (e.target.closest('#open-scan')) { openScanner(); return; }
  if (e.target.closest('#scan-close')) { closeScanner(); return; }
});

/* ============================================================
   students
   ============================================================ */
const STU = { trackId: 0, q: '' };
routes.students = async () => {
  const tracks = await myTracks();
  if (S.me.role !== 'admin') {
    const cur = currentTrack(tracks);
    STU.trackId = cur.id;
    if (cur.locked) return classGateHTML(cur, tracks, 'الطلاب');
  }
  const list = await api('api_students', { p_track_id: STU.trackId || null, p_q: STU.q || null });
  return `
  <div class="card">
    <div class="card-title"><h3>الطلاب</h3>
      <div class="pill-row">
        <button class="btn btn-sm btn-soft" id="print-cards">كروت QR</button>
        ${has('students.view') ? '<button class="btn btn-sm btn-soft" id="export-students">تصدير إكسل</button>' : ''}
        ${has('students.edit') ? '<button class="btn btn-sm btn-soft" id="add-student">＋ طالب</button>' : ''}
      </div>
    </div>
    <input class="input" id="stu-search" placeholder="دور بالاسم أو الكود أو التليفون" value="${esc(STU.q)}">
    <div class="chips mt">${[{ id: 0, name: 'الكل' }, ...tracks].map(t => `<button class="chip ${STU.trackId === t.id ? 'on' : ''}" data-stu-track="${t.id}">${esc(t.id ? trackLabel(t) : t.name)}</button>`).join('')}</div>
  </div>
  <div class="card mt">
    ${list.length ? `<div class="rows">${list.map(s => `
      <div class="row" data-student-row="${s.id}">
        <div class="avatar">${esc(initials(s.name))}</div>
        <div class="main"><div class="t">${esc(s.name)}</div>
          <div class="m">${esc(s.track_name || 'بدون فصل')}${s.code ? ' · ' + esc(s.code) : ''}</div></div>
        <span class="badge">${s.points_total}</span>
      </div>`).join('')}</div>`
      : '<div class="empty"><span class="big">☰</span>مفيش طلاب هنا</div>'}
  </div>
  <div class="mt2"></div>`;
};

document.addEventListener('click', (e) => {
  if (e.target.closest('#export-students')) { exportStudents(); return; }
  if (e.target.closest('#print-cards')) { printClassCards(); return; }
  const c = e.target.closest('[data-stu-track]');
  if (c) { STU.trackId = Number(c.dataset.stuTrack); render(); return; }
  const r = e.target.closest('[data-student-row]');
  if (r) { location.hash = '#/student/' + r.dataset.studentRow; return; }
  if (e.target.id === 'add-student') studentSheet(null);
});

const STUDENT_EXPORT_HEADERS = [
  'رقم الطالب', 'الاسم', 'الكود', 'الفصل', 'تليفون', 'ولي الأمر', 'ملاحظات', 'الحالة', 'النقاط',
  'عدد الحضور', 'حضور القداس', 'تأخر القداس', 'غياب القداس', 'إذن القداس',
  'حضور الطابور', 'تأخر الطابور', 'غياب الطابور', 'إذن الطابور',
  'حضور الحصة', 'تأخر الحصة', 'غياب الحصة', 'إذن الحصة', 'آخر تسجيل حضور', 'تاريخ التسجيل'
];
function buildStudentExportRows(list) {
  return list.map(s => {
    const counts = s.attendance_counts || {};
    const count = (kind, status) => Number((counts[kind] || {})[status] || 0);
    return {
      'رقم الطالب': Number(s.id),
      'الاسم': s.name || '',
      'الكود': s.code || '',
      'الفصل': s.track_name || 'بدون فصل',
      'تليفون': s.phone || '',
      'ولي الأمر': s.guardian_phone || '',
      'ملاحظات': s.notes || '',
      'الحالة': s.active ? 'نشط' : 'موقوف',
      'النقاط': Number(s.points_total || 0),
      'عدد الحضور': Number(s.attendance_count || 0),
      'حضور القداس': count('mass', 'present'),
      'تأخر القداس': count('mass', 'late'),
      'غياب القداس': count('mass', 'absent'),
      'إذن القداس': count('mass', 'excused'),
      'حضور الطابور': count('assembly', 'present'),
      'تأخر الطابور': count('assembly', 'late'),
      'غياب الطابور': count('assembly', 'absent'),
      'إذن الطابور': count('assembly', 'excused'),
      'حضور الحصة': count('class', 'present'),
      'تأخر الحصة': count('class', 'late'),
      'غياب الحصة': count('class', 'absent'),
      'إذن الحصة': count('class', 'excused'),
      'آخر تسجيل حضور': s.last_attendance_date || '',
      'تاريخ التسجيل': s.created_at ? String(s.created_at).slice(0, 10) : ''
    };
  });
}
async function exportStudents() {
  const button = $('#export-students');
  if (button) button.disabled = true;
  try {
    const list = await api('api_students', { p_track_id: STU.trackId || null, p_q: STU.q || null, p_include_inactive: true });
    if (!list.length) { toast('مفيش طلاب للتصدير', true); return; }
    const sheet = XLSX.utils.json_to_sheet(buildStudentExportRows(list), { header: STUDENT_EXPORT_HEADERS });
    sheet['!cols'] = STUDENT_EXPORT_HEADERS.map(h => ({ wch: Math.max(14, Math.min(28, h.length + 6)) }));
    sheet['!autofilter'] = { ref: sheet['!ref'] };
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, 'الطلاب');
    XLSX.writeFile(book, `طلاب-${todayISO()}.xlsx`, { bookType: 'xlsx', compression: true, cellDates: true });
    toast('اتصدر ملف إكسل');
  } catch (err) { toast('مش قادر أصدّر: ' + err.message, true); }
  finally { if (button) button.disabled = false; }
}

/* ---------- كروت QR للطباعة ---------- */
function printCards(students, title) {
  const root = document.getElementById('print-root');
  if (!root) return;
  const list = (students || []).filter(Boolean);
  if (!list.length) { toast('مفيش طلاب للطباعة', true); return; }
  root.innerHTML = `
    <div class="psheet">
      <div class="phead">
        <div class="ptitle">${esc(S.settings.name || 'مدرسة سكولا')} — كروت حضور QR</div>
        <div class="psub">${esc(title || '')} · عدد الكروت: ${list.length} · ${esc(fmtShort(todayISO()))}</div>
      </div>
      <div class="pgrid">${list.map(s => `
        <div class="pcard">
          <div class="pqr">${qrSvgTag(studentQrText(s), 3, 1)}</div>
          <div class="pinfo">
            <div class="pname">${esc(s.name)}</div>
            <div class="pcode">${esc(studentHumanCode(s))}</div>
            <div class="pclass">${esc(s.track_name || '')}</div>
          </div>
        </div>`).join('')}</div>
      <div class="pfoot">كارت لكل طالب — يتقصّ على الخط المتقطع · يُمسح من شاشة الحضور بزر «مسح QR»</div>
    </div>`;
  setTimeout(() => { try { window.print(); } catch (e) {} }, 80);
}

async function printClassCards() {
  const btn = $('#print-cards');
  if (btn) btn.disabled = true;
  try {
    const list = await api('api_students', { p_track_id: STU.trackId || null, p_q: STU.q || null });
    const track = (S.tracks || []).find(t => t.id === STU.trackId);
    printCards(list, track ? track.name : 'كل الفصول');
  } catch (err) { toast(err.message, true); }
  finally { if (btn) btn.disabled = false; }
}

let searchTimer;
document.addEventListener('input', (e) => {
  if (e.target.id === 'stu-search') {
    STU.q = e.target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(async () => {
      const list = await api('api_students', { p_track_id: STU.trackId || null, p_q: STU.q || null });
      const card = e.target.closest('.card').nextElementSibling;
      if (!card) return;
      card.innerHTML = list.length ? `<div class="rows">${list.map(s => `
        <div class="row" data-student-row="${s.id}">
          <div class="avatar">${esc(initials(s.name))}</div>
          <div class="main"><div class="t">${esc(s.name)}</div><div class="m">${esc(s.track_name || 'بدون فصل')}</div></div>
          <span class="badge">${s.points_total}</span></div>`).join('')}</div>`
        : '<div class="empty">مفيش نتايج</div>';
    }, 260);
  }
});

function studentSheet(st) {
  const tracks = S.tracks || [];
  openSheet(`
    <h3>${st ? 'تعديل طالب' : 'طالب جديد'}</h3>
    <form id="student-form">
      <input type="hidden" name="rec_id" value="${st ? st.id : ''}">
      <div class="field"><label>الاسم</label><input class="input" name="name" required value="${esc(st ? st.name : '')}"></div>
      <div class="row2">
        <div class="field"><label>الكود</label><input class="input" name="code" value="${esc(st ? st.code || '' : '')}"></div>
        <div class="field"><label>الفصل</label><select class="input" name="track_id">
          ${tracks.map(t => `<option value="${t.id}" ${st && st.track_id === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}
        </select></div>
      </div>
      <div class="row2">
        <div class="field"><label>تليفون</label><input class="input" name="phone" value="${esc(st ? st.phone || '' : '')}"></div>
        <div class="field"><label>ولي الأمر</label><input class="input" name="guardian_phone" value="${esc(st ? st.guardian_phone || '' : '')}"></div>
      </div>
      <div class="field"><label>ملاحظات</label><textarea class="input" name="notes">${esc(st ? st.notes || '' : '')}</textarea></div>
      ${st ? `<label class="check"><input type="checkbox" name="active" ${st.active ? 'checked' : ''}><span class="lbl">الطالب موجود في الفصل</span></label>` : ''}
      <div class="pill-row mt">
        <button class="btn btn-gold" type="submit">حفظ</button>
        <button class="btn btn-ghost" type="button" data-close="1">إلغاء</button>
      </div>
    </form>`);
}

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (!form || form.getAttribute('id') !== 'student-form') return;
  e.preventDefault();
  const f = new FormData(form);
  try {
    await api('api_student_save', {
      p_id: f.get('rec_id') ? Number(f.get('rec_id')) : null,
      p_name: f.get('name'), p_code: f.get('code'), p_phone: f.get('phone'),
      p_guardian_phone: f.get('guardian_phone'), p_track_id: Number(f.get('track_id')),
      p_notes: f.get('notes'), p_active: f.get('active') === null ? true : f.get('active') === 'on',
    });
    closeSheet(); toast('اتحفظ'); render();
  } catch (err) { toast(err.message, true); }
});
document.addEventListener('click', (e) => {
  if (e.target.dataset.close) closeSheet();
});

/* student profile */
routes.student = async (parts) => {
  const id = Number(parts[0]);
  const d = await api('api_student', { p_id: id });
  const s = d.student, sum = d.summary || {};
  const tally = (t) => {
    const o = sum[t] || {};
    const total = (o.present || 0) + (o.late || 0) + (o.absent || 0) + (o.excused || 0);
    const pct = total ? Math.round(100 * ((o.present || 0) + (o.late || 0)) / total) : 0;
    return { total, pct, o };
  };
  const allTotal = TYPES.reduce((a, t) => a + tally(t.key).total, 0);
  const allPct = allTotal ? Math.round(TYPES.reduce((a, t) => a + (tally(t.key).o.present || 0) + (tally(t.key).o.late || 0), 0) * 100 / allTotal) : 0;
  const lastAttendance = d.attendance.length ? d.attendance[0].meeting_date : null;
  const labels = { present: 'حاضر', late: 'متأخر', absent: 'غائب', excused: 'إذن' };
  return `
  <div class="pill-row">
    <button class="btn btn-sm btn-ghost" data-go="#/students">→ رجوع للطلاب</button>
    <button class="btn btn-sm btn-soft" id="print-one-card">كارت QR</button>
    ${has('students.edit') ? '<button class="btn btn-sm btn-soft" id="edit-student">تعديل البيانات</button>' : ''}
  </div>
  <section class="hero mt">
    <div class="eyebrow">${esc(s.track_name || 'بدون فصل')}</div>
    <h1>${esc(s.name)}</h1>
    <p>${s.code ? 'الكود: ' + esc(s.code) : ''} ${s.phone ? ' · ' + esc(s.phone) : ''}</p>
    <div class="stats">
      <div class="stat"><div class="k">النقاط</div><div class="v num">${s.points_total}</div></div>
      <div class="stat"><div class="k">نسبة الحضور</div><div class="v num">${allPct}%</div><div class="s">${allTotal} تسجيل</div></div>
      <div class="stat"><div class="k">آخر تسجيل حضور</div><div class="v">${lastAttendance ? esc(fmtFullDate(lastAttendance)) : '—'}</div></div>
    </div>
  </section>
  <div class="card mt">
    <div class="card-title"><h3>كارت الحضور</h3><span class="eyebrow">QR</span></div>
    <div class="qr-row">
      <div class="qr-mini">${qrSvgTag(studentQrText(s), 4, 1)}</div>
      <div class="qr-meta">
        <div class="small muted">الكارت ده هو نفسه اللي بيطبع ويتمسح بالكاميرا. جواه رقم الطالب في المدرسة، والكود اللي بيتكتب تحت اسمه:</div>
        <div class="mt" style="font-weight:800;font-size:18px;direction:ltr;text-align:right">${esc(s.code || '—')}</div>
        <div class="small muted" style="direction:ltr;text-align:right">${esc(studentQrText(s))}</div>
        <button class="btn btn-sm btn-soft mt" id="print-one-card-2">اطبع الكارت</button>
      </div>
    </div>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>بيانات الطالب</h3><span class="badge ${s.active ? 'ok' : 'bad'}">${s.active ? 'نشط' : 'موقوف'}</span></div>
    <div class="rows">
      <div class="row"><div class="main"><div class="t">ولي الأمر</div><div class="m">${esc(s.guardian_phone || '—')}</div></div></div>
      <div class="row"><div class="main"><div class="t">ملاحظات</div><div class="m">${esc(s.notes || '—')}</div></div></div>
      <div class="row"><div class="main"><div class="t">تاريخ التسجيل</div><div class="m">${esc(fmtFullDate(s.created_at) || '—')}</div></div></div>
    </div>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>ملخص الحضور</h3>
      ${has('points.give') ? '<button class="btn btn-sm btn-soft" id="give-points">＋ نقاط</button>' : ''}</div>
    <div class="rows">
      ${TYPES.map(t => { const c = tally(t.key); return `<div class="row">
        <div class="avatar">${esc(t.label.charAt(0))}</div>
        <div class="main"><div class="t">${esc(t.label)}</div>
          <div class="m">حاضر ${c.o.present || 0} · متأخر ${c.o.late || 0} · غائب ${c.o.absent || 0} · إذن ${c.o.excused || 0}</div></div>
        <span class="badge ${c.pct >= 75 ? 'ok' : c.total ? 'bad' : ''}">${c.pct}%</span></div>`; }).join('')}
    </div>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>سجل النقاط</h3><span class="eyebrow">${d.points.length}</span></div>
    ${d.points.length ? `<div class="rows">${d.points.map(p => `
      <div class="row"><div class="main"><div class="t">${esc(p.reason || 'تعديل نقاط')}</div>
        <div class="m">${esc(p.kind ? typeLabel(p.kind) : 'تعديل نقاط')} · ${esc(fmtFullDate(p.created_at))}</div></div>
        <span class="badge ${p.delta > 0 ? 'ok' : 'bad'}">${p.delta > 0 ? '+' : ''}${p.delta}</span></div>`).join('')}</div>`
      : '<div class="empty">مفيش نقاط لسه</div>'}
  </div>
  <div class="card mt">
    <div class="card-title"><h3>سجل الحضور</h3><span class="eyebrow">${d.attendance.length}</span></div>
    ${d.attendance.length ? `<div class="rows">${d.attendance.map(a => `
      <div class="row"><div class="main"><div class="t">${esc(typeLabel(a.kind))} — ${esc(fmtFullDate(a.meeting_date))}</div><div class="m">${Number(a.points || 0)} نقطة</div></div>
        <span class="badge ${a.status === 'present' ? 'ok' : a.status === 'absent' ? 'bad' : a.status === 'excused' ? 'info' : ''}">${labels[a.status] || a.status}</span></div>`).join('')}</div>`
      : '<div class="empty">مفيش حضور لسه</div>'}
  </div>
  <div class="mt2"></div>`;
};

document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { location.hash = go.dataset.go; }
  if (e.target.id === 'edit-student') {
    const sid = Number(location.hash.split('/')[2]);
    api('api_student', { p_id: sid }).then(d => studentSheet(d.student)).catch(err => toast(err.message, true));
  }
  if (e.target.id === 'print-one-card' || e.target.id === 'print-one-card-2') {
    const sid = Number(location.hash.split('/')[2]);
    api('api_student', { p_id: sid }).then(d => printCards([d.student], d.student.track_name || '')).catch(err => toast(err.message, true));
  }
  if (e.target.id === 'give-points') {
    const id = Number(location.hash.split('/')[2]);
    pointsSheet(id);
  }
});

/* ============================================================
   points
   ============================================================ */
const PT = { trackId: 0 };
routes.points = async () => {
  const tracks = await api('api_tracks'); S.tracks = tracks;
  const top = await api('api_leaderboard', { p_track_id: PT.trackId || null, p_limit: 50 });
  return `
  <div class="card">
    <div class="card-title"><h3>النقاط</h3>
      ${has('points.give') ? '<button class="btn btn-sm btn-soft" id="award-points">＋ منح نقاط</button>' : ''}</div>
    <div class="chips">${[{ id: 0, name: 'الكل' }, ...tracks].map(t => `<button class="chip ${PT.trackId === t.id ? 'on' : ''}" data-pt-track="${t.id}">${esc(t.id ? trackLabel(t) : t.name)}</button>`).join('')}</div>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>الترتيب</h3><span class="eyebrow">أعلى النقاط</span></div>
    ${top.length ? `<div class="rows">${top.map((s, i) => `
      <div class="row" data-student-row="${s.id}">
        <div class="avatar">${i + 1}</div>
        <div class="main"><div class="t">${esc(s.name)}</div><div class="m">${esc(s.track_name || 'بدون فصل')}</div></div>
        <span class="badge">${s.points_total}</span></div>`).join('')}</div>`
      : '<div class="empty">مفيش نقاط لسه</div>'}
  </div>
  <div class="mt2"></div>`;
};

document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-pt-track]');
  if (c) { PT.trackId = Number(c.dataset.ptTrack); render(); return; }
  if (e.target.id === 'award-points') pointsSheet(null);
});

function pointsSheet(studentId) {
  openSheet(`
    <h3>منح نقاط</h3>
    <form id="points-form">
      <div class="field"><label>الطالب</label>
        <select class="input" name="student_id" id="pt-student">${(window.__stuCache || []).map(s => `<option value="${s.id}" ${studentId === s.id ? 'selected' : ''}>${esc(s.name)} — ${esc(s.track_name || '')}</option>`).join('')}</select>
      </div>
      <div class="field"><label>عدد النقاط (بالسالب للخصم)</label><input class="input" name="delta" type="number" value="5" required></div>
      <div class="field"><label>السبب</label><input class="input" name="reason" placeholder="مثال: حضور مبكر، خدمة، مباراة"></div>
      <div class="pill-row"><button class="btn btn-gold" type="submit">إضافة</button>
        <button class="btn btn-ghost" type="button" data-close="1">إلغاء</button></div>
    </form>`);
  if (!(window.__stuCache || []).length) {
    api('api_students', {}).then(list => {
      window.__stuCache = list;
      const sel = $('#pt-student');
      if (sel) sel.innerHTML = list.map(s => `<option value="${s.id}" ${studentId === s.id ? 'selected' : ''}>${esc(s.name)} — ${esc(s.track_name || '')}</option>`).join('');
    });
  }
}

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (!form || form.getAttribute('id') !== 'points-form') return;
  e.preventDefault();
  const f = new FormData(form);
  try {
    const out = await api('api_points_add', { p_student_id: Number(f.get('student_id')), p_delta: Number(f.get('delta')), p_reason: f.get('reason') });
    closeSheet(); toast('تم — رصيد الطالب بقى ' + out.points_total); render();
  } catch (err) { toast(err.message, true); }
});

/* ============================================================
   more
   ============================================================ */
routes.more = async () => {
  const items = [
    ['#/tracks', 'الفصول', 'حدد فصل سنة رابعة، فصل ١، الأنبا أنطونيوس...', has('tracks.manage')],
    ['#/staff', 'الخدام', 'أضف خادم وحدد صلاحياته وفصله', has('staff.manage')],
    ['#/import', 'استيراد من الإكسل', 'بيانات طلاب كل فصل من ملف', has('import')],
    ['#/reports', 'التقارير', 'نسب الحضور والنقاط', has('reports.view')],
    ['#/audit', 'مراجعة التسجيل', 'مين سجّل الحضور ومين لأ', S.me && S.me.role === 'admin'],
    ['#/settings', 'الإعدادات', 'اسم المدرسة، قواعد النقاط، كلمة السر', true],
  ].filter(i => i[3]);
  return `
  <div class="card">
    <div class="card-title"><h3>المزيد</h3><span class="eyebrow">${esc(S.me.role === 'admin' ? 'مسؤول' : 'خادم')}</span></div>
    <div class="rows">
      ${items.map(([h, t, m]) => `<div class="row" data-go="${h}">
        <div class="main"><div class="t">${t}</div><div class="m">${m}</div></div><span class="muted">‹</span></div>`).join('')}
    </div>
  </div>
  <div class="mt2"></div>`;
};

/* ============================================================
   tracks
   ============================================================ */
routes.tracks = async () => {
  const tracks = await api('api_tracks'); S.tracks = tracks;
  const renderTree = () => tracks.map(t => `
    <div class="row">
      <div class="avatar">${esc(initials(t.name))}</div>
      <div class="main"><div class="t">${esc(t.name)}</div>
        <div class="m">${t.students} طالب · ${t.meetings} اجتماع${t.servants ? ' · ' + t.servants + ' خادم' : ''}${t.has_password ? ' · 🔒 بكلمة سر' : ''}</div></div>
      ${has('tracks.manage') ? `<button class="icon-btn" data-track-edit="${t.id}" title="تعديل">✎</button>` : ''}
    </div>`).join('');
  return `
  <div class="card">
    <div class="card-title"><h3>الفصول</h3>
      ${has('tracks.manage') ? '<button class="btn btn-sm btn-soft" id="add-track">＋ فصل</button>' : ''}</div>
    <div class="small muted">كل فصل فيه طلابه وحضوره ونقاطه لوحده خالص — مفيش فصل جوه فصل، ومفيش حاجة بتتجمّع من فصل لفصل.</div>
    <div class="rule"></div>
    <div class="track-tree">${tracks.length ? renderTree() : '<div class="empty"><span class="big">＋</span>ابدأ بأول فصل</div>'}</div>
  </div>
  <div class="mt2"></div>`;
};

document.addEventListener('click', async (e) => {
  if (e.target.id === 'add-track') trackSheet(null);
  const ed = e.target.closest('[data-track-edit]');
  if (ed) {
    const t = (S.tracks || []).find(x => x.id === Number(ed.dataset.trackEdit));
    trackSheet(t);
  }
});

function trackSheet(t) {
  openSheet(`
    <h3>${t ? 'تعديل فصل' : 'فصل جديد'}</h3>
    <form id="track-form">
      <input type="hidden" name="rec_id" value="${t ? t.id : ''}">
      <div class="field"><label>اسم الفصل</label><input class="input" name="name" required value="${esc(t ? t.name : '')}" placeholder="مثال: فصل سنة رابعة"></div>
      <div class="field"><label>الترتيب</label><input class="input" name="sort_order" type="number" value="${t ? t.sort_order : 0}"></div>
      <div class="field"><label>كلمة سر الفصل ${t ? (t.has_password ? '(فيه كلمة سر — اكتب جديدة لو عايز تغيّرها)' : '(اختياري)') : '(اختياري)'}</label>
        <input class="input" name="password" type="text" value="" autocomplete="off" placeholder="${t && t.has_password ? '••••••' : 'مثال: mar5os'}">
        <div class="hint">الخادم بيدخل بيها الفصل ده. لو غيّرتها، اللي داخل بكلمة السر القديمة يخرج.</div></div>
      ${t && t.has_password ? '<label class="check"><input type="checkbox" name="clear_password"><span class="lbl">شيل كلمة السر (الفصل يبقى مفتوح لأي خادم متخصص عليه)</span></label>' : ''}
      <div class="pill-row mt">
        <button class="btn btn-gold" type="submit">حفظ</button>
        <button class="btn btn-ghost" type="button" data-close="1">إلغاء</button>
        ${t ? '<button class="btn btn-danger" type="button" id="del-track">حذف</button>' : ''}
      </div>
    </form>`);
  const del = $('#del-track');
  if (del) del.onclick = async () => {
    if (del.disabled) return;
    del.disabled = true;
    try {
      const tracks = await api('api_tracks');
      const latest = tracks.find(x => Number(x.id) === Number(t.id));
      if (!latest) { toast('الفصل مش موجود أو مش متاح ليك', true); return; }
      const studentsCount = Number(latest.students_all ?? latest.students ?? 0);
      if (!confirm(`هيتحذف الفصل «${latest.name}» و${studentsCount} طالب، ومعاهم الحضور والنقاط. متأكد؟`)) return;
      const out = await api('api_track_delete', { p_id: t.id });
      closeSheet();
      toast(`اتحذف الفصل و${Number(out.deleted_students ?? studentsCount)} طالب`);
      render();
    } catch (err) { toast(err.message, true); }
    finally { if (del.isConnected) del.disabled = false; }
  };
}

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (!form || form.getAttribute('id') !== 'track-form') return;
  e.preventDefault();
  const f = new FormData(form);
  try {
    await api('api_track_save', {
      p_id: f.get('rec_id') ? Number(f.get('rec_id')) : null, p_name: f.get('name'),
      p_parent_id: null,
      p_sort_order: Number(f.get('sort_order') || 0), p_active: true,
      p_password: (f.get('password') || '').trim() || null,
      p_clear_password: f.get('clear_password') === 'on',
    });
    closeSheet(); toast('اتحفظ'); render();
  } catch (err) { toast(err.message, true); }
});

/* ============================================================
   staff
   ============================================================ */
routes.staff = async () => {
  const [list, tracks] = await Promise.all([api('api_staff_list'), api('api_tracks')]);
  S.tracks = tracks;
  return `
  <div class="card">
    <div class="card-title"><h3>الخدام</h3><button class="btn btn-sm btn-soft" id="add-staff">＋ خادم</button></div>
    <div class="small muted">المسؤول هو اللي بيعمل حساب الخادم ويديه صلاحياته وفصوله.</div>
    <div class="rule"></div>
    <div class="rows">${list.map(s => `
      <div class="row" data-staff-edit="${s.id}">
        <div class="avatar">${esc(initials(s.full_name))}</div>
        <div class="main"><div class="t">${esc(s.full_name)} ${s.role === 'admin' ? '<span class="badge">مسؤول</span>' : ''}</div>
          <div class="m">${esc(s.username)}${(s.track_names || []).length ? ' · ' + s.track_names.map(esc).join('، ') : ''}${s.active ? '' : ' · موقوف'}</div></div>
        <span class="muted">‹</span>
      </div>`).join('')}</div>
  </div>
  <div class="mt2"></div>`;
};

document.addEventListener('click', (e) => {
  if (e.target.id === 'add-staff') staffSheet(null);
  const ed = e.target.closest('[data-staff-edit]');
  if (ed) {
    api('api_staff_list').then(list => {
      const s = list.find(x => x.id === Number(ed.dataset.staffEdit));
      if (s) staffSheet(s);
    });
  }
});

function staffSheet(s) {
  const tracks = S.tracks || [];
  const perms = (s && s.perms) || {};
  openSheet(`
    <h3>${s ? 'تعديل خادم' : 'خادم جديد'}</h3>
    <form id="staff-form">
      <input type="hidden" name="rec_id" value="${s ? s.id : ''}">
      <div class="row2">
        <div class="field"><label>اسم المستخدم</label><input class="input" name="username" required value="${esc(s ? s.username : '')}"></div>
        <div class="field"><label>الاسم</label><input class="input" name="full_name" value="${esc(s ? s.full_name : '')}"></div>
      </div>
      <div class="field"><label>كلمة السر ${s ? '(اتركها فاضية لو مش عايز تغيرها)' : ''}</label><input class="input" name="password" type="text" ${s ? '' : 'required'}></div>
      <div class="field"><label>الدور</label><select class="input" name="role" ${S.me.role !== 'admin' ? 'disabled' : ''}>
        <option value="servant" ${s && s.role === 'servant' ? 'selected' : ''}>خادم</option>
        ${S.me.role === 'admin' ? `<option value="admin" ${s && s.role === 'admin' ? 'selected' : ''}>مسؤول</option>` : ''}
      </select></div>
      <div class="field"><label>الصلاحيات</label>
        ${PERMS.map(([k, label]) => `<label class="check"><input type="checkbox" name="perm" value="${k}" ${perms[k] ? 'checked' : ''}><span class="lbl">${label}</span></label>`).join('')}
      </div>
      <div class="field"><label>الفصول المسموح له</label>
        ${tracks.length ? tracks.map(t => `<label class="check"><input type="checkbox" name="track" value="${t.id}" ${(s && (s.track_ids || []).includes(t.id)) ? 'checked' : ''}><span class="lbl">${esc(trackLabel(t))}</span></label>`).join('') : '<div class="small muted">مفيش فصول</div>'}
      </div>
      ${s ? `<label class="check"><input type="checkbox" name="active" ${s.active ? 'checked' : ''}><span class="lbl">الحساب شغّال</span></label>` : ''}
      <div class="pill-row mt"><button class="btn btn-gold" type="submit">حفظ</button>
        <button class="btn btn-ghost" type="button" data-close="1">إلغاء</button></div>
    </form>`);
}

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (!form || form.getAttribute('id') !== 'staff-form') return;
  e.preventDefault();
  const f = new FormData(form);
  const p = {}; PERMS.forEach(([k]) => { p[k] = f.getAll('perm').includes(k); });
  try {
    await api('api_staff_save', {
      p_id: f.get('rec_id') ? Number(f.get('rec_id')) : null,
      p_username: f.get('username'), p_full_name: f.get('full_name'),
      p_password: f.get('password') || null,
      p_role: f.get('role') || 'servant', p_perms: p,
      p_track_ids: f.getAll('track').map(Number),
      p_active: f.get('active') === null ? true : f.get('active') === 'on',
    });
    closeSheet(); toast('اتحفظ'); render();
  } catch (err) { toast(err.message, true); }
});

/* ============================================================
   import (Excel, per track)
   ============================================================ */
const IMP = { trackId: null, rows: [], header: true, mapping: [], mode: 'add', fileName: '', parsed: false };
const FIELDS = [['', 'تجاهل'], ['name', 'الاسم'], ['code', 'الكود'], ['phone', 'تليفون'], ['guardian_phone', 'ولي الأمر'], ['notes', 'ملاحظات'], ['points', 'نقاط']];
const HEADER_HINTS = {
  name: ['الاسم', 'اسم', 'اسم الطالب', 'name', 'student', 'الطالب'],
  code: ['الكود', 'كود', 'code', 'id', 'الرقم', 'رقم'],
  phone: ['تليفون', 'هاتف', 'موبايل', 'phone', 'mobile', 'رقم التليفون'],
  guardian_phone: ['ولي الأمر', 'ولي الامر', 'الأب', 'guardian', 'parent', 'تليفون ولي الأمر'],
  notes: ['ملاحظات', 'ملاحظة', 'notes', 'note'],
  points: ['نقاط', 'النقاط', 'points', 'رصيد'],
};

routes.import = async () => {
  if (!has('import')) return `<div class="card"><div class="empty"><span class="big">!</span>مالكش صلاحية استيراد الطلاب</div></div>`;
  const tracks = await api('api_tracks'); S.tracks = tracks;
  if (!tracks.length) return `<div class="card"><div class="empty">اعمل فصل الأول</div></div>`;
  if (!IMP.trackId) IMP.trackId = tracks[0].id;
  return `
  <div class="card">
    <div class="card-title"><h3>استيراد طلاب فصل</h3><span class="eyebrow">إكسل</span></div>
    <div class="chips">${tracks.map(t => `<button class="chip ${t.id === IMP.trackId ? 'on' : ''}" data-imp-track="${t.id}">${esc(trackLabel(t))}</button>`).join('')}</div>
    <div class="mt">
      <input type="file" id="imp-file" accept=".xlsx,.xls,.csv" style="display:none">
      <button class="btn btn-gold btn-block" id="imp-pick">${IMP.fileName ? 'تغيير الملف' : 'اختار ملف الإكسل'}</button>
      <div class="hint center" id="imp-file-name">${esc(IMP.fileName || 'xlsx أو xls أو csv')}</div>
    </div>
  </div>
  <div id="imp-body">${IMP.parsed ? impMappingHTML() : ''}</div>
  <div class="mt2"></div>`;
};

document.addEventListener('click', async (e) => {
  const c = e.target.closest('[data-imp-track]');
  if (c) { IMP.trackId = Number(c.dataset.impTrack); render(); return; }
  if (e.target.id === 'imp-pick') {
    const fi = $('#imp-file');
    if (fi) { fi.value = ''; fi.click(); }
    return;
  }
  if (e.target.id === 'imp-run') runImport();
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'imp-file') {
    const file = e.target.files[0];
    if (!file) { toast('مفيش ملف اتختار', true); return; }
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' })
        .filter(r => r.some(c => String(c).trim() !== ''));
      if (!rows.length) return toast('الملف فاضي', true);
      const wide = Math.max(...rows.map(r => r.filter(c => String(c).trim() !== '').length));
      if (wide < 2) {
        IMP.parsed = false; IMP.rows = []; IMP.fileName = ''; IMP.mapping = [];
        const fi0 = $('#imp-file'); if (fi0) fi0.value = '';
        const fn0 = $('#imp-file-name'); if (fn0) fn0.textContent = 'xlsx أو xls أو csv';
        const body0 = $('#imp-body'); if (body0) body0.innerHTML = '';
        toast('الملف ده مش شكله قايمة طلاب — لازم يكون فيه عمودين على الأقل، زي الاسم والكود أو التليفون أو النقاط.', true);
        return;
      }
      IMP.rows = rows; IMP.fileName = file.name; IMP.parsed = true;
      const first = rows[0].map(c => String(c).trim());
      const looksHeader = first.some(c => Object.values(HEADER_HINTS).flat().some(h => c.toLowerCase() === h.toLowerCase() || (c.length < 20 && c.includes(h))));
      IMP.header = looksHeader;
      const dataRows = looksHeader ? rows.slice(1) : rows;
      const cols = Math.max(...rows.map(r => r.length));
      IMP.mapping = Array.from({ length: cols }, (_, i) => {
        if (looksHeader) {
          const h = first[i] || '';
          for (const [k, list] of Object.entries(HEADER_HINTS)) {
            if (list.some(x => h.toLowerCase().includes(x.toLowerCase()))) return k;
          }
        }
        return '';
      });
      if (!IMP.mapping.includes('name')) {
        // no header row: map by column position — الاسم | الكود | تليفون | ولي الأمر | نقاط
        const byPosition = ['name', 'code', 'phone', 'guardian_phone', 'points', 'notes'];
        IMP.mapping = Array.from({ length: cols }, (_, i) => byPosition[i] || '');
      }
      const body = $('#imp-body');
      if (body) { body.innerHTML = impMappingHTML(); }
      const fn = $('#imp-file-name'); if (fn) fn.textContent = file.name;
    } catch (err) { toast('مش قادر أقرا الملف: ' + err.message, true); }
  }
  if (e.target.matches('[data-map]')) {
    IMP.mapping[Number(e.target.dataset.map)] = e.target.value;
    const body = $('#imp-body'); if (body) body.innerHTML = impMappingHTML();
  }
  if (e.target.id === 'imp-mode') { IMP.mode = e.target.value; }
  if (e.target.id === 'imp-header') { IMP.header = e.target.checked; const body = $('#imp-body'); if (body) body.innerHTML = impMappingHTML(); }
});

function impDataRows() { return IMP.header ? IMP.rows.slice(1) : IMP.rows; }

function impMappingHTML() {
  const rows = impDataRows();
  const cols = Math.max(...IMP.rows.map(r => r.length));
  const mapped = rows.map(r => {
    const o = {};
    IMP.mapping.forEach((f, i) => { if (f) o[f] = String(r[i] == null ? '' : r[i]).trim(); });
    return o;
  }).filter(o => o.name);
  return `
  <div class="card mt">
    <div class="card-title"><h3>ترتيب الأعمدة</h3><span class="eyebrow">${rows.length} صف</span></div>
    <label class="check"><input type="checkbox" id="imp-header" ${IMP.header ? 'checked' : ''}><span class="lbl">الصف الأول عناوين أعمدة</span></label>
    <div class="mt">
      ${Array.from({ length: cols }, (_, i) => `
        <div class="row2" style="align-items:end">
          <div class="field" style="margin:0"><label>عمود ${i + 1}${IMP.header ? ': ' + esc(IMP.rows[0][i] || '') : ''}</label>
            <select class="input" data-map="${i}">${FIELDS.map(([k, l]) => `<option value="${k}" ${IMP.mapping[i] === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="small muted" style="padding-bottom:14px">${esc(String(rows[0] && rows[0][i] != null ? rows[0][i] : ''))}${rows[1] ? ' · ' + esc(String(rows[1][i] != null ? rows[1][i] : '')) : ''}</div>
        </div>`).join('')}
    </div>
    <div class="rule"></div>
    <div class="field"><label>الطريقة</label>
      <select class="input" id="imp-mode">
        <option value="add" ${IMP.mode === 'add' ? 'selected' : ''}>إضافة الجديد فقط</option>
        <option value="replace" ${IMP.mode === 'replace' ? 'selected' : ''}>استبدال</option>
      </select></div>
    <div class="card-title mt"><h3>معاينة</h3><span class="eyebrow">${mapped.length} طالب جاهز</span></div>
    <table class="tbl"><thead><tr><th>الاسم</th><th>الكود</th><th>تليفون</th><th>نقاط</th></tr></thead>
      <tbody>${mapped.slice(0, 6).map(m => `<tr><td>${esc(m.name || '')}</td><td>${esc(m.code || '')}</td><td>${esc(m.phone || '')}</td><td>${esc(m.points || '')}</td></tr>`).join('')}</tbody></table>
    <button class="btn btn-gold btn-block mt" id="imp-run" ${mapped.length ? '' : 'disabled'}>استيراد ${mapped.length} طالب في الفصل</button>
    <div id="imp-result" class="mt"></div>
  </div>`;
}

function countUniqueImportRows(rows) {
  const seen = new Set();
  let count = 0;
  for (const row of rows) {
    const name = String(row.name || '').trim();
    if (!name) continue;
    const code = String(row.code || '').trim().toLowerCase();
    if (code && seen.has(code)) continue;
    if (code) seen.add(code);
    count++;
  }
  return count;
}

async function runImport() {
  const rows = impDataRows().map(r => {
    const o = {};
    IMP.mapping.forEach((f, i) => { if (f) o[f] = String(r[i] == null ? '' : r[i]).trim(); });
    return o;
  }).filter(o => o.name);
  try {
    if (IMP.mode === 'replace') {
      const tracks = await api('api_tracks');
      const track = tracks.find(t => Number(t.id) === Number(IMP.trackId));
      if (!track) throw new Error('الفصل مش متاح ليك');
      const oldCount = Number(track.students_all ?? track.students ?? 0);
      const newCount = countUniqueImportRows(rows);
      const message = `هيتمسح ${oldCount} طالب من الفصل «${track.name}» مع حضورهم ونقاطهم، وهيدخل ${newCount} طالب من الملف. متأكد؟`;
      if (!confirm(message)) return;
    }
    const out = await api('api_import', { p_track_id: IMP.trackId, p_rows: rows, p_mode: IMP.mode });
    $('#imp-result').innerHTML = `<div class="card" style="background:rgba(87,167,115,.08)">
      <div class="pill-row"><span class="badge ok">جديد ${out.inserted}</span>
      <span class="badge">محدّث ${out.updated}</span><span class="badge bad">متخطى ${out.skipped}</span></div>
      ${(out.errors || []).length ? `<div class="small muted mt">${out.errors.slice(0, 5).map(e => 'صف ' + e.row + ': ' + esc(e.message)).join('<br>')}</div>` : ''}
    </div>`;
    toast('خلص الاستيراد');
    const fi = $('#imp-file'); if (fi) fi.value = '';
  } catch (err) { toast(err.message, true); }
}

/* ============================================================
   reports
   ============================================================ */
const REP = { trackId: 0, from: '', to: '' };
routes.reports = async () => {
  const tracks = await api('api_tracks'); S.tracks = tracks;
  const to = REP.to || todayISO();
  const from = REP.from || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  REP.from = from; REP.to = to;
  const d = await api('api_reports', { p_track_id: REP.trackId || null, p_from: from, p_to: to });
  return `
  <div class="card">
    <div class="card-title"><h3>التقارير</h3><span class="eyebrow">${esc(fmtShort(from))} — ${esc(fmtShort(to))}</span></div>
    <div class="row2">
      <div class="field" style="margin:0"><label>من</label><input class="input" type="date" id="rep-from" value="${from}"></div>
      <div class="field" style="margin:0"><label>إلى</label><input class="input" type="date" id="rep-to" value="${to}"></div>
    </div>
    <div class="chips mt">${[{ id: 0, name: 'الكل' }, ...tracks].map(t => `<button class="chip ${REP.trackId === t.id ? 'on' : ''}" data-rep-track="${t.id}">${esc(t.id ? trackLabel(t) : t.name)}</button>`).join('')}</div>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>الاجتماعات</h3><span class="eyebrow">${d.meetings.length}</span></div>
    ${d.meetings.length ? `<table class="tbl"><thead><tr><th>التاريخ</th><th>الفصل</th><th>حاضر</th><th>غائب</th></tr></thead>
      <tbody>${d.meetings.map(m => `<tr><td>${esc(fmtShort(m.meeting_date))}</td><td>${esc(m.track_name)}<div class="m small muted">${esc(typeLabel(m.kind))}</div></td>
        <td>${m.present + m.late}</td><td>${m.absent}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">مفيش اجتماعات في الفترة دي</div>'}
  </div>
  <div class="card mt">
    <div class="card-title"><h3>نسب الحضور</h3><span class="eyebrow">${d.students.length} طالب</span></div>
    ${d.students.length ? `<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>الطالب</th><th>قداس</th><th>طابور</th><th>حصة</th><th>غياب</th><th>%</th></tr></thead>
      <tbody>${d.students.map(s => `<tr><td>${esc(s.name)}</td><td>${s.mass}</td><td>${s.assembly}</td><td>${s.class}</td><td>${s.absent}</td>
        <td><span class="badge ${s.pct >= 75 ? 'ok' : s.pct >= 50 ? '' : 'bad'}">${s.pct}%</span></td></tr>`).join('')}</tbody></table></div>`
      : '<div class="empty">مفيش بيانات</div>'}
  </div>
  <div class="mt2"></div>`;
};

document.addEventListener('click', (e) => {
  const c = e.target.closest('[data-rep-track]');
  if (c) { REP.trackId = Number(c.dataset.repTrack); render(); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'rep-from') { REP.from = e.target.value; render(); }
  if (e.target.id === 'rep-to') { REP.to = e.target.value; render(); }
});

/* ============================================================
   audit — who recorded attendance
   ============================================================ */
routes.audit = async () => {
  const to = todayISO();
  const from = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const d = await api('api_audit', { p_from: from, p_to: to });
  return `
  <div class="card">
    <div class="card-title"><h3>مراجعة التسجيل</h3><span class="eyebrow">آخر ٣٠ يوم</span></div>
    <div class="small muted">كل تسجيل حضور محفوظ باسم اللي سجّله.</div>
    <div class="rule"></div>
    <div class="rows">${d.servants.map(s => `
      <div class="row"><div class="avatar">${esc(initials(s.full_name))}</div>
        <div class="main"><div class="t">${esc(s.full_name)} ${s.role === 'admin' ? '<span class="badge">مسؤول</span>' : ''}</div>
          <div class="m">${s.records ? 'آخر تسجيل ' + esc(fmtShort(s.last_at)) : 'لسه مسجّلش حاجة'}</div></div>
        <span class="badge ${s.records ? 'ok' : 'bad'}">${s.records} تسجيل</span></div>`).join('')}</div>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>مين سجّل كل اجتماع</h3><span class="eyebrow">${d.meetings.length}</span></div>
    ${d.meetings.length ? `<table class="tbl"><thead><tr><th>التاريخ</th><th>الفصل</th><th>سجّله</th></tr></thead>
      <tbody>${d.meetings.map(m => `<tr><td>${esc(fmtShort(m.meeting_date))}</td><td>${esc(m.track_name)}</td>
        <td>${esc(m.recorded_by || '—')}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">مفيش تسجيلات</div>'}
  </div>
  <div class="mt2"></div>`;
};

/* ============================================================
   settings
   ============================================================ */
routes.settings = async () => {
  const st = S.settings || {};
  const rules = st.points_rules || {};
  return `
  <div class="card">
    <div class="card-title"><h3>إعدادات المدرسة</h3><span class="eyebrow">${S.me.role === 'admin' ? 'مسؤول' : 'خادم'}</span></div>
    <form id="school-form">
      <div class="field"><label>اسم المدرسة</label><input class="input" name="name" value="${esc(st.name || 'مدرسة سكولا')}" ${S.me.role === 'admin' ? '' : 'disabled'}></div>
      <div class="field"><label>نقاط كل نوع حضور</label>
        <div class="small muted" style="margin-bottom:8px">كل نوع بيتحسب لوحده: حاضر، متأخر، غائب، إذن.</div>
        ${TYPES.map(t => {
          const r = rules[t.key] || {};
          return `<div class="card" style="padding:12px;background:rgba(255,255,255,.02);box-shadow:none;margin-bottom:10px">
            <div class="small" style="color:var(--gold2);font-weight:700;margin-bottom:8px">${esc(t.label)}</div>
            <div class="row2">
              <div class="field" style="margin:0"><label class="small">حاضر</label><input class="input" name="${t.key}_present" type="number" value="${r.present ?? 0}" ${S.me.role === 'admin' ? '' : 'disabled'}></div>
              <div class="field" style="margin:0"><label class="small">متأخر</label><input class="input" name="${t.key}_late" type="number" value="${r.late ?? 0}" ${S.me.role === 'admin' ? '' : 'disabled'}></div>
            </div>
            <div class="row2 mt">
              <div class="field" style="margin:0"><label class="small">غائب</label><input class="input" name="${t.key}_absent" type="number" value="${r.absent ?? 0}" ${S.me.role === 'admin' ? '' : 'disabled'}></div>
              <div class="field" style="margin:0"><label class="small">إذن</label><input class="input" name="${t.key}_excused" type="number" value="${r.excused ?? 0}" ${S.me.role === 'admin' ? '' : 'disabled'}></div>
            </div>
          </div>`;
        }).join('')}
      </div>
      ${S.me.role === 'admin' ? '<button class="btn btn-gold btn-block" type="submit">حفظ الإعدادات</button>' : ''}
    </form>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>كلمة السر</h3><span class="eyebrow">${esc(S.me.username)}</span></div>
    <form id="pass-form">
      <div class="field"><label>كلمة السر الحالية</label><input class="input" name="old" type="password" required></div>
      <div class="field"><label>الجديدة</label><input class="input" name="new" type="password" required></div>
      <button class="btn btn-soft btn-block" type="submit">تغيير كلمة السر</button>
    </form>
  </div>
  <div class="card mt">
    <div class="card-title"><h3>الحساب</h3></div>
    <div class="small muted">${esc(S.me.full_name)} · ${esc(S.me.username)} · ${S.me.role === 'admin' ? 'مسؤول' : 'خادم'}</div>
    <button class="btn btn-danger btn-block mt" data-act="logout">تسجيل الخروج</button>
  </div>
  <div class="mt2"></div>`;
};

document.addEventListener('submit', async (e) => {
  const form = e.target.closest ? e.target.closest('form') : null;
  if (form && form.getAttribute('id') === 'school-form') {
    e.preventDefault();
    const f = new FormData(form);
    try {
      const rules = {};
      TYPES.forEach(t => {
        rules[t.key] = {
          present: Number(f.get(t.key + '_present') || 0), late: Number(f.get(t.key + '_late') || 0),
          absent: Number(f.get(t.key + '_absent') || 0), excused: Number(f.get(t.key + '_excused') || 0),
        };
      });
      const out = await api('api_settings_save', { p_settings: { name: f.get('name'), points_rules: rules } });
      S.settings = out.settings; toast('اتحفظت الإعدادات'); render();
    } catch (err) { toast(err.message, true); }
  }
  if (form && form.getAttribute('id') === 'pass-form') {
    e.preventDefault();
    const f = new FormData(form);
    try { await api('api_change_password', { p_old: f.get('old'), p_new: f.get('new') }); toast('اتغيرت كلمة السر'); form.reset(); }
    catch (err) { toast(err.message, true); }
  }
});

/* boot */
(async function boot() {
  if (S.token) {
    try {
      const me = await api('api_me'); S.me = me.staff; S.settings = me.settings || {};
      if (ENTRY === 'serve' && S.me.role === 'admin') { location.href = 'admin.html'; return; }
      if (ENTRY === 'admin' && S.me.role !== 'admin') { location.href = 'serve.html'; return; }
    }
    catch (e) { S.token = null; localStorage.removeItem('skola_token'); }
  }
  render();
})();
