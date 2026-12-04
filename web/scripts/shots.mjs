// Visual smoke test (dev only): node scripts/shots.mjs http://localhost:4173/
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:4173/';
const out = process.argv[3] || '/tmp/shots';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors = [];
const cases = (process.env.CASES || 'ward,patient,model,crt,method').split(',');
const widths = (process.env.WIDTHS || '1366,720,360').split(',').map(Number);
const langs = (process.env.LANGS || 'ar,en').split(',');
const theme = process.env.THEME || '';
for (const lang of langs) for (const w of widths) {
  const ctx = await browser.newContext({ viewport: { width: w, height: Number(process.env.H || 1300) }, deviceScaleFactor: 1 });
  await ctx.addInitScript(([l, t]) => { try { localStorage.setItem('pg.lang', l); } catch {} if (t) { const set = () => document.documentElement && document.documentElement.setAttribute('data-theme', t); set(); document.addEventListener('DOMContentLoaded', set); } }, [lang, theme]);
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${lang} ${w}] ${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`[${lang} ${w}] pageerror: ${e.message}`));
  page.on('requestfailed', (r) => { if (!r.url().includes('fonts.g')) errors.push(`[${lang} ${w}] reqfail: ${r.url()}`); });
  for (const c of cases) {
    const hash = c === 'patient' ? (process.env.PID || '#patient-e-249328') : `#${c}`;
    await page.goto(base + hash);
    await page.waitForTimeout(c === 'ward' ? 4000 : 1500);
    await page.screenshot({ path: `${out}/${c}-${lang}-${w}${theme ? '-' + theme : ''}.png`, fullPage: process.env.FULL === '1' });
  }
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join('\n') : 'no console errors');
