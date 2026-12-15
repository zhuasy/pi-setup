import { registerWeb } from '../internal/index.ts';
import { WebError } from '../internal/types.ts';
export default function fixture(pi: Parameters<typeof registerWeb>[0]) {
  registerWeb(
    pi,
    async ({ query }) => {
      if (query==='blocked') throw new Error('HTTP 429 private diagnostic');
      return {results:[{url:'https://example.org/', title:'Docs',snippet:query}]};
    },
    undefined,
    async () => {
      throw new WebError('Render the page.', 'javascript_required');
    },
  );
}
