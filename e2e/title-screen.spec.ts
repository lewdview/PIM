import { test, expect, type Page } from '@playwright/test';

// The daily title screen (ArcadeSplashScreen), where it sends players, and the phone layout
// around it: Start Game opens /home, prompts match the input device, the 365 hub pill steps
// aside, and pack quantity buttons stay inside their own pack.

const PILL = 'th3-ecosystem-bar';

async function open(page: Page, path: string, { tutorialDone = true } = {}) {
  // The real pill script is external; this stand-in carries the tag the CSS targets.
  await page.route('**/ecosystem-bar.js', (route) => route.abort());
  await page.addInitScript((done) => {
    if (done) localStorage.setItem('pim_tutorial_completed', 'true');
    document.addEventListener('DOMContentLoaded', () => {
      const pill = document.createElement('th3-ecosystem-bar');
      pill.textContent = '365';
      pill.style.cssText = 'position:fixed;left:16px;bottom:16px;z-index:2147483000;display:block';
      document.body.append(pill);
    });
  }, tutorialDone);
  await page.goto(path);
}

const start = (page: Page) => page.getByRole('button', { name: /START GAME/ }).click();

test('Start Game opens /home and the pill comes back', async ({ page }) => {
  await open(page, '/');
  await expect(page.getByRole('button', { name: /START GAME/ })).toBeVisible();
  await expect(page.locator(PILL)).toBeHidden();
  await start(page);
  await expect(page).toHaveURL(/\/home$/);
  await expect(page.locator(PILL)).toBeVisible();
});

test('/ opens /home on return visits and keeps sign-in parameters', async ({ page }) => {
  await open(page, '/?skip_splash=true&invite=abc#keep=1');
  await expect(page).toHaveURL(/\/home\?skip_splash=true&invite=abc#keep=1$/);
  await page.goBack();
  await expect(page).toHaveURL('about:blank');
});

test('a cancelled checkout returns to the pack shop', async ({ page }) => {
  await open(page, '/?skip_splash=true&canceled=true');
  await expect(page).toHaveURL(/\/vault#packs$/);
  await expect(page.locator('#packs')).toBeInViewport();
});

test('/home links to packs, Top 5, the claw and codes', async ({ page }) => {
  for (const [name, url] of [
    ['Pack shop', /\/vault#packs$/],
    ['Weekly top 5', /\/audius$/],
    ['Bonus claw', /\/claw\?src=home$/],
    ['Redeem a code', /\/vault\/claim$/],
  ] as const) {
    await page.goto('about:blank');
    await open(page, '/home?skip_splash=true');
    await page.locator('.sh-mode', { hasText: name }).click();
    await expect(page).toHaveURL(url);
    if (name === 'Pack shop') await expect(page.locator('#packs')).toBeInViewport();
  }
});

test('Start Game keeps a deep link', async ({ page }) => {
  await open(page, '/songs');
  await start(page);
  await expect(page.locator('.pim-splash')).toHaveCount(0);
  await expect(page).toHaveURL(/\/songs$/);
});

test('first-time players go to the tutorial, then /home', async ({ page }) => {
  await open(page, '/', { tutorialDone: false });
  await start(page);
  await expect(page).toHaveURL(/\/tutorial$/);
  expect(await page.evaluate(() => sessionStorage.getItem('post_tutorial_redirect'))).toBe('/home');
});

test('prompts match the input device', async ({ page, isMobile }) => {
  await open(page, '/');
  const splash = page.locator('.pim-splash');
  if (isMobile) {
    await expect(splash).toContainText('TAP TO START');
    await expect(splash).toContainText('TAP ANYWHERE');
    await page.waitForTimeout(3000);
    await expect(splash).toContainText('TAP TO START');
    await expect(splash).not.toContainText(/MOUSE|ANY KEY|CLICK/);
  } else {
    await expect(splash).toContainText('PRESS START');
    await expect(splash).toContainText('CLICK ANYWHERE');
  }
});

test('the pill steps aside for the phone Play menu', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone dock only');
  await open(page, '/home?skip_splash=true');
  await expect(page.locator(PILL)).toBeVisible();
  await page.locator('.pim-dock').getByRole('button', { name: 'Play' }).click();
  await expect(page.locator('.pim-sheet-scrim')).toBeVisible();
  await expect(page.locator(PILL)).toBeHidden();
});

for (const style of ['HOLO FOIL', 'CYBER MATRIX']) {
  test(`pack quantity buttons stay inside their pack (${style})`, async ({ page }) => {
    await open(page, '/vault?skip_splash=true');
    await page.getByRole('button', { name: style }).click();
    const rows = page.locator('div:has(> span:text-is("QTY:"))');
    await expect(rows.first()).toBeAttached();
    const spill = await rows.evaluateAll((els) => els.flatMap((el) => {
      const pack = el.parentElement!.getBoundingClientRect();
      return [...el.children].map((c) => c.getBoundingClientRect())
        .filter((r) => r.left < pack.left - 1 || r.right > pack.right + 1).length;
    }));
    expect(spill.length).toBeGreaterThan(3);
    expect(Math.max(...spill)).toBe(0);
  });
}
