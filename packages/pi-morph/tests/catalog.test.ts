import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchCatalog } from "../src/catalog.ts";

const model = {
  id: "morph-example",
  name: "Morph: Example",
  input_modalities: [
    {
      type: "text",
      supported_inputs: { max_context_length: { value: 1048576 } },
      pricing: [
        { type: "prompt", unit: "token", cost_usd: "0.000002" },
        { type: "cached_prompt", unit: "token", cost_usd: "0.00000006" },
      ],
    },
    { type: "image" },
  ],
  output_modalities: [{
    type: "text",
    max_length: { value: 131072 },
    supported_parameters: { tools: {}, reasoning: {} },
    pricing: [{ type: "completion", unit: "token", cost_usd: "0.000006" }],
  }],
};

const signal = new AbortController().signal;

test("maps chat capabilities and per-million prices, skipping incompatible entries", async () => {
  const data = [null, {}, model, { ...model, is_ready: false },
    { ...model, output_modalities: [{ ...model.output_modalities[0], supported_parameters: {} }] }];
  const models = await fetchCatalog(signal, async () => Response.json({ data }));
  assert.deepEqual(models, [{
    id: model.id, name: "Morph Example", input: ["text", "image"], reasoning: true,
    contextWindow: 1048576, maxTokens: 131072,
    cost: { input: 2, output: 6, cacheRead: 0.06, cacheWrite: 0 },
  }]);
});

test("rejects failed or empty refreshes to preserve the last good snapshot", async () => {
  await assert.rejects(fetchCatalog(signal, async () => new Response(null, { status: 503 })), /503/);
  await assert.rejects(fetchCatalog(signal, async () => Response.json({ data: [] })), /no compatible/);
});
