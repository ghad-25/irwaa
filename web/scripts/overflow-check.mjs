import { chromium } from 'playwright';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const lang of ['ar','en']) for (const hash of ['#ward', '#patient-e-249328', '#model', '#method', '#crt']) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 } });
  await ctx.addInitScript((l) => localStorage.setItem('pg.lang', l), lang);
  const page = await ctx.newPage();
  await page.goto('http://localhost:4173/' + hash);
  await page.waitForTimeout(2500);
  const res = await page.evaluate(() => {
    const out = [];
    const vw = document.documentElement.clientWidth;
    for (const el of document.querySelectorAll('body *')) {
      const r = el.getBoundingClientRect();
      if ((r.right > vw + 1 || r.left < -1) && r.width > 0) {
        // only report the outermost offender
        const p = el.parentElement; const pr = p.getBoundingClientRect();
        if (!(pr.right > vw + 1 || pr.left < -1)) out.push(`${el.tagName}.${el.className?.baseVal ?? el.className} w=${Math.round(r.width)} l=${Math.round(r.left)} r=${Math.round(r.right)}`);
      }
    }
    return { sw: document.documentElement.scrollWidth, vw, out: out.slice(0, 12) };
  });
  console.log(lang, hash, res.sw, res.vw, '\n  ' + res.out.join('\n  '));
  await ctx.close();
}
await browser.close();
