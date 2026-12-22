// Прямий договір: кнопки «Скопіювати» і позначки в списку документів (лише в браузері відвідувача).
(function () {
  document.querySelectorAll("[data-c]").forEach((b) => {
    const label = b.textContent;
    b.addEventListener("click", async () => {
      const src = document.getElementById(b.dataset.c);
      try { await navigator.clipboard.writeText(src.textContent); b.textContent = "Скопійовано"; }
      catch { getSelection().selectAllChildren(src); b.textContent = "Виділено, скопіюйте"; }
      setTimeout(() => (b.textContent = label), 2500);
    });
  });
  document.querySelectorAll(".dk-check input").forEach((c) => {
    try { c.checked = localStorage.getItem("dtek-" + c.id) === "1"; } catch {}
    c.addEventListener("change", () => { try { localStorage.setItem("dtek-" + c.id, c.checked ? "1" : "0"); } catch {} });
  });
})();
