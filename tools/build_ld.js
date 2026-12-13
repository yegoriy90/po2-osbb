// GEO/SEO: вбудовує JSON-LD (schema.org) у статичний HTML, щоб ШІ-пошук і Google бачили дані без JS.
//   index.html        ← WebSite + ApartmentComplex + FAQPage (з faq у data.js)
//   novyny/index.html ← NewsArticle для кожної новини з novyny/news.js
// Запуск після зміни faq у data.js або новин:  node tools/build_ld.js
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
global.window = {};
require(path.join(root, "data.js"));
require(path.join(root, "novyny/news.js"));
const S = window.SITE, NEWS = window.NEWS;
const place = { "@type": "ApartmentComplex", name: "Паркові Озера 2", url: "https://po2.kyiv.ua/", numberOfAccommodationUnits: 726,
  address: { "@type": "PostalAddress", streetAddress: "вул. Воскресенська, 2В", addressLocality: "Київ", addressCountry: "UA" } };
const org = { "@type": "Organization", name: "Ініціативна група мешканців ЖК «Паркові Озера 2»", url: "https://po2.kyiv.ua/" };
const home = [
  { "@context": "https://schema.org", "@type": "WebSite", name: "ЖК «Паркові Озера 2» — сайт мешканців", url: "https://po2.kyiv.ua/", inLanguage: "uk" },
  { "@context": "https://schema.org", ...place },
  { "@context": "https://schema.org", "@type": "FAQPage", mainEntity: S.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) },
];
const news = { "@context": "https://schema.org", "@graph": NEWS.map((n) => ({
  "@type": "NewsArticle", headline: n.title, datePublished: n.date, dateModified: n.update || n.date,
  url: "https://po2.kyiv.ua/novyny/#" + n.id, inLanguage: "uk",
  articleBody: [].concat(n.happened, n.doingIntro || [], n.doing || [], n.state || []).join(" "),
  about: place, publisher: org })) };
for (const [file, data] of [["index.html", home], ["novyny/index.html", news]]) {
  const f = path.join(root, file);
  let s = fs.readFileSync(f, "utf8").replace(/  <script type="application\/ld\+json">.*?<\/script>\n/s, "");
  const tag = `  <script type="application/ld+json">${JSON.stringify(data).replace(/<\//g, "<\\/")}</script>\n`;
  s = s.replace(/(  <link rel="canonical"[^\n]*\n)/, "$1" + tag);
  fs.writeFileSync(f, s);
  console.log(file + " — JSON-LD оновлено");
}
