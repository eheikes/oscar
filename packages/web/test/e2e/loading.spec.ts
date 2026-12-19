import type { Page } from '@playwright/test'
import { createItem } from './helpers/api.js'
import { apiBaseUrl } from './helpers/config.js'
import { expect, test } from './helpers/fixtures.js'

// Holds back the API's responses until the returned function is called.
const holdApi = async (page: Page): Promise<() => void> => {
  let release = (): void => {}
  const released = new Promise<void>(resolve => { release = resolve })
  await page.route(`${apiBaseUrl}/**`, async (route) => {
    await released
    await route.fallback()
  })
  return release
}

test('shows the Add page frame while the data loads', async ({ page }) => {
  const release = await holdApi(page)
  await page.goto('/add')
  await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Add Item' })).toBeVisible()
  await expect(page.getByText('Loading types and labels…')).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeDisabled()

  release()
  await expect(page.getByText('Loading types and labels…')).toBeHidden()
  await expect(page.getByRole('textbox', { name: 'Title' })).toBeEnabled()
  await expect(page.getByRole('combobox', { name: 'Type' }).getByRole('option', { name: 'do' })).toBeAttached()
})

test('shows the Choose page frame while the data loads', async ({ page }) => {
  const release = await holdApi(page)
  await page.goto('/choose?type=task')
  await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Choose Next Item' })).toBeVisible()
  await expect(page.getByText('Choosing items…')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Get Items' })).toBeDisabled()

  release()
  await expect(page.getByText('Choosing items…')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Get Items' })).toBeEnabled()
})

test('shows the Retrospective page frame while the data loads', async ({ page }) => {
  const release = await holdApi(page)
  await page.goto('/retro')
  await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Retrospective' })).toBeVisible()
  await expect(page.getByText('Loading items…')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Apply' })).toBeDisabled()

  release()
  await expect(page.getByText('Loading items…')).toBeHidden()
  await expect(page.getByRole('button', { name: 'Apply' })).toBeEnabled()
})

test('shows the item page frame while the data loads', async ({ page, prefix }) => {
  const item = await createItem({ title: `${prefix} single`, type: 'task' })

  const release = await holdApi(page)
  await page.goto(`/i/${item.id}`)
  await expect(page.getByRole('link', { name: 'Home' })).toBeVisible()
  await expect(page.getByText('Loading item…')).toBeVisible()

  release()
  await expect(page.getByText('Loading item…')).toBeHidden()
  await expect(page.getByRole('listitem').filter({ hasText: item.title })).toContainText('(do)')
})
