/**
 * Датчик світла з розумної розетки EcoFlow — Google Apps Script Web App для світлобота @power_po2.
 *
 * Розетка стоїть у звичайній мережі без резерву. Коли світло зникає, вона встигає повідомити «0 В» (замір 01.01.2027:
 * до 20 с), але не завжди: увечері 01.01 так і лишилось старе 234 В. Тоді дивимось на «офлайн» EcoFlow, хоч він запізнюється й блимає.
 * GET віддає публічний JSON:
 *   { status: "on" | "off" | "unknown", timestamp, telemetry_timestamp, maybe_off_since? }
 *   timestamp — коли скрипт помітив останню зміну, telemetry_timestamp — остання вдала перевірка.
 *   "unknown" — EcoFlow не відповів або вдома немає інтернету: це не означає, що світла немає.
 *
 *   maybe_off_since — світло, можливо, вже зникло: розетка офлайн із цього часу, але ще не підтверджено. Поле є лише тоді.
 *
 * Ключі EcoFlow і серійний номер — лише у «Властивостях скрипту» (ACCESS_KEY, SECRET_KEY, SN):
 * репозиторій публічний, а ключ може керувати всіма пристроями акаунта. Скрипт тільки читає список пристроїв.
 * Розгортання — tools/rozetka-script/README.md.
 */

const R = {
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
  settle: 10 * 60e3, // …але не одразу після повернення світла: тоді EcoFlow ще блимає
  minVolts: 50, // менше — світла немає
};

// ?test=delta — проба: напруга мережі на вході DELTA 2. Бот і сайт цього не питають, їхня відповідь та сама.
function doGet(e) {
  const out = e && e.parameter && e.parameter.test === 'delta' ? delta_() : state_();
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

/** Запустити вручну: чи віддає DELTA 2 напругу мережі. На датчик світла не впливає. */
function testDelta() {
  CacheService.getScriptCache().remove('delta');
  const d = delta_();
  if (d.error) throw new Error(d.error);
  console.log('Готово. DELTA 2: ' + JSON.stringify(d));
}

// { volts, hz, online, power: { поле: 1 | 0 }, plug: { online, volts, rssi }, live: { delta, plug }, time } або { error, time }. plug.rssi — сигнал Wi-Fi розетки, dBm. Назовні — без серійного номера й споживання.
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
    // Поки додаток EcoFlow закритий, ці дані застарілі (01.01.2027), тож на стан світла вони не впливають
    out.live = { delta: live_(d.sn, 'inv.acInVol', 1000), plug: p ? live_(p.sn, '2_1.volt', 1) : null };
    R.probe.forEach((k) => { if (q[k] != null) out.power[k] = Number(q[k]) > 0 ? 1 : 0; }); // без ватів: посилання публічне
  } catch (err) {
    console.error(err);
    out = { error: 'Не вдалося отримати дані DELTA 2, причина — у журналі', time: time };
  }
  cache.put('delta', JSON.stringify(out), 15);
  return out;
}

/**
 * Проба: попросити покази в самого пристрою, а не збережені у хмарі (POST quota — теж лише читання).
 * { volts } або { code } з помилкою EcoFlow. Якщо DELTA 2 так віддає свіжу напругу, з неї вийде швидкий датчик.
 */
function live_(sn, field, scale) {
  try {
    const v = api_('quota', `params.quotas[0]=${field}&sn=${sn}`, { sn: sn, params: { quotas: [field] } })[field];
    return { volts: v == null ? null : Math.round(v / scale) };
  } catch (err) {
    console.error(err);
    return { code: (String(err.message).match(/^EcoFlow: (\d+)/) || [])[1] || 'error' };
  }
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
    const next = next_(last, online, volts, date.getTime(), now);
    next.net = online ? net : !!last.net;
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
 * volts — напруга, коли розетка пропала, back — відколи вона знову онлайн (коротке блимання відлік не скидає), net — чи була DELTA 2 на зв'язку, коли розетку востаннє бачили онлайн, pend — коли вперше побачили ще не підтверджений новий стан.
 */
function next_(last, online, volts, ms, now) {
  const age = (t) => ms - Date.parse(t);
  const zero = volts != null && volts < R.minVolts;
  const status = zero || !online ? 'off' : 'on';
  const keep = { status: last.status, timestamp: last.timestamp, telemetry_timestamp: now };
  const change = (to, since) => Object.assign({ status: to, timestamp: since, telemetry_timestamp: now }, to === 'off' ? { volts: volts } : {});
  const pend = last.pend || now;

  if (last.status === 'on') {
    if (zero) return change('off', pend);
    if (last.pend && volts != null && last.volts != null && volts !== last.volts) return keep; // нова напруга — світло є
    if (status === 'on') {
      const back = last.back || now;
      return last.pend && age(back) < R.holdOn ? Object.assign(keep, { pend: pend, volts: last.volts, back: back }) : keep;
    }
    return age(pend) < R.holdOff ? Object.assign(keep, { pend: pend, volts: last.pend ? last.volts : volts }) : change('off', pend);
  }
  if (last.status === 'off') {
    if (zero) return Object.assign(keep, { volts: 0 });
    // Напруга інша, ніж була на момент «off», — розетка справді щось повідомила, хай навіть EcoFlow ще пише «офлайн»
    if (volts != null && last.volts != null && volts !== last.volts) return change('on', now);
    keep.volts = last.volts != null ? last.volts : volts;
    if (status === 'off') return keep;
    return age(pend) < R.holdOn ? Object.assign(keep, { pend: pend }) : change('on', pend);
  }
  return change(status, now);
}

/** Список пристроїв акаунта: [{ sn, deviceName, productName, online }]. */
function devices_() {
  const list = api_('list');
  if (!Array.isArray(list)) throw new Error('EcoFlow: у відповіді немає списку пристроїв');
  return list;
}

/** Підписаний запит до EcoFlow. query — параметри за абеткою, вони теж входять у підпис; є body — POST, і query описує його. */
function api_(path, query, body_) {
  const props = PropertiesService.getScriptProperties();
  const key = (props.getProperty('ACCESS_KEY') || '').trim(), secret = (props.getProperty('SECRET_KEY') || '').trim();
  if (!key || !secret) throw new Error('Додай ACCESS_KEY і SECRET_KEY у властивості скрипту');
  const nonce = String(Math.floor(Math.random() * 900000) + 100000), timestamp = String(Date.now());
  const text = (query ? query + '&' : '') + `accessKey=${key}&nonce=${nonce}&timestamp=${timestamp}`;
  const sign = hex_(Utilities.computeHmacSha256Signature(text, secret));
  const opt = { headers: { accessKey: key, nonce: nonce, timestamp: timestamp, sign: sign }, muteHttpExceptions: true };
  if (body_) Object.assign(opt, { method: 'post', contentType: 'application/json;charset=UTF-8', payload: JSON.stringify(body_) });
  const res = UrlFetchApp.fetch(R.api + path + (query && !body_ ? '?' + query : ''), opt);
  let body;
  try { body = JSON.parse(res.getContentText()); } catch (err) { throw new Error('EcoFlow відповів не JSON, код ' + res.getResponseCode()); }
  if (String(body.code) !== '0' || !body.data) throw new Error(`EcoFlow: ${body.code} ${body.message}`);
  return body.data;
}

function online_(d) { return Number(d.online) === 1; }

// Apps Script віддає байти зі знаком (−128…127)
function hex_(bytes) { return bytes.map((b) => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }

function iso_(d) { return Utilities.formatDate(d, 'Europe/Kyiv', "yyyy-MM-dd'T'HH:mm:ssXXX"); }
