(function () {
  const GROUP = "54.1";
  // Дані — з ../power.js (API світлобота).
  const $ = (s) => document.querySelector(s);
  const H = 3600e3, DAY = 24 * H;
  const TZ = "Europe/Kyiv";

  // ---------- Час по Києву ----------
  const fmt = (opts) => new Intl.DateTimeFormat("uk-UA", { timeZone: TZ, ...opts });
  const hm = (t) => fmt({ hour: "2-digit", minute: "2-digit" }).format(t);
  const hmEnd = (t) => (hm(t) === "00:00" ? "24:00" : hm(t)); // кінець слота опівночі
  const dayKey = (t) => fmt({ year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(t)
    .reduce((o, p) => ((o[p.type] = p.value), o), {});
  const key = (t) => { const p = dayKey(t); return `${p.year}-${p.month}-${p.day}`; };
  const offsetAt = (t) => { // різниця Київ − UTC у мс
    const p = fmt({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
      .formatToParts(t).reduce((o, x) => ((o[x.type] = +x.value || x.value), o), {});
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(t / 1000) * 1000;
  };
  const midnight = (k) => { const g = Date.parse(k + "T00:00:00Z"); return g - offsetAt(g - offsetAt(g)); };
  const at = (k, hhmm) => midnight(k) + (+hhmm.slice(0, 2)) * H + (+hhmm.slice(3)) * 60e3;
  const weekday = (t) => fmt({ weekday: "short", day: "2-digit", month: "2-digit" }).format(t);

  const dur = (ms) => {
    const m = Math.max(0, Math.round(ms / 60e3)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
    return [d && `${d} д`, h && `${h} год`, (mm || (!d && !h)) && `${mm} хв`].filter(Boolean).join(" ");
  };

  // ---------- Події → інтервали ----------
  // [{from, to, on}] — від першої відомої події до «зараз» (або до останнього сигналу датчика). prev першої події дає ще один інтервал назад.
  // Якщо частина часу без даних, «0 хв» було б неправдою
  const offText = (ms, gap) => (!gap ? `без світла: ${dur(ms)}` : ms ? `без світла: щонайменше ${dur(ms)}` : "дані неповні");
  const intervals = (events, end, gaps) => {
    const ev = events.map((e) => ({ t: Date.parse(e.t), on: e.on, prev: e.prev })).sort((a, b) => a.t - b.t);
    const out = [];
    if (ev.length && ev[0].prev) out.push({ from: ev[0].t - ev[0].prev * 1e3, to: ev[0].t, on: !ev[0].on });
    ev.forEach((e, i) => {
      const to = i + 1 < ev.length ? ev[i + 1].t : end;
      const gap = gaps.find((g) => g.to === to); // час без даних
      out.push({ from: e.t, to: gap ? Math.min(to, gap.from) : to, on: e.on });
    });
    return out;
  };
  const offIn = (iv, a, b) => iv.reduce((s, x) => s + (x.on ? 0 : Math.max(0, Math.min(b, x.to) - Math.max(a, x.from))), 0);
  const known = (iv, a, b) => iv.reduce((s, x) => s + Math.max(0, Math.min(b, x.to) - Math.max(a, x.from)), 0);

  const bar = (iv, a, b, plan, now) => {
    const pct = (t) => ((Math.min(b, Math.max(a, t)) - a) / (b - a)) * 100;
    const seg = iv.filter((x) => x.to > a && x.from < b)
      .map((x) => `<i class="${x.on ? "on" : "off"}" style="left:${pct(x.from)}%;width:${pct(x.to) - pct(x.from)}%"></i>`).join("");
    const pl = (plan || []).map(([s, e]) => [at(key(a + H), s), e === "24:00" || e === "00:00" ? b : at(key(a + H), e)])
      .map(([s, e]) => `<i style="left:${pct(s)}%;width:${pct(e) - pct(s)}%"></i>`).join("");
    const mark = now > a && now < b ? `<span class="pw-now-mark" style="left:${pct(now)}%"></span>` : "";
    return { plan: pl, bar: seg + mark };
  };

  const render = (D) => {
    const now = Date.now();
    const stale = D.staleSince ? Date.parse(D.staleSince) : null; // датчик мовчить: після цього часу стан невідомий
    const maybe = !stale && D.maybeOff ? Date.parse(D.maybeOff) : null; // розетка пропала: світла, можливо, вже немає
    const iv = intervals(D.events || [], stale || maybe || now, D.gaps);
    const partial = (a, b) => D.gaps.some((g) => g.to > a && g.from < b);
    const approx = !!(D.events || []).slice(-1)[0]?.approx; // датчик помітив стан пізніше, ніж той почався
    const last = iv[iv.length - 1];
    const today = key(now), tomorrow = key(now + DAY);
    const sched = D.schedules || {};

    // ---- Зараз ----
    const box = $("#now");
    if (!last) {
      box.dataset.state = "na";
      $("#now-label").textContent = "Поки немає даних";
      $("#now-since").textContent = "Історія збирається з каналу @power_po2 — з'явиться після першої події.";
    } else if (stale) {
      box.dataset.state = "na";
      $("#now-label").textContent = "Датчик не на зв'язку";
      $("#now-since").innerHTML = `Чи є світло зараз — невідомо. Останні дані: ${key(stale) !== today ? weekday(stale) + " о " : ""}<b>${hm(stale)}</b>`;
    } else if (maybe) {
      box.dataset.state = "na";
      $("#now-label").textContent = "Можливо, зникло";
      $("#now-since").innerHTML = `Датчик у будинку пропав зі зв'язку о <b>${hm(maybe)}</b>. Можливо, світла вже немає, чекаємо підтвердження`;
    } else {
      box.dataset.state = last.on ? "on" : "off";
      $("#now-label").textContent = last.on ? "💡 Світло є" : "🕯 Світла немає";
      $("#now-since").innerHTML = `${approx ? "щонайменше " : ""}з ${hm(last.from)}${key(last.from) !== today ? ` (${weekday(last.from)})` : ""} · уже <b>${dur(now - last.from)}</b>`;
    }
    // найближчий плановий слот
    const slots = [today, tomorrow].flatMap((k) => (sched[k]?.slots || []).map(([s, e]) => ({ s: at(k, s), e: e === "24:00" || e === "00:00" ? midnight(k) + DAY : at(k, e) })));
    const cur = slots.find((x) => x.s <= now && now < x.e), next = slots.find((x) => x.s > now);
    // Екстрені без графіка — графік не діє; екстрені + графік — показуємо графік і примітку
    const emergency = sched[today]?.emergency;
    const emergOnly = emergency && !(sched[today]?.slots || []).length;
    const planTxt = cur ? (stale || maybe ? `За графіком зараз відключення до ${hmEnd(cur.e)}` : last && last.on ? `За графіком зараз відключення до ${hmEnd(cur.e)} — але світло поки є` : `За графіком світло має повернутися о ${hmEnd(cur.e)}`)
      : next ? `Наступне за графіком: ${key(next.s) === today ? "сьогодні" : "завтра"} ${hm(next.s)}–${hmEnd(next.e)}` : "";
    $("#now-plan").classList.toggle("pw-now__plan--alert", !!emergency);
    $("#now-plan").textContent = emergOnly ? "⚠ Екстрені відключення"
      : emergency ? (planTxt ? planTxt + " · ⚠ можливі й екстрені" : "⚠ Можливі екстрені відключення") : planTxt;

    // ---- Сьогодні ----
    const a = midnight(today), b = a + DAY;
    const t = bar(iv, a, b, sched[today]?.slots, now);
    // Лише екстрені: графік не діє — суцільна смуга на всю добу. Екстрені + графік: смуга графіка й примітка
    const plan = emergOnly ? '<i class="emerg"></i>' : t.plan;
    const label = emergOnly ? '<p class="pw-emerg-label"><b>⚠ Екстрені відключення</b> графік не діє, світло можуть вимкнути будь-коли</p>'
      : emergency ? (sched[today].lastKnown ? '<p class="pw-emerg-label"><b>⚠ Екстрені відключення</b> показано останній графік до них — світло можуть вимкнути й поза ним</p>'
        : '<p class="pw-emerg-label"><b>⚠ Також екстрені відключення</b> світло можуть вимкнути й поза графіком</p>') : "";
    $("#today").innerHTML = `${label}<div class="pw-plan${emergOnly ? " pw-plan--emerg" : ""}">${plan}</div><div class="pw-bar">${t.bar}</div>
      <div class="pw-ticks"><span style="left:0">00</span><span style="left:25%">06</span><span style="left:50%">12</span><span style="left:75%">18</span><span style="left:100%">24</span></div>`;
    document.querySelector(".pw-legend .lg-emerg").hidden = !emergOnly;
    document.querySelector(".pw-legend .lg-plan").hidden = !!emergOnly;
    $("#today-total").textContent = known(iv, a, Math.min(b, now)) ? offText(offIn(iv, a, Math.min(b, now)), partial(a, b)) : "";

    // ---- Графік ----
    const dayPlan = (k, label) => {
      const s = sched[k];
      if (!s) return `<div class="pw-day-plan"><h3>${label}</h3><p>Графіка ще немає.</p></div>`;
      const items = s.slots.map(([x, y]) => {
        const xs = at(k, x), ye = y === "24:00" || y === "00:00" ? midnight(k) + DAY : at(k, y);
        const cls = ye <= now ? "past" : xs <= now ? "now" : "";
        return `<li class="${cls}"><span>${x} – ${y}</span><span>${dur(ye - xs)}</span></li>`;
      }).join("");
      const total = s.slots.reduce((n, [x, y]) => n + ((y === "24:00" || y === "00:00" ? midnight(k) + DAY : at(k, y)) - at(k, x)), 0);
      return `<div class="pw-day-plan"><h3>${label}, ${weekday(midnight(k) + H)}</h3>
        ${s.emergency ? (s.lastKnown ? '<div class="pw-alert">⚠ Екстрені відключення. Нижче — останній графік, що діяв до них: світло можуть вимкнути й поза ним</div>'
          : s.slots.length ? '<div class="pw-alert">⚠ Діють також екстрені відключення — світло можуть вимкнути поза графіком</div>' : '<div class="pw-alert">🚨 Екстрені відключення — графіки не застосовуються</div>') : ""}
        ${s.slots.length ? `<ul>${items}</ul><p>Усього за графіком: ${dur(total)}</p>` : `<p>${s.emergency ? "Графік не діє — світло можуть вимкнути будь-коли." : s.waiting ? "Графік ще не опублікували." : s.noOutages ? "Відключень не заплановано 🎉" : "Планових відключень немає."}</p>`}</div>`;
    };
    $("#sched").innerHTML = dayPlan(today, "Сьогодні") + dayPlan(tomorrow, "Завтра");

    // ---- Тиждень ----
    let weekOff = 0;
    $("#week").innerHTML = Array.from({ length: 7 }, (_, i) => {
      const k = key(now - (6 - i) * DAY), s = midnight(k), e = Math.min(s + DAY, now);
      const r = bar(iv, s, s + DAY, null, now), off = offIn(iv, s, e), has = known(iv, s, e) > 0;
      weekOff += off;
      return `<div class="pw-row"><span>${weekday(s + H)}</span><div class="pw-bar">${r.bar}</div><b>${has ? (partial(s, e) ? "≥ " : "") + dur(off) : "—"}</b></div>`;
    }).join("");
    $("#week-total").textContent = iv.length ? offText(weekOff, partial(midnight(key(now - 6 * DAY)), now)) : "";

    // ---- Свіжість ----
    $("#updated").textContent = stale ? `датчик не на зв'язку · дані до ${hm(stale)}` : `${D.plug ? "стан — за датчиком у будинку" : "стан наживо"} · перевірено ${hm(Date.parse(D.updatedAt))}`;
    // Група ДТЕК — фіксована (54.1 з 29.11.2026); API Романа може віддавати стару
    document.querySelectorAll(".js-group").forEach((el) => (el.textContent = "група " + GROUP));
  };

  Power.watch(render, () => {
    $("#now").dataset.state = "na";
    $("#now-label").textContent = "Не вдалося завантажити";
    $("#now-since").innerHTML = 'Дивіться канал <a href="https://t.me/power_po2" style="color:inherit">@power_po2</a>';
  });
})();
