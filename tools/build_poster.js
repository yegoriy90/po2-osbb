// Постер A4 для під'їздів (tools/poster-site.html) → PDF для друку + PNG-прев'ю.
// Запуск:  node tools/build_poster.js <тека_для_файлів>   (у репозиторій не кладемо — це матеріал для друку)
const path = require("path");
const { chromium } = require("playwright");

(async () => {
  const out = process.argv[2] || ".";
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 3 });
  await page.goto("file://" + path.join(__dirname, "poster-site.html"));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await page.pdf({ path: path.join(out, "po2-poster-A4.pdf"), format: "A4", printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  await page.screenshot({ path: path.join(out, "po2-poster-A4.png") });
  console.log("po2-poster-A4.pdf / .png →", out);
  await browser.close();
})();
