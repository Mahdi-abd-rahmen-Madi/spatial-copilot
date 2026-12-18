// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getDefaultAIProviderConfig } from '../../src/ai/solutionAgent';
import {
  buildFeaturePopupContent,
  buildFeaturePopupTitle,
  escapeHtml,
} from '../../src/utils/popupContent';
import type { QueriedFeature } from '../../src/types/gis';

describe('RM-003: Popup XSS neutralization and VITE_AI_API_KEY removal', () => {
  it('neutralizes HTML/script injection payloads in popup title and DOM content', () => {
    const xssPayload = '<img src=x onerror=alert(1)>';
    const scriptPayload = '<script>alert("xss")</script>';

    const hostileFeature: QueriedFeature = {
      objectId: 99,
      layerId: 'hospitals',
      name: `Mercy ${xssPayload} Center`,
      address: `123 Main St ${scriptPayload}`,
      city: `<b>Los Angeles</b>`,
      state: `CA" onclick="alert(3)`,
      fcode: 80012,
      lat: 34.05,
      lon: -118.24,
    };

    // Title is HTML-escaped because @arcgis/core Features renders title via innerHTML.
    const safeTitle = buildFeaturePopupTitle(hostileFeature);
    expect(safeTitle).not.toContain('<img');
    expect(safeTitle).toContain('&lt;img');

    const titleHost = document.createElement('div');
    titleHost.innerHTML = safeTitle;
    expect(titleHost.querySelectorAll('img, script, svg, iframe')).toHaveLength(0);
    expect(titleHost.textContent).toBe(hostileFeature.name);

    // Content is a pure DOM HTMLElement constructed via createElement + textContent.
    const contentEl = buildFeaturePopupContent(hostileFeature, document);
    expect(contentEl).toBeInstanceOf(HTMLElement);
    expect(contentEl.querySelectorAll('img, script, b, svg, iframe')).toHaveLength(0);
    expect(contentEl.textContent).toContain(scriptPayload);
    expect(contentEl.textContent).toContain('<b>Los Angeles</b>');
    expect(contentEl.textContent).toContain('CA" onclick="alert(3)');
    expect(contentEl.textContent).toContain('Layer: hospitals • FCODE: 80012');
  });

  it('handles missing address and null fcode cleanly and escapes all HTML special characters', () => {
    expect(escapeHtml(`& < > " '`)).toBe('&amp; &lt; &gt; &quot; &#39;');

    const minimalFeature: QueriedFeature = {
      objectId: 1,
      layerId: 'fire-ems',
      name: 'Station 7',
      address: '',
      city: 'Austin',
      state: 'TX',
      fcode: null,
    };

    const contentEl = buildFeaturePopupContent(minimalFeature, document);
    expect(contentEl.children).toHaveLength(2);
    expect(contentEl.children[0]?.textContent).toBe('Austin, TX');
    expect(contentEl.children[1]?.textContent).toBe('Layer: fire-ems • FCODE: N/A');
  });

  it('never reads VITE_AI_API_KEY in browser code and defaults apiKey to empty string', () => {
    const config = getDefaultAIProviderConfig();
    expect(config.apiKey).toBe('');

    const source = readFileSync(resolve(process.cwd(), 'src/ai/solutionAgent.ts'), 'utf8');
    expect(source).not.toContain('VITE_AI_API_KEY');
  });
});
