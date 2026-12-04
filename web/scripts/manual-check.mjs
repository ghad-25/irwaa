// Manual-entry + AI-note smoke test (dev only): node scripts/manual-check.mjs http://localhost:4173/ [/tmp/shots]
// Prefills from the demo case, adds an hour, checks validation, saves, opens the patient view and the ward,
// mocks window.claude for the AI note, and checks the app with storage that throws.
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:4173/';
const out = process.argv[3] || '';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errs = [];
const log = (...a) => console.log(...a);
const watch = (page, tag) => {
  page.on('pageerror', (e) => errs.push(`[${tag}] pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errs.push(`[${tag}] console: ${m.text()}`));
  page.on('dialog', (d) => { errs.push(`[${tag}] native dialog: ${d.type()}`); d.dismiss(); });
};

// 1) full flow in English with a mocked claude.ai host
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
  await ctx.addInitScript(() => {
    localStorage.setItem('pg.lang', 'en');
    window.__prompts = [];
    window.claude = {
      use: async (name) => name === 'sample' ? async (input, opts) => {
        window.__prompts.push(typeof input === 'string' ? input : JSON.stringify(input));
        const full = 'Situation\n- <b>not html</b> test draft';
        opts?.onText?.({ text: full.slice(0, 10) });
        await new Promise((r) => setTimeout(r, 50));
        opts?.onText?.({ text: full });
        return { text: full, truncated: false };
      } : null,
    };
  });
  const page = await ctx.newPage();
  watch(page, 'en');
  await page.goto(base + '#new');
  await page.getByRole('button', { name: 'Prefill' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.grid-ed tbody tr').length === 8);
  log('prefilled rows:', await page.locator('.grid-ed tbody tr').count());
  log('live panel:', (await page.locator('.card', { hasText: 'Live result' }).innerText()).replace(/\n/g, ' | ').slice(0, 200));
  await page.getByRole('button', { name: /Add next hour/ }).click();
  const map8 = page.getByLabel('Hour 8 MAP', { exact: true });
  await map8.fill('400');
  log('invalid flagged:', await map8.getAttribute('aria-invalid'));
  await page.getByRole('button', { name: 'Save and open patient view' }).click();
  log('save blocked msg:', (await page.locator('.notice.err').innerText()).split('\n')[0]);
  await map8.fill('72');
  await page.getByLabel('Hour 8 Urine', { exact: true }).fill('35');
  await page.getByLabel('Hour 8 NE', { exact: true }).fill('0.45');
  log('live after hour 8:', (await page.locator('.card', { hasText: 'Live result' }).innerText()).replace(/\n/g, ' | ').slice(0, 220));
  if (out) await page.screenshot({ path: `${out}/editor-en-1366.png`, fullPage: true });
  await page.getByRole('button', { name: 'Save and open patient view' }).click();
  await page.waitForSelector('.pt-header');
  log('patient url:', page.url().split('#')[1]);
  log('header:', (await page.locator('.pt-title').innerText()).replace(/\n/g, ' | '));
  log('has outcome toggle:', await page.getByText('What happened next').count());
  log('drivers:', await page.locator('.drv').count(), '| handover items:', await page.locator('.handover li').count());
  await page.getByRole('button', { name: 'Draft clinical note with AI' }).click();
  await page.waitForSelector('.ai-text');
  await page.waitForTimeout(200);
  log('AI label:', await page.locator('.ai-label .badge').innerText(), '| text:', JSON.stringify(await page.locator('.ai-text').innerText()), '| html tags injected:', await page.locator('.ai-text b').count());
  const prompt = await page.evaluate(() => window.__prompts[0] || '');
  log('prompt length:', prompt.length, '| has data:', prompt.includes('"currentIcuHour":8'));
  if (out) await page.screenshot({ path: `${out}/patient-manual-en-1366.png`, fullPage: true });
  await page.goto(base + '#ward');
  await page.waitForSelector('.manual-board .bed');
  log('ward manual rows:', await page.locator('.manual-board .bed').count(), '|', (await page.locator('.manual-board .bed').first().innerText()).replace(/\n/g, ' | ').slice(0, 160));
  // dataset patient still works and shows the AI button too
  await page.goto(base + '#patient-m-39061571');
  await page.waitForSelector('.pt-header');
  log('dataset patient AI button:', await page.getByRole('button', { name: 'Draft clinical note with AI' }).count(), '| outcome toggle:', await page.getByText('What happened next').count());
  // edit -> delete with in-page confirm
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('pg.manualPatients.v1'))[0]);
  log('stored id:', stored.id, 'rows', stored.rows.length, 'labs', stored.labs.length);
  await page.goto(base + `#edit-${stored.id.toLowerCase()}`);
  await page.getByRole('button', { name: 'Export patient JSON' }).click();
  log('export textarea chars:', (await page.locator('textarea.json-box').inputValue()).length);
  await page.getByRole('button', { name: 'Delete patient' }).click();
  await page.locator('.confirm').getByRole('button', { name: 'Delete' }).click();
  await page.waitForTimeout(300);
  log('after delete, stored:', await page.evaluate(() => JSON.parse(localStorage.getItem('pg.manualPatients.v1')).length), '| url', page.url().split('#')[1]);
  await ctx.close();
}

// 2) no host (local dev): AI button absent; storage throws: app still works
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 } });
  await ctx.addInitScript(() => {
    try { localStorage.setItem('pg.lang', 'ar'); } catch {}
    const throwIt = () => { throw new Error('denied'); };
    Object.defineProperty(window, 'localStorage', { get: throwIt });
  });
  const page = await ctx.newPage();
  watch(page, 'ar-nostorage');
  await page.goto(base + '#new');
  await page.waitForSelector('.manual-page');
  log('no-storage notice:', (await page.locator('.notice.warn').first().innerText()).slice(0, 80));
  await page.getByRole('button', { name: 'تعبئة' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.grid-ed tbody tr').length === 8);
  if (out) await page.screenshot({ path: `${out}/editor-ar-390.png`, fullPage: true });
  await page.getByRole('button', { name: 'حفظ وفتح صفحة المريض' }).click();
  await page.waitForSelector('.pt-header');
  log('AR patient title:', (await page.locator('.pt-title').innerText()).replace(/\n/g, ' | '));
  await page.waitForTimeout(500);
  log('AI button without host:', await page.getByRole('button', { name: /الذكاء الاصطناعي/ }).count());
  if (out) await page.screenshot({ path: `${out}/patient-manual-ar-390.png`, fullPage: true });
  await page.goto(base + '#ward');
  await page.waitForSelector('.manual-board .bed');
  if (out) await page.screenshot({ path: `${out}/ward-ar-390.png` });
  await ctx.close();
}
await browser.close();
console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no page errors');
