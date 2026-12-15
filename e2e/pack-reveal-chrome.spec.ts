import { test, expect, type Page } from '@playwright/test';

// The cinematic pack reveal (PackContainer) holds the floating chrome (phone dock, global
// player bar, 365 hub pill) hidden via useChromeHold for as long as the pack screen is up,
// and lets it come back once the player leaves. The pack comes from the dev-only fixture
// /vault/reveal?devPack=cinematic (src/dev/devPackReveal.ts), so no claim or purchase is needed.

const CHROME = ['.pim-dock', '[data-pim-chrome]', 'th3-ecosystem-bar'] as const;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('pim_tutorial_completed', 'true');
    // The real player bar only mounts with a track playing, and the 365 pill is loaded from
    // th3scr1b3.art. Stand-ins carry the same hooks the hold's CSS targets.
    document.addEventListener('DOMContentLoaded', () => {
      const pill = document.createElement('th3-ecosystem-bar');
      pill.textContent = '365';
      pill.style.cssText = 'position:fixed;top:12px;right:120px;z-index:9999;display:block;padding:8px;background:#fff;color:#000';
      const bar = document.createElement('div');
      bar.setAttribute('data-pim-chrome', 'player');
      bar.textContent = 'player';
      bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;height:56px;z-index:9999;background:#222';
      document.body.append(pill, bar);
    });
  });
});

// Slash across the pack's tear strip, the way a player rips it open.
async function slashPack(page: Page) {
  const box = await page.getByTestId('pack-slash-target').boundingBox();
  if (!box) return;
  const y = box.y + box.height * 0.12;
  await page.mouse.move(box.x - 30, y);
  await page.mouse.down();
  for (let i = 1; i <= 14; i++) await page.mouse.move(box.x - 30 + ((box.width + 60) * i) / 14, y + Math.sin(i / 2) * 4);
  await page.mouse.up();
}

async function chromeState(page: Page) {
  return page.evaluate((selectors) => {
    const out: Record<string, string> = { hold: String(document.body.classList.contains('pim-chrome-hold')) };
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      out[sel] = el ? getComputedStyle(el).visibility : 'absent';
    }
    return out;
  }, [...CHROME]);
}

async function expectChromeHidden(page: Page, isPhone: boolean) {
  await expect(page.locator('body')).toHaveClass(/pim-chrome-hold/);
  for (const sel of CHROME) {
    if (sel === '.pim-dock' && !isPhone) continue; // the dock is phone-only
    await expect(page.locator(sel).first(), `${sel} should be hidden`).toBeHidden();
  }
}

async function expectChromeVisible(page: Page, isPhone: boolean) {
  await expect(page.locator('body')).not.toHaveClass(/pim-chrome-hold/);
  for (const sel of CHROME) {
    if (sel === '.pim-dock' && !isPhone) continue;
    await expect(page.locator(sel).first(), `${sel} should be back`).toBeVisible();
  }
}

test('chrome stays hidden through the whole pack opening and returns after', async ({ page, isMobile }) => {
  const pack = page.locator('[data-pack-phase]');
  const phase = () => pack.getAttribute('data-pack-phase');

  // Baseline: the chrome is up on a normal page.
  await page.goto('/vault?skip_splash=true');
  await expectChromeVisible(page, isMobile);

  await page.goto('/vault/reveal?skip_splash=true&devPack=cinematic&cards=3');
  await expect(pack).toHaveAttribute('data-pack-phase', 'idle', { timeout: 30_000 });
  await expectChromeHidden(page, isMobile);
  await page.screenshot({ path: test.info().outputPath('1-before-tear.png') });

  // A tap alone no longer opens the pack: it only nudges the swipe hint.
  const vp = page.viewportSize()!;
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.waitForTimeout(300);
  expect(await phase()).toBe('idle');

  // Slash to rip, then tap through each card (first-time unlocks wait for a tap).
  await slashPack(page);
  const seen = new Set<string>();
  await expect(async () => {
    const p = (await phase()) ?? 'gone';
    seen.add(p);
    if (p !== 'layout' && p !== 'inspect') {
      const s = await chromeState(page);
      expect(s.hold, `chrome hold during ${p}`).toBe('true');
      if (p === 'idle') await slashPack(page);
      else await page.mouse.click(vp.width / 2, vp.height * 0.8);
    }
    expect(p).toBe('layout');
  }).toPass({ timeout: 60_000, intervals: [700] });
  expect([...seen].some((p) => ['tearing', 'snap', 'pause', 'rise', 'flipping'].includes(p))).toBe(true);

  // Final spread: every card is flipped, and Continue / Decrypt / Cast / Share sit at the
  // bottom of the overlay. The chrome must still be hidden and must not cover them.
  const decrypt = page.getByRole('button', { name: /DECRYPT FRAGMENTS/ });
  await expect(decrypt).toBeVisible();
  await page.waitForTimeout(1200); // let the action row finish animating in
  await expectChromeHidden(page, isMobile);
  const topmost = await decrypt.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });
  expect(topmost, 'Decrypt button should not be covered by the dock or player bar').toBe(true);
  await page.screenshot({ path: test.info().outputPath('2-final-spread.png') });

  // Leaving the reveal unmounts PackContainer and releases the hold.
  await page.evaluate(() => {
    window.history.pushState({}, '', '/vault');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await expect(pack).toHaveCount(0);
  await expectChromeVisible(page, isMobile);
  await page.screenshot({ path: test.info().outputPath('3-after-leave.png') });
});
