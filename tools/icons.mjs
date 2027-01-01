import { chromium } from 'playwright';
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0e4d43"/>
<path d="M196 420V132l60-52 60 52v288h-34v-66a26 34 0 0 0-52 0v66Z" fill="#c0562e"/>
<g fill="#f2b705"><rect x="220" y="150" width="28" height="44" rx="14"/><rect x="264" y="150" width="28" height="44" rx="14"/><rect x="220" y="222" width="72" height="20"/><path d="M220 270l18 22 18-22 18 22 18-22v28l-18 22-18-22-18 22-18-22Z"/></g></svg>`;
const browser = await chromium.launch();
for (const size of [180, 192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{width:${size}px;height:${size}px;display:block}</style>${svg}`);
  await page.screenshot({ path: new URL(`../web/icons/icon-${size}.png`, import.meta.url).pathname });
  await page.close();
}
await browser.close();
