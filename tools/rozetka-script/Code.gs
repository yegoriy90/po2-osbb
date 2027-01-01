/**
 * Датчик світла з розумної розетки EcoFlow — Google Apps Script Web App для світлобота @power_po2.
 *
 * Розетка стоїть у звичайній мережі без резерву. Коли світло зникає, вона встигає повідомити «0 В» (замір 01.01.2027:
 * до 20 с), а коли повертається — напругу. «Офлайн» EcoFlow запізнюється й блимає, тому він лише запасна ознака.
 * GET віддає публічний JSON:
 *   { status: "on" | "off" | "unknown", timestamp, telemetry_timestamp }
 *   timestamp — коли скрипт помітив останню зміну, telemetry_timestamp — остання вдала перевірка.
 *   "unknown" — EcoFlow не відповів: це не означає, що світла немає.
 *
 * Ключі EcoFlow і серійний номер — лише у «Властивостях скрипту» (ACCESS_KEY, SECRET_KEY, SN):
 * репозиторій публічний, а ключ може керувати всіма пристроями акаунта. Скрипт тільки читає список пристроїв.
 * Розгортання — tools/rozetka-script/README.md.
 */

const R = {
  api: 'https://api-e.ecoflow.com/iot-open/sign/device/', // європейський сервер
  delta: 'R331',   // серійні номери DELTA 2
  plug: 'HW52',     // з цього починаються серійні номери EcoFlow Smart Plug
  cacheSec: 45,     // скільки б разів не питали, до EcoFlow звертаємось не частіше
  // Після повернення світла EcoFlow ще кілька хвилин показує розетку то онлайн, то офлайн, хоча напруга є
  // (31.12.2026 і 01.01.2027). Тому «офлайн» без 0 В віримо, лише коли він тримається hold мс.
  hold: 10 * 60e3,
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

// { volts, hz, online, plug: { online, volts, rssi }, time } або { error, time }. plug.rssi — сигнал Wi-Fi розетки, dBm. Назовні — без серійного номера й споживання.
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
    out = { volts: v == null ? null : Math.round(v / 1000), hz: q['inv.acInFreq'] == null ? null : q['inv.acInFreq'], online: online_(d), plug: p ? plug_(p) : null, time: time }; // напруга — у мілівольтах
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
  const props = PropertiesService.getScriptProperties();
  const last = JSON.parse(props.getProperty('LAST') || '{}');
  let out;
  try {
    const sn = props.getProperty('SN');
    const plug = devices_().filter((d) => d.sn === sn)[0];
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
    const next = next_(last, online, volts, date.getTime(), now);
    props.setProperty('LAST', JSON.stringify(next));
    out = { status: next.status, timestamp: next.timestamp, telemetry_timestamp: now };
  } catch (err) {
    console.error(err); // причина — лише в журналі, назовні її не показуємо
    out = { status: 'unknown', timestamp: last.timestamp || null, telemetry_timestamp: last.telemetry_timestamp || null };
  }
  cache.put('state', JSON.stringify(out), R.cacheSec);
  return out;
}

/**
 * Наступний стан за попереднім. zero — розетка сама показала 0 В, offAt — коли вперше побачили непідтверджений «офлайн».
 * - 0 В: «off» одразу.
 * - Напруга після 0 В: «on» одразу, навіть якщо EcoFlow ще показує «офлайн».
 * - «Офлайн» без 0 В: «off», лише коли тримається hold мс. Напруга тоді — останнє відоме значення, їй не віримо.
 */
function next_(last, online, volts, ms, now) {
  const known = volts != null, zero = known && volts < R.minVolts;
  const back = known && !zero && last.status === 'off' && last.zero;
  const status = !zero && (online || back) ? 'on' : 'off';
  const next = { status: status, timestamp: status === last.status ? last.timestamp : now, telemetry_timestamp: now };
  if (status === 'off') {
    if (last.status === 'on') {
      const offAt = last.offAt || now;
      if (!zero && ms - Date.parse(offAt) < R.hold) {
        return { status: 'on', timestamp: last.timestamp, telemetry_timestamp: now, offAt: offAt };
      }
      next.timestamp = offAt;
    }
    if (zero || last.zero) next.zero = true;
  } else if (!online) {
    next.offAt = last.status === 'on' && last.offAt || now; // напруга є, а «офлайн» лишився: відлік hold триває
  }
  return next;
}

/** Список пристроїв акаунта: [{ sn, deviceName, productName, online }]. */
function devices_() {
  const list = api_('list');
  if (!Array.isArray(list)) throw new Error('EcoFlow: у відповіді немає списку пристроїв');
  return list;
}

/** Підписаний GET до EcoFlow. query — параметри за абеткою, вони теж входять у підпис. */
function api_(path, query) {
  const props = PropertiesService.getScriptProperties();
  const key = (props.getProperty('ACCESS_KEY') || '').trim(), secret = (props.getProperty('SECRET_KEY') || '').trim();
  if (!key || !secret) throw new Error('Додай ACCESS_KEY і SECRET_KEY у властивості скрипту');
  const nonce = String(Math.floor(Math.random() * 900000) + 100000), timestamp = String(Date.now());
  const text = (query ? query + '&' : '') + `accessKey=${key}&nonce=${nonce}&timestamp=${timestamp}`;
  const sign = hex_(Utilities.computeHmacSha256Signature(text, secret));
  const res = UrlFetchApp.fetch(R.api + path + (query ? '?' + query : ''), { headers: { accessKey: key, nonce: nonce, timestamp: timestamp, sign: sign }, muteHttpExceptions: true });
  let body;
  try { body = JSON.parse(res.getContentText()); } catch (err) { throw new Error('EcoFlow відповів не JSON, код ' + res.getResponseCode()); }
  if (String(body.code) !== '0' || !body.data) throw new Error(`EcoFlow: ${body.code} ${body.message}`);
  return body.data;
}

function online_(d) { return Number(d.online) === 1; }

// Apps Script віддає байти зі знаком (−128…127)
function hex_(bytes) { return bytes.map((b) => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }

function iso_(d) { return Utilities.formatDate(d, 'Europe/Kyiv', "yyyy-MM-dd'T'HH:mm:ssXXX"); }
