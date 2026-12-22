/**
 * Обхід квартир — Google Apps Script Web App у таблиці «ПО2 · Обхід» (приватна таблиця власника).
 *
 * Сторінка po2.kyiv.ua/obhid/ шле сюди POST (text/plain, JSON):
 *  • {action:'join', name, sec, phone, apt}  — заявка добровольця. Новий рядок у «Добровольці» зі «Схвалено = ні»
 *    і особистим кодом (колонка «Код»). Код повертається в браузер людини, лист — власнику таблиці.
 *  • {action:'me', code}                     — стан людини: чекає / запас / група. Схваленим — телефони своєї групи
 *    і квартири лише своїх поверхів (номер, поверх, площа, ДАХ, відмітки). ПІБ власників у таблиці немає взагалі.
 *  • {action:'visit', code, n, s, told, react, rozt, note} — відмітка обходу, лише для квартир своєї групи.
 *  • {action:'teams', code}                  — хто вже в групах, де є місце (лише ім'я з першою літерою прізвища й під'їзд).
 *  • {action:'with', code, k}               — «хочу йти з цією людиною»: k = група «під'їзд-номер», напр. «4-1».
 *    Схваленого одразу переводить у ту групу (якщо там менше 3), несхваленому запам'ятовує вибір до схвалення.
 *  • {action:'more', code}                   — кнопка «Ще поверх»: групі додається найближчий вільний поверх
 *    (спершу свій під'їзд, де ще є не відвідані квартири й немає іншої групи). Рядок у «Запити» з «Поверхи».
 *    O.autoFloor = true — видається одразу; false — чекає «так» у «Видати» від власника (і лист йому).
 *    Власник може й сам додати рядок у «Запити»: секція/група, «Секція блоку» + «Зона блоку» (ціла зона)
 *    або «Секція блоку» + «Поверхи» (напр. «14, 15»), і «так» у «Видати».
 *
 * Схвалення: власник ставить «так» у колонці «Схвалено». Тоді людина потрапляє в групу, яку обрала («Разом з»),
 * або сама отримує групу свого під'їзду (2–3 людини, до 3 груп на під'їзд; далі «0» = запас).
 * Група = «під'їзд-номер» (4-1 — під'їзд 4, група 1): група обходить поверхи цього під'їзду, учасники можуть бути
 * з різних під'їздів. Просто «1» = група 1 свого під'їзду. Групу можна змінити вручну. Розгортання — README.md поруч.
 */

const O = {
  vols: 'Добровольці', apts: 'Квартири', visits: 'Відмітки', log: 'Журнал', req: 'Запити',
  reqHead: ['Коли', 'Секція групи', 'Група', 'Хто просить', 'Секція блоку', 'Зона блоку', 'Видати', 'Примітка', 'Поверхи'],
  openAll: true, // кожен схвалений бачить і відмічає всі квартири всіх під'їздів (без ПІБ); false — лише поверхи своєї групи
  autoFloor: true, // «Ще поверх» видається одразу; false — чекає твого «так» у «Видати»
  volHead: ['Подано', "Ім'я", 'Секція', 'Телефон', 'Квартира', 'Схвалено', 'Група', 'Код', 'Примітка', 'Разом з', 'Посилання'],
  link: 'https://po2.kyiv.ua/obhid/#k=',
  aptHead: ['№', 'Секція', 'Поверх', 'Площа', 'ДАХ', 'Розтермінування', 'Група'],
  visHead: ['№', 'Секція', 'Статус', 'Що розповіли', 'Реакція', 'Розтермінування', 'Нотатка', 'Хто', 'Коли'],
  logHead: ['Коли', 'Хто', '№', 'Статус', 'Що розповіли', 'Реакція', 'Розтермінування', 'Нотатка'],
  groups: 3, min: 2, max: 3,
  joinPerHour: 30, codePerHour: 300,
};
const ST = { reg: 'Зареєструвались', talk: 'Поговорили', work: 'Відкрили робітники', closed: 'Закрито', back: 'Повернутись', tenant: 'Квартиранти передадуть' };
const TOLD = { ohor: 'Охорона', cam: 'Камери', inv: 'Інвертори', yard: 'Доступ до двору', tar: 'Тарифи', bar: 'Шлагбауми', dah: 'Як зареєструватись у ДАХ' };
const REACT = { pos: 'Підтримує', think: 'Подумає', indiff: 'Байдуже', neg: 'Проти' };

function doGet() {
  return HtmlService.createHtmlOutput('<p style="font:16px sans-serif;padding:24px">Запис в обхід — на <a href="https://po2.kyiv.ua/obhid/">po2.kyiv.ua/obhid</a>.</p>');
}

function doPost(e) {
  let f;
  try { f = JSON.parse(e.postData.contents); } catch (err) { return json_({ ok: false, error: 'Не вдалося прочитати запит' }); }
  if (f.website) return json_({ ok: true, code: '' }); // приманка для ботів
  try {
    if (f.action === 'join') return json_(join_(f));
    if (f.action === 'me') return json_(me_(f));
    if (f.action === 'visit') return json_(visit_(f));
    if (f.action === 'more') return json_(more_(f));
    if (f.action === 'teams') return json_(teams_(f));
    if (f.action === 'with') return json_(with_(f));
    return json_({ ok: false, error: 'Невідома дія' });
  } catch (err) {
    return json_({ ok: false, error: 'Помилка на сервері, спробуйте ще раз' });
  }
}

// ---------- заявка
function join_(f) {
  const s = (k, n) => String(f[k] || '').trim().replace(/\s+/g, ' ').slice(0, n);
  const name = safe_(s('name', 60)), sec = s('sec', 1), phone = s('phone', 20), apt = s('apt', 6).replace(/\D/g, '');
  if (name.length < 2) return { ok: false, error: "Вкажіть ім'я та прізвище" };
  if (['1', '2', '3', '4'].indexOf(sec) < 0) return { ok: false, error: "Оберіть під'їзд" };
  if (phone.replace(/\D/g, '').length < 9 || !/^[0-9+()\- ]+$/.test(phone)) return { ok: false, error: 'Перевірте номер телефону' };
  if (!limit_('join', O.joinPerHour) || !limit_('join_' + norm_(phone), 3)) return { ok: false, error: 'Забагато заявок. Спробуйте за годину.' };

  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  const code = Utilities.getUuid().replace(/-/g, '');
  let row, note = '';
  try {
    const sh = sheet_(O.vols, O.volHead), rows = data_(sh);
    const dup = rows.findIndex((r) => norm_(r[3]) && norm_(r[3]) === norm_(phone));
    if (dup >= 0) note = '⚠ цей телефон уже є в рядку ' + (dup + 2);
    row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 11).setNumberFormats([['dd.MM.yyyy HH:mm', '@', '@', '@', '@', '@', '@', '@', '@', '@', '@']])
      .setValues([[new Date(), name, sec, safe_(phone), apt, 'ні', '', code, note, '', O.link + code]]).setBackground('#fff4d6');
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  try {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "ПО2 · Обхід: заявка — " + name + ", під'їзд " + sec,
      "Нова заявка в обхід з po2.kyiv.ua/obhid/\n\n" + name + "\nПід'їзд " + sec + (apt ? ', кв. ' + apt : '') + '\nТелефон: ' + phone +
      (note ? '\n' + note : '') + '\n\nЩоб схвалити, постав «так» у колонці «Схвалено» (рядок ' + row + '). Група призначиться сама.\n' +
      'Особисте посилання людини — у колонці «Посилання».\n' +
      SpreadsheetApp.getActive().getUrl());
  } catch (err) {} // без дозволу на пошту заявка все одно збережена
  return { ok: true, code: code };
}

// ---------- стан людини
function me_(f) {
  const code = String(f.code || '').replace(/[^0-9a-f]/gi, '');
  if (code.length < 20) return { ok: false, error: 'unknown' };
  if (!limit_('code_' + code, O.codePerHour)) return { ok: false, error: 'Забагато запитів, спробуйте пізніше' };
  const v = findVol_(code);
  if (!v) return { ok: false, error: 'unknown' };
  const me = { name: v.r[1], sec: String(v.r[2]), apt: String(v.r[4] || ''), phone: String(v.r[3]), with: withLabel_(v.r[9]) };
  if (!isYes_(v.r[5])) return { ok: true, status: 'pending', me: me };
  let t = teamOf_(v.r);
  if (t === null) t = assign_(v.i);
  if (O.openAll) {
    const vols = data_(sheet_(O.vols, O.volHead)), vis = visitsMap_();
    if (t && t.g) { me.grp = t.g; me.tsec = t.s; }
    const group = t && t.g ? vols.filter((r) => isYes_(r[5]) && same_(teamOf_(r), t))
      .map((r) => ({ name: String(r[1]), phone: String(r[3]), apt: String(r[4] || ''), sec: String(r[2]) }))
      : [{ name: String(v.r[1]), phone: String(v.r[3]), apt: String(v.r[4] || ''), sec: String(v.r[2]) }];
    const list = data_(sheet_(O.apts, O.aptHead)).map((r) => {
      const n = String(r[0]), x = vis[n];
      return { n: n, sec: String(r[1]), fl: Number(r[2]) || null, area: Number(r[3]) || 0, dah: String(r[4] || ''), fund: isYes_(r[5]), extra: false, v: x ? x.v : null };
    });
    return { ok: true, status: 'ok', all: true, me: me, group: group, apts: list, req: '' };
  }
  if (!t || !t.g) return { ok: true, status: 'reserve', me: me };
  const g = t.g;
  me.grp = g; me.tsec = t.s;

  const vols = data_(sheet_(O.vols, O.volHead));
  const group = vols.filter((r) => isYes_(r[5]) && same_(teamOf_(r), t))
    .map((r) => ({ name: String(r[1]), phone: String(r[3]), apt: String(r[4] || ''), sec: String(r[2]) }));
  const blocks = blocksOf_(t.s, g);
  const has = (r) => blocks.some((b) => inBlock_(b, r));
  const apts = data_(sheet_(O.apts, O.aptHead)).filter(has);
  const vis = visitsMap_();
  const list = apts.map((r) => {
    const n = String(r[0]), x = vis[n], own = String(r[1]) === t.s && Number(r[6]) === g;
    return { n: n, sec: String(r[1]), fl: Number(r[2]) || null, area: Number(r[3]) || 0, dah: String(r[4] || ''), fund: isYes_(r[5]), extra: !own, v: x ? x.v : null };
  });
  return { ok: true, status: 'ok', me: me, group: group, apts: list, req: pendingReq_(t.s, g) ? 'pending' : '' };
}

// ---------- відмітка
function visit_(f) {
  const code = String(f.code || '').replace(/[^0-9a-f]/gi, '');
  if (!limit_('code_' + code, O.codePerHour)) return { ok: false, error: 'Забагато запитів, спробуйте пізніше' };
  const v = findVol_(code);
  if (!v || !isYes_(v.r[5])) return { ok: false, error: 'Запис ще не схвалено' };
  const t = teamOf_(v.r), n = String(f.n || '').replace(/\D/g, '');
  if (!O.openAll && (!t || !t.g)) return { ok: false, error: 'Ти поки в запасі' };
  const apt = data_(sheet_(O.apts, O.aptHead)).find((r) => String(r[0]) === n);
  const sec = apt ? String(apt[1]) : '';
  if (!apt) return { ok: false, error: 'Такої квартири немає' };
  if (!O.openAll && !blocksOf_(t.s, t.g).some((b) => inBlock_(b, apt))) return { ok: false, error: 'Ця квартира не твоєї групи' };

  const s = ST[f.s] ? ST[f.s] : '';
  const told = (Array.isArray(f.told) ? f.told : []).filter((k) => TOLD[k]).map((k) => TOLD[k]).join(', ');
  const react = REACT[f.react] || '';
  const rozt = f.rozt === 'no' ? 'ні' : /^20[2-4]\d$/.test(String(f.rozt || '')) ? String(f.rozt) : '';
  const note = safe_(String(f.note || '').trim().slice(0, 300));
  const who = String(v.r[1]), now = new Date();

  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_(O.visits, O.visHead), rows = data_(sh);
    const i = rows.findIndex((r) => String(r[0]) === n);
    const row = i >= 0 ? i + 2 : sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 9).setNumberFormats([['@', '@', '@', '@', '@', '@', '@', '@', 'dd.MM.yyyy HH:mm']])
      .setValues([[n, sec, s, told, react, rozt, note, who, now]]);
    const lg = sheet_(O.log, O.logHead), lr = lg.getLastRow() + 1;
    lg.getRange(lr, 1, 1, 8).setNumberFormats([['dd.MM.yyyy HH:mm', '@', '@', '@', '@', '@', '@', '@']])
      .setValues([[now, who, n, s, told, react, rozt, note]]);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  return { ok: true, v: visitObj_([n, sec, s, told, react, rozt, note, who, now]) };
}

// ---------- ще квартири
// блоки групи: свій { s, z } + видані в «Запити» («Видати = так»): ціла зона { s, z } або поверхи { s, fl: [..] }
function floorsOf_(x) { return String(x || '').split(/[^0-9]+/).filter(String).map(Number); }
function blocksOf_(sec, g) {
  const out = [{ s: sec, z: g, fl: null }];
  data_(sheet_(O.req, O.reqHead)).forEach((r) => {
    if (String(r[1]) !== sec || Number(r[2]) !== g || !isYes_(r[6]) || r[4] === '') return;
    const fl = floorsOf_(r[8]);
    if (fl.length) out.push({ s: String(r[4]), z: null, fl: fl });
    else if (Number(r[5]) >= 1) out.push({ s: String(r[4]), z: Number(r[5]), fl: null });
  });
  return out;
}
function inBlock_(b, apt) { return String(apt[1]) === b.s && (b.fl ? b.fl.indexOf(Number(apt[2])) >= 0 : Number(apt[6]) === b.z); }
function pendingReq_(sec, g) {
  return data_(sheet_(O.req, O.reqHead)).some((r) => String(r[1]) === sec && Number(r[2]) === g && String(r[6]).trim() === '');
}
function more_(f) {
  const code = String(f.code || '').replace(/[^0-9a-f]/gi, '');
  if (!limit_('code_' + code, O.codePerHour)) return { ok: false, error: 'Забагато запитів, спробуйте пізніше' };
  const v = findVol_(code);
  if (!v || !isYes_(v.r[5])) return { ok: false, error: 'Запис ще не схвалено' };
  const t = teamOf_(v.r);
  if (!t || !t.g) return { ok: false, error: 'Ти поки в запасі' };
  const g = t.g, sec = t.s;
  if (!limit_('more_' + sec + '_' + g, 15)) return { ok: false, error: 'Забагато запитів, спробуйте пізніше' };

  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  let pick = null, row;
  try {
    if (!O.autoFloor && pendingReq_(sec, g)) return { ok: true, req: 'pending' };
    const apts = data_(sheet_(O.apts, O.aptHead)), vis = visitsMap_(), vols = data_(sheet_(O.vols, O.volHead));
    const reqs = data_(sheet_(O.req, O.reqHead));
    // зайняте: зони, де є група; поверхи й зони, видані або запитані іншими; усе, що вже є в нашій групи
    const zone = {}, floor = {};
    vols.forEach((r) => { const tt = teamOf_(r); if (isYes_(r[5]) && tt && tt.g) zone[tt.s + ':' + tt.g] = 1; });
    reqs.forEach((r) => {
      if (r[4] === '' || /^(ні|no|false|0)$/i.test(String(r[6]).trim())) return;
      const fl = floorsOf_(r[8]);
      if (fl.length) fl.forEach((x) => (floor[String(r[4]) + ':' + x] = 1)); else if (Number(r[5]) >= 1) zone[String(r[4]) + ':' + Number(r[5])] = 1;
    });
    const mine = blocksOf_(sec, g), myFl = {};
    apts.forEach((r) => { if (mine.some((b) => inBlock_(b, r)) && String(r[1]) === sec) myFl[Number(r[2])] = 1; });
    const near = Object.keys(myFl).map(Number);
    const todo = {};
    apts.forEach((r) => {
      const s = String(r[1]), fl = Number(r[2]), x = vis[String(r[0])];
      if (!fl || zone[s + ':' + Number(r[6])] || floor[s + ':' + fl] || mine.some((b) => inBlock_(b, r))) return;
      const own = String(r[4]) === 'власник' && !isYes_(r[5]);
      if (!own && !(x && x.v.s && x.v.s !== 'back')) todo[s + ':' + fl] = (todo[s + ':' + fl] || 0) + 1;
    });
    Object.keys(todo).forEach((k) => {
      const [s, fl] = k.split(':'), n = Number(fl);
      const dist = s === sec && near.length ? Math.min.apply(null, near.map((x) => Math.abs(x - n))) : 999;
      const score = [s === sec ? 0 : 1, dist, Number(s), n];
      let better = !pick;
      for (let i = 0; !better && i < score.length; i++) { if (score[i] !== pick.score[i]) { better = score[i] < pick.score[i]; break; } }
      if (better) pick = { s: s, fl: n, n: todo[k], score: score };
    });
    if (!pick) return { ok: false, error: 'Вільних поверхів не лишилось. Напиши ініціативній групі.' };
    const sh = sheet_(O.req, O.reqHead);
    row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, 9).setNumberFormats([['dd.MM.yyyy HH:mm', '@', '@', '@', '@', '@', '@', '@', '@']])
      .setValues([[new Date(), sec, String(g), String(v.r[1]), pick.s, '', O.autoFloor ? 'так' : '', 'ще поверх: ' + pick.n + ' не відвіданих' + (O.autoFloor ? ', видано одразу' : ''), String(pick.fl)]])
      .setBackground(O.autoFloor ? null : '#fff4d6');
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  if (!O.autoFloor) {
    try {
      MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "ПО2 · Обхід: група " + sec + '-' + g + ' просить ще поверх',
        v.r[1] + " просить ще поверх для групи " + sec + '-' + g + ".\nПропоную: під'їзд " + pick.s + ', ' + pick.fl + ' поверх (' + pick.n + ' не відвіданих).\n' +
        'Аркуш «Запити», рядок ' + row + ': за потреби зміни «Секція блоку» / «Поверхи», потім «так» у «Видати». «ні» — відмовити.\n' + SpreadsheetApp.getActive().getUrl());
    } catch (err) {}
    return { ok: true, req: 'pending' };
  }
  return { ok: true, req: '', got: { s: pick.s, fl: pick.fl } };
}

// ---------- групи
// група = { s: під'їзд, поверхи якого обходить, g: 1..3 }; g = 0 — запас
function teamOf_(r) {
  const t = String(r[6]).trim().replace(/\s+/g, '');
  if (t === '') return null;
  let m = t.match(/^[ПпPp]?([1-4])[-–/.·:]+[гГgG]?([0-3])$/);
  if (m) return { s: m[1], g: Number(m[2]) };
  m = t.match(/^([0-3])$/);
  return m ? { s: String(r[2]), g: Number(m[1]) } : null;
}
function same_(a, b) { return !!(a && b && a.g && a.s === b.s && a.g === b.g); }
function key_(t) { return t.g ? t.s + '-' + t.g : '0'; }
function size_(rows, t, skip) { return rows.filter((r, i) => i !== skip && isYes_(r[5]) && same_(teamOf_(r), t)).length; }
// «Разом з»: «4-1 · Юлія П.» → { s:'4', g:1 }
function withTeam_(x) { const m = String(x || '').match(/^\s*([1-4])-([1-3])\b/); return m ? { s: m[1], g: Number(m[2]) } : null; }
function withLabel_(x) { return String(x || '').replace(/^\s*[1-4]-[1-3]\s*·?\s*/, '').trim(); }
function short_(name) { const w = String(name).trim().split(/\s+/); return w[0] + (w[1] ? ' ' + w[1][0] + '.' : ''); }

// стабільний розподіл серед схвалених свого під'їзду: група з 1 людиною → нова група → доповнення до 3 → 0 (запас)
function pickGroup_(rows, sec, skip) {
  const c = [0, 0, 0, 0];
  for (let g = 1; g <= O.groups; g++) c[g] = size_(rows, { s: sec, g: g }, skip);
  for (let g = 1; g <= O.groups; g++) if (c[g] > 0 && c[g] < O.min) return g;
  for (let g = 1; g <= O.groups; g++) if (c[g] === 0) return g;
  let b = 0;
  for (let g = 1; g <= O.groups; g++) if (c[g] < O.max && (!b || c[g] < c[b])) b = g;
  return b;
}
function assign_(i, noLock) {
  const lock = noLock ? null : LockService.getScriptLock(); if (lock) lock.waitLock(20000);
  try {
    const sh = sheet_(O.vols, O.volHead), rows = data_(sh), r = rows[i];
    const cur = teamOf_(r);
    if (cur !== null || !isYes_(r[5])) return cur;
    const w = withTeam_(r[9]);
    let t;
    if (w && size_(rows, w, i) > 0 && size_(rows, w, i) < O.max) t = w;
    else { const sec = String(r[2]); t = { s: sec, g: pickGroup_(rows, sec, i) }; }
    sh.getRange(i + 2, 7).setNumberFormat('@').setValue(key_(t));
    sh.getRange(i + 2, 1, 1, 9).setBackground(null);
    SpreadsheetApp.flush();
    return t;
  } finally { if (lock) lock.releaseLock(); }
}

// ---------- з ким іти
function codeVol_(f) {
  const code = String(f.code || '').replace(/[^0-9a-f]/gi, '');
  if (code.length < 20) return null;
  if (!limit_('code_' + code, O.codePerHour)) return { limited: true };
  return findVol_(code);
}
// групи, де є місце: лише ім'я з першою літерою прізвища й під'їзд, без телефонів
function teams_(f) {
  const v = codeVol_(f);
  if (!v) return { ok: false, error: 'unknown' };
  if (v.limited) return { ok: false, error: 'Забагато запитів, спробуйте пізніше' };
  const mine = isYes_(v.r[5]) ? teamOf_(v.r) : null, T = {};
  data_(sheet_(O.vols, O.volHead)).forEach((r) => {
    const t = teamOf_(r);
    if (!isYes_(r[5]) || !t || !t.g) return;
    const k = key_(t);
    (T[k] = T[k] || { k: k, s: t.s, g: t.g, people: [] }).people.push({ name: short_(r[1]), sec: String(r[2]) });
  });
  const list = Object.keys(T).map((k) => T[k]).filter((x) => x.people.length < O.max && !same_(x, mine))
    .sort((a, b) => a.s.localeCompare(b.s) || a.g - b.g);
  return { ok: true, teams: list, max: O.max };
}
function with_(f) {
  const v = codeVol_(f);
  if (!v) return { ok: false, error: 'unknown' };
  if (v.limited || !limit_('with_' + v.r[7], 20)) return { ok: false, error: 'Забагато запитів, спробуйте пізніше' };
  const k = String(f.k || '').trim();
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = sheet_(O.vols, O.volHead), rows = data_(sh), i = rows.findIndex((r) => String(r[7]) === String(v.r[7]));
    if (i < 0) return { ok: false, error: 'unknown' };
    const r = rows[i], row = i + 2, yes = isYes_(r[5]);
    if (!k) { // «нехай підбере ініціативна група»
      if (yes) return { ok: false, error: 'Ти вже в групі. Щоб змінити, обери людину зі списку.' };
      sh.getRange(row, 10).setNumberFormat('@').setValue('');
      SpreadsheetApp.flush();
      return { ok: true, with: '' };
    }
    const t = withTeam_(k);
    if (!t) return { ok: false, error: 'Невідома група' };
    const n = size_(rows, t, i);
    if (!n) return { ok: false, error: 'У цій групі вже нікого немає. Онови список.' };
    if (n >= O.max) return { ok: false, error: 'У цій групі вже ' + O.max + ' людини. Обери іншу.' };
    const names = rows.filter((x, j) => j !== i && isYes_(x[5]) && same_(teamOf_(x), t)).map((x) => short_(x[1])).join(', ');
    const label = key_(t) + ' · ' + names;
    sh.getRange(row, 10).setNumberFormat('@').setValue(safe_(label));
    if (yes) sh.getRange(row, 7).setNumberFormat('@').setValue(key_(t));
    SpreadsheetApp.flush();
    return { ok: true, with: names, moved: yes };
  } finally { lock.releaseLock(); }
}

/** Проста тригер-функція: «так» у «Схвалено» одразу призначає групу; «ні» — знімає її. */
function onEdit(e) {
  const sh = e && e.range && e.range.getSheet();
  if (!sh || sh.getName() !== O.vols || e.range.getColumn() !== 6 || e.range.getRow() < 2 || e.range.getNumRows() !== 1) return;
  const i = e.range.getRow() - 2;
  if (isYes_(e.range.getValue())) assign_(i, true);
  else { sh.getRange(i + 2, 7).setValue(''); }
}

// ---------- допоміжне
function findVol_(code) {
  const rows = data_(sheet_(O.vols, O.volHead));
  const i = rows.findIndex((r) => String(r[7]) === code);
  return i < 0 ? null : { i: i, r: rows[i] };
}
function visitsMap_() {
  const m = {};
  data_(sheet_(O.visits, O.visHead)).forEach((r) => { m[String(r[0])] = { v: visitObj_(r) }; });
  return m;
}
function visitObj_(r) {
  const back = (o, t) => Object.keys(o).find((k) => o[k] === t) || '';
  return { s: back(ST, String(r[2])), told: String(r[3] || '').split(/,\s*/).map((t) => back(TOLD, t)).filter(String),
    react: back(REACT, String(r[4])), rozt: r[5] === 'ні' ? 'no' : String(r[5] || ''), note: String(r[6] || ''), by: String(r[7] || ''),
    at: r[8] instanceof Date ? r[8].getTime() : 0 };
}
// текст, що починається з = + - @, Таблиці сприйняли б як формулу
function safe_(x) { return /^[=+\-@]/.test(x) ? "'" + x : x; }
function isYes_(x) { return /^(так|yes|true|1|✅)$/i.test(String(x).trim()) || x === true; }
function norm_(s) { return String(s || '').replace(/\D/g, '').replace(/^380/, '0').replace(/^80/, '0'); }
function data_(sh) { const n = sh.getLastRow() - 1; return n > 0 ? sh.getRange(2, 1, n, sh.getLastColumn()).getValues() : []; }
function sheet_(name, head) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name); sh.appendRow(head); sh.getRange(1, 1, 1, head.length).setFontWeight('bold'); sh.setFrozenRows(1); }
  return sh;
}
function limit_(key, max) {
  const c = CacheService.getScriptCache(), k = 'rl_' + key, n = Number(c.get(k) || 0);
  if (n >= max) return false;
  c.put(k, String(n + 1), 3600);
  return true;
}
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

/** Запусти один раз (і ще раз після оновлення коду): аркуші з заголовками, списки «так/ні», прихована колонка «Код»,
 *  нові колонки «Разом з» і «Посилання» та посилання для тих, хто вже записався. */
function setup() {
  const v = sheet_(O.vols, O.volHead); sheet_(O.apts, O.aptHead); sheet_(O.visits, O.visHead); sheet_(O.log, O.logHead);
  sheet_(O.req, O.reqHead).getRange(1, 1, 1, O.reqHead.length).setValues([O.reqHead]).setFontWeight('bold');
  sheet_(O.req, O.reqHead).getRange('G2:G').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['так', 'ні'], true).build());
  v.getRange('F2:F').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['так', 'ні'], true).build());
  v.getRange('G2:G').clearDataValidations();
  v.getRange(1, 1, 1, O.volHead.length).setValues([O.volHead]).setFontWeight('bold');
  const rows = data_(v);
  rows.forEach((r, i) => { if (String(r[7]) && !String(r[10] || '')) v.getRange(i + 2, 11).setNumberFormat('@').setValue(O.link + r[7]); });
  v.hideColumns(8);
}
