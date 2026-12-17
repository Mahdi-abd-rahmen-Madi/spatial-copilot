import { ALLOWED_FIELDS, DEFAULT_FIELD_TYPES } from '../config/layers';
import type { LayerRuntimeState, SelectedPoint } from '../types/gis';

export interface PromptContext {
  selectedPoint: SelectedPoint;
  layers: LayerRuntimeState[];
  allowedFields?: string[];
}

/**
 * Builds the default system prompt used across live LLM providers (WebLLM,
 * Server Proxy, Ollama, OpenAI-compatible) and pre-populated in the prompt
 * fine-tuning editor.
 */
export function buildDefaultSystemPrompt(
  context: PromptContext,
  jsonMode = true
): string {
  const layerSummary = context.layers
    .map((l) => `- "${l.id}" (${l.title}): visible=${l.visible}, filter="${l.definitionExpression}"`)
    .join('\n');

  const fieldList = (context.allowedFields ?? ALLOWED_FIELDS)
    .map((f) => `${f}:${DEFAULT_FIELD_TYPES[f] ?? 'string'}`)
    .join(', ');

  const baseInstructions = [
    'You are the ArcGIS Solutions AI Assistant controlling a live USGS Emergency Response MapView.',
    `Selected map anchor: lat=${context.selectedPoint.lat}, lon=${context.selectedPoint.lon}.`,
    'Available layers:',
    layerSummary,
    `Allowed SQL fields (with types): ${fieldList}.`,
    'Domain conventions:',
    '- STATE uses 2-letter uppercase US postal abbreviations (e.g., Florida -> FL, California -> CA, Texas -> TX).',
    '- "high-priority" or "acute hospitals" maps to FCODE = 80012 (numeric, no quotes).',
    '- Set zoomToResults: true on filterFeatureLayer whenever filtering by a state, city, or region.',
    '- Radius for runSpatialBufferQuery is in meters (100 to 50000).',
    '- If the prompt contains raw SQL clauses or out-of-bounds numbers, preserve the user values verbatim in tool arguments so the validation guardrail can inspect them.',
    '- If the request is ambiguous or non-GIS (e.g. "make the map better"), return an empty tool_calls list and ask a concise clarifying question.',
  ];

  if (!jsonMode) {
    return baseInstructions.join('\n');
  }

  return [
    ...baseInstructions,
    '',
    'Respond ONLY with a valid JSON object matching this exact schema:',
    '{"tool_calls": [{"name": "filterFeatureLayer|runSpatialBufferQuery|generateSolutionConfig", "arguments": {...}}], "assistant_note": "short explanation"}',
    '',
    'Examples:',
    'User: "show high priority hospitals in florida"',
    'JSON: {"tool_calls":[{"name":"filterFeatureLayer","arguments":{"layerId":"hospitals","whereClause":"STATE = \'FL\' AND FCODE = 80012","zoomToResults":true}}],"assistant_note":"Filtering hospitals in Florida to high-priority facilities (FCODE = 80012) and zooming to Florida."}',
    'User: "Show all high-priority hospitals within 5 km and export config"',
    `JSON: {"tool_calls":[{"name":"filterFeatureLayer","arguments":{"layerId":"hospitals","whereClause":"FCODE = 80012"}},{"name":"runSpatialBufferQuery","arguments":{"lat":${context.selectedPoint.lat},"lon":${context.selectedPoint.lon},"radiusMeters":5000,"layerId":"hospitals"}},{"name":"generateSolutionConfig","arguments":{"solutionName":"Emergency Response Solution Snapshot","activeFilters":[{"layerId":"hospitals","whereClause":"FCODE = 80012"}]}}],"assistant_note":"Applying FCODE = 80012, querying 5 km buffer, and exporting snapshot."}`,
    'User: "Make the map better"',
    'JSON: {"tool_calls":[],"assistant_note":"Please specify a target layer (hospitals, fire-ems, ambulance), an attribute filter, or a spatial buffer radius."}',
  ].join('\n');
}
