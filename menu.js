// Меню «Сервіси» в шапці (усі сторінки): закривається кліком повз нього, Esc і після переходу.
(function () {
  const m = document.querySelector(".menu");
  if (!m) return;
  const here = location.pathname.replace(/index\.html$/, "");
  m.querySelectorAll("a").forEach((a) => { if (new URL(a.href).pathname === here) a.setAttribute("aria-current", "page"); });
  document.addEventListener("click", (e) => { if (m.open && !m.contains(e.target)) m.open = false; });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && m.open) { m.open = false; m.querySelector("summary").focus(); } });
})();
