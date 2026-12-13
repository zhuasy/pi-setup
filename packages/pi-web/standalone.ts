import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { registerWeb } from './index.ts';

// On a fresh machine no provider is assumed. Page reads are still available.
export default function standalone(pi: ExtensionAPI) {
  registerWeb(pi, undefined);
}
