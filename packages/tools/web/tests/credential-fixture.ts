import { registerWeb } from '../internal/index.ts';

export default function fixture(pi: Parameters<typeof registerWeb>[0]) {
  registerWeb(pi, async (_request, _signal, context) => {
    const key = await context.getApiKey?.('devin');
    return {
      results: [{ url: 'https://example.org/', title: 'Credential', snippet: key ?? 'missing' }],
    };
  });
}
