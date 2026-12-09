import { expect, test } from '@playwright/test'

test.describe('responsive layout and terrain navigation', () => {
  test('desktop (1440x1000) keeps inspector internally scrollable and control bar in first viewport', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto('/')
    await expect(page.locator('.world-canvas canvas')).toBeVisible()

    const metrics = await page.evaluate(() => {
      const doc = document.documentElement
      const inspector = document.querySelector('.inspector')
      const controlBar = document.querySelector('.control-bar')
      const stage = document.querySelector('.world-stage')
      return {
        scrollWidth: doc.scrollWidth,
        clientWidth: doc.clientWidth,
        scrollHeight: doc.scrollHeight,
        clientHeight: doc.clientHeight,
        inspectorClientHeight: inspector?.clientHeight ?? 0,
        inspectorScrollHeight: inspector?.scrollHeight ?? 0,
        stageHeight: stage?.getBoundingClientRect().height ?? 0,
        controlBarBottom: controlBar?.getBoundingClientRect().bottom ?? 0,
      }
    })

    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
    expect(metrics.scrollHeight).toBeLessThanOrEqual(1000)
    expect(metrics.controlBarBottom).toBeLessThanOrEqual(1000)
    expect(metrics.inspectorScrollHeight).toBeGreaterThan(
      metrics.inspectorClientHeight,
    )
    expect(metrics.inspectorClientHeight).toBeLessThanOrEqual(
      metrics.stageHeight + 2,
    )

    // Terrain navigation toolbar and hint are visible and interactive.
    await expect(
      page.getByRole('toolbar', { name: 'Terrain camera controls' }),
    ).toBeVisible()
    await expect(
      page.getByText('Drag to pan · Scroll or pinch to zoom'),
    ).toBeVisible()
    await page.getByRole('button', { name: 'Fit world' }).click()
    await page.getByRole('button', { name: 'Zoom in' }).click()
    await page.getByRole('button', { name: 'Zoom out' }).click()
    await page.getByRole('button', { name: 'Recenter' }).click()
  })

  test('mobile (390x844) keeps controls adjacent to terrain and all materials discoverable', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/')
    await expect(page.locator('.world-canvas canvas')).toBeVisible()

    const metrics = await page.evaluate(() => {
      const doc = document.documentElement
      const stage = document.querySelector('.world-stage')
      const controlBar = document.querySelector('.control-bar')
      const inspector = document.querySelector('.inspector')
      const materials = document.querySelector('.inventory-materials')
      const title = document.querySelector('h1')
      const runStatus = document.querySelector('.run-status')
      return {
        scrollWidth: doc.scrollWidth,
        clientWidth: doc.clientWidth,
        stageTop: stage?.getBoundingClientRect().top ?? 0,
        stageBottom: stage?.getBoundingClientRect().bottom ?? 0,
        controlBarTop: controlBar?.getBoundingClientRect().top ?? 0,
        inspectorTop: inspector?.getBoundingClientRect().top ?? 0,
        materialsScrollWidth: materials?.scrollWidth ?? 0,
        materialsClientWidth: materials?.clientWidth ?? 0,
        titleBottom: title?.getBoundingClientRect().bottom ?? 0,
        runStatusTop: runStatus?.getBoundingClientRect().top ?? 0,
      }
    })

    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth)
    expect(metrics.controlBarTop).toBeGreaterThanOrEqual(
      metrics.stageBottom - 1,
    )
    expect(metrics.controlBarTop).toBeLessThan(metrics.inspectorTop)
    expect(metrics.controlBarTop).toBeLessThan(844)
    expect(metrics.materialsScrollWidth).toBeGreaterThan(
      metrics.materialsClientWidth,
    )
    expect(metrics.runStatusTop).toBeGreaterThanOrEqual(metrics.titleBottom)

    // Minerals (including Crystal and Relic) remain visible without scrolling.
    const minerals = page.getByRole('list', { name: 'Minerals' })
    await expect(minerals).toContainText('Crystal')
    await expect(minerals).toContainText('Relic')
    await expect(page.locator('.inventory-scroll-hint')).toBeVisible()

    // Terrain navigation affordance is visible.
    await expect(
      page.getByRole('toolbar', { name: 'Terrain camera controls' }),
    ).toBeVisible()
    await expect(
      page.getByText('Drag to pan · Scroll or pinch to zoom'),
    ).toBeVisible()
  })

  test('narrow (320px) preserves access to every control without horizontal overflow', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto('/')
    await expect(page.locator('.world-canvas canvas')).toBeVisible()

    const docMetrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(docMetrics.scrollWidth).toBeLessThanOrEqual(docMetrics.clientWidth)
    expect(docMetrics.clientWidth).toBe(320)

    const controlSelectors = [
      '.camera-controls',
      '.terrain-nav-hint',
      '.control-bar',
      '#work-preference',
      '#construction-policy',
      '#hauling-preference',
      'input[name="priority-coal"]',
      'input[name="priority-relic"]',
    ]
    for (const selector of controlSelectors) {
      const box = await page.locator(selector).boundingBox()
      expect(box, `${selector} should have a bounding box`).not.toBeNull()
      expect(box.x, `${selector} left edge`).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, `${selector} right edge`).toBeLessThanOrEqual(
        320,
      )
    }
  })
})
