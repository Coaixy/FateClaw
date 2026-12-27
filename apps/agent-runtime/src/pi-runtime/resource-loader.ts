import {
  createExtensionRuntime,
  type ResourceLoader,
} from '@earendil-works/pi-coding-agent';
import {
  compileTurnPrompt,
  type CreatePiResourceLoaderOptions,
} from './compile-prompt.js';
export type { CreatePiResourceLoaderOptions } from './compile-prompt.js';
export function createPiResourceLoader(
  options: CreatePiResourceLoaderOptions,
): ResourceLoader {
  const { systemPrompt, prompts } = compileTurnPrompt(options);
  const extensions = {
    extensions: [],
    errors: [],
    runtime: createExtensionRuntime(),
  };
  return {
    getExtensions: () => extensions,
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPromptSource: () => undefined,
    getAppendSystemPromptSources: () => [],
    getSystemPrompt: () => systemPrompt,
    getAppendSystemPrompt: () => prompts,
    extendResources: () => {},
    reload: async () => {},
  };
}
