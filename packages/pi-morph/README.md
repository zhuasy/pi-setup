# pi-morph

[Morph](https://www.morphllm.com) provider extension for [Pi](https://pi.dev).

Enables `/login morph` in Pi. During online model refresh, Pi discovers tool-capable chat models from Morph's public catalog. No credentials are sent to the catalog. Listing a model does not grant access: some models, including Ergo Abliterated, require approval from Morph.

Pi merges discovered models with the bundled list by ID and caches successful refreshes. Offline or on failure, the bundled models and any cached models remain available. Bundled models:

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

Included in [pi-unopinionated](../../README.md). Bundled from [abhi-reducto/pi-morph](https://github.com/abhi-reducto/pi-morph) (MIT).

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

Prices are pulled from Morph's live API at `https://www.morphllm.com/api/models/json?prices=list`.
