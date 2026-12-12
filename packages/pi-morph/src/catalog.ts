const catalogUrl = "https://www.morphllm.com/api/models/json?prices=list";

interface Price {
  type: string;
  unit: string;
  cost_usd: string;
}

function price(prices: Price[] | undefined, type: string) {
  if (!Array.isArray(prices)) return undefined;
  const raw = prices.find(p => p?.type === type && p.unit === "token")?.cost_usd;
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  const perMillion = Number(raw) * 1_000_000;
  return Number.isFinite(perMillion) && perMillion >= 0 ? perMillion : undefined;
}

interface Modality {
  type: string;
  supported_inputs?: { max_context_length?: { value?: number } };
  max_length?: { value?: number };
  supported_parameters?: { tools?: object; reasoning?: object };
  pricing?: Price[];
}

interface Entry {
  id?: string;
  name?: string;
  is_ready?: boolean;
  input_modalities?: Modality[];
  output_modalities?: Modality[];
}

function parseModel(entry: Entry) {
  const { id, name, input_modalities: inputs, output_modalities: outputs } = entry;
  if (typeof id !== "string" || !/^morph-[a-z0-9._-]+$/i.test(id) || entry.is_ready === false) return;
  if (!Array.isArray(inputs) || !Array.isArray(outputs)) return;
  const text = inputs.find(m => m?.type === "text");
  const output = outputs.find(m => m?.type === "text");
  // Exclude apply, transcription and other non-agent endpoints.
  if (!output?.supported_parameters?.tools) return;
  const contextWindow = text?.supported_inputs?.max_context_length?.value;
  const maxTokens = output.max_length?.value;
  if (!contextWindow || !Number.isSafeInteger(contextWindow) || contextWindow <= 0) return;
  if (!maxTokens || !Number.isSafeInteger(maxTokens) || maxTokens <= 0 || maxTokens > contextWindow) return;
  const prompt = price(text?.pricing, "prompt");
  const completion = price(output.pricing, "completion");
  if (prompt === undefined || completion === undefined) return;
  const input: ("text" | "image")[] = ["text"];
  if (inputs.some(m => m?.type === "image")) input.push("image");
  return {
    id,
    name: typeof name === "string" && name.trim() && !/[\x00-\x1f\x7f]/.test(name) ? name.replace(/^Morph: /, "Morph ") : id,
    input, contextWindow, maxTokens,
    reasoning: Boolean(output.supported_parameters.reasoning),
    cost: {
      input: prompt,
      output: completion,
      cacheRead: price(text?.pricing, "cached_prompt") ?? prompt,
      cacheWrite: price(text?.pricing, "cache_write") ?? 0,
    },
  };
}

export async function fetchCatalog(signal: AbortSignal, request: typeof fetch = fetch) {
  const response = await request(catalogUrl, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
  });
  if (!response.ok) throw new Error("Morph catalog HTTP " + response.status);
  const body = await response.json() as { data?: Entry[] };
  const models = Array.isArray(body?.data) ? body.data.filter(Boolean).map(parseModel).filter(m => m !== undefined) : [];
  // Reject rather than publish an empty snapshot over Pi's last good cache.
  if (!models.length) throw new Error("Morph catalog contained no compatible models");
  return models;
}
