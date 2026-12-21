/**
 * Обхід квартир — Google Apps Script Web App у таблиці «ПО2 · Обхід» (приватна таблиця власника).
 *
 * Сторінка po2.kyiv.ua/obhid/ шле сюди POST (text/plain, JSON):
 *  • {action:'join', name, sec, phone, apt}  — заявка добровольця. Новий рядок у «Добровольці» зі «Схвалено = ні»
 *    і особистим кодом (колонка «Код»). Код повертається в браузер людини, лист — власнику таблиці.
 *  • {action:'me', code}                     — стан людини: чекає / запас / група. Схваленим — телефони своєї групи
 *    і квартири лише своїх поверхів (номер, поверх, площа, ДАХ, відмітки). ПІБ власників у таблиці немає взагалі.
 *  • {action:'visit', code, n, s, told, react, rozt, note} — відмітка обходу, лише для квартир своєї групи.
 *
 * Схвалення: власник ставить «так» у колонці «Схвалено». Тоді людина сама отримує групу (2–3 людини, до 3 груп
 * на секцію; далі «0» = запас). Групу можна змінити вручну (1, 2, 3 або 0). Розгортання — README.md поруч.
 */

const O = {
  vols: 'Добровольці', apts: 'Квартири', visits: 'Відмітки', log: 'Журнал',
  volHead: ['Подано', "Ім'я", 'Секція', 'Телефон', 'Квартира', 'Схвалено', 'Група', 'Код', 'Примітка'],
  aptHead: ['№', 'Секція', 'Поверх', 'Площа', 'ДАХ', 'Розтермінування', 'Група'],
  visHead: ['№', 'Секція', 'Статус', 'Що розповіли', 'Реакція', 'Розтермінування', 'Нотатка', 'Хто', 'Коли'],
  logHead: ['Коли', 'Хто', '№', 'Статус', 'Що розповіли', 'Реакція', 'Розтермінування', 'Нотатка'],
  groups: 3, min: 2, max: 3,
  joinPerHour: 30, codePerHour: 300,
};
const ST = { reg: 'Зареєструвались', talk: 'Поговорили', work: 'Відкрили робітники', closed: 'Закрито', tenant: 'Квартиранти передадуть' };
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
    sh.getRange(row, 1, 1, 9).setNumberFormats([['dd.MM.yyyy HH:mm', '@', '@', '@', '@', '@', '@', '@', '@']])
      .setValues([[new Date(), name, sec, safe_(phone), apt, 'ні', '', code, note]]).setBackground('#fff4d6');
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }
  try {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), "ПО2 · Обхід: заявка — " + name + ", під'їзд " + sec,
      "Нова заявка в обхід з po2.kyiv.ua/obhid/\n\n" + name + "\nПід'їзд " + sec + (apt ? ', кв. ' + apt : '') + '\nТелефон: ' + phone +
      (note ? '\n' + note : '') + '\n\nЩоб схвалити, постав «так» у колонці «Схвалено» (рядок ' + row + '). Група призначиться сама.\n' +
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
  const me = { name: v.r[1], sec: String(v.r[2]), apt: String(v.r[4] || ''), phone: String(v.r[3]) };
  if (!isYes_(v.r[5])) return { ok: true, status: 'pending', me: me };
  let g = groupOf_(v.r[6]);
  if (g === null) g = assign_(v.i);
  me.grp = g;
  if (!g) return { ok: true, status: 'reserve', me: me };

  const vols = data_(sheet_(O.vols, O.volHead));
  const group = vols.filter((r) => String(r[2]) === me.sec && isYes_(r[5]) && groupOf_(r[6]) === g)
    .map((r) => ({ name: String(r[1]), phone: String(r[3]), apt: String(r[4] || '') }));
  const apts = data_(sheet_(O.apts, O.aptHead)).filter((r) => String(r[1]) === me.sec && Number(r[6]) === g);
  const vis = visitsMap_();
  const list = apts.map((r) => {
    const n = String(r[0]), x = vis[n];
    return { n: n, fl: Number(r[2]) || null, area: Number(r[3]) || 0, dah: String(r[4] || ''), fund: isYes_(r[5]), v: x ? x.v : null };
  });
  return { ok: true, status: 'ok', me: me, group: group, apts: list };
}

// ---------- відмітка
function visit_(f) {
  const code = String(f.code || '').replace(/[^0-9a-f]/gi, '');
  if (!limit_('code_' + code, O.codePerHour)) return { ok: false, error: 'Забагато запитів, спробуйте пізніше' };
  const v = findVol_(code);
  if (!v || !isYes_(v.r[5])) return { ok: false, error: 'Запис ще не схвалено' };
  const g = groupOf_(v.r[6]), sec = String(v.r[2]), n = String(f.n || '').replace(/\D/g, '');
  if (!g) return { ok: false, error: 'Ти поки в запасі' };
  const apt = data_(sheet_(O.apts, O.aptHead)).find((r) => String(r[0]) === n);
  if (!apt || String(apt[1]) !== sec || Number(apt[6]) !== g) return { ok: false, error: 'Ця квартира не твоєї групи' };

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

// ---------- групи
// стабільний розподіл серед схвалених: група з 1 людиною → нова група → доповнення до 3 → 0 (запас)
function pickGroup_(rows, sec, skip) {
  const c = [0, 0, 0, 0];
  rows.forEach((r, i) => { const g = groupOf_(r[6]); if (i !== skip && String(r[2]) === sec && isYes_(r[5]) && g) c[g]++; });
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
    const cur = groupOf_(r[6]);
    if (cur !== null || !isYes_(r[5])) return cur;
    const g = pickGroup_(rows, String(r[2]), i);
    sh.getRange(i + 2, 7).setNumberFormat('@').setValue(String(g));
    sh.getRange(i + 2, 1, 1, 9).setBackground(null);
    SpreadsheetApp.flush();
    return g;
  } finally { if (lock) lock.releaseLock(); }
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
function groupOf_(x) { const s = String(x).trim(); if (s === '') return null; const g = parseInt(s, 10); return g >= 0 && g <= O.groups ? g : null; }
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

/** Запусти один раз: створить аркуші з заголовками, список «так/ні» у «Схвалено» і сховає колонку «Код». */
function setup() {
  const v = sheet_(O.vols, O.volHead); sheet_(O.apts, O.aptHead); sheet_(O.visits, O.visHead); sheet_(O.log, O.logHead);
  v.getRange('F2:F').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['так', 'ні'], true).build());
  v.getRange('G2:G').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['1', '2', '3', '0'], true).setAllowInvalid(true).build());
  v.hideColumns(8);
}
