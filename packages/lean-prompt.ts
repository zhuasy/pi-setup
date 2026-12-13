import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

// Keep slash commands and project skills. Omit the global catalog from inference.
export default function leanPrompt(pi: ExtensionAPI) {
  pi.on('before_agent_start', ({ systemPromptOptions: options }) => {
    if (!options.customPrompt?.includes('tools.context.stats()')) return;
    options.skills = options.skills.filter(skill => skill.sourceInfo.scope !== 'user');
  });
}
