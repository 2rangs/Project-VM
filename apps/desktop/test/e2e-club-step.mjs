// E2E steps for club operations inside a career (used by e2e.electron, e2e.club and e2e.career):
//   startCareer   start menu → new career (profile, first team of a region, slot 1) → Home
//   clubStep      make room in the squad (release), sign a free agent from Transfers (generous wage,
//                 optional contract length), see the player in the Finance wage list, set a training
//                 focus (and optionally a practice map). Screenshots of the three club screens.
import path from 'node:path';
import assert from 'node:assert/strict';

/** From the start menu to Home of a new career. Returns { teamId, teamName }. */
export async function startCareer(page, { name = 'E2E 감독', region = 'pacific' } = {}) {
  await page.waitForSelector('[data-testid="start-menu"]', { timeout: 20000 });
  await page.getByTestId('start-new-career').click();
  await page.getByTestId('nc-name').fill(name);
  await page.getByTestId('nc-next').click();
  await page.waitForSelector('[data-testid="nc-teams"]', { timeout: 30000 });
  await page.getByTestId(`nc-region-${region}`).click();
  const first = page.locator('[data-testid^="nc-team-"]').first();
  const teamId = (await first.getAttribute('data-testid')).replace('nc-team-', '');
  await first.click();
  await page.waitForSelector('[data-testid="team-overview"]');
  await page.getByTestId('nc-next').click();
  await page.getByTestId('nc-start').click();
  await page.waitForSelector('[data-testid="home"]', { timeout: 60000 });
  return { teamId, teamName: await page.getByTestId('ctx-team').innerText() };
}

/** Answer every waiting inbox question (board: the first option; bids for our players: reject). */
export async function answerInbox(page) {
  await page.getByTestId('nav-inbox').click();
  for (let i = 0; i < 10; i++) {
    const waiting = page.locator('.inbox-row:has(.soon-tag)');
    if (await waiting.count() === 0) break;
    await waiting.first().click();
    const reject = page.getByTestId('inbox-option-reject');
    if (await reject.count()) await reject.click();
    else await page.locator('[data-testid^="inbox-option-"]').first().click();
  }
  await page.getByTestId('nav-home').click();
}

export async function clubStep(page, OUT, { years = null, practiceMap = false } = {}) {
  // Make room if the squad is full: release the last player from their contract panel.
  await page.getByTestId('nav-training').click();
  await page.waitForSelector('[data-testid="training-screen"] [data-testid="dt-row"]', { timeout: 10000 });
  const before = await page.locator('[data-testid="training-screen"] [data-testid="dt-row"]').count();
  const releasedCell = page.locator('[data-testid="training-screen"] [data-testid="dt-row"]').last().locator('td').first();
  const released = (await releasedCell.innerText()).trim();
  await releasedCell.click();
  await page.waitForSelector('[data-testid="release-player"]', { timeout: 5000 });
  await page.getByTestId('release-player').click();
  await page.waitForFunction((n) => document.querySelectorAll('[data-testid="training-screen"] [data-testid="dt-row"]').length === n - 1, before, { timeout: 5000 });

  await page.getByTestId('nav-transfers').click();
  await page.waitForSelector('[data-testid="transfers-screen"]', { timeout: 10000 });
  assert.equal(await page.getByTestId('window-status').getAttribute('data-open'), '1', 'the transfer window is open at the start of a career');
  await page.getByTestId('flt-free').check();
  await page.waitForSelector('[data-testid="dt-row"]', { timeout: 10000 });
  // The first free agent we did not just release (a released player cannot be re-signed this season).
  const rows = page.getByTestId('dt-row');
  let row = rows.first();
  for (let i = 0; i < await rows.count(); i++) {
    const h = (await rows.nth(i).locator('td').first().innerText()).replace('★', '').trim();
    if (h !== released) { row = rows.nth(i); break; }
  }
  const handle = (await row.locator('td').first().innerText()).replace('★', '').trim();
  await row.click();
  await page.waitForSelector('[data-testid="offer-form"]', { timeout: 5000 });
  // A generous wage so the player's utility is positive (U = ln(wage/ref) + …).
  const wage = Number(await page.getByTestId('offer-wage').inputValue());
  await page.getByTestId('offer-wage').fill(String(Math.max(300000, wage * 3)));
  if (years) await page.getByTestId('offer-years').fill(String(years));
  await page.screenshot({ path: path.join(OUT, 'desktop-transfers.png') });
  await page.getByTestId('offer-submit').click();
  await page.waitForSelector('[data-testid="offer-status"], [data-testid="offer-error"]', { timeout: 5000 });
  const formText = await page.getByTestId('offer-form').innerText();
  assert.equal(await page.locator('[data-testid="offer-status"][data-status="completed"]').count(), 1, `offer completed — form says: ${formText}`);

  // The player is on our books: the Finance wage list shows them.
  await page.getByTestId('nav-finance').click();
  await page.waitForSelector('[data-testid="finance-screen"]', { timeout: 10000 });
  await page.getByTestId('fin-tab-wages').click();
  await page.waitForSelector('[data-testid="dt-row"]', { timeout: 5000 });
  const wages = await page.locator('[data-testid="finance-screen"] .dt').innerText();
  assert.ok(wages.includes(handle), `${handle} is in the wage list after signing`);
  await page.getByTestId('fin-tab-ledger').click();
  await page.screenshot({ path: path.join(OUT, 'desktop-finance.png') });

  // Training: a team focus is set and shown (tactics + a practice map when asked).
  await page.getByTestId('nav-training').click();
  await page.waitForSelector('[data-testid="training-screen"]', { timeout: 10000 });
  const focus = practiceMap ? 'tactics' : 'mechanics';
  await page.getByTestId(`team-focus-${focus}`).click();
  assert.ok((await page.getByTestId(`team-focus-${focus}`).getAttribute('class'))?.includes('on'), `${focus} focus selected`);
  if (practiceMap) await page.selectOption('[data-testid="practice-map"]', { index: 1 });
  await page.screenshot({ path: path.join(OUT, 'desktop-training.png') });
  assert.ok(await page.locator('[data-testid^="morale-"]').count() > 0, 'morale is shown per player');

  // Board: confidence and objectives are shown; a request gets an answer (granted or refused by the formula).
  await page.getByTestId('nav-board').click();
  await page.waitForSelector('[data-testid="board-screen"]', { timeout: 10000 });
  assert.ok(Number(await page.getByTestId('board-confidence').getAttribute('data-value')) > 0, 'board confidence shown');
  assert.equal(await page.getByTestId('board-objectives').count(), 1, 'season objectives shown');
  await page.getByTestId('board-request-transferBudget').click();
  await page.waitForSelector('[data-testid="board-answer"]', { timeout: 5000 });
  assert.ok(await page.getByTestId('board-request-transferBudget').isDisabled(), 'one request of a kind per season');
  await page.screenshot({ path: path.join(OUT, 'desktop-board.png') });

  // Staff market: the physio market lists candidates with attributes and demands.
  await page.getByTestId('nav-staff').click();
  await page.waitForSelector('[data-testid="staff-screen"]', { timeout: 10000 });
  await page.getByTestId('staff-role-physio').click();
  await page.waitForSelector('[data-testid="staff-screen"] [data-testid="dt-row"]', { timeout: 5000 });
  await page.locator('[data-testid="staff-screen"] [data-testid="dt-row"]').nth(1).click();
  await page.waitForSelector('[data-testid="staff-market-detail"]', { timeout: 5000 });
  await page.screenshot({ path: path.join(OUT, 'desktop-staff.png') });
  return handle;
}

/**
 * Career depth: the Dynamics screen (hierarchy, cliques, cohesion), the Youth screen (intake with
 * potential ranges, a tryout) and multi-round talks with another club for one of its players.
 */
export async function depthStep(page, OUT) {
  await page.getByTestId('nav-dynamics').click();
  await page.waitForSelector('[data-testid="dynamics-screen"]', { timeout: 10000 });
  assert.ok(await page.locator('[data-testid^="dyn-row-"]').count() >= 5, 'the hierarchy lists the squad');
  assert.equal(await page.getByTestId('dyn-cohesion').count(), 1, 'cohesion shown');
  await page.screenshot({ path: path.join(OUT, 'desktop-dynamics.png') });

  await page.getByTestId('nav-youth').click();
  await page.waitForSelector('[data-testid="youth-screen"]', { timeout: 10000 });
  assert.ok(await page.locator('[data-testid^="intake-row-"]').count() > 0, 'a youth intake at career start');
  await page.screenshot({ path: path.join(OUT, 'desktop-youth.png') });
  const tryout = page.locator('button[data-testid^="tryout-"]:not([disabled])').first();
  if (await tryout.count()) {
    await tryout.click();
    await page.waitForSelector('[data-testid="tryouts-now"]', { timeout: 5000 });
  }

  // Talks with another club: a low bid opens a negotiation with a recorded answer.
  await page.getByTestId('nav-transfers').click();
  await page.waitForSelector('[data-testid="transfers-screen"]', { timeout: 10000 });
  if (await page.getByTestId('flt-free').isChecked()) await page.getByTestId('flt-free').uncheck();
  await page.waitForSelector('[data-testid="dt-row"]', { timeout: 10000 });
  await page.getByTestId('dt-row').nth(3).click();
  await page.waitForSelector('[data-testid="offer-form"]', { timeout: 5000 });
  if (await page.getByTestId('offer-fee').count()) await page.getByTestId('offer-fee').fill('10000');
  await page.getByTestId('offer-submit').click();
  await page.waitForSelector('[data-testid="neg-rounds"], [data-testid="offer-error"]', { timeout: 5000 });
  if (await page.getByTestId('neg-rounds').count()) {
    assert.ok(await page.locator('[data-testid="neg-rounds"] li').count() >= 2, 'our bid and the club\'s answer are recorded');
    assert.equal(await page.getByTestId('neg-personality').count(), 1, 'the player\'s contract personality is shown');
  }
  await page.screenshot({ path: path.join(OUT, 'desktop-negotiation.png') });
}
