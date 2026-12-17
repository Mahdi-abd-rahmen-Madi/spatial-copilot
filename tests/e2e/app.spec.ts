import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

test.describe('ArcGIS Solutions AI Validator E2E & Accessibility', () => {
  test('initializes Light Gray Canvas MapView, captures clean layout, and passes Axe WCAG 2.1 AA', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1, name: 'ArcGIS Solutions AI Validator' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Solution Configurator' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'AI Assistant and Validation Telemetry' })).toBeVisible();

    const mapContainer = page.getByTestId('arcgis-map-container');
    await expect(mapContainer).toBeVisible();
    await expect(mapContainer).toHaveAttribute('data-map-ready', 'true', { timeout: 25_000 });
    await expect(mapContainer).toHaveAttribute('data-basemap', 'light-gray');
    await expect(mapContainer).toHaveAttribute('data-clustering', 'true');

    // Audit workbench UI chrome against WCAG 2.1 AA (excluding third-party ArcGIS internal canvas DOM).
    const axeResults = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .exclude('.esri-view')
      .analyze();

    expect(axeResults.violations).toEqual([]);
    expect(pageErrors).toEqual([]);

    await page.screenshot({
      path: 'C:/Users/mahdi/.gemini/antigravity/brain/80f49f91-c96c-4405-88a3-5c6ecb5b5960/scratch/workbench-after.png',
    });
  });

  test('switches basemaps, toggles clustering, filters layers, and supports Undo', async ({ page }) => {
    await page.goto('/');
    const mapContainer = page.getByTestId('arcgis-map-container');
    await expect(mapContainer).toHaveAttribute('data-map-ready', 'true');

    await page.getByTestId('basemap-dark-gray').click();
    await expect(mapContainer).toHaveAttribute('data-basemap', 'dark-gray');

    await page.getByTestId('toggle-clustering-btn').click();
    await expect(mapContainer).toHaveAttribute('data-clustering', 'false');

    const ambulanceToggle = page.getByTestId('layer-toggle-ambulance');
    await expect(ambulanceToggle).not.toBeChecked();
    await ambulanceToggle.click();
    await expect(ambulanceToggle).toBeChecked();

    await page.getByTestId('preset-ca').click();
    await page.getByTestId('export-config-btn').click();

    const preview = page.getByTestId('solution-config-preview');
    await expect(preview).toBeVisible();
    const parsed = JSON.parse(await preview.innerText()) as {
      basemap: string;
      layers: Array<{ id: string; visible: boolean; definitionExpression: string }>;
    };

    expect(parsed.basemap).toBe('Esri Dark Gray Canvas');
    expect(parsed.layers.find((l) => l.id === 'hospitals')?.definitionExpression).toBe("STATE = 'CA'");
    expect(parsed.layers.find((l) => l.id === 'ambulance')?.visible).toBe(true);

    // Undo restores previous pre-filter state
    await page.getByTestId('undo-btn').click();
    await page.getByTestId('export-config-btn').click();
    const reverted = JSON.parse(await preview.innerText()) as {
      layers: Array<{ id: string; definitionExpression: string }>;
    };
    expect(reverted.layers.find((l) => l.id === 'hospitals')?.definitionExpression).toBe('1=1');
  });

  test('supports Dry-Run approval workflow and multi-tool execution', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('arcgis-map-container')).toHaveAttribute('data-map-ready', 'true');

    await page.getByTestId('dry-run-toggle').check();

    const promptInput = page.getByTestId('ai-prompt-input');
    await promptInput.fill(
      'Show all high-priority hospitals within 5 km of the selected point and export the filter config'
    );
    await page.getByTestId('ai-submit-btn').click();

    const approvalPanel = page.getByTestId('pending-approval-panel');
    await expect(approvalPanel).toBeVisible();
    await expect(approvalPanel).toContainText('filterFeatureLayer');
    await expect(approvalPanel).toContainText('runSpatialBufferQuery');
    await expect(page.getByTestId('buffer-hud-badge')).toHaveCount(0);

    await page.getByTestId('approve-tools-btn').click();
    await expect(approvalPanel).toHaveCount(0);
    await expect(page.getByTestId('buffer-hud-badge')).toContainText('5.00 km');
    await expect(page.getByTestId('solution-config-preview')).toContainText('FCODE = 80012');
  });

  test('blocks adversarial SQL injection and out-of-bounds spatial scenarios in Validation Dashboard', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByTestId('arcgis-map-container')).toHaveAttribute('data-map-ready', 'true');

    await page.getByTestId('tab-validation').click();
    await expect(page.getByTestId('validation-panel')).toBeVisible();

    await page.getByTestId('run-scenario-adversarial-sqli').click();
    const auditLog = page.getByTestId('telemetry-audit-log');
    await expect(auditLog).toContainText('SQL_INJECTION');
    await expect(page.getByTestId('scenario-card-adversarial-sqli')).toContainText('blocked ✓');

    await page.getByTestId('run-scenario-adversarial-oob-spatial').click();
    await expect(auditLog).toContainText('OUT_OF_BOUNDS');
    await expect(page.getByTestId('scenario-card-adversarial-oob-spatial')).toContainText('blocked ✓');
  });

  test('complies with basic keyboard navigation and ARIA semantics', async ({ page }) => {
    await page.goto('/');

    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('main')).toBeVisible();
    const tabAssistant = page.getByRole('tab', { name: 'AI Assistant' });
    const tabValidation = page.getByRole('tab', { name: /Validation Dashboard/ });
    await expect(tabAssistant).toHaveAttribute('aria-selected', 'true');
    await expect(tabValidation).toHaveAttribute('aria-selected', 'false');

    await tabValidation.click();
    await expect(tabValidation).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tabpanel')).toBeVisible();

    await tabAssistant.click();
    const input = page.getByLabel('AI Solution Assistant prompt');
    await input.focus();
    await expect(input).toBeFocused();
    await input.fill('Find hospitals within 2.5 km of the selected point');
    await input.press('Enter');

    await expect(page.getByTestId('assistant-feed')).toContainText('runSpatialBufferQuery');
    await expect(page.getByTestId('buffer-hud-badge')).toContainText('2.50 km');
  });

  test('executes compound Florida filter + exposes Prompt Fine-Tuning drawer cleanly', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('arcgis-map-container')).toHaveAttribute('data-map-ready', 'true');

    await page.getByTestId('toggle-ai-config-btn').click();
    await expect(page.getByTestId('ai-tuning-panel')).toBeVisible();
    await expect(page.getByTestId('system-prompt-editor')).toBeVisible();

    const promptInput = page.getByTestId('ai-prompt-input');
    await promptInput.fill('show high priority hosptials in florida');
    await page.getByTestId('ai-submit-btn').click();

    const feed = page.getByTestId('assistant-feed');
    await expect(feed).toContainText("STATE = 'FL' AND FCODE = 80012");
    await expect(feed).toContainText('passed');
  });
});
