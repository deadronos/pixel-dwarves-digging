import { expect, test } from '@playwright/test'

// Strictly upstream in @react-three/fiber 9.8.2 (calls `new THREE.Clock()` in
// store creation) paired with three 0.187.x. Remove once R3F 10 stable lands.
const KNOWN_UPSTREAM_WARNINGS = [
  /^THREE\.Clock: This module has been deprecated\. Please use THREE\.Timer instead\.$/,
  /GL Driver Message \(OpenGL, Performance, .*\): GPU stall due to ReadPixels/,
]

async function collectFormFieldIssues(page) {
  return page.evaluate(() => {
    const fields = [...document.querySelectorAll('input, select, textarea')]
    return fields
      .map((element) => {
        const hasIdentifier =
          element.id.trim().length > 0 || element.name.trim().length > 0
        const hasLabel =
          (element.labels && element.labels.length > 0) ||
          Boolean(element.getAttribute('aria-label')?.trim()) ||
          Boolean(element.getAttribute('aria-labelledby')?.trim())
        if (hasIdentifier && hasLabel) return null
        return {
          tag: element.tagName.toLowerCase(),
          type: element.getAttribute('type') ?? '',
          id: element.id,
          name: element.name,
          hasIdentifier,
          hasLabel,
        }
      })
      .filter(Boolean)
  })
}

test('renders all tabs and modals without unnamed form fields or unexpected console warnings', async ({
  page,
}) => {
  const pageErrors = []
  const consoleErrors = []
  const unexpectedWarnings = []

  page.on('pageerror', (error) => {
    pageErrors.push(String(error))
  })
  page.on('console', (message) => {
    const type = message.type()
    const text = message.text()
    if (type === 'error') {
      consoleErrors.push(text)
    } else if (type === 'warning') {
      const isKnownUpstream = KNOWN_UPSTREAM_WARNINGS.some((pattern) =>
        pattern.test(text),
      )
      if (!isKnownUpstream) {
        unexpectedWarnings.push(text)
      }
    }
  })

  await page.goto('/')
  await expect(page.locator('.world-canvas canvas')).toBeVisible()

  expect(await collectFormFieldIssues(page)).toEqual([])

  await page.getByRole('tab', { name: 'LOGISTICS' }).click()
  await expect(page.locator('#panel-logistics')).toBeVisible()
  expect(await collectFormFieldIssues(page)).toEqual([])

  await page.getByRole('tab', { name: 'UPGRADES' }).click()
  await expect(page.locator('#panel-upgrades')).toBeVisible()
  expect(await collectFormFieldIssues(page)).toEqual([])

  await page.getByRole('tab', { name: 'COLONY' }).click()
  await expect(page.locator('#panel-colony')).toBeVisible()

  await page.getByRole('button', { name: 'Open settings' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await collectFormFieldIssues(page)).toEqual([])

  await page.getByRole('button', { name: 'Close settings' }).click()
  await expect(page.getByRole('dialog')).toBeHidden()

  expect(pageErrors).toEqual([])
  expect(consoleErrors).toEqual([])
  expect(unexpectedWarnings).toEqual([])
})

test('toggles map overlay lenses cleanly without console or WebGL errors', async ({
  page,
}) => {
  const pageErrors = []
  const consoleErrors = []
  const unexpectedWarnings = []

  page.on('pageerror', (error) => {
    pageErrors.push(String(error))
  })
  page.on('console', (message) => {
    const type = message.type()
    const text = message.text()
    if (type === 'error') {
      consoleErrors.push(text)
    } else if (type === 'warning') {
      const isKnownUpstream = KNOWN_UPSTREAM_WARNINGS.some((pattern) =>
        pattern.test(text),
      )
      if (!isKnownUpstream) {
        unexpectedWarnings.push(text)
      }
    }
  })

  await page.goto('/')
  await expect(page.locator('.world-canvas canvas')).toBeVisible()

  const routesBtn = page.getByRole('button', { name: 'Routes' })
  const logisticsBtn = page.getByRole('button', { name: 'Logistics' })
  const biomesBtn = page.getByRole('button', { name: 'Biomes' })
  const xrayBtn = page.getByRole('button', { name: 'X-Ray' })

  await expect(routesBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(logisticsBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(biomesBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(xrayBtn).toHaveAttribute('aria-pressed', 'false')

  await routesBtn.click()
  await expect(routesBtn).toHaveAttribute('aria-pressed', 'true')

  await logisticsBtn.click()
  await expect(logisticsBtn).toHaveAttribute('aria-pressed', 'true')

  await biomesBtn.click()
  await expect(biomesBtn).toHaveAttribute('aria-pressed', 'true')
  await xrayBtn.click()
  await expect(xrayBtn).toHaveAttribute('aria-pressed', 'true')
  const biomeLabels = page.locator('.biome-overlay-labels .biome-label')
  await expect(biomeLabels).toHaveCount(5)
  for (const label of ['Meadow', 'Desert', 'Red-rock', 'Frozen', 'Mushroom']) {
    await expect(page.locator('.biome-overlay-labels')).toContainText(label)
  }

  // Toggle all lenses back off to verify clean buffer/label teardown.
  await routesBtn.click()
  await logisticsBtn.click()
  await biomesBtn.click()
  await xrayBtn.click()
  await expect(routesBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(logisticsBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(biomesBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(xrayBtn).toHaveAttribute('aria-pressed', 'false')
  await expect(biomeLabels).toHaveCount(0)

  expect(pageErrors).toEqual([])
  expect(consoleErrors).toEqual([])
  expect(unexpectedWarnings).toEqual([])
})
