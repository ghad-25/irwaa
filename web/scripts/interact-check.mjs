// Interaction smoke test (dev only): bedside CRT dialog -> rule, outcome toggle, copy, hover, keyboard.
import { chromium } from 'playwright';
const base = process.argv[2] || 'http://localhost:4173/';
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1366, height: 1000 } });
await ctx.addInitScript(() => localStorage.setItem('pg.lang', 'en'));
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));
page.on('dialog', (d) => { errs.push('native dialog opened: ' + d.type()); d.dismiss(); });
await page.goto(base + '#patient-e-249328');
await page.waitForSelector('.rule');
const crtStatus = () => page.locator('.rule', { hasText: 'CRT_DELAYED' }).locator('.st').innerText();
console.log('CRT rule before:', await crtStatus());
await page.getByRole('button', { name: 'Bedside CRT' }).click();
await page.waitForSelector('[role=dialog]');
const dlg = page.locator('[role=dialog]');
const manual = dlg.getByRole('button', { name: /Manual timer/ }).or(dlg.getByRole('radio', { name: /Manual timer/ })).or(dlg.getByRole('tab', { name: /Manual timer/ }));
if (await manual.count()) await manual.first().click();
await dlg.getByRole('button', { name: /^Start/ }).first().click(); await page.waitForTimeout(3600);
await dlg.getByRole('button', { name: /^Stop/ }).first().click();
await page.waitForTimeout(200);
const use = dlg.getByRole('button', { name: /Use this result/ });
if (await use.count()) await use.first().click();
await page.waitForTimeout(300);
console.log('dialog bedside items:', await page.locator('[role=dialog] .bedside-item').count());
await page.keyboard.press('Escape');
await page.waitForTimeout(200);
console.log('dialog closed:', (await page.locator('[role=dialog]').count()) === 0);
console.log('CRT rule after:', await crtStatus(), '| priority:', await page.locator('.prio-box .badge').innerText());
console.log('header CRT tile:', (await page.locator('.vital', { hasText: 'CRT' }).innerText()).replace(/\n/g, ' | '));
// step backwards: entry is at h+0.5 so one hour earlier it must not apply
await page.getByRole('button', { name: 'Back 1 hour' }).click();
await page.waitForTimeout(200);
console.log('CRT rule one hour earlier (must not use the future entry):', await crtStatus());
await page.getByRole('button', { name: 'Forward 1 hour' }).click();
// keyboard on slider
await page.locator('#replay').focus(); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(100);
console.log('slider after ArrowRight:', await page.locator('#replay').inputValue());
// outcome toggle
await page.getByLabel('What happened next').check();
await page.waitForTimeout(200);
console.log('outcome panel:', (await page.locator('.notice.warn').first().innerText()).slice(0, 160).replace(/\n/g, ' '));
// hover tooltip
const svg = page.getByRole('img', { name: /Time-aligned chart/ });
const bb = await svg.boundingBox();
await page.mouse.move(bb.x + bb.width * 0.15, bb.y + 120);
await page.waitForTimeout(150);
console.log('tooltip:', (await page.locator('.tooltip').innerText().catch(() => 'none')).replace(/\n/g, ' | '));
// copy
await page.getByRole('button', { name: 'Copy' }).click();
await page.waitForTimeout(300);
console.log('after copy:', (await page.locator('.card', { hasText: 'Handover summary' }).locator('.card-h').innerText()).replace(/\n/g, ' '));
// play
await page.getByRole('button', { name: 'Play' }).click(); await page.waitForTimeout(1600);
await page.getByRole('button', { name: 'Pause' }).click();
console.log('slider after play ~1.6s:', await page.locator('#replay').inputValue());
console.log(errs.length ? 'ERRORS:\n' + errs.join('\n') : 'no page errors');
await browser.close();
