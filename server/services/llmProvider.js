import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';

// Camada fina que deixa o gerador de slides usar Claude (API da Anthropic) ou
// Gemini com a MESMA interface que o código já usava com o Gemini:
// `model.generateContent(parts)` -> `{ response: { text() } }`, onde `parts`
// é uma string ou [texto, { inlineData: { mimeType, data } }, ...].
// Assim aiService.js não precisa saber qual provedor está respondendo.

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

// Modelos que o professor pode escolher no modal (lista fechada: o ID vem do
// cliente e não deve ir direto para a API).
export const CLAUDE_MODELS = {
  'claude-sonnet-5-5': 'Claude Sonnet 5.5',
  'claude-opus-5-5': 'Claude Opus 5.5'
};
export const DEFAULT_CLAUDE_MODEL = 'claude-sonnet-5-5';

// Resposta longa (slide interativo + notas), em streaming para não esbarrar
// em timeout de HTTP. O limite inclui o raciocínio do modelo.
const CLAUDE_MAX_TOKENS = 48000;

function toClaudeContent(parts) {
  if (typeof parts === 'string') return parts;
  const blocks = [];
  let text = '';
  for (const part of parts) {
    if (typeof part === 'string') {
      text += (text ? '\n\n' : '') + part;
    } else if (part?.inlineData) {
      const { mimeType, data } = part.inlineData;
      if (mimeType === 'application/pdf') {
        blocks.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } });
      } else if (/^image\/(png|jpe?g|gif|webp)$/.test(mimeType)) {
        blocks.push({ type: 'image', source: { type: 'base64', media_type: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType, data } });
      }
    }
  }
  // Mídia primeiro, instrução por último (ordem recomendada para visão).
  blocks.push({ type: 'text', text });
  return blocks;
}

// Erros em que vale tentar o Gemini (se houver chave) em vez de falhar:
// recusa do classificador de segurança, sobrecarga, limite e falha do servidor.
// Erro de autenticação/cobrança NÃO cai para o Gemini: o professor precisa ver
// que a chave Anthropic está inválida ou sem saldo.
function shouldFallBack(error) {
  if (error?.code === 'CLAUDE_REFUSAL' || error?.code === 'CLAUDE_TRUNCATED') return true;
  const s = error?.status;
  return s === 429 || s === 529 || (typeof s === 'number' && s >= 500);
}

function createClaudeModel({ apiKey, model, effort }) {
  const client = new Anthropic({ apiKey });
  return {
    async generateContent(parts) {
      const stream = client.messages.stream({
        model,
        max_tokens: CLAUDE_MAX_TOKENS,
        output_config: { effort },
        messages: [{ role: 'user', content: toClaudeContent(parts) }]
      });
      const message = await stream.finalMessage();

      if (message.stop_reason === 'refusal') {
        const e = new Error('O Claude recusou esta solicitação (filtro de segurança).');
        e.code = 'CLAUDE_REFUSAL';
        throw e;
      }
      if (message.stop_reason === 'max_tokens') {
        const e = new Error('A resposta do Claude foi cortada por tamanho.');
        e.code = 'CLAUDE_TRUNCATED';
        throw e;
      }
      const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
      return { response: { text: () => text } };
    }
  };
}

/**
 * Devolve um objeto com `generateContent(parts)`.
 *  - `claude` ({ apiKey, model }) presente: usa Claude, e se ele recusar,
 *    estourar limite ou o servidor falhar e houver `geminiKey`, refaz a mesma
 *    chamada no Gemini (avisando no log).
 *  - sem `claude`: Gemini, como antes.
 * `effort` controla a profundidade de raciocínio do Claude (low a max).
 */
export function getTextModel({ geminiKey, claude, effort = 'medium' }) {
  const gemini = geminiKey
    ? new GoogleGenerativeAI(geminiKey).getGenerativeModel({ model: GEMINI_MODEL })
    : null;

  if (!claude?.apiKey) return gemini;

  const primary = createClaudeModel({ apiKey: claude.apiKey, model: claude.model || DEFAULT_CLAUDE_MODEL, effort });
  return {
    async generateContent(parts) {
      try {
        return await primary.generateContent(parts);
      } catch (error) {
        if (gemini && shouldFallBack(error)) {
          console.warn(`Claude indisponível (${error.code || error.status || error.message}); usando Gemini nesta chamada.`);
          return gemini.generateContent(parts);
        }
        throw error;
      }
    }
  };
}
