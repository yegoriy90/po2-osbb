(function () {
  var ST = {
    wait: { t: "Очікуємо відповідь КК", c: "wait" },
    done: { t: "Виконано", c: "done" },
    refused: { t: "Відписка / відмова", c: "refused" }
  };
  var M = ["січня","лютого","березня","квітня","травня","червня","липня","серпня","вересня","жовтня","листопада","грудня"];
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function d(iso) { var p = iso.split("-"); return +p[2] + " " + M[+p[1] - 1] + " " + p[0]; }
  function block(h, intro, v) {
    if (!v || (Array.isArray(v) && !v.length)) return "";
    var body = Array.isArray(v) && v.length > 1 && !intro && h === "Що сталося"
      ? v.map(function (x) { return "<p>" + esc(x) + "</p>"; }).join("")
      : (intro ? "<p>" + esc(intro) + "</p>" : "") +
        (Array.isArray(v) ? (h === "Що сталося" ? v.map(function (x) { return "<p>" + esc(x) + "</p>"; }).join("") : "<ul>" + v.map(function (x) { return "<li>" + esc(x) + "</li>"; }).join("") + "</ul>") : "<p>" + esc(v) + "</p>");
    return '<div class="nw-b"><h3>' + h + "</h3>" + body + "</div>";
  }
  var list = (window.NEWS || []).slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
  var box = document.getElementById("news");
  var filt = document.getElementById("news-filter");
  function render(f) {
    var items = list.filter(function (n) { return !f || n.status === f; });
    box.innerHTML = items.length ? items.map(function (n) {
      var s = ST[n.status] || ST.wait;
      return '<article class="card nw" id="' + esc(n.id) + '">' +
        '<div class="nw-top"><time datetime="' + n.date + '">' + d(n.date) + "</time>" +
        '<span class="nw-st nw-st--' + s.c + '">' + s.t + "</span></div>" +
        '<h2><a href="#' + esc(n.id) + '">' + esc(n.title) + "</a></h2>" +
        block("Що сталося", "", n.happened) + block("Що робимо", n.doingIntro, n.doing) +
        '<div class="nw-b nw-b--state nw-b--' + s.c + '"><h3>Статус</h3><p>' + esc(n.state || s.t) + "</p>" +
        (n.update ? '<small>Оновлено ' + d(n.update) + "</small>" : "") + "</div></article>";
    }).join("") : '<p class="nw-empty">Поки немає новин з таким статусом.</p>';
  }
  if (filt) {
    var counts = {}; list.forEach(function (n) { counts[n.status] = (counts[n.status] || 0) + 1; });
    filt.innerHTML = '<button class="on" data-f="">Усі <b>' + list.length + "</b></button>" +
      Object.keys(ST).filter(function (k) { return counts[k]; }).map(function (k) {
        return '<button data-f="' + k + '"><i class="nw-dot nw-dot--' + k + '"></i>' + ST[k].t + " <b>" + counts[k] + "</b></button>";
      }).join("");
    filt.addEventListener("click", function (e) {
      var b = e.target.closest("button"); if (!b) return;
      [].forEach.call(filt.children, function (x) { x.classList.toggle("on", x === b); });
      render(b.dataset.f);
    });
    if (Object.keys(counts).length < 2) filt.style.display = "none";
  }
  render("");
  [].forEach.call(document.querySelectorAll("[data-bind]"), function (el) { var v = window.SITE && window.SITE[el.dataset.bind]; if (v) el.textContent = v; });
})();
