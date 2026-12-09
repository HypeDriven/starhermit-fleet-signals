export default async ({ page, shot, dump, act, tap, has }) => {
  await page.locator('#starhermit-access').getByRole('button', { name: /^Play$/ }).waitFor({ state: 'attached', timeout: 90000 }); await page.waitForTimeout(3000);
  await shot('title');
  await act(/^Play$/); await shot('setup'); await dump('setup');
  await act(/^Launch$/); await page.waitForTimeout(3000); await shot('placement'); await dump('placement');
  await tap(195, 420); await shot('tap place'); await dump('after tap');
  await act(/Auto-deploy/); await shot('auto'); await dump('auto');
  await act(/Confirm deployment/); await page.waitForTimeout(6000); await shot('battle'); await dump('battle');
  await tap(195, 420); await shot('tap arm'); await dump('arm');
  await tap(195, 420, 5000); await shot('tap fire'); await dump('fire');
  await act(/Hint/); await shot('hint'); await dump('hint');
};
