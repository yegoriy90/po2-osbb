// Перевірки перед пушем у main (пуш = публікація). Запуск:  node tools/check.js [тека_для_скриншотів]
// Код виходу 1, якщо щось не так. Прізвищ із реєстру скрипт не знає — їх перевіряти очима.
const fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const { execFileSync } = require("child_process");
const root = path.join(__dirname, ".."), shots = process.argv[2];
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const git = (...a) => { try { return execFileSync("git", ["-c", "core.quotepath=off", ...a], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1e8 }); } catch { return null; } };
const fails = [], bad = (m) => fails.push(m);

const files = git("ls-files", "-co", "--exclude-standard").trim().split("\n").filter((f) => fs.existsSync(path.join(root, f)));
const pages = files.filter((f) => /^([^/]+\/)?index\.html$/.test(f));

// Синтаксис
for (const f of files.filter((f) => f.endsWith(".js"))) {
  try { execFileSync(process.execPath, ["--check", path.join(root, f)], { stdio: "pipe" }); } catch (e) { bad(`${f}: синтаксис — ${String(e.stderr).split("\n")[4]}`); }
}

// Приватність: таблиці й телефони відкритим текстом (публічні 0 800 і номери з нулів — можна)
for (const f of files.filter((f) => /\.(xlsx?|csv)$/i.test(f))) bad(`${f}: таблиця в репозиторії`);
for (const f of files.filter((f) => /\.(html|js|gs|md|txt|py|json)$/.test(f))) {
  for (const m of read(f).matchAll(/(?<![\d.\/-])(?:\+?38)?[ (]*0 ?(?:39|50|6[36-8]|7[37]|89|9[1-9])[ )-]*\d{3}[ -]*\d{2}[ -]*\d{2}(?!\d)/g)) {
    if (!/0{6}\d?$|0{7}/.test(m[0].replace(/\D/g, ""))) bad(`${f}: телефон відкритим текстом (рядок ${read(f).slice(0, m.index).split("\n").length})`);
  }
}

// ?v=: файл змінився відносно main — версія в кожній сторінці теж має змінитися
const base = git("merge-base", "HEAD", "origin/main")?.trim();
if (!base) console.log("⚠ немає origin/main — ?v= не звірено (git fetch origin main)");
for (const page of pages) {
  const old = base && git("show", `${base}:${page}`);
  for (const [, url, v] of read(page).matchAll(/(?:href|src)="(?!https?:)([^"?]+\.(?:css|js))(?:\?v=([^"]*))?"/g)) {
    const asset = path.posix.join(path.posix.dirname(page), url);
    if (!fs.existsSync(path.join(root, asset))) { bad(`${page}: немає файлу ${asset}`); continue; }
    if (!v) { bad(`${page}: ${url} без ?v=`); continue; }
    const before = old && git("show", `${base}:${asset}`);
    if (before != null && before !== read(asset) && old.includes(`"${url}?v=${v}"`)) bad(`${page}: ${asset} змінився, а ?v=${v} — ні`);
  }
}

// Вкладки: однаковий набір, поточна позначена (/obhid/ навмисно без навігації)
const navs = pages.filter((p) => p !== "obhid/index.html").map((p) => {
  const nav = (read(p).match(/<nav class="tabs"[\s\S]*?<\/nav>/) || [""])[0];
  if ((nav.match(/aria-current="page"/g) || []).length !== 1) bad(`${p}: у вкладках має бути рівно одна поточна`);
  return [p, [...nav.matchAll(/<span>(.*?)<\/span>/g)].map((m) => m[1]).join(" · ")];
});
for (const [p, n] of navs) if (n !== navs[0][1]) bad(`${p}: вкладки «${n}» відрізняються від головної`);
for (const p of pages) if (!read(p).includes("data-goatcounter")) bad(`${p}: немає GoatCounter`);

// JSON-LD відповідає faq і новинам: генеруємо в тимчасовій копії й порівнюємо
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "po2-"));
for (const f of ["index.html", "novyny/index.html", "data.js", "novyny/news.js", "tools/build_ld.js"]) {
  fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.copyFileSync(path.join(root, f), path.join(tmp, f));
}
execFileSync(process.execPath, [path.join(tmp, "tools/build_ld.js")]);
for (const f of ["index.html", "novyny/index.html"]) if (fs.readFileSync(path.join(tmp, f), "utf8") !== read(f)) bad(`${f}: застарілий JSON-LD — запусти node tools/build_ld.js`);
fs.rmSync(tmp, { recursive: true });

// Сторінки в браузері: без помилок JS і горизонтального скролу
const loadPw = () => { try { return require("playwright"); } catch { return require(path.join(execFileSync("npm", ["root", "-g"], { encoding: "utf8" }).trim(), "playwright")); } };
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg" };
(async () => {
  const srv = http.createServer((q, r) => {
    let f = path.join(root, decodeURIComponent(q.url.split("?")[0])); if (f.endsWith("/")) f += "index.html";
    fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { "Content-Type": types[path.extname(f)] || "application/octet-stream" }); r.end(d); });
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  const browser = await loadPw().chromium.launch();
  if (shots) fs.mkdirSync(shots, { recursive: true });
  await Promise.all([1440, 768, 375].flatMap((width) => pages.map(async (p) => {
    const page = await browser.newPage({ viewport: { width, height: { 1440: 900, 768: 1024, 375: 812 }[width] } });
    const dir = p.replace("index.html", ""), at = `/${dir} на ${width}px`;
    page.on("pageerror", (e) => bad(`${at}: ${e.message}`));
    page.on("response", (r) => { if (r.status() === 404 && r.url().includes("127.0.0.1")) bad(`${at}: 404 ${new URL(r.url()).pathname}`); });
    await page.goto(`http://127.0.0.1:${srv.address().port}/${dir}`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3500); // app.js чекає живі цифри до 3 с
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) bad(`${at}: горизонтальний скрол +${over}px`);
    if (shots) await page.screenshot({ path: path.join(shots, `${dir.replace("/", "") || "holovna"}-${width}.png`), fullPage: true });
    await page.close();
  })));
  await browser.close(); srv.close();
  console.log(fails.length ? "✗ Не пройшло:\n" + fails.map((f) => "  - " + f).join("\n") : `✓ Усе гаразд: ${pages.length} сторінок, 1440, 768 і 375 px`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error("✗ Браузерна перевірка не запустилась:", e.message, fails); process.exit(1); });
