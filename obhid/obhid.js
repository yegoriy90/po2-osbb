// Сторінка «Обхід квартир»: запис добровольців, схвалення власником, групи по 2–3 людини і відмітки обходу.
// Усе зберігається в приватній Google-таблиці «ПО2 · Обхід» через Apps Script (tools/obhid-script, data.js → obhidUrl).
// У файлах сайту немає ні номерів квартир, ні телефонів: схвалений доброволець отримує лише квартири своєї групи за особистим кодом.
(function () {
  const S = window.SITE || {};
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  document.querySelectorAll("[data-bind]").forEach((el) => (el.textContent = S[el.dataset.bind] || ""));
  document.querySelectorAll("[data-href]").forEach((el) => (el.href = S[el.dataset.href] || "#"));

  const URL_ = S.obhidUrl || "";
  const KEY = "po2_obhid_code";
  const ST = { reg: "Зареєструвались", talk: "Поговорили", work: "Відкрили робітники", closed: "Закрито", tenant: "Квартиранти передадуть" };
  const TOLD = [["ohor", "Охорона"], ["cam", "Камери"], ["inv", "Інвертори"], ["yard", "Доступ до двору"], ["tar", "Тарифи"], ["bar", "Шлагбауми"], ["dah", "Як зареєструватись у ДАХ"]];
  const REACT = [["pos", "Підтримує"], ["think", "Подумає"], ["indiff", "Байдуже"], ["neg", "Проти"]];
  const COL = { reg: "#2E7D32", talk: "#00897B", tenant: "#ff8a1f", work: "#2F6FA8", closed: "#7a7f78" };
  const app = $("app");
  const store = { get: () => { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } },
    set: (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (e) {} } };
  const kv = (n) => { const a = n % 10, b = n % 100; return n + " " + (a === 1 && b !== 11 ? "квартира" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "квартири" : "квартир"); };
  const tel = (p) => "tel:" + String(p).replace(/[^\d+]/g, "");
  const fmt = (t) => (t ? new Date(t).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" }) : "");
  let toastT = 0;
  const toast = (m) => { $("toast").textContent = m; $("toast").classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("on"), 3500); };

  // особисте посилання: po2.kyiv.ua/obhid/#k=КОД — відкриває запис на іншому телефоні
  const m = location.hash.match(/k=([0-9a-f]{20,64})/i);
  if (m) { store.set(m[1]); history.replaceState(null, "", location.pathname); }
  let code = store.get(), data = null, filt = "todo", open = null, busy = false;

  const api = (body) => fetch(URL_, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "text/plain;charset=utf-8" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)));

  function load() {
    if (!URL_) { app.innerHTML = `<section class="ob-hero"><h1>Обхід квартир</h1><p>Запис скоро відкриється.</p></section>`; return; }
    if (!code) return renderJoin();
    if (busy) return;
    busy = true;
    api({ action: "me", code }).then((r) => {
      busy = false;
      if (!r.ok && r.error === "unknown") { store.set(""); code = ""; return renderJoin("Твій запис не знайдено. Запишись ще раз."); }
      if (!r.ok) return fail(r.error);
      data = r;
      if (r.status === "pending") return renderPending();
      if (r.status === "reserve") return renderReserve();
      renderGroup();
    }).catch(() => { busy = false; fail(); });
  }
  const fail = (msg) => { if (!data) app.innerHTML = `<div class="card ob-card"><p>${esc(msg || "Не вдалося завантажити. Перевір інтернет і онови сторінку.")}</p></div>`; else toast(msg || "Немає зв'язку"); };

  // ---------- запис
  function renderJoin(note) {
    app.innerHTML = `<section class="ob-hero"><p class="eyebrow">Ініціативна група ПО2</p><h1>Обхід <span class="hl">квартир</span></h1>
      <p>Ходимо по квартирах групами по 2–3 сусіди, щоб власники зареєструвались у ДАХ і ми створили ОСББ. Запишись, ініціативна група підтвердить, і ти побачиш свою групу та поверхи.</p></section>
      <section class="card ob-card">
        ${note ? `<p class="ob-err">${esc(note)}</p>` : ""}
        <form class="ob-form" id="join" novalidate>
          <label class="ob-f">Ім'я та прізвище<input name="name" maxlength="60" autocomplete="name" required></label>
          <div class="ob-row">
            <label class="ob-f">Під'їзд<select name="sec"><option value="">Обери</option><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
            <label class="ob-f">Твоя квартира<input name="apt" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="необов'язково"></label>
          </div>
          <label class="ob-f">Телефон<input name="phone" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" required></label>
          <label class="ob-chk"><input type="checkbox" name="ok">Я погоджуюсь, що мій телефон бачитимуть учасники моєї групи та ініціативна група.</label>
          <input class="ob-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
          <p class="ob-err" id="join-err" role="status"></p>
          <button class="btn btn--green" type="submit" id="join-go">Записатися</button>
        </form>
      </section>`;
    $("join").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target, v = (k) => f.elements[k].value.trim();
      const err = (t) => ($("join-err").textContent = t);
      if (v("name").length < 2) return err("Впиши ім'я та прізвище");
      if (!v("sec")) return err("Обери під'їзд");
      if (v("phone").replace(/\D/g, "").length < 9) return err("Перевір номер телефону");
      if (!f.elements.ok.checked) return err("Потрібна згода на показ телефону групі");
      $("join-go").disabled = true; err("");
      api({ action: "join", name: v("name"), sec: v("sec"), phone: v("phone"), apt: v("apt").replace(/\D/g, ""), website: v("website") })
        .then((r) => {
          if (!r.ok) { $("join-go").disabled = false; return err(r.error || "Не вдалося записатися"); }
          if (!r.code) { $("join-go").disabled = false; return; }
          code = r.code; store.set(code); data = null; load();
        })
        .catch(() => { $("join-go").disabled = false; err("Немає зв'язку. Спробуй ще раз."); });
    });
  }

  function linkBox() {
    const link = location.origin + location.pathname + "#k=" + code;
    return `<p class="ob-muted">Твоє особисте посилання. Збережи його, щоб відкрити обхід на іншому телефоні, і нікому не пересилай:</p>
      <div class="ob-copy"><code>${esc(link)}</code><button type="button" data-copy="${esc(link)}">Копіювати</button></div>`;
  }
  function meLine() {
    const x = data.me;
    return `<p class="ob-muted"><b>${esc(x.name)}</b> · під'їзд ${esc(x.sec)} · ${esc(x.phone)}${x.apt ? " · кв. " + esc(x.apt) : ""}</p>`;
  }
  function renderPending() {
    app.innerHTML = `<section class="ob-hero"><h1>Заявку <span class="hl">отримано</span></h1><p>Ініціативна група перевірить запис і підтвердить його. Після цього тут з'являться твоя група, її телефони й квартири для обходу.</p></section>
      <section class="card ob-card">${meLine()}${linkBox()}<button class="btn btn--outline btn--sm" type="button" data-act="reload">Перевірити ще раз</button>
      <button class="ob-link" type="button" data-act="forget">Це не мій запис</button></section>`;
  }
  function renderReserve() {
    app.innerHTML = `<section class="ob-hero"><h1>Ти <span class="hl">в запасі</span></h1><p>Групи під'їзду ${esc(data.me.sec)} поки повні. Ініціативна група поставить тебе в групу, і тут з'являться квартири.</p></section>
      <section class="card ob-card">${meLine()}${linkBox()}</section>`;
  }

  // ---------- група й квартири
  const v = (a) => a.v || {};
  const isRozt = (a) => (v(a).rozt === "no" ? false : v(a).rozt ? true : a.fund);
  const isOwn = (a) => a.dah === "власник" && !isRozt(a);
  const FL = [
    ["todo", "Не відвідані", (a) => !isOwn(a) && !isRozt(a) && !v(a).s],
    ["reg", "Зареєстр.", (a) => v(a).s === "reg"], ["talk", "Поговорили", (a) => v(a).s === "talk"],
    ["closed", "Закрито", (a) => v(a).s === "closed"], ["tenant", "Квартиранти", (a) => v(a).s === "tenant"], ["work", "Робітники", (a) => v(a).s === "work"],
    ["own", "Уже в ДАХ", isOwn], ["rozt", "Розтермінування", isRozt], ["all", "Усі", () => true],
  ];
  function renderGroup() {
    const d = data, A = d.apts.slice().sort((a, b) => (a.extra - b.extra) || (+a.sec - +b.sec) || (+a.n - +b.n));
    const need = A.filter((a) => !isOwn(a) && !isRozt(a)), done = need.filter((a) => v(a).s);
    const mine = A.filter((a) => !a.extra), fls = mine.map((a) => a.fl).filter(Boolean), f1 = Math.min(...fls), f2 = Math.max(...fls);
    const left = need.length - done.length;
    const cnt = {}; need.forEach((a) => { if (v(a).s) cnt[v(a).s] = (cnt[v(a).s] || 0) + 1; });
    const fn = (FL.find((x) => x[0] === filt) || FL[0])[2];
    const rows = A.filter(fn);
    let tiles = "", cur = null, buf = [];
    const flush = () => { if (buf.length) tiles += `<div class="ob-dec">${esc(cur)}</div><div class="ob-grid">${buf.join("")}</div>`; buf = []; };
    rows.forEach((a) => {
      const head = a.extra ? `Додатково · під'їзд ${a.sec} · ${a.fl} поверх` : `${a.fl} поверх`;
      if (head !== cur) { flush(); cur = head; }
      const x = v(a), cls = "ob-t" + (x.s ? "" : isOwn(a) ? " own" : isRozt(a) ? " rozt" : "") + (x.note ? " note" : "");
      const sub = x.s ? ST[x.s].split(" ")[0] : isOwn(a) ? "у ДАХ" : isRozt(a) ? "розтерм." : a.area ? Math.round(a.area) + " м²" : "—";
      buf.push(`<button type="button" class="${cls}"${x.s ? ` data-s="${esc(x.s)}"` : ""} data-n="${esc(a.n)}" aria-label="Квартира ${esc(a.n)}"><b>${esc(a.n)}</b><span>${esc(sub)}</span></button>`);
    });
    flush();
    app.innerHTML = `<section class="ob-hero"><h1>Під'їзд ${esc(d.me.sec)} · <span class="hl">група ${esc(d.me.grp)}</span></h1><p>Поверхи ${f1}–${f2}, ${kv(mine.length)}${A.length > mine.length ? ` і ще ${kv(A.length - mine.length)} в додаткових блоках` : ""}. Телефони групи бачать лише її учасники та ініціативна група.</p></section>
      <details class="card ob-card ob-help"><summary>Як користуватися</summary><ol>
        <li>Домовтеся в групі, коли йдете. Твої поверхи й квартири нижче.</li>
        <li>Після розмови натисни на квартиру: обери результат, відміть теми, про які сказали, і як відреагували мешканці. Натисни «Зберегти».</li>
        <li>Плитки з написом «у ДАХ» — власник уже зареєструвався, туди не заходимо. Штриховані — розтермінування, голосу немає.</li>
        <li>Обійшли всі свої квартири й хочете ще — натисніть «Дати ще квартири», ініціативна група видасть новий блок.</li>
      </ol></details>
      <section class="card ob-card ob-group"><h2>Твоя група</h2><ul>${d.group.map((g) => `<li><div><b>${esc(g.name)}</b>${g.apt ? `<span> · кв. ${esc(g.apt)}</span>` : ""}</div><a href="${esc(tel(g.phone))}">${esc(g.phone)}</a></li>`).join("")}</ul>
        ${d.group.length < 2 ? `<p class="ob-need">Поки в групі тільки ти. Ініціативна група додасть ще людину.</p>` : ""}</section>
      <section class="card ob-card">
        <div class="ob-stat"><span><b>${done.length}</b> / ${need.length} відвідано</span><button class="ob-link" type="button" data-act="reload">Оновити</button></div>
        <div class="ob-bar">${Object.keys(COL).map((k) => `<i style="width:${need.length ? ((cnt[k] || 0) / need.length) * 100 : 0}%;background:${COL[k]}"></i>`).join("")}</div>
        ${d.req === "pending" ? `<p class="ob-more-note">Запит на ще квартири надіслано. Коли ініціативна група видасть блок, він з'явиться тут.</p>`
          : left === 0 ? `<p class="ob-more-note">Усі ваші квартири обійдено. Дякуємо!</p><button class="btn btn--green btn--sm" type="button" data-act="more">Дати ще квартири</button>` : ""}
      </section>
      <div class="ob-chips">${FL.map(([k, l, f]) => `<button type="button" data-f="${k}" aria-pressed="${k === filt}">${l} <em>${A.filter(f).length}</em></button>`).join("")}</div>
      <div>${tiles || `<div class="ob-empty">${filt === "todo" ? "Усі квартири групи мають результат візиту" : "Тут поки порожньо"}</div>`}
        <div class="ob-legend"><span><i style="background:var(--green-bg)"></i>власник уже в ДАХ</span><span><i style="border:1.5px dashed var(--muted)"></i>розтермінування, голосу немає</span><span><i style="background:var(--muted);border-radius:50%;width:7px;height:7px"></i>є нотатка</span></div></div>
      <section class="card ob-card">${meLine()}${linkBox()}</section>`;
  }

  // ---------- картка квартири
  function openSheet(n) {
    const a = data.apts.find((x) => x.n === n); if (!a) return;
    const x = v(a);
    open = { a, s: x.s || "", told: new Set(x.told || []), react: x.react || "" };
    $("sh-n").textContent = "Кв. " + a.n;
    $("sh-meta").textContent = [a.fl ? a.fl + " поверх" : "", a.area ? a.area + " м²" : "", a.dah ? (a.dah === "власник" ? "власник у ДАХ" : "у ДАХ як " + a.dah) : "не в ДАХ", isRozt(a) ? "розтермінування" : ""].filter(Boolean).join(" · ");
    let o = `<option value="">Як у реєстрі: ${a.fund ? "так, фонд забудовника" : "ні"}</option>`;
    for (let y = 2025; y <= 2040; y++) o += `<option value="${y}">Так, кредит до ${y} року</option>`;
    $("sh-rozt").innerHTML = o + `<option value="no">Ні, вже виплатили</option>`;
    $("sh-rozt").value = x.rozt || ""; $("sh-note").value = x.note || ""; $("sh-err").textContent = "";
    $("sh-by").textContent = x.by ? "Остання відмітка: " + x.by + (x.at ? ", " + fmt(x.at) : "") : "";
    paint(); $("scrim").classList.add("on"); $("sheet").classList.add("on");
  }
  function paint() {
    document.querySelectorAll("#opts button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.s === open.s));
    $("told").innerHTML = TOLD.map(([k, l]) => `<button type="button" data-t="${k}" aria-pressed="${open.told.has(k)}">${l}</button>`).join("");
    $("react").innerHTML = REACT.map(([k, l]) => `<button type="button" data-r="${k}" aria-pressed="${open.react === k}">${l}</button>`).join("");
  }
  const closeSheet = () => { open = null; $("scrim").classList.remove("on"); $("sheet").classList.remove("on"); };
  function save(clear) {
    if (!open) return;
    const a = open.a;
    const body = clear ? { action: "visit", code, n: a.n, s: "", told: [], react: "", rozt: "", note: "" }
      : { action: "visit", code, n: a.n, s: open.s, told: [...open.told], react: open.react, rozt: $("sh-rozt").value, note: $("sh-note").value.trim().slice(0, 300) };
    $("sh-save").disabled = $("sh-clear").disabled = true;
    api(body).then((r) => {
      $("sh-save").disabled = $("sh-clear").disabled = false;
      if (!r.ok) return ($("sh-err").textContent = r.error || "Не збереглося");
      a.v = r.v; closeSheet(); renderGroup(); toast((clear ? "Скинуто: кв. " : "Збережено: кв. ") + a.n);
    }).catch(() => { $("sh-save").disabled = $("sh-clear").disabled = false; $("sh-err").textContent = "Немає зв'язку. Спробуй ще раз."; });
  }
  $("opts").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || !open) return; open.s = open.s === b.dataset.s ? "" : b.dataset.s; paint(); });
  $("told").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (!b || !open) return; open.told.has(b.dataset.t) ? open.told.delete(b.dataset.t) : open.told.add(b.dataset.t); paint(); });
  $("react").addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (!b || !open) return; open.react = open.react === b.dataset.r ? "" : b.dataset.r; paint(); });
  $("sh-x").addEventListener("click", closeSheet);
  $("scrim").addEventListener("click", closeSheet);
  $("sh-save").addEventListener("click", () => save(false));
  $("sh-clear").addEventListener("click", () => save(true));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && open) closeSheet(); });

  app.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.n) openSheet(b.dataset.n);
    else if (b.dataset.f) { filt = b.dataset.f; renderGroup(); }
    else if (b.dataset.act === "reload") load();
    else if (b.dataset.act === "more") {
      b.disabled = true;
      api({ action: "more", code }).then((r) => { if (!r.ok) { b.disabled = false; return toast(r.error || "Не вдалося надіслати"); } data.req = "pending"; renderGroup(); toast("Запит надіслано"); })
        .catch(() => { b.disabled = false; toast("Немає зв'язку"); });
    }
    else if (b.dataset.act === "forget") { store.set(""); code = ""; data = null; renderJoin(); }
    else if (b.dataset.copy) {
      const t = b.dataset.copy;
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast("Посилання скопійовано"), () => toast("Скопіюй посилання вручну"));
    }
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden && code && !open) load(); });
  load();
})();
