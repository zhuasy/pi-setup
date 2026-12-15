# pi-morph

[Morph](https://www.morphllm.com) provider extension for [Pi](https://pi.dev).

Included in [pi-unopinionated](../../README.md). Use `/login morph` to connect an account. During an online refresh Pi discovers tool-capable chat models from [Morph's public catalog](src/catalog.ts). The catalog request sends no API key. Some models, including Ergo Abliterated, require approval; seeing one in the list does not grant access.

Pi merges discovered models with the bundled list by ID and caches successful refreshes. Offline or on failure, the bundled models and any cached models remain available. The [extension](extensions/morph.ts) bundles these model IDs:

- `morph-ergo`
- `morph-ergo-abliterated`
- `morph-qwen4-35b-a3b`
- `morph-kimik3-abliterated`
- `morph-dsv41flash-abliterated`
- `morph-kimik31`
- `morph-kimik3`
- `morph-glm53-744b`
- `morph-glm52-744b`
- `morph-glm53flash`
- `morph-dsv41flash`
- `morph-dsv41flash-1017`
- `morph-dsv4flash`
- `morph-kimik3-fast`

Based on [abhi-reducto/pi-morph](https://github.com/abhi-reducto/pi-morph) (MIT). [Local source and updates](../../docs/setup.md#local-source).

## Auth

Get an API key from [morphllm.com/dashboard/api-keys](https://www.morphllm.com/dashboard/api-keys), then run in the Pi TUI:

```
/login morph
```

You can also set the `MORPH_API_KEY` environment variable instead of logging in.

## Use

```bash
pi --provider morph --model morph-kimik3-abliterated
```

## Pricing

Live refresh reads per-token prices from [Morph's listing](https://www.morphllm.com/api/models/json?prices=list). The adapter converts those to per-million-token estimates. Offline estimates may use older prices.

## Development

From the [repository root](../../ARCHITECTURE.md#verification), run `npm ci` and `npm run check -- packages/pi-morph/tests/*.test.ts`. The tests do not require a Morph key.
