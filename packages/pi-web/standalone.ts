import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { devinSearch } from './devin.ts';
import { registerWeb } from './index.ts';

// Page reads are local; search uses the credential from /login devin.
export default function standalone(pi: ExtensionAPI) {
  registerWeb(pi, devinSearch);
}
