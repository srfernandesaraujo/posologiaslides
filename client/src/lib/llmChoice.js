// Motor de IA usado para gerar/editar slides. 'auto' = Claude se a chave
// Anthropic estiver salva em Configurações, senão Gemini (o servidor decide,
// ver resolveClaude em server/routes/aiRoutes.js). A escolha fica neste
// navegador (localStorage) e vale para o modal de nova apresentação, o slide
// avulso e a edição de slide.
export const LLM_OPTIONS = [
  { value: 'auto', label: 'Automático (Claude se houver chave Anthropic)' },
  { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (rápido, mais barato)' },
  { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 (mais caro, melhor nas interações complexas)' },
  { value: 'gemini', label: 'Gemini' }
];

const KEY = 'posologia.llm';

export function getLlmChoice() {
  try {
    const v = localStorage.getItem(KEY);
    return LLM_OPTIONS.some((o) => o.value === v) ? v : 'auto';
  } catch {
    return 'auto';
  }
}

export function setLlmChoice(value) {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // localStorage indisponível (modo privado): a escolha só vale nesta sessão.
  }
}
