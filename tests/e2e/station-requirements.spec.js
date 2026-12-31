import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'
import { button, editor, interceptPatch, reference, save } from '../fixtures/mapEditor'

async function openRules(page, id = 'park') {
  const browser = page.locator('.studio-browser')
  if (!await browser.isVisible()) await button(page, 'Elements').click()
  await browser.getByText(id, { exact: true }).click()
  await button(page, 'Elements').click()
  const panel = page.locator('.requirements')
  await panel.locator('summary').click()
  return panel
}

async function enter(panel, name, value) {
  const field = panel.getByLabel(name, { exact: true })
  await field.fill(value)
  await field.press('Enter')
}

function chooseApproach(panel, id) {
  return panel.getByRole('combobox').selectOption({ value: id })
}

test('station rules are inherited per link, highlighted and saved without modifying a shared node', async ({ page }) => {
  const original = reference('05-stations')
  const [map] = await editor(page, original)
  const panel = await openRules(page)
  await expect(panel).toContainText('No requirements set')
  await expect(button(page, 'Undo')).toBeDisabled()
  await enter(panel, 'Transfer method', 'roller')
  await enter(panel, 'Transfer height (m)', '0,45')
  await enter(panel, 'Transfer depth (m)', '0')
  await enter(panel, 'Transfer side', 'left')
  await button(panel, 'Cargo').click()
  await enter(panel, 'Allowed actions', 'pick, drop')
  await enter(panel, 'Load types', 'EPAL')
  await enter(panel, 'Max load mass (kg)', '1000')
  await button(panel, 'Access').click()
  await enter(panel, 'Required equipment', 'lift')
  await enter(panel, 'Robot classes', 'CARRIER')
  await enter(panel, 'Robot IDs', 'R1, R2')
  await chooseApproach(panel, 'P2')
  await expect(page.locator('.requirement-highlight')).toHaveAttribute('data-node', 'P2')
  await enter(panel, 'Required equipment', 'fork')
  await expect(panel.locator('.effective')).toContainText('lift, fork')
  await button(panel, 'Cargo').click()
  await enter(panel, 'Max load mass (kg)', '600')
  await enter(panel, 'Allowed actions', 'drop')
  await button(panel, 'Transfer').click()
  await enter(panel, 'Transfer height (m)', '0.8')
  await chooseApproach(panel, 'P1')
  await expect(panel.locator('.effective')).toContainText('1000')
  await expect(page.locator('.requirement-highlight')).toHaveAttribute('data-node', 'P1')
  await panel.locator('summary').click()
  await expect(page.locator('.requirement-highlight')).toHaveCount(0)
  await save(page)
  expect(map.stations[1].compassRequirements).toEqual({
    version: 1,
    station: {
      transferMethod: 'roller', transferHeightM: .45, transferDepthM: 0, transferSide: 'left',
      allowedActions: ['pick', 'drop'], allowedLoadTypes: ['EPAL'], maxLoadMassKg: 1000,
      requiredEquipment: ['lift'], allowedRobotClasses: ['CARRIER'], allowedRobotIds: ['R1', 'R2'],
    },
    approaches: { P2: { requiredEquipment: ['fork'], allowedActions: ['drop'], maxLoadMassKg: 600, transferHeightM: .8 } },
  })
  expect(map.waypoints).toEqual(original.waypoints)
  expect(map.edges).toEqual(original.edges)
  expect(map.stations[2]).toEqual(original.stations[2])
  await page.reload()
  await openRules(page)
  await chooseApproach(panel, 'P2')
  await expect(panel.getByLabel('Transfer height (m)', { exact: true })).toHaveValue('0.8')
  await button(panel, 'Inherit Transfer height (m)').click()
  await expect(panel.locator('.effective')).toContainText('0.45')
  await save(page)
  expect(map.stations[1].compassRequirements.approaches.P2).not.toHaveProperty('transferHeightM')
})

test('invalid overrides cannot relax a limit or clear a previous restriction', async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 680 })
  const [map] = await editor(page, reference('05-stations'))
  const panel = await openRules(page)
  await button(panel, 'Cargo').click()
  await enter(panel, 'Max load mass (kg)', '0')
  await chooseApproach(panel, 'P1')
  await enter(panel, 'Max load mass (kg)', '50')
  await expect(panel.getByRole('alert')).toContainText('station limit of 0 kg')
  await enter(panel, 'Max load mass (kg)', '-1')
  await expect(panel.getByRole('alert')).toContainText('non-negative')
  await button(panel, 'Access').click()
  await panel.getByLabel('Block all robots').check()
  await expect(panel.getByLabel('Robot IDs', { exact: true })).toBeDisabled()
  await expect(panel.locator('.effective')).toContainText('No robots')
  await button(page, 'Undo').click()
  await button(page, 'Redo').click()
  await save(page)
  expect(map.stations[1].compassRequirements).toEqual({
    version: 1, station: { maxLoadMassKg: 0 }, approaches: { P1: { allowedRobotIds: [] } },
  })
})

test('unlink removes only that override and undo restores it with its link', async ({ page }) => {
  const source = reference('05-stations')
  const rules = { version: 1, approaches: { P1: { transferSide: 'left' }, P2: { transferSide: 'right' } } }
  source.stations[1].compassRequirements = rules
  const [map] = await editor(page, source)
  const panel = await openRules(page)
  await chooseApproach(panel, 'P2')
  page.once('dialog', d => d.accept())
  await page.getByTitle('Remove P2', { exact: true }).click()
  await expect(page.locator('.requirement-highlight')).toHaveCount(0)
  await button(page, 'Undo').click()
  await save(page)
  expect(map.stations[1]).toEqual(source.stations[1])
  await button(page, 'Redo').click()
  await save(page)
  expect(map.stations[1].compassRequirements.approaches).toEqual({ P1: { transferSide: 'left' } })
  expect(map.stations[1].interactionNodeIds).toEqual(['P1'])
  expect(map.stations[2]).toEqual(source.stations[2])
})

test('direct stations keep their own target and lost settings leave a recoverable draft', async ({ page }) => {
  const [map] = await editor(page, reference('05-stations'))
  const panel = await openRules(page, 'direct')
  await expect(panel).toContainText('Direct road')
  await enter(panel, 'Transfer method', 'fork')
  await interceptPatch(page, map.id, route => route.fulfill({ json: { ...map, version: 2 } }))
  await page.locator('.studio-save').click()
  await expect(page.locator('.n-card')).toContainText('Control has not confirmed enforcement')
  await button(page, 'Confirm save').click()
  await expect(page.getByText(/Control returned different compassRequirements settings for direct/)).toBeVisible()
  await expect(page.locator('.studio-version')).toHaveClass(/dirty/)
  await page.getByRole('button', { name: /Import \/ Export/ }).click()
  const download = page.waitForEvent('download')
  page.once('dialog', async d => {
    expect(d.message()).toContain('LIF omits station and approach requirements')
    await d.dismiss()
  })
  await page.getByText('Export LIF (this map)', { exact: true }).click()
  const data = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
  expect(data.map.stations[3].compassRequirements.station).toEqual({ transferMethod: 'fork' })
})

test('unlinked rules are reported and require an explicit repair before publication', async ({ page }) => {
  const source = reference('05-stations')
  source.stations[1].compassRequirements = { version: 1, approaches: { missing: { maxLoadMassKg: 200 } } }
  const [map] = await editor(page, source)
  await page.locator('.studio-save').click()
  await expect(button(page, 'Confirm save')).toBeDisabled()
  await page.getByText(/Inspect network/).click()
  await page.locator('.studio-issue').filter({ hasText: 'unlinked approach' }).click()
  const panel = page.locator('.requirements')
  await panel.locator('summary').click()
  page.once('dialog', d => d.accept())
  await button(panel, 'Remove rules for missing').click()
  await save(page)
  expect(map.stations[1]).not.toHaveProperty('compassRequirements')
})

test('a LIF replacement retains the requirements of a matching station and reports a lost link', async ({ page }) => {
  const source = reference('05-stations')
  source.stations[1].compassRequirements = { version: 1, station: { maxLoadMassKg: 500 },
    approaches: { P2: { transferSide: 'right' } } }
  await editor(page, source)
  const menu = page.getByRole('button', { name: /Import \/ Export/ })
  await menu.click()
  page.once('dialog', d => d.accept())
  const download = page.waitForEvent('download')
  await page.getByText('Export LIF (this map)', { exact: true }).click()
  const lif = JSON.parse(readFileSync(await (await download).path(), 'utf8'))
  const station = lif.layouts[0].stations.find(s => s.stationId === 'park')
  expect(station).not.toHaveProperty('compassRequirements')
  station.interactionNodeIds = ['P1']
  await menu.click()
  const chooser = page.waitForEvent('filechooser')
  await page.getByText('Import LIF…', { exact: true }).click()
  page.once('dialog', d => d.accept())
  await (await chooser).setFiles({ name: 'floor.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(lif)) })
  await expect(page.locator('.studio-version')).toHaveClass(/dirty/)
  const panel = await openRules(page)
  await expect(panel.getByRole('alert')).toContainText('unlinked approach · P2')
  await button(panel, 'Cargo').click()
  await expect(panel.getByLabel('Max load mass (kg)', { exact: true })).toHaveValue('500')
  await page.locator('.studio-save').click()
  await expect(button(page, 'Confirm save')).toBeDisabled()
})

test('an unsupported requirements revision is read-only and cannot be published with Save As', async ({ page }) => {
  const source = reference('05-stations')
  source.stations[1].compassRequirements = { version: 9, vendor: 'keep' }
  await editor(page, source)
  const panel = await openRules(page)
  await expect(panel.getByRole('alert')).toContainText('Read only')
  await expect(panel.locator('input')).toHaveCount(0)
  await button(page, 'Save As').click()
  await expect(button(page, 'Create & open')).toBeDisabled()
  await expect(page.locator('.n-card')).toContainText('Unsupported station requirements version')
})
