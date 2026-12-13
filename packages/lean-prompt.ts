import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

// Only shorten known Pi built-ins. Leave everything else, including web_search, intact.
const signatures: Record<string, string> = {
  read: 'read({path, offset?, limit?}) → text or image; offset is a 1-based line number',
  bash: 'bash({command, timeout?}) → {output, exit_code, truncated, full_output_path?}; timeout in seconds',
  edit: 'edit({path, edits:[{oldText,newText}]}) → text; exact unique non-overlapping matches',
  write: 'write({path,content}) → text; creates or overwrites',
};
export function conciseTools(section: string) {
  return section.replace(
    /^### `(read|bash|edit|write)`\n(?:(?!^### )[\s\S])*?^codemode tool declaration:\n```ts\n[\s\S]*?^```$/gm,
    (_, name: string) => 'tools.' + signatures[name],
  );
}

export default function leanPrompt(pi: ExtensionAPI) {
  let lean = false;
  pi.on('before_agent_start', ({ systemPromptOptions: options }) => {
    lean = !!options.customPrompt?.includes('tools.context.stats()');
    if (lean) options.skills = options.skills.filter((skill) => skill.sourceInfo.scope !== 'user');
  });
  pi.on('context_with_system', ({ messages }) => {
    if (!lean) return;
    return {
      messages: messages.map((m) => {
        if (m.role !== 'system' || !m.sections?.codemode) return m;
        const codemode = conciseTools(m.sections.codemode);
        return codemode === m.sections.codemode ? m : { ...m, sections: { ...m.sections, codemode } };
      }),
    };
  });
}
