import { expect, test } from '@playwright/test';

test('updates the mounted page error message as connectivity changes', async ({
  page,
  context,
}) => {
  await page.route('**/src/pages/verify.tsx*', (route) => route.abort());
  await page.goto('/verify');

  const status = page.getByRole('status');
  await expect(page.getByRole('heading', { name: 'This page couldn’t load' }))
    .toBeVisible();
  await expect(status).toHaveText(
    'Your browser reports that it is online. You can retry the page.',
  );

  await context.setOffline(true);
  await expect(status).toHaveText(
    'Your browser is offline. Reconnect to the internet, then retry the page.',
  );
  await expect(page).toHaveURL(/\/verify$/);

  await context.setOffline(false);
  await expect(status).toHaveText(
    'Your browser reports that it is online. You can retry the page.',
  );
  await expect(page).toHaveURL(/\/verify$/);
});
