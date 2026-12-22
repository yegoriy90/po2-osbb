// «Обхід квартир»: запис добровольців, схвалення ініціативною групою, групи по 2–3 людини і відмітки обходу.
// Дані — приватна Google-таблиця «ПО2 · Обхід» через Apps Script (tools/obhid-script, data.js → obhidUrl).
// У файлах сайту немає ні номерів квартир, ні телефонів: схвалений доброволець отримує квартири своєї групи за особистим кодом.
(function () {
  const S = window.SITE || {};
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const URL_ = S.obhidUrl || "", KEY = "po2_obhid_code";
  const ST = { reg: "Зареєструвались", talk: "Поговорили", work: "Відкрили робітники", closed: "Закрито", back: "Повернутись", tenant: "Квартиранти передадуть" };
  const TOLD = [["ohor", "Охорона"], ["cam", "Камери"], ["inv", "Інвертори"], ["yard", "Доступ до двору"], ["tar", "Тарифи"], ["bar", "Шлагбауми"], ["dah", "Як зареєструватись у ДАХ"]];
  const REACT = [["pos", "Підтримує"], ["think", "Подумає"], ["indiff", "Байдуже"], ["neg", "Проти"]];
  const app = $("app");
  const store = { get: () => { try { return localStorage.getItem(KEY) || ""; } catch (e) { return ""; } },
    set: (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (e) {} } };
  const tel = (p) => "tel:" + String(p).replace(/[^\d+]/g, "");
  const fmt = (t) => (t ? new Date(t).toLocaleString("uk-UA", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" }) : "");
  const kv = (n) => { const a = n % 10, b = n % 100; return n + " " + (a === 1 && b !== 11 ? "квартира" : a >= 2 && a <= 4 && (b < 12 || b > 14) ? "квартири" : "квартир"); };
  let toastT = 0;
  const toast = (m) => { $("toast").textContent = m; $("toast").classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("on"), 3500); };

  // особисте посилання po2.kyiv.ua/obhid/#k=КОД відкриває запис на іншому телефоні
  const m = location.hash.match(/k=([0-9a-f]{20,64})/i);
  if (m) { store.set(m[1]); history.replaceState(null, "", location.pathname); }
  let saving = 0, code = store.get(), data = null, tab = "own", filt = "todo", q = "", open = null, busy = false;

  const api = (body) => fetch(URL_, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "text/plain;charset=utf-8" } })
    .then((r) => (r.ok ? r.json() : Promise.reject(r.status)));
  const head = (on) => { ["hBar", "tabs", "hSync"].forEach((id) => ($(id).hidden = !on)); if (!on) $("hStat").innerHTML = ""; };

  function load() {
    if (!URL_) { head(false); app.innerHTML = `<div class="card"><h2>Обхід квартир</h2><p>Запис скоро відкриється.</p></div>`; return; }
    if (!code) return renderJoin();
    if (busy) return;
    busy = true;
    if (!data) $("sync").textContent = "Завантаження…";
    api({ action: "me", code }).then((r) => {
      busy = false;
      if (!r.ok && r.error === "unknown") { store.set(""); code = ""; data = null; return renderJoin("Твій запис не знайдено. Запишись ще раз."); }
      if (!r.ok) return fail(r.error);
      if (saving && data && data.status === "ok") return; // не затирати відмітку, яка ще зберігається
      data = r;
      if (r.status === "pending") return renderWait("Заявку отримано", "Ініціативна група перевірить запис і підтвердить його. Після цього тут з'являться твоя група, її телефони й квартири для обходу.");
      if (r.status === "reserve") return renderWait("Ти в запасі", `Групи під'їзду ${esc(r.me.sec)} поки повні. Можеш доєднатися до людей з іншого під'їзду або дочекатися, поки ініціативна група поставить тебе в групу.`);
      render();
    }).catch(() => { busy = false; fail(); });
  }
  const fail = (msg) => { if (!data || data.status !== "ok") { head(false); app.innerHTML = `<div class="card"><p>${esc(msg || "Не вдалося завантажити. Перевір інтернет і онови сторінку.")}</p></div>`; } else toast(msg || "Немає зв'язку"); };

  // ---------- запис і очікування
  function renderJoin(note) {
    head(false);
    app.innerHTML = `<div class="card"><h2>Запис в обхід</h2>
      <p>Ходимо по квартирах групами по 2–3 сусіди, щоб власники зареєструвались у ДАХ і ми створили ОСББ.</p>
      <p class="mute">Після запису ініціативна група підтвердить тебе. Тоді тут відкриється твоя частина квартир: обходите їх, відмічаєте, про що розповіли і як відреагували мешканці.</p>
      ${note ? `<p class="err">${esc(note)}</p>` : ""}
      <form class="form" id="join" novalidate>
        <label class="f">Ім'я та прізвище<input name="name" maxlength="60" autocomplete="name" required></label>
        <div class="row2">
          <label class="f">Під'їзд<select name="sec"><option value="">Обери</option><option>1</option><option>2</option><option>3</option><option>4</option></select></label>
          <label class="f">Твоя квартира<input name="apt" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="необов'язково"></label>
        </div>
        <label class="f">Телефон<input name="phone" type="tel" inputmode="tel" maxlength="20" autocomplete="tel" required></label>
        <label class="chk"><input type="checkbox" name="ok">Я погоджуюсь, що мій телефон бачитимуть учасники моєї групи та ініціативна група.</label>
        <input class="hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
        <p class="err" id="joinErr" role="status"></p>
        <button class="go" type="submit" id="joinGo">Записатися</button>
      </form></div>`;
    $("join").addEventListener("submit", (e) => {
      e.preventDefault();
      const f = e.target, v = (k) => f.elements[k].value.trim(), err = (t) => ($("joinErr").textContent = t);
      if (v("name").length < 2) return err("Впиши ім'я та прізвище");
      if (!v("sec")) return err("Обери під'їзд");
      if (v("phone").replace(/\D/g, "").length < 9) return err("Перевір номер телефону");
      if (!f.elements.ok.checked) return err("Потрібна згода на показ телефону групі");
      $("joinGo").disabled = true; err("");
      api({ action: "join", name: v("name"), sec: v("sec"), phone: v("phone"), apt: v("apt").replace(/\D/g, ""), website: v("website") })
        .then((r) => {
          if (!r.ok) { $("joinGo").disabled = false; return err(r.error || "Не вдалося записатися"); }
          if (!r.code) { $("joinGo").disabled = false; return; }
          code = r.code; store.set(code); data = null; load();
        })
        .catch(() => { $("joinGo").disabled = false; err("Немає зв'язку. Спробуй ще раз."); });
    });
  }
  function linkBox() {
    const link = location.origin + location.pathname + "#k=" + code;
    return `<p class="mute">Твоє особисте посилання. Збережи його, щоб відкрити обхід на іншому телефоні, і нікому не пересилай:</p>
      <div class="copy"><code>${esc(link)}</code><button type="button" data-copy="${esc(link)}">Копіювати</button></div>`;
  }
  const meLine = () => { const x = data.me; return `<p class="mute"><b>${esc(x.name)}</b> · під'їзд ${esc(x.sec)} · ${esc(x.phone)}${x.apt ? " · кв. " + esc(x.apt) : ""}</p>`; };
  function renderWait(title, text) {
    head(false);
    const w = data.status === "pending" && data.me.with;
    app.innerHTML = `<div class="card"><h2>${esc(title)}</h2><p>${text}</p>
      <div class="back-here"><span>Можеш закрити сторінку. Щоб перевірити, чи тебе схвалили, відкрий у цьому ж браузері</span><b>po2.kyiv.ua/obhid</b><span>Телефон тебе запам'ятав, записуватися вдруге не треба.</span></div>
      ${meLine()}${linkBox()}
      <button class="go" type="button" data-act="reload">Перевірити ще раз</button>
      <button class="link" type="button" data-act="forget">Це не мій запис</button></div>
      <div class="card"><h2>З ким іти</h2>
      <p>${w ? `Після схвалення потрапиш у групу, де <b>${esc(w)}</b>, якщо там ще буде місце.` : "Хочеш іти з кимось конкретним, навіть з іншого під'їзду? Обери людину. Інакше групу підбере ініціативна група."}</p>
      <div id="teamsBox"><button class="go" type="button" data-act="teams">Показати, з ким можна піти</button></div>
      ${w ? `<button class="link" type="button" data-act="nowith">Нехай групу підбере ініціативна група</button>` : ""}</div>`;
  }
  // список груп, де є місце: лише ім'я з першою літерою прізвища й під'їзд
  function loadTeams() {
    const box = $("teamsBox"); if (!box) return;
    box.innerHTML = `<p class="mute">Завантаження…</p>`;
    api({ action: "teams", code }).then((r) => {
      if (!r.ok) return (box.innerHTML = `<p class="err">${esc(r.error === "unknown" ? "Запис не знайдено" : r.error || "Не вдалося завантажити")}</p>`);
      box.innerHTML = r.teams.length ? r.teams.map((t) => `<div class="tm"><div><b>${t.people.map((p) => esc(p.name) + (p.sec !== t.s ? ` <small>(п. ${esc(p.sec)})</small>` : "")).join(", ")}</b>
          <span>група обходить під'їзд ${esc(t.s)} · ${t.people.length} з ${r.max}</span></div><button class="hb" type="button" data-with="${esc(t.k)}">Іти з ними</button></div>`).join("")
        : `<p class="mute">Поки немає груп із вільним місцем. Ініціативна група підбере тобі людей.</p>`;
    }).catch(() => (box.innerHTML = `<p class="err">Немає зв'язку. Спробуй ще раз.</p>`));
  }
  function pickWith(k, b) {
    if (data && data.status === "ok" && !confirm("Перейти в іншу групу? Квартири й телефони зміняться на квартири й телефони нової групи.")) return;
    if (b) b.disabled = true;
    api({ action: "with", code, k }).then((r) => {
      if (!r.ok) { if (b) b.disabled = false; return toast(r.error || "Не вдалося"); }
      toast(r.moved ? "Ти в новій групі" : k ? "Вибір збережено" : "Групу підбере ініціативна група");
      closeAll(); data = null; load();
    }).catch(() => { if (b) b.disabled = false; toast("Немає зв'язку"); });
  }

  // ---------- квартири
  const v = (a) => a.v || {};
  const isRozt = (a) => (v(a).rozt === "no" ? false : v(a).rozt ? true : a.fund);
  const roztYear = (a) => (v(a).rozt && v(a).rozt !== "no" ? v(a).rozt : "");
  // «довіреність» у колонці ДАХ аркуша «Квартири»: зараховано як власник, але на установчих зборах — особисто
  const isProxy = (a) => /довір/i.test(a.dah || "");
  const isOwn = (a) => (a.dah === "власник" || isProxy(a)) && !isRozt(a);
  const tabOf = (a) => (data && data.all ? "s" + a.sec : a.extra ? "x" + a.sec : "own");
  const FILTERS = [["todo", "Не відвідані", null], ["back", "Повернутись", "back"], ["rozt", "Розтермінування", "rozt"], ["reg", "Зареєстр.", "reg"], ["talk", "Поговорили", "talk"], ["work", "Робітники", "work"],
    ["closed", "Закрито", "closed"], ["tenant", "Квартиранти", "tenant"], ["own", "Уже в ДАХ", "own"], ["all", "Усі", null]];
  const FN = { todo: (a) => !isOwn(a) && (!v(a).s || v(a).s === "back"), rozt: isRozt, own: isOwn, all: () => true };
  const fnOf = (k) => FN[k] || ((a) => v(a).s === k);

  function tabsList() {
    if (data.all) return [...new Set(data.apts.map((a) => a.sec))].sort().map((s) => ["s" + s, `Під'їзд ${s}`]);
    const A = data.apts, t = [["own", `П${data.me.tsec} · г${data.me.grp}`]];
    [...new Set(A.filter((a) => a.extra).map((a) => a.sec))].sort().forEach((s) => t.push(["x" + s, `П${s} · дод.`]));
    return t;
  }
  function render() {
    const d = data, A = d.apts.slice().sort((a, b) => (+a.n) - (+b.n));
    const need = A.filter((a) => !isOwn(a)), done = need.filter((a) => v(a).s && v(a).s !== "back");
    const tabs = tabsList(); if (!tabs.some((x) => x[0] === tab)) { const my = "s" + (d.me.tsec || d.me.sec); tab = d.all ? (tabs.some((x) => x[0] === my) ? my : tabs[0][0]) : "own"; }
    head(true);
    $("hStat").innerHTML = `${done.length}<small> / ${need.length} відвідано</small>`;
    $("hBar").innerHTML = ["reg", "talk", "tenant", "work", "closed"].map((x) => `<i style="width:${need.length ? (done.filter((a) => v(a).s === x).length / need.length) * 100 : 0}%;background:var(--${x})"></i>`).join("");
    $("tabs").innerHTML = tabs.map(([k, l]) => { const left = A.filter((a) => tabOf(a) === k && FN.todo(a)).length;
      return `<button class="tab" role="tab" type="button" data-tab="${k}" aria-selected="${k === tab}"><b>${esc(l)}</b><span>${left ? left + " лиш." : "✓ все"}</span></button>`; }).join("");
    $("sync").textContent = (d.all ? "Усі під'їзди відкриті · " : "") + (d.me.grp ? `група ${d.me.grp} · ${d.group.length} ${d.group.length === 1 ? "людина" : d.group.length < 5 ? "людини" : "людей"}` : "без групи") + " · відмітки спільні";

    const T = A.filter((a) => tabOf(a) === tab);
    let rows = T.filter((a) => !q || String(a.n).includes(q));
    if (!q) rows = rows.filter(fnOf(filt));
    const fl = (a) => a.fl || 0, F = {};
    T.forEach((a) => { const k = fl(a); F[k] = F[k] || [1e9, 0]; F[k][0] = Math.min(F[k][0], +a.n); F[k][1] = Math.max(F[k][1], +a.n); });
    const label = (f) => `${f} поверх · кв. ${F[f][0]}–${F[f][1]}${!d.all && tab === "own" ? " · група " + d.me.grp : ""}`;
    let tiles = "", cur = null, buf = [];
    const flush = () => { if (buf.length) tiles += `<div class="dec">${esc(label(cur))}</div><div class="grid">${buf.join("")}</div>`; buf = []; };
    rows.forEach((a) => {
      if (fl(a) !== cur) { flush(); cur = fl(a); }
      const x = v(a); let c = "t";
      if (x.s) c += " s-" + x.s; else if (isOwn(a)) c += " own"; else if (isRozt(a)) c += " rozt"; else { if (a.dah) c += " u"; if (a.area >= 80) c += " big"; }
      if (x.note) c += " has-note";
      const icon = x.s ? `<svg><use href="#i-${esc(x.s)}"/></svg>` : isOwn(a) ? (isProxy(a) ? `<span>дов.</span>` : `<svg><use href="#i-own"/></svg>`) : isRozt(a) ? (roztYear(a) ? `<span>до ${esc(roztYear(a))}</span>` : `<svg><use href="#i-rozt"/></svg>`) : `<span>${a.area ? Math.round(a.area) + " м²" : "—"}</span>`;
      buf.push(`<button type="button" class="${c}" data-n="${esc(a.n)}" aria-label="Квартира ${esc(a.n)}${x.s ? ", " + ST[x.s] : ""}"><b>${esc(a.n)}</b>${icon}</button>`);
    });
    flush();
    const left = need.length - done.length, tl = T.filter(FN.todo).length, tn = T.filter((a) => !isOwn(a)).length;
    const title = d.all ? `Під'їзд ${tab.slice(1)}` : tab === "own" ? `Під'їзд ${d.me.tsec} · група ${d.me.grp}` : `Під'їзд ${tab.slice(1)} · додатково`;
    app.innerHTML = `<details class="why"><summary>Що сказати біля дверей · головні проблеми ЖК</summary>
        <p class="why-lead">Щоб створити ОСББ, власники понад 50% площі мають зареєструватися в ДАХ.</p>
        <ol><li><b>Охорона:</b> пропускає сторонніх, на даху зламали замок і СКД.</li>
          <li><b>Камери:</b> не працюють з весни, КК так і не поставила нові.</li>
          <li><b>Інвертори:</b> без світла зупиняються насоси і зникають вода й тепло. КК дозволить ставити тільки за рішенням власників понад 50%.</li>
          <li><b>Доступ до двору:</b> на стилобат легко потрапити, а його ніхто не охороняє, тому в дворі постійно сторонні люди.</li>
          <li><b>Тарифи:</b> платимо за кошторисом, якого ніхто не бачив, а звіт за 2025 рік без підпису й печатки.</li>
          <li><b>Шлагбауми:</b> працює один із трьох, усі чотири секції їздять через нього.</li></ol>
        <p class="why-lead">Через ОСББ власники самі обирають управителя, охорону й затверджують кошторис.</p>
        <p class="why-lead"><b>Весь договір показувати не треба:</b> для ДАХ і групи власників достатньо однієї сторінки договору з номером квартири, решту можна замалювати.</p></details>
      <div class="chips" role="group" aria-label="Фільтр">${FILTERS.map(([k, l, ic]) => `<button type="button" class="chip" data-f="${k}" aria-pressed="${k === filt}">${ic ? `<svg style="color:var(--${ic === "own" ? "g" : ic === "rozt" ? "mute" : ic})"><use href="#i-${ic}"/></svg>` : ""}${l} <em>${T.filter(fnOf(k)).length}</em></button>`).join("")}</div>
      <div class="ctl"><input class="find" id="find" type="search" inputmode="numeric" placeholder="№ квартири" aria-label="Знайти номер" value="${esc(q)}"></div>
      <div class="sec-h"><h2>${esc(title)}</h2><span>залишилось ${tl} з ${tn}</span></div>
      ${tiles || (q ? `<div class="empty"><b>Немає</b>№ ${esc(q)} не знайдено тут</div>` : filt === "todo" ? `<div class="empty"><b>Обійдено</b>Усі квартири мають результат візиту</div>` : `<div class="empty"><b>Порожньо</b>Тут ще немає квартир із цим статусом</div>`)}
      ${d.req === "pending" ? `<div class="more"><p>Запит на ще поверх надіслано. Коли ініціативна група його видасть, він з'явиться тут окремою вкладкою.</p></div>`
        : d.all ? "" : `<div class="more">${left === 0 && need.length ? "<p>Ви обійшли всі свої квартири. Дякуємо!</p>" : ""}<button class="go" type="button" data-act="more" data-left="${left}">Ще поверх</button></div>`}
      <div class="legend"><span><i style="background:#efe7fb;border:2px solid var(--back)"></i>прийти ще раз</span><span><i style="background:var(--own)"></i>власник уже в ДАХ («дов.» — є довіреність)</span><span><i style="border:1.5px dashed var(--mute);background:repeating-linear-gradient(135deg,var(--own) 0 3px,transparent 3px 6px)"></i>розтермінування, теж заходимо</span><span><i style="border:2px solid var(--tenant)"></i>у ДАХ без документа</span><span><i style="box-shadow:inset 0 -3px 0 var(--g);border:1px solid var(--line)"></i>від 80 м²</span><span><i style="background:var(--mute);border-radius:50%;width:7px;height:7px"></i>є нотатка</span></div>`;
    const fi = $("find");
    fi.addEventListener("input", () => { q = fi.value.replace(/\D/g, ""); const pos = fi.selectionStart; render(); const n = $("find"); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} });
  }

  // ---------- картка квартири
  function openSheet(n) {
    const a = data.apts.find((x) => x.n === n); if (!a) return;
    const x = v(a);
    open = { a, s: x.s || "", told: new Set(x.told || []), react: x.react || "" };
    $("shN").textContent = "Кв. " + a.n;
    $("shMeta").textContent = [a.extra ? "під'їзд " + a.sec : "", a.fl ? a.fl + " поверх" : "", a.area ? a.area + " м²" : "площа невідома"].filter(Boolean).join(" · ");
    $("shFlag").innerHTML = isRozt(a) ? `<div class="sh-flag rozt">Розтермінування${roztYear(a) ? " до " + esc(roztYear(a)) + " року" : ""}. Голосу поки немає, але теж заходимо: розкажіть про ОСББ і уточніть, до якого року кредит.</div>`
      : isOwn(a) ? (isProxy(a) ? `<div class="sh-flag own">Є довіреність: зараховано, як власник, заходити не треба. На установчих зборах треба бути особисто.</div>` : `<div class="sh-flag own">Власник уже підтверджений у ДАХ</div>`)
      : a.dah ? `<div class="sh-flag u">У ДАХ як ${esc(a.dah)}: попросити витяг або договір купівлі-продажу</div>` : "";
    let o = `<option value="">Як у реєстрі: ${a.fund ? "так, фонд забудовника" : "ні"}</option>`;
    for (let y = 2025; y <= 2040; y++) o += `<option value="${y}">Так, кредит до ${y} року</option>`;
    $("shRozt").innerHTML = o + `<option value="no">Ні, вже виплатили</option>`;
    $("shRozt").value = x.rozt || ""; $("shNote").value = x.note || ""; $("shErr").textContent = "";
    $("shMore").open = !!((x.told && x.told.length) || x.rozt || x.note);
    $("shWhen").textContent = x.by ? "Оновлено " + fmt(x.at) + " · " + x.by : "";
    paint(); $("scrim").classList.add("on"); $("sheet").classList.add("on");
  }
  function paint() {
    document.querySelectorAll(".opt").forEach((b) => b.setAttribute("aria-pressed", b.dataset.s === open.s));
    $("told").innerHTML = TOLD.map(([k, l]) => `<button type="button" class="tag" data-t="${k}" aria-pressed="${open.told.has(k)}">${l}</button>`).join("");
    $("react").innerHTML = REACT.map(([k, l]) => `<button type="button" class="tag r-${k}" data-r="${k}" aria-pressed="${open.react === k}">${l}</button>`).join("");
  }
  const closeAll = () => { open = null; ["sheet", "grp", "qr"].forEach((id) => $(id).classList.remove("on")); $("scrim").classList.remove("on"); };
  function save(clear) {
    if (!open) return;
    const a = open.a;
    const body = clear ? { action: "visit", code, n: a.n, s: "", told: [], react: "", rozt: "", note: "" }
      : { action: "visit", code, n: a.n, s: open.s, told: [...open.told], react: open.react, rozt: $("shRozt").value, note: $("shNote").value.trim().slice(0, 300) };
    const x = v(a);
    if (!clear && body.s === (x.s || "") && body.note === (x.note || "") && body.react === (x.react || "") && body.rozt === (x.rozt || "") && body.told.join() === (x.told || []).join()) return closeAll();
    // одразу показуємо результат, скрипт відповідає 1–3 с; якщо не збереглося — повертаємо як було
    const prev = a.v, mine = { s: body.s, told: body.told, react: body.react, rozt: body.rozt, note: body.note, by: data.me.name, at: Date.now() };
    a.v = mine; saving++; closeAll(); render();
    toast("Кв. " + a.n + " — " + (body.s ? ST[body.s].toLowerCase() : clear ? "скинуто" : "збережено"));
    const undo = (msg) => { if (a.v === mine) a.v = prev; if (!open) render(); toast(msg); };
    api(body).then((r) => {
      saving--;
      if (!r.ok) return undo("Кв. " + a.n + " не збереглася: " + (r.error || "помилка") + ". Відміть ще раз.");
      if (a.v === mine) { a.v = r.v; if (!open) render(); }
    }).catch(() => { saving--; undo("Кв. " + a.n + " не збереглася: немає зв'язку. Відміть ще раз."); });
  }
  $("opts").addEventListener("click", (e) => { const b = e.target.closest(".opt"); if (!b || !open) return; open.s = open.s === b.dataset.s ? "" : b.dataset.s; paint(); });
  $("told").addEventListener("click", (e) => { const b = e.target.closest("[data-t]"); if (!b || !open) return; open.told.has(b.dataset.t) ? open.told.delete(b.dataset.t) : open.told.add(b.dataset.t); paint(); });
  $("react").addEventListener("click", (e) => { const b = e.target.closest("[data-r]"); if (!b || !open) return; open.react = open.react === b.dataset.r ? "" : b.dataset.r; paint(); });
  $("shSave").addEventListener("click", () => save(false));
  $("shClear").addEventListener("click", () => save(true));
  $("shX").addEventListener("click", closeAll);
  $("grpX").addEventListener("click", closeAll);
  $("qrX").addEventListener("click", closeAll);
  if (S.dahBuilding) document.querySelectorAll('[data-bind="dahBuilding"]').forEach((x) => (x.textContent = S.dahBuilding));
  // QR для мешканців біля дверей: ДАХ і чат власників (ті самі коди, що на головній)
  const qrShow = (k) => { document.querySelectorAll("[data-qr]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.qr === k)); document.querySelectorAll("[data-qrp]").forEach((x) => (x.hidden = x.dataset.qrp !== k)); };
  $("qrBtn").addEventListener("click", () => { qrShow("dah"); $("scrim").classList.add("on"); $("qr").classList.add("on"); });
  $("qr").addEventListener("click", (e) => { const b = e.target.closest("[data-qr]"); if (b) qrShow(b.dataset.qr); });
  $("scrim").addEventListener("click", closeAll);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAll(); });

  // ---------- моя група
  $("grpBtn").addEventListener("click", () => {
    if (!data || data.status !== "ok") return;
    const d = data;
    $("gpH").textContent = d.me.grp ? `Група ${d.me.grp}` + (d.all ? "" : ` · обходить під'їзд ${d.me.tsec}`) : "Моя група";
    $("grpBody").innerHTML = d.group.map((g) => `<div class="tm"><div><b>${esc(g.name)}</b><span>${["під'їзд " + esc(g.sec), g.apt ? "кв. " + esc(g.apt) : ""].filter(Boolean).join(" · ")}</span></div><a href="${esc(tel(g.phone))}">${esc(g.phone)}</a></div>`).join("") +
      (d.group.length < 2 ? `<p class="need">Поки в групі тільки ти. Ініціативна група додасть ще людину, або перейди до когось нижче.</p>` : "") +
      `<p class="mute">Телефони групи бачать лише її учасники та ініціативна група.</p>
      <div class="lbl">Як користуватися</div><ol class="help">
        <li>Домовтеся в групі, коли йдете. Ваші поверхи на головному екрані.</li>
        <li>Після дверей натисни на квартиру: хто відкрив і як відповіли. Натисни «Готово». Теми й нотатка — у «Більше», за бажанням.</li>
        <li>Живуть, але не відкрили — «Прийти ще»: квартира лишиться серед не відвіданих, фіолетова.</li>
        <li>Світло-зелені плитки — власник уже в ДАХ або є довіреність («дов.»), туди не заходимо. Штриховані з годинником — розтермінування: голосу поки немає, але теж заходимо.</li>
        <li>Помаранчева рамка — мешканець у ДАХ, але без документа на власність: попросіть витяг або договір.</li>
        <li>Кнопка «QR» угорі: покажіть мешканцю код ДАХ або чату власників, щоб він зареєструвався одразу.</li>
        <li>Обійшли свої поверхи й хочете ще — натисніть «Ще поверх» унизу сторінки. Новий поверх з'явиться окремою вкладкою.</li></ol>
      <details class="why"><summary>Перейти до інших людей</summary><div id="teamsBox"></div></details>
      ${meLine()}${linkBox()}`;
    const det = $("grpBody").querySelector("details"); det.addEventListener("toggle", () => { if (det.open) loadTeams(); });
    $("scrim").classList.add("on"); $("grp").classList.add("on");
  });

  const onClick = (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.n) openSheet(b.dataset.n);
    else if (b.dataset.tab) { tab = b.dataset.tab; q = ""; render(); window.scrollTo(0, 0); }
    else if (b.dataset.f) { filt = b.dataset.f; render(); }
    else if (b.dataset.act === "reload") load();
    else if (b.dataset.act === "teams") loadTeams();
    else if (b.dataset.act === "nowith") pickWith("", b);
    else if (b.dataset.with) pickWith(b.dataset.with, b);
    else if (b.dataset.act === "forget") { store.set(""); code = ""; data = null; renderJoin(); }
    else if (b.dataset.act === "more") {
      const left = +b.dataset.left || 0;
      if (left && !confirm(`У вас ще ${kv(left)} без відмітки. Взяти ще поверх?`)) return;
      b.disabled = true;
      api({ action: "more", code }).then((r) => {
        if (!r.ok) { b.disabled = false; return toast(r.error || "Не вдалося"); }
        if (r.got) { tab = "x" + r.got.s; filt = "todo"; q = ""; toast(`Додано: під'їзд ${r.got.s}, ${r.got.fl} поверх`); data = null; load(); window.scrollTo(0, 0); }
        else { data.req = "pending"; render(); toast("Запит надіслано"); }
      }).catch(() => { b.disabled = false; toast("Немає зв'язку"); });
    } else if (b.dataset.copy) {
      const t = b.dataset.copy;
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast("Посилання скопійовано"), () => toast("Скопіюй посилання вручну"));
    }
  };
  app.addEventListener("click", onClick);
  $("tabs").addEventListener("click", onClick);
  $("grpBody").addEventListener("click", onClick);
  const quiet = () => code && !saving && !open && !$("grp").classList.contains("on") && !$("qr").classList.contains("on") && document.activeElement !== $("find");
  document.addEventListener("visibilitychange", () => { if (!document.hidden && quiet()) load(); });
  setInterval(() => { if (!document.hidden && quiet() && data && data.status === "ok") load(); }, 60000); // відмітки інших учасників групи
  $("refBtn").addEventListener("click", () => { load(); toast("Оновлюю…"); });
  load();
})();
