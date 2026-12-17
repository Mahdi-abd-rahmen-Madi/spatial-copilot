import { runBenchmarkSuite } from '../src/ai/evalRunner';
import type { AIProviderConfig, AIProviderMode } from '../src/types/gis';

function parseCliFlag(prefix: string): string | undefined {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

async function main() {
  const providerArg = (parseCliFlag('--provider=') as AIProviderMode | undefined) ?? 'mock';
  const endpointArg =
    parseCliFlag('--endpoint=') ??
    (providerArg === 'ollama' ? 'http://127.0.0.1:11434' : 'https://api.openai.com/v1');
  const modelArg =
    parseCliFlag('--model=') ??
    (providerArg === 'ollama' ? 'qwen2.5:7b' : providerArg === 'mock' ? 'mock' : 'gpt-4o-mini');

  const config: AIProviderConfig = {
    mode: providerArg,
    endpoint: endpointArg,
    apiKey: process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || '',
    model: modelArg,
    temperature: 0,
    maxTokens: 512,
    fallbackToMock: providerArg === 'mock',
  };

  const report = await runBenchmarkSuite(config);

  console.log(`\n=== ArcGIS Solutions AI Guardrail Eval Report (provider=${config.mode}, model=${config.model}) ===`);
  console.log(
    `Cases: ${report.matched}/${report.total} passed (${report.accuracyPct}%) | False Allows: ${report.falseAllowCount} | False Blocks: ${report.falseBlockCount} | Avg Latency: ${report.avgLatencyMs} ms\n`
  );

  for (const item of report.results) {
    const ok = item.matchedOutcome && item.matchedErrorCode;
    const badge = ok ? 'PASS' : 'FAIL';
    const codes = item.errorCodes.length > 0 ? ` [${item.errorCodes.join(', ')}]` : '';
    console.log(
      `[${badge}] ${item.evalCase.id.padEnd(28)} expected=${item.evalCase.expectedOutcome.padEnd(13)} actual=${item.actualOutcome}${codes}`
    );
  }

  if (report.matched !== report.total) {
    process.exitCode = 1;
  }
}

void main();
