import type { QueriedFeature } from '../types/gis';

const HTML_ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/**
 * Escapes feature names for ArcGIS MapView.openPopup({ title }) because
 * @arcgis/core Features renders popup titles via innerHTML.
 */
export function buildFeaturePopupTitle(feature: Pick<QueriedFeature, 'name'>): string {
  return escapeHtml(feature.name);
}

/**
 * Builds an inert DOM subtree using createElement + textContent for
 * MapView.openPopup({ content }), avoiding HTML string interpolation / XSS.
 */
export function buildFeaturePopupContent(
  feature: QueriedFeature,
  doc: Document = document
): HTMLElement {
  const root = doc.createElement('div');

  if (feature.address) {
    const addressLine = doc.createElement('div');
    addressLine.textContent = feature.address;
    root.appendChild(addressLine);
  }

  const locationLine = doc.createElement('div');
  locationLine.textContent = `${feature.city}, ${feature.state}`;
  root.appendChild(locationLine);

  const metaLine = doc.createElement('div');
  metaLine.textContent = `Layer: ${feature.layerId} • FCODE: ${feature.fcode ?? 'N/A'}`;
  root.appendChild(metaLine);

  return root;
}
