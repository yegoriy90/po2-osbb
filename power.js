// Дані про світло для шапки (app.js) і сторінки /svitlo/ (svitlo.js) —
// з API світлобота @power_po2: https://light.rmn.pp.ua/api (доки: /api/docs, /llms.txt).
// CORS відкритий для https://po2.kyiv.ua, токенів не треба.
//   /power-status        — живий стан { status: on|off|unstable, timestamp — останнє перемикання,
//                          telemetry_timestamp — останній сигнал датчика (~раз на хвилину), group }
//   /events?location=home — історія перемикань [{ status, timestamp }], від нових до старих
//   /schedule/home        — графік на сьогодні/завтра { status, slots }
//   /schedule-history/home — знімки графіка кожні 15 хв (~доба); з них беремо останній графік до екстрених
window.Power = (function () {
  const API = "https://light.rmn.pp.ua/api";
  // Резервний датчик: розумна розетка в будинку → tools/rozetka-script. Питаємо, лише коли світлобот мовчить.
  const PLUG = "https://script.google.com/macros/s/AKfycbzAtib7ngUlqTZ8kH0tbTZHAjvaoAZH1VhK0g-911dVV9xsANwuIwueodkw979VZAIEUQ/exec";
  const get = (path) => fetch(API + path, { cache: "no-store" }).then((r) => (r.ok ? r.json() : Promise.reject(r.status)));

  // Слот графіка → ["HH:MM", "HH:MM"]. Хвилини від півночі (як у YASNO), години або рядки.
  const hhmm = (v) => {
    if (typeof v === "string") { const m = v.match(/(\d{1,2}):(\d{2})/); return m ? m[1].padStart(2, "0") + ":" + m[2] : null; }
    if (typeof v !== "number") return null;
    const min = v > 24 ? v : v * 60;
    return String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(Math.round(min % 60)).padStart(2, "0");
  };
  const slot = (s) => {
    if (Array.isArray(s)) return [hhmm(s[0]), hhmm(s[1])];
    if (s && typeof s === "object") {
      // YASNO ділить усю добу на шматки: "Definite" — відключення, "NotPlanned" — світло є,
      // "Possible" — можливе. Показуємо лише відключення (невідомий тип — теж, щоб не загубити графік).
      if (s.type && !/definite|outage|off/i.test(s.type) && /not.?planned|possible|maybe|^on$|power.?on/i.test(s.type)) return null;
      return [hhmm(s.start ?? s.from), hhmm(s.end ?? s.to)];
    }
    return null;
  };
  const day = (d) => {
    const slots = (d.slots || []).map(slot).filter((x) => x && x[0] && x[1]);
    const st = d.status || "";
    return { slots, emergency: /emergency/i.test(st), waiting: /waiting/i.test(st), noOutages: !slots.length && !/emergency|waiting/i.test(st) };
  };

  // Датчик мовчить довше за STALE → стан невідомий: краще сказати це, ніж показувати старе «Світла немає».
  // Беремо найсвіжішу з міток: подія від іншого датчика теж свідчить, що дані живі.
  const STALE = 15 * 60e3;
  const staleSince = (ev) => {
    if (!live?.telemetry_timestamp) return null;
    const seen = Math.max(...[live.telemetry_timestamp, live.timestamp, ev[ev.length - 1]?.t].map((x) => Date.parse(x) || 0));
    return Date.now() - seen > STALE ? new Date(seen).toISOString() : null;
  };

  // Стан розетки годиться, лише якщо він свіжий: { on, since }
  const plugNow = () => (plug && /^(on|off)$/.test(plug.status) && Date.now() - Date.parse(plug.telemetry_timestamp) < STALE
    ? { on: plug.status === "on", since: Date.parse(plug.timestamp) } : null);

  let plug = null, events = null, live = null, sched = null, hist = null;

  // → { events: [{t, on}] за зростанням часу, schedules: { "YYYY-MM-DD": {slots, emergency, noOutages} }, group, staleSince }
  // staleSince — час останнього сигналу, якщо жоден датчик не на зв'язку, інакше null
  // backup — стан за розеткою; gap { from, to } — проміжок без даних; подія з approx — почалось не пізніше за t
  const build = () => {
    const ev = (events || []).map((e) => ({ t: e.timestamp, on: e.status === "on" }))
      .sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
    if (live && /^(on|off)$/.test(live.status) && live.timestamp) {
      const last = ev[ev.length - 1], on = live.status === "on";
      // power-status оновлюється щохвилини, events — рідше: якщо стан уже змінився, додаємо подію
      if (!last || (last.on !== on && Date.parse(live.timestamp) >= Date.parse(last.t))) ev.push({ t: live.timestamp, on });
    }
    const schedules = {};
    for (const d of [sched?.schedule?.today, sched?.schedule?.tomorrow]) if (d?.date) schedules[d.date.slice(0, 10)] = day(d);
    // Екстрені без графіка: показуємо останній графік на цей день, що діяв до них (lastKnown — із приміткою)
    for (const [k, s] of Object.entries(schedules)) {
      if (!s.emergency || s.slots.length || !hist) continue;
      const prev = hist.map((h) => [h.today, h.tomorrow]).flat().find((d) => d?.date?.slice(0, 10) === k && day(d).slots.length);
      if (prev) Object.assign(s, { slots: day(prev).slots, lastKnown: true, noOutages: false });
    }
    // Світлобот мовчить, а розетка на зв'язку — продовжуємо за нею. Якщо розетка помітила зміну вже після
    // того, як датчик замовк, час між ними невідомий (gap), а точний початок міг бути раніше (approx).
    const stale = staleSince(ev), from = stale && Date.parse(stale), last = ev[ev.length - 1];
    const p = stale || !last ? plugNow() : null;
    let gap = null;
    if (p) {
      const t = Math.max(p.since, from || 0), approx = !from || t > from;
      if (approx || !last || last.on !== p.on) ev.push({ t: new Date(t).toISOString(), on: p.on, approx });
      if (from && t > from) gap = { from, to: t };
    }
    return { events: ev, schedules, group: live?.group || live?.yasno_group, staleSince: p ? null : stale, backup: !!p, gap, updatedAt: new Date().toISOString() };
  };

  const loadLive = () => get("/power-status").then((d) => (live = d)).catch(() => {})
    .then(() => (live && !staleSince([])) ? (plug = null) : fetch(PLUG, { cache: "no-store", signal: AbortSignal.timeout(8e3) })
      .then((r) => r.json()).then((d) => (plug = d)).catch(() => {}));
  const loadRest = () => Promise.all([
    get("/events?location=home&limit=100").then((d) => (events = d)).catch(() => {}),
    get("/schedule/home").then((d) => {
      sched = d;
      // історія (~40 КБ) потрібна лише під час екстрених без графіка; знімки від нових до старих
      const s = d?.schedule || {};
      if (![s.today, s.tomorrow].some((x) => /emergency/i.test(x?.status || "") && !day(x).slots.length)) return (hist = null);
      return get("/schedule-history/home?limit=100")
        .then((h) => (hist = (h || []).map((x) => { try { return JSON.parse(x.schedule_text); } catch (_) { return null; } }).filter(Boolean)))
        .catch(() => {});
    }).catch(() => {}),
  ]);

  // onData(дані) — після кожного оновлення; onFail — якщо API не відповідає.
  const watch = (onData, onFail) => {
    const emit = () => (events || live || plugNow()) ? onData(build()) : onFail && onFail();
    Promise.all([loadLive(), loadRest()]).then(emit);
    setInterval(() => loadLive().then(emit), 60e3);      // стан — щохвилини
    setInterval(() => loadRest().then(emit), 5 * 60e3);  // історія й графік — раз на 5 хв
    setInterval(() => (events || live || plug) && emit(), 30e3); // «уже N хв»
  };
  return { watch };
})();
