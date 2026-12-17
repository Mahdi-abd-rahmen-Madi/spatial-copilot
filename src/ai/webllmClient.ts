import type { MLCEngineInterface, InitProgressReport } from '@mlc-ai/web-llm';
import type { AIProviderConfig, WebLLMLoadState } from '../types/gis';
import { parseStructuredLLMResponse } from './validator';

let enginePromise: Promise<MLCEngineInterface> | null = null;
let loadedModelId: string | null = null;
let loadedEngine: MLCEngineInterface | null = null;

export function isWebGPUSupported(): boolean {
  return typeof navigator !== 'undefined' && 'gpu' in navigator;
}

export function isWebLLMModelLoaded(modelId?: string): boolean {
  if (!loadedEngine) return false;
  return modelId ? loadedModelId === modelId : true;
}

export async function loadWebLLMEngine(
  modelId: string,
  onProgress?: (state: WebLLMLoadState) => void
): Promise<MLCEngineInterface> {
  if (!isWebGPUSupported()) {
    const unsupported: WebLLMLoadState = {
      status: 'unsupported',
      modelId,
      progress: 0,
      progressText: 'WebGPU is not available in this browser.',
      error: 'WebGPU unavailable',
    };
    onProgress?.(unsupported);
    throw new Error('WebGPU is not supported in this browser.');
  }

  if (loadedEngine && loadedModelId === modelId) {
    onProgress?.({
      status: 'ready',
      modelId,
      progress: 1,
      progressText: `${modelId} ready in WebGPU memory.`,
    });
    return loadedEngine;
  }

  if (enginePromise && loadedModelId === modelId) {
    return enginePromise;
  }

  if (loadedEngine && loadedModelId !== modelId) {
    await unloadWebLLMEngine();
  }

  loadedModelId = modelId;
  onProgress?.({
    status: 'loading',
    modelId,
    progress: 0,
    progressText: `Initializing ${modelId}...`,
  });

  enginePromise = (async () => {
    const { CreateWebWorkerMLCEngine } = await import('@mlc-ai/web-llm');
    const worker = new Worker(new URL('./webllmWorker.ts', import.meta.url), {
      type: 'module',
    });

    const engine = await CreateWebWorkerMLCEngine(worker, modelId, {
      initProgressCallback: (report: InitProgressReport) => {
        onProgress?.({
          status: report.progress >= 1 ? 'ready' : 'loading',
          modelId,
          progress: report.progress,
          progressText: report.text,
        });
      },
    });

    loadedEngine = engine;
    onProgress?.({
      status: 'ready',
      modelId,
      progress: 1,
      progressText: `${modelId} ready in WebGPU memory.`,
    });
    return engine;
  })().catch((err) => {
    enginePromise = null;
    loadedEngine = null;
    loadedModelId = null;
    const message = err instanceof Error ? err.message : String(err);
    onProgress?.({
      status: 'error',
      modelId,
      progress: 0,
      progressText: `Failed to load ${modelId}: ${message}`,
      error: message,
    });
    throw err;
  });

  return enginePromise;
}

export async function unloadWebLLMEngine(): Promise<void> {
  if (loadedEngine) {
    try {
      await loadedEngine.unload();
    } catch {
      // Ignore unload failures on already-terminated workers.
    }
  }
  loadedEngine = null;
  enginePromise = null;
  loadedModelId = null;
}

export async function callWebLLM(
  prompt: string,
  systemPrompt: string,
  config: AIProviderConfig,
  onProgress?: (state: WebLLMLoadState) => void
): Promise<{ rawToolCalls: unknown[]; note?: string; rawModelOutput: string; modelUsed: string }> {
  if (!isWebLLMModelLoaded(config.model)) {
    throw new Error(`WebGPU model "${config.model}" is not loaded yet (click "Load Model" first)`);
  }
  const engine = await loadWebLLMEngine(config.model, onProgress);

  const response = await engine.chat.completions.create({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: prompt },
    ],
    response_format: { type: 'json_object' },
    temperature: config.temperature,
    max_tokens: config.maxTokens,
  });

  const content = response.choices[0]?.message?.content ?? '';
  const parsed = parseStructuredLLMResponse(content);

  return {
    rawToolCalls: parsed.rawToolCalls,
    note: parsed.note,
    rawModelOutput: content,
    modelUsed: config.model,
  };
}
