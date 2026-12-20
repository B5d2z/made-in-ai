import { ServerCog } from 'lucide-react';
import { cx } from '../shared/utils';

const RAW_LOGOS = import.meta.glob('../assets/providers/*.svg', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const SLUG: Record<string, string> = {
  OpenAI: 'openai',
  Anthropic: 'anthropic',
  'Google Gemini': 'gemini',
  xAI: 'xai',
  'Mistral AI': 'mistral',
  DeepSeek: 'deepseek',
  Groq: 'groq',
  'Together AI': 'together',
  'Fireworks AI': 'fireworks',
  OpenRouter: 'openrouter',
  'Hugging Face': 'huggingface',
  Ollama: 'ollama',
  'LM Studio': 'lmstudio',
  vLLM: 'vllm',
};

const MONO_COLOR: Record<string, string> = {
  OpenAI: '#f2f4fa',
  xAI: '#f2f4fa',
  Groq: '#f55036',
  Ollama: '#eef1f6',
  'LM Studio': '#c7d2fe',
};

export function ProviderLogo({ id, size = 20, className }: { id: string; size?: number; className?: string }) {
  const slug = SLUG[id];
  const raw = slug ? RAW_LOGOS[`../assets/providers/${slug}.svg`] : undefined;
  if (!raw) {
    return (
      <span className={cx('provider-logo provider-logo-fallback', className)} style={{ width: size, height: size }} aria-hidden="true">
        <ServerCog size={Math.round(size * 0.82)} />
      </span>
    );
  }
  return (
    <span
      className={cx('provider-logo', `provider-logo-${slug}`, className)}
      style={{ width: size, height: size, color: MONO_COLOR[id] }}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: raw }}
    />
  );
}

export default ProviderLogo;
