/**
 * Morph provider extension — enables `/login morph`, registers Morph's
 * OpenAI-compatible chat models, and installs a colored single-line footer
 * when a Morph model is active.
 */

import { createProvider, envApiKeyAuth, openAICompletionsApi } from "@earendil-works/pi-ai/compat";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { fetchCatalog } from "../src/catalog.js";
import { installMorphFooter } from "../src/footer.js";

const PROVIDER_ID = "morph";

// Expose only Morph's distinct effort levels; Pi clamps hidden levels to the
// nearest supported one (minimal → low, medium → high).
const THINKING_LEVEL_MAP = {
  off: "none",
  minimal: null,
  low: "low",
  medium: null,
  high: "high",
  xhigh: "xhigh",
  max: "max",
} as const;

function chat(model: {
  id: string;
  name: string;
  input: ("text" | "image")[];
  contextWindow: number;
  maxTokens: number;
  cost: { input: number; output: number; cacheRead: number; cacheWrite?: number };
  reasoning?: boolean;
}) {
  return {
    id: model.id,
    name: model.name,
    provider: PROVIDER_ID,
    api: "openai-completions" as const,
    baseUrl: "https://api.morphllm.com/v1",
    reasoning: model.reasoning ?? true,
    input: model.input,
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    cost: {
      input: model.cost.input,
      output: model.cost.output,
      cacheRead: model.cost.cacheRead,
      cacheWrite: model.cost.cacheWrite ?? 0,
    },
    thinkingLevelMap: THINKING_LEVEL_MAP,
    compat: {
      supportsStore: false,
      supportsReasoningEffort: true,
      maxTokensField: "max_tokens" as const,
    },
  };
}

export default function (pi: ExtensionAPI) {
  let footerHandle: { requestRender: () => void } | undefined;

  const syncFooter = (ctx: ExtensionContext): void => {
    if (!ctx.hasUI) return;
    if (ctx.model?.provider === PROVIDER_ID) {
      if (!footerHandle) {
        footerHandle = installMorphFooter(pi, ctx);
      } else {
        footerHandle.requestRender();
      }
    } else if (footerHandle) {
      ctx.ui.setFooter(undefined);
      footerHandle = undefined;
    }
  };

  pi.registerProvider(
    createProvider({
      id: PROVIDER_ID,
      name: "Morph",
      baseUrl: "https://api.morphllm.com/v1",
      auth: {
        apiKey: envApiKeyAuth("Morph API key", ["MORPH_API_KEY"]),
      },
      fetchModels: async ({ signal }) => (await fetchCatalog(signal)).map(chat),
      models: [
        chat({
          id: "morph-ergo",
          name: "Morph Amazon Ergo",
          input: ["text"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 1, output: 3, cacheRead: 0.03 },
        }),
        chat({
          id: "morph-ergo-abliterated",
          name: "Morph Amazon Ergo Abliterated",
          input: ["text"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 2, output: 6, cacheRead: 0.06 },
        }),
        chat({
          id: "morph-qwen4-35b-a3b",
          name: "Morph Qwen4 35B A3B",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 0.06, output: 0.36, cacheRead: 0.003 },
        }),
        chat({
          id: "morph-kimik3-abliterated",
          name: "Morph Kimi K3.1 Pro Abliterated",
          input: ["text"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 5, output: 28, cacheRead: 0.58 },
        }),
        chat({
          id: "morph-dsv41flash-abliterated",
          name: "Morph DeepSeek V4.1 Flash Abliterated",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 0.3, output: 1.2, cacheRead: 0.03 },
        }),
        chat({
          id: "morph-kimik31",
          name: "Morph Kimi K3.1 Pro",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 2.5, output: 14, cacheRead: 0.29 },
        }),
        chat({
          id: "morph-kimik3",
          name: "Morph Kimi K3",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 2.5, output: 14, cacheRead: 0.29 },
        }),
        chat({
          id: "morph-glm53-744b",
          name: "Morph GLM-5.3 744B",
          input: ["text"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 1.68, output: 5.28, cacheRead: 0.312 },
        }),
        chat({
          id: "morph-glm52-744b",
          name: "Morph GLM-5.2 744B",
          input: ["text"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 1.68, output: 5.28, cacheRead: 0.312 },
        }),
        chat({
          id: "morph-glm53flash",
          name: "Morph GLM-5.3-Flash",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 0.18, output: 0.6, cacheRead: 0.036 },
        }),
        chat({
          id: "morph-dsv41flash",
          name: "Morph DeepSeek V4.1 Flash",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 0.12, output: 0.8, cacheRead: 0.008 },
        }),
        chat({
          id: "morph-dsv41flash-1017",
          name: "Morph DeepSeek V4.1 Flash 1017",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 0.12, output: 0.8, cacheRead: 0.008 },
        }),
        chat({
          id: "morph-dsv4flash",
          name: "Morph DeepSeek V4 Flash",
          input: ["text"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 0.141953125, output: 0.399625, cacheRead: 0.0359375 },
        }),
        chat({
          id: "morph-kimik3-fast",
          name: "Morph Kimi K3 Fast",
          input: ["text", "image"],
          contextWindow: 1048576,
          maxTokens: 131072,
          cost: { input: 6, output: 22.5, cacheRead: 0.6 },
        }),
      ],
      api: openAICompletionsApi(),
    }),
  );

  pi.on("session_start", (_event, ctx) => {
    footerHandle = undefined;
    syncFooter(ctx);
  });

  pi.on("model_select", (_event, ctx) => {
    syncFooter(ctx);
  });

  pi.on("agent_end", (_event, ctx) => {
    footerHandle?.requestRender();
  });
}
