/**
 * Датчик світла з розетки й станції EcoFlow — Google Apps Script Web App для світлобота @power_po2.
 *
 * Розетка стоїть у звичайній мережі без резерву. Коли світло зникає, вона встигає повідомити «0 В» (замір 01.01.2027:
 * до 20 с), але не завжди: увечері 01.01 так і лишилось старе 234 В. Тоді дивимось на «офлайн» EcoFlow, хоч він запізнюється й блимає.
 * Тому головне — вхід від мережі у DELTA 2: вона має акумулятор і живить роутер, тож відповідає й без світла.
 * EcoFlow оновлює її дані лише з відкритим додатком, але команда пристрою теж змушує його їх передати (проба 02.01.2027: за 5 с).
 * GET віддає публічний JSON:
 *   { status: "on" | "off" | "unknown", timestamp, telemetry_timestamp, maybe_off_since? }
 *   timestamp — коли скрипт помітив останню зміну, telemetry_timestamp — остання вдала перевірка.
 *   "unknown" — EcoFlow не відповів або вдома немає інтернету: це не означає, що світла немає.
 *
 *   maybe_off_since — світло, можливо, вже зникло: розетка офлайн із цього часу, але ще не підтверджено. Поле є лише тоді.
 *
 * Ключі EcoFlow і серійний номер — лише у «Властивостях скрипту» (ACCESS_KEY, SECRET_KEY, SN):
 * репозиторій публічний, а ключ може керувати всіма пристроями акаунта. Скрипт лише читає дані й просить DELTA 2 їх оновити (wake_).
 * Розгортання — tools/rozetka-script/README.md.
 */

const R = {
  url: 'https://script.google.com/macros/s/AKfycbzAtib7ngUlqTZ8kH0tbTZHAjvaoAZH1VhK0g-911dVV9xsANwuIwueodkw979VZAIEUQ/exec', // це розгортання, як PLUG у power.js
  api: 'https://api-e.ecoflow.com/iot-open/sign/device/', // європейський сервер
  delta: 'R331',   // серійні номери DELTA 2
  probe: ['inv.inputWatts', 'inv.outputWatts', 'inv.acInAmp', 'inv.chargerType', 'pd.wattsInSum', 'pd.wattsOutSum', 'pd.chgDsgState', 'bms_emsStatus.chgState'],
  plug: 'HW52',     // з цього починаються серійні номери EcoFlow Smart Plug
  cacheSec: 45,     // скільки б разів не питали, до EcoFlow звертаємось не частіше
  // «Онлайн» EcoFlow змінює на 5–6 хв пізніше, а потім ще до 10 хв блимає: і після відключення, і після повернення
  // (заміри 31.12.2026–01.01.2027). Тому без показів напруги новому стану віримо не одразу.
  holdOff: 20 * 60e3, // «офлайн» без 0 В має протриматись стільки: 02.01.2027 розетка двічі зникала на 14,5 хв, а світло було
  holdOn: 3 * 60e3,  // «онлайн» зі старою напругою має протриматись стільки, коротший — блимання
  maybe: 2 * 60e3,   // через стільки після «офлайну» кажемо «можливо, зникло»…
  phoneLag: 2 * 60e3, // після сигналу телефона розетка ще може донести напругу, заміряну до відключення
  settle: 10 * 60e3, // …але не одразу після повернення світла: тоді EcoFlow ще блимає
  holdDelta: 12 * 60e3, // DELTA 2 каже 0 В, а розетка онлайн стільки поспіль, — світло є, це DELTA 2 від'єднали
  gap: 4 * 60e3,     // нас не питали довше — зміна даних DELTA 2 може бути давньою
  minVolts: 50, // менше — світла немає
};

// ?test=delta — що зараз віддають DELTA 2 і розетка. Бот і сайт цього не питають, їхня відповідь та сама.
// ?phone=on|off&key=… — сигнал від телефона на зарядці (див. setupPhone).
function doGet(e) {
  const q = (e && e.parameter) || {};
  const out = q.phone ? phone_(q) : q.test === 'delta' ? delta_() : state_();
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

/** Запустити вручну один раз: перевіряє ключі, знаходить розетку й запам'ятовує її. */
function setup() {
  const props = PropertiesService.getScriptProperties();
  const list = devices_();
  list.forEach((d) => console.log(`${d.deviceName || d.productName || 'без назви'} · ${d.sn} · ${online_(d) ? 'онлайн' : 'офлайн'}`));
  const plugs = list.filter((d) => String(d.sn).indexOf(R.plug) === 0);
  if (!props.getProperty('SN')) {
    if (plugs.length !== 1) throw new Error(`Знайдено розеток: ${plugs.length}. Скопіюй потрібний номер зі списку вище у властивість SN і запусти ще раз.`);
    props.setProperty('SN', plugs[0].sn);
  }
  CacheService.getScriptCache().remove('state');
  const s = state_();
  if (s.status === 'unknown') throw new Error('Розетки з номером із властивості SN немає у списку вище.');
  console.log('Готово. Зараз: ' + JSON.stringify(s));
}

/**
 * Запустити вручну один раз: показує два посилання для автоматизацій iPhone / iPad. Ключ у них секретний: посилання
 * скрипту публічне, і без ключа будь-хто міг би «вимкнути світло».
 * Поки у властивостях немає PHONE_LIVE = 1, сигнали лише видно в ?test=delta, на бот і сайт вони не впливають.
 */
function setupPhone() {
  const props = PropertiesService.getScriptProperties();
  let key = props.getProperty('PHONE_KEY');
  if (!key) props.setProperty('PHONE_KEY', key = Utilities.getUuid().replace(/-/g, ''));
  console.log('Зарядку відключено:\n' + R.url + '?phone=off&key=' + key);
  console.log('Зарядку підключено:\n' + R.url + '?phone=on&key=' + key);
}

function phone_(q) {
  const props = PropertiesService.getScriptProperties(), key = props.getProperty('PHONE_KEY');
  if (!key || q.key !== key || !/^(on|off)$/.test(q.phone)) return { error: 'Невірне посилання' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20e3); // щоб state_ не перезаписав сигнал
  try {
    const now = iso_(new Date()), live = props.getProperty('PHONE_LIVE') === '1';
    props.setProperty('PHONE', JSON.stringify({ status: q.phone, time: now }));
    if (live) {
      props.setProperty('LAST', JSON.stringify(signal_(JSON.parse(props.getProperty('LAST') || '{}'), q.phone, now)));
      CacheService.getScriptCache().remove('state');
    }
    CacheService.getScriptCache().remove('delta');
    return { ok: true, phone: q.phone, live: live, time: now };
  } finally { lock.releaseLock(); }
}

/** Стан після сигналу телефона: віримо одразу. phone — стан поставив телефон, seen — остання відома напруга розетки. */
function signal_(last, status, now) {
  const next = { status: status, timestamp: last.status === status ? last.timestamp : (status === 'off' && last.pend) || now,
    telemetry_timestamp: now, phone: now, net: !!last.net, seen: last.seen };
  if (status === 'off') next.volts = last.seen;
  // розетка ще може віддавати старі 0 В, тож до першої нормальної напруги їм не віримо
  else next.oldZero = last.seen != null && last.seen < R.minVolts;
  return next;
}

/** Запустити вручну: що зараз віддає DELTA 2. */
function testDelta() {
  CacheService.getScriptCache().remove('delta');
  const d = delta_();
  if (d.error) throw new Error(d.error);
  console.log('Готово. DELTA 2: ' + JSON.stringify(d));
}

// { volts, hz, online, power: { поле: 1 | 0 }, plug: { online, volts, rssi }, wake: { code, hits, miss, sent }, phone: { status, time }, time } або { error, time }. plug.rssi — сигнал Wi-Fi розетки, dBm. Назовні — без серійного номера й споживання.
function delta_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('delta');
  if (hit) return JSON.parse(hit);
  const time = iso_(new Date());
  let out;
  try {
    const list = devices_(), sn = PropertiesService.getScriptProperties().getProperty('SN');
    const d = list.filter((x) => String(x.sn).indexOf(R.delta) === 0)[0], p = list.filter((x) => x.sn === sn)[0];
    if (!d) throw new Error('DELTA 2 немає у списку пристроїв');
    const q = api_('quota/all', 'sn=' + d.sn), v = q['inv.acInVol'];
    out = { volts: v == null ? null : Math.round(v / 1000), hz: q['inv.acInFreq'] == null ? null : q['inv.acInFreq'], online: online_(d), power: {}, plug: p ? plug_(p) : null, time: time }; // напруга — у мілівольтах
    // Поки додаток EcoFlow закритий і DELTA 2 не просили оновитись, ці дані застарілі
    out.phone = JSON.parse(PropertiesService.getScriptProperties().getProperty('PHONE') || 'null'); // останній сигнал телефона
    const w = JSON.parse(PropertiesService.getScriptProperties().getProperty('DELTA') || '{}');
    out.wake = { code: w.code || null, hits: w.hits || 0, miss: w.miss || 0, sent: w.sent || '' };
    R.probe.forEach((k) => { if (q[k] != null) out.power[k] = Number(q[k]) > 0 ? 1 : 0; }); // без ватів: посилання публічне
  } catch (err) {
    console.error(err);
    out = { error: 'Не вдалося отримати дані DELTA 2, причина — у журналі', time: time };
  }
  cache.put('delta', JSON.stringify(out), 15);
  return out;
}

function plug_(p) {
  const out = { online: online_(p), volts: null, rssi: null };
  try { // без даних розетки проба DELTA 2 все одно корисна
    const q = api_('quota/all', 'sn=' + p.sn);
    if (q['2_1.volt'] != null) out.volts = q['2_1.volt'];
    if (q['2_1.parentWifiRssi'] != null) out.rssi = q['2_1.parentWifiRssi'];
  } catch (err) { console.error(err); }
  return out;
}

function state_() {
  const cache = CacheService.getScriptCache(), hit = cache.get('state');
  if (hit) return JSON.parse(hit);
  const lock = LockService.getScriptLock();
  lock.waitLock(20e3);
  try {
    const fresh = cache.get('state'); // поки чекали, стан міг оновити інший запит
    return fresh ? JSON.parse(fresh) : check_(cache);
  } finally { lock.releaseLock(); }
}

function check_(cache) {
  const props = PropertiesService.getScriptProperties();
  const last = JSON.parse(props.getProperty('LAST') || '{}');
  let out;
  try {
    const sn = props.getProperty('SN');
    const list = devices_(), plug = list.filter((d) => d.sn === sn)[0];
    if (!sn || !plug) throw new Error('Розетки немає у списку пристроїв');
    const date = new Date(), now = iso_(date);
    const online = online_(plug);
    let volts = null;
    try {
      volts = api_('quota/all', 'sn=' + sn)['2_1.volt'];
    } catch (err) {
      // Онлайн без напруги — «unknown», а не «on»: розетка ще хвилин 6 числиться онлайн і без світла
      if (online) throw err;
      console.error(err);
    }
    // Роутер живиться від DELTA 2. Якщо вона була на зв'язку, а тепер офлайн разом із розеткою, — зник інтернет, а не світло
    const net = list.some((d) => String(d.sn).indexOf(R.delta) === 0 && online_(d));
    if (last.status === 'on' && last.net && !online && !net && !(volts != null && volts < R.minVolts)) {
      delete last.pend; delete last.back; // цей час не рахуємо як відключення
      props.setProperty('LAST', JSON.stringify(last));
      throw new Error('Розетка й DELTA 2 офлайн: схоже, немає інтернету');
    }
    const m = net ? mains_(list, date.getTime()) : { volts: null };
    const next = next_(last, online, volts, date.getTime(), now, m.volts);
    next.net = online ? net : !!last.net;
    if (net) wake_(m, next.status === 'on' && !online, date.getTime());
    next.seen = volts != null ? volts : last.seen;
    props.setProperty('LAST', JSON.stringify(next));
    out = { status: next.status, timestamp: next.timestamp, telemetry_timestamp: now };
    const pend = Date.parse(next.pend);
    if (next.status === 'on' && date.getTime() - pend >= R.maybe && pend - Date.parse(next.timestamp) >= R.settle) out.maybe_off_since = next.pend;
  } catch (err) {
    console.error(err); // причина — лише в журналі, назовні її не показуємо
    out = { status: 'unknown', timestamp: last.timestamp || null, telemetry_timestamp: last.telemetry_timestamp || null };
  }
  cache.put('state', JSON.stringify(out), R.cacheSec);
  return out;
}

/**
 * Наступний стан за попереднім. Напруга певна, коли це 0 В або коли вона змінилась після «off»; інакше це може бути
 * старе значення, яке EcoFlow запам'ятав, і лишається «онлайн» / «офлайн» (див. R).
 * mains — свіжа напруга на вході DELTA 2 або null. 0 В — світла немає одразу. Напруга є — світло є, але після «off» лише разом із
 * розеткою онлайн: без світла DELTA 2 заряджають і від генератора. by — «off» визначила DELTA 2, out — DELTA 2 не в розетці.
 * volts — напруга, коли розетка пропала, back — відколи вона знову онлайн (коротке блимання відлік не скидає), net — чи була DELTA 2 на зв'язку, коли розетку востаннє бачили онлайн, pend — коли вперше побачили ще не підтверджений новий стан.
 */
function next_(last, online, volts, ms, now, mains) {
  const age = (t) => ms - Date.parse(t);
  const low = volts != null && volts < R.minVolts;
  const oldZero = low && !!last.oldZero && last.status === 'on';
  const zero = low && !oldZero;
  const status = zero || !online ? 'off' : 'on';
  const keep = { status: last.status, timestamp: last.timestamp, telemetry_timestamp: now };
  const change = (to, since) => Object.assign({ status: to, timestamp: since, telemetry_timestamp: now }, to === 'off' ? { volts: volts } : {});
  if (oldZero) keep.oldZero = true;
  if (last.phone) keep.phone = last.phone;
  const pend = last.pend || now;
  const fed = mains != null && mains >= R.minVolts, dead = mains != null && !fed;

  if (last.status === 'on') {
    if (zero) return change('off', pend);
    if (fed) return keep;
    if (dead && !last.out) return Object.assign(change('off', pend), { by: 'delta' });
    if (last.out) keep.out = true;
    if (last.pend && volts != null && last.volts != null && volts !== last.volts) return keep; // нова напруга — світло є
    if (status === 'on') {
      const back = last.back || now;
      return last.pend && age(back) < R.holdOn ? Object.assign(keep, { pend: pend, volts: last.volts, back: back }) : keep;
    }
    return age(pend) < R.holdOff ? Object.assign(keep, { pend: pend, volts: last.pend ? last.volts : volts }) : change('off', pend);
  }
  if (last.status === 'off') {
    if (last.by) keep.by = last.by;
    if (zero) return Object.assign(keep, { volts: 0 });
    // Напруга інша, ніж була на момент «off», — розетка справді щось повідомила, хай навіть EcoFlow ще пише «офлайн»
    if (last.phone && age(last.phone) < R.phoneLag) return Object.assign(keep, { volts: volts != null ? volts : last.volts });
    if (fed && online) return change('on', now);
    if (!dead && volts != null && last.volts != null && volts !== last.volts) return change('on', now);
    keep.volts = last.volts != null ? last.volts : volts;
    if (status === 'off' || last.phone) return keep; // «офлайн» EcoFlow запізнюється: «немає» від телефона він не скасовує
    if (age(pend) < (last.by ? R.holdDelta : R.holdOn)) return Object.assign(keep, { pend: pend });
    return Object.assign(change('on', pend), last.by ? { out: true } : {});
  }
  return change(status, now);
}

/**
 * Напруга на вході DELTA 2: { sn, set, volts, hit, d }. volts — null, якщо дані не свіжі, тобто показники інвертора не змінились
 * з минулого разу (вони гуляють щосекунди). Помилка тут не заважає датчику на розетці.
 */
function mains_(list, ms) {
  const d = JSON.parse(PropertiesService.getScriptProperties().getProperty('DELTA') || '{}');
  const out = { sn: list.filter((x) => String(x.sn).indexOf(R.delta) === 0)[0].sn, set: null, volts: null, hit: false, d: d };
  try {
    const q = api_('quota/all', 'sn=' + out.sn);
    const sig = Object.keys(q).filter((k) => k.indexOf('inv.') === 0).sort().map((k) => k + JSON.stringify(q[k])).join();
    const hash = hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, sig));
    if (q['pd.lcdOffSec'] != null && q['pd.brightLevel'] != null) out.set = { brightLevel: q['pd.brightLevel'], delayOff: q['pd.lcdOffSec'] };
    out.hit = !!d.hash && d.hash !== hash;
    if (out.hit && ms - d.at < R.gap && q['inv.acInVol'] != null) out.volts = Math.round(q['inv.acInVol'] / 1000);
    d.hash = hash; d.at = ms;
  } catch (err) { console.error(err); }
  return out;
}

/**
 * Просить DELTA 2 передати свіжі дані: прочитаємо їх наступного разу, щоб бот не чекав на відповідь.
 * Щохвилини — запит latestQuotas, як у додатку: він нічого не записує. Якщо 10 разів поспіль не допоміг, пробуємо раз на годину.
 * Розетка офлайн (urgent) — перевірена команда: «гасити екран через стільки ж секунд, як зараз». Щохвилини її не шлемо,
 * бо невідомо, чи не записує її пристрій щоразу в пам'ять.
 */
function wake_(m, urgent, ms) {
  const d = m.d;
  try {
    if (d.sent === 'get') {
      if (m.hit) { d.hits = (d.hits || 0) + 1; d.miss = 0; } else d.miss = (d.miss || 0) + 1;
    }
    d.sent = '';
    const works = (d.miss || 0) < 10;
    if (urgent && m.volts == null && m.set) {
      send_(m.sn, 1, 'lcdCfg', m.set);
      d.sent = 'set';
    } else if (works || ms - (d.tried || 0) > 3600e3) {
      d.tried = ms; d.sent = 'get';
      d.code = send_(m.sn, 0, 'latestQuotas', {});
    }
  } catch (err) { console.error(err); }
  PropertiesService.getScriptProperties().setProperty('DELTA', JSON.stringify(d));
}

/** Команда пристрою (PUT). Повертає код EcoFlow: "0" — прийнято. */
function send_(sn, moduleType, operateType, params) {
  const body = { id: Date.now() % 1e9, version: '1.0', sn: sn, moduleType: moduleType, operateType: operateType, params: params };
  const flat = Object.keys(params).map((k) => `params.${k}=${params[k]}`);
  Object.keys(body).forEach((k) => { if (k !== 'params') flat.push(`${k}=${body[k]}`); });
  return String(JSON.parse(fetch_('quota', flat.sort().join('&'), 'put', body).getContentText()).code);
}

/** Список пристроїв акаунта: [{ sn, deviceName, productName, online }]. */
function devices_() {
  const list = api_('list');
  if (!Array.isArray(list)) throw new Error('EcoFlow: у відповіді немає списку пристроїв');
  return list;
}

/** GET до EcoFlow → data. query — параметри за абеткою, вони теж входять у підпис. */
function api_(path, query) {
  const res = fetch_(path, query);
  let body;
  try { body = JSON.parse(res.getContentText()); } catch (err) { throw new Error('EcoFlow відповів не JSON, код ' + res.getResponseCode()); }
  if (String(body.code) !== '0' || !body.data) throw new Error(`EcoFlow: ${body.code} ${body.message}`);
  return body.data;
}

/** Підписаний запит. Для PUT query — те саме тіло, розкладене в рядок для підпису. */
function fetch_(path, query, method, body) {
  const props = PropertiesService.getScriptProperties();
  const key = (props.getProperty('ACCESS_KEY') || '').trim(), secret = (props.getProperty('SECRET_KEY') || '').trim();
  if (!key || !secret) throw new Error('Додай ACCESS_KEY і SECRET_KEY у властивості скрипту');
  const nonce = String(Math.floor(Math.random() * 900000) + 100000), timestamp = String(Date.now());
  const text = (query ? query + '&' : '') + `accessKey=${key}&nonce=${nonce}&timestamp=${timestamp}`;
  const opt = { headers: { accessKey: key, nonce: nonce, timestamp: timestamp, sign: hex_(Utilities.computeHmacSha256Signature(text, secret)) }, muteHttpExceptions: true };
  if (body) Object.assign(opt, { method: method, contentType: 'application/json;charset=UTF-8', payload: JSON.stringify(body) });
  return UrlFetchApp.fetch(R.api + path + (query && !body ? '?' + query : ''), opt);
}

function online_(d) { return Number(d.online) === 1; }

// Apps Script віддає байти зі знаком (−128…127)
function hex_(bytes) { return bytes.map((b) => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }

function iso_(d) { return Utilities.formatDate(d, 'Europe/Kyiv', "yyyy-MM-dd'T'HH:mm:ssXXX"); }
