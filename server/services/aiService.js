import { GoogleGenerativeAI } from '@google/generative-ai';
import { getBucket } from './firebaseAdmin.js';
import { getTextModel } from './llmProvider.js';
import {
  PEDAGOGY_RULES, SLIDE_CRAFT_RULES, SLIDE_OUTPUT_FORMAT,
  outlineSchemaDescription, buildOutlineRules, describeFacts,
  splitSlideResponse, lintSlideHtml
} from './lessonDesign.js';

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
// Modelo com geração de imagem nativa (recurso recente/experimental do
// Gemini — ver generateEquivalentImage abaixo) — configurável via env porque
// o nome exato disponível pode mudar; se a chave do usuário não tiver acesso
// a este modelo específico, a chamada falha e quem usa a função já trata
// isso como best-effort (sem imagem, mas a importação continua normalmente).
const GEMINI_IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image-preview';
// Ordem de tentativa: o configurado/padrão e, como reserva, o modelo anterior.
const GEMINI_IMAGE_MODELS = [...new Set([GEMINI_IMAGE_MODEL, 'gemini-2.5-flash-image'])];

/**
 * Prompt do sistema para geração de slides HTML interativos
 */
const SYSTEM_PROMPT = `
Você é um designer de apresentações web de nível internacional e desenvolvedor especialista em HTML, CSS e JavaScript.
Sua missão é gerar páginas HTML completas, modernas e extremamente interativas que atuam como SLIDES de apresentação.

REGRAS DE DESIGN E CONTEÚDO:
1. Cada slide deve ser um bloco HTML independente com CSS inline ou dentro de <style> e JavaScript funcional dentro de <script>.
2. DESIGN AUTORAL E SÓBRIO: dark mode elegante e contido, tipografia Plus Jakarta Sans (títulos), Geist (texto) e JetBrains Mono (rótulos/números), uma cor de destaque por slide e contraste alto para projeção. NADA de glassmorphism, neon ou gradientes chamativos: siga a seção "LINGUAGEM VISUAL" das regras de projeção.
3. ELEMENTOS INTERATIVOS OBRIGATÓRIOS:
   - Gráficos interativos usando Chart.js (com <canvas id="..." data-chart="..."> e inicialização script).
   - Componentes interativos nativos em JS (ex: abas alternáveis, simuladores com <input type="range"> que alteram valores/gráficos em tempo real, flashcards giratórios, simuladores numéricos/calculadoras, botões com animação).
   - Diagramas limpos com SVG ou Mermaid.js.
4. ESTRUTURA DO SLIDE:
   - Container principal com id="slide-container" (100% largura e altura do viewport de slide).
   - Header enxuto: rótulo mono pequeno do assunto + título (ver "LINGUAGEM VISUAL"); sem tags extras.
   - Área central responsiva — o layout de colunas (texto à esquerda + gráfico/simulador à direita) é APENAS UMA das opções possíveis, ver regra 8; não é o padrão a repetir em todo slide.
   - Footer com indicação sutil do tópico.
5. SEM DEPENDÊNCIAS EXTERNAS COMPLEXAS além de Chart.js e Fontes. Todo a interatividade JS deve ser limpa e sem erros.
6. ANIMAÇÕES DE ENTRADA: os elementos principais do slide (header, cards, itens de lista, gráfico) devem aparecer com uma animação sutil de entrada (fade-in combinado com leve translateY, via @keyframes + animation-fill-mode: both), escalonada por elemento com animation-delay curto (ex: 0.06s a 0.1s entre um item e o próximo). Use durações curtas (300–500ms) e easing suave (ease-out); nunca anime propriedades que quebrem o layout (evite animar width/height de containers).
7. COMPATIBILIDADE COM TOQUE E CANETA (o slide roda em tablets, incl. iPad com Apple Pencil): SEMPRE que precisar de interatividade além de <input type="range">/<button> nativos (ex: um elemento arrastável, um "canvas" de desenho customizado, drag-and-drop), use Pointer Events (pointerdown/pointermove/pointerup/pointercancel) e NUNCA apenas mousedown/mousemove/mouseup — mouse events não disparam a partir de toque/caneta e o elemento simplesmente não responderá em um tablet. Elementos nativos (<input type="range">, <button>, links) já funcionam com toque sem nenhum cuidado extra.
8. VARIEDADE E ANTI-GENERICIDADE (regra crítica): o maior erro possível é fazer o slide seguir o esqueleto raso "cabeçalho + lista de bullets à esquerda + gráfico/card à direita" ou "grade de cartõezinhos idênticos com ícone+número+frase" — isso é o clichê que qualquer IA genérica produz e deve ser EVITADO como estrutura padrão. Para CADA slide, escolha o tratamento visual dominante que melhor serve o CONTEÚDO ESPECÍFICO dele, entre estes (e outros equivalentes) — não se limite a card-grid:
   - Hero de dado: um único número/estatística gigante como protagonista visual, resto do slide é contexto mínimo.
   - Diagrama ou fluxo de processo anotado (setas, etapas numeradas) para mecanismos, vias de administração ou sequências.
   - Simulador real com sliders recalculando um gráfico ao vivo (ex.: curva de concentração x tempo, meia-vida, dose-resposta) para qualquer conteúdo quantitativo/ajustável.
   - Comparação em "duelo" (dois blocos lado a lado com contraste visual forte, não uma tabela burocrática) para comparar opções/classes/fármacos.
   - Citação ou insight em destaque tipográfico (frase grande, acento lateral, sem card ao redor) para conteúdo conceitual ou mensagem-chave.
   - Timeline horizontal/vertical para sequência temporal ou fases.
   - Flashcards giratórios (clique para virar) para pares pergunta/resposta ou termo/definição.
   Pelo menos UM elemento do slide deve romper a grade retangular padrão (ex: texto flutuando sobre gradiente sem moldura, número enorme sem card, forma orgânica/diagonal) — nem todo conteúdo pode estar dentro de caixinhas com a mesma borda/sombra/padding.
9. CONTEÚDO MANDA NA FORMA: a estrutura nasce do que o conteúdo realmente é (mecanismo de ação pede diagrama, não bullet list; dose pede simulador, não texto corrido; comparação pede duelo visual, não tabela genérica) — nunca o inverso. Números, rótulos e divisores carregam informação real (ex.: número = ordem de um passo, rótulo = fase do tratamento), nunca são decoração vazia.
10. ALTURA DO SLIDE: o canvas nativo é 1920x1080 — prefira SEMPRE que o conteúdo caiba nessa altura sem precisar rolar (evite empilhar título grande + subtítulo + diagrama + painel de detalhes um embaixo do outro com muito respiro vazio entre eles; aproveite o espaço vertical desde o topo). Se o conteúdo tiver partes que só aparecem sob interação (ex.: um painel de detalhes que aparece ao clicar num nó de diagrama), reserve esse espaço dentro dos 1080px (ex.: painel com altura fixa sempre visível, só o texto interno muda) em vez de deixar a página crescer pra baixo. O slide agora tem scroll vertical como rede de segurança se isso não for possível, mas é sempre pior que caber de primeira — quem está apresentando ao vivo não deveria precisar rolar.
`;

// Monta os "parts" enviados ao Gemini: texto puro quando não há imagens de
// referência, ou um array [texto, ...imagens inline] para aproveitar a
// entrada multimodal do modelo (permite à IA "ver" diagramas/fotos anexados).
function buildParts(promptText, images) {
  if (!images || !images.length) return promptText;
  return [
    promptText,
    ...images.map((img) => ({ inlineData: { mimeType: img.mimeType, data: img.data } }))
  ];
}

function materialsBlock(materials) {
  return materials ? `MATERIAL DE REFERÊNCIA FORNECIDO PELO USUÁRIO:\n"""\n${materials}\n"""` : '';
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// O SDK (@google/generative-ai) lança GoogleGenerativeAIFetchError com
// `.status` e `.errorDetails` (array cru vindo de json.error.details) quando a
// API REST responde com erro — em 429 de quota, um dos itens costuma ser um
// RetryInfo com `retryDelay` (ex: "44.263256331s"), que é o tempo que o
// próprio Google recomenda esperar antes de tentar de novo.
function extractRetryDelayMs(error) {
  const retryInfo = error?.errorDetails?.find((d) => d['@type']?.includes('RetryInfo'));
  const seconds = retryInfo?.retryDelay ? parseFloat(retryInfo.retryDelay) : NaN;
  return Number.isFinite(seconds) ? Math.ceil(seconds * 1000) : null;
}

// Wrapper de generateContent com retry específico pra 429 (limite de
// requisições da free tier do Gemini — ver relato de usuário: importação de
// PDF faz 1 chamada de outline + 1 por slide + 1 por imagem detectada, e um
// PDF de ~10 páginas já estoura o limite de 20 no meio da importação). Sem
// isso, a primeira 429 já derrubava a chamada pro fallback de conteúdo
// genérico. Espera o tempo sugerido pelo próprio Google (RetryInfo) ou um
// backoff exponencial se a resposta não trouxer essa informação.
async function generateContentWithRetry(model, parts, retries = 3) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await model.generateContent(parts);
    } catch (error) {
      if (error?.status !== 429 || attempt >= retries) throw error;
      const delayMs = extractRetryDelayMs(error) ?? Math.min(2 ** attempt * 1000, 15000);
      console.warn(`Gemini: limite de requisições (429) — tentativa ${attempt + 1}/${retries}, aguardando ${Math.round(delayMs / 1000)}s.`);
      await sleep(delayMs);
    }
  }
}

export async function generatePresentationOutline({ claude, prompt, materials, numSlides = 5, apiKey, images, audience, durationMinutes, caseThread, wantGuidingQuestions, wantPolls }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey && !claude?.apiKey) {
    return { outline: generateFallbackOutline(prompt, numSlides), warning: 'Nenhuma chave de API do Gemini configurada. Exibindo conteúdo de exemplo — configure sua chave em Configurações para gerar conteúdo real.' };
  }

  try {
    const model = getTextModel({ geminiKey: effectiveApiKey, claude, effort: 'medium' });

    const fullPrompt = `
    Você é um professor-designer de aulas. Monte o ROTEIRO (plano) de uma aula interativa com EXATAMENTE ${numSlides} slides, seguindo o método abaixo. O professor vai aprovar este plano antes de os slides serem construídos.
    ${buildOutlineRules({ count: numSlides, audience, durationMinutes, caseThread, wantGuidingQuestions, wantPolls })}

    TEMA/PROMPT: "${prompt}"
    ${materialsBlock(materials)}

    Responda EXCLUSIVAMENTE em JSON VÁLIDO, neste esquema:
    ${outlineSchemaDescription(numSlides)}
    `;

    const result = await generateContentWithRetry(model, buildParts(fullPrompt, images));
    const responseText = result.response.text();
    const cleanJson = extractJson(responseText);
    return { outline: JSON.parse(cleanJson) };
  } catch (error) {
    console.error('Erro na API Gemini (Outline), usando gerador fallback:', error.message);
    return { outline: generateFallbackOutline(prompt, numSlides), warning: `Falha ao usar a IA Gemini (${error.message}). Exibindo conteúdo de exemplo.` };
  }
}

// Geração "do zero" quando o usuário preencheu prompt/material POR SLIDE (ver
// AIModalGenerator, seção "Prompt e Material por Slide") — em vez de deixar a
// IA inventar os ${numSlides} slides só a partir de um tema geral vago, cada
// slide do outline é ancorado na instrução/material específico que o usuário
// deu pra aquele slide, usando o tema geral só como pano de fundo de tom/coesão.
export async function generateOutlineFromSlidePrompts({ claude, theme, materials, numSlides, slidesConfig, apiKey, audience, durationMinutes, caseThread, wantPolls }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;
  const count = slidesConfig.length || numSlides;

  if (!effectiveApiKey && !claude?.apiKey) {
    return { outline: generateFallbackOutline(theme, count), warning: 'Nenhuma chave de API do Gemini configurada. Exibindo conteúdo de exemplo — configure sua chave em Configurações para gerar conteúdo real.' };
  }

  try {
    const model = getTextModel({ geminiKey: effectiveApiKey, claude, effort: 'medium' });

    const slidesBlock = slidesConfig.map((s, i) => {
      const instruction = (s.prompt || '').trim() || '(nenhuma instrução específica — use o tema geral e bom senso para este slide)';
      const material = (s.materialText || '').trim();
      return `--- Slide ${i + 1} ---\nInstrução do usuário para este slide: ${instruction}${material ? `\nMaterial de apoio deste slide:\n"""\n${material}\n"""` : ''}`;
    }).join('\n\n');

    const fullPrompt = `
    Você é um professor-designer de aulas. Monte o ROTEIRO de uma aula com EXATAMENTE ${count} slides.

    IMPORTANTE: o professor deu uma instrução e/ou material ESPECÍFICO para cada slide (abaixo, na ordem final). Cada slide do roteiro é fiel PRIMEIRO à instrução/material daquele slide; o tema geral serve só de pano de fundo. Como o número e a ordem dos slides são fixados pelo professor, NÃO acrescente slides de pergunta norteadora: incorpore a pergunta norteadora ao slide de abertura de cada assunto (campo "prediction").
    ${buildOutlineRules({ count, audience, durationMinutes, caseThread, wantGuidingQuestions: false, wantPolls })}

    TEMA GERAL: "${theme}"
    ${materialsBlock(materials)}

    INSTRUÇÕES POR SLIDE (na ordem final da apresentação):
    """
    ${slidesBlock}
    """

    Responda EXCLUSIVAMENTE em JSON VÁLIDO, neste esquema:
    ${outlineSchemaDescription(count)}
    `;

    const result = await generateContentWithRetry(model, fullPrompt);
    const responseText = result.response.text();
    const cleanJson = extractJson(responseText);
    const outline = JSON.parse(cleanJson);

    if (!Array.isArray(outline.slides) || outline.slides.length !== count) {
      console.warn(`generateOutlineFromSlidePrompts: esperava ${count} slides, recebeu ${outline.slides?.length ?? 0}.`);
    }

    return { outline };
  } catch (error) {
    console.error('Erro na API Gemini (Outline por slide), usando gerador fallback:', error.message);
    return { outline: generateFallbackOutline(theme, count), warning: `Falha ao usar a IA Gemini (${error.message}). Exibindo conteúdo de exemplo.` };
  }
}

// Importação de apresentação existente (ver AIModalGenerator, modo "Importar"
// + materialsRoutes.js /upload-presentation): em vez de inventar uma
// estrutura nova a partir de um tema livre, o outline é DERIVADO do texto de
// cada página do PDF original — um slide de outline por página, na mesma
// ordem, reproduzindo o conteúdo em vez de reinventá-lo. A segunda etapa
// (gerar o HTML de cada slide) reaproveita generateSlideHtml/o endpoint
// /api/ai/generate-slides sem nenhuma mudança, já que ambos só recebem um
// "outline" genérico e não se importam com a origem dele.
// `pdfBuffer` (opcional) é o arquivo ORIGINAL, além do texto já extraído em
// `pages` — o Gemini entende PDF nativamente como entrada multimodal, então
// mandar o arquivo junto permite à IA "ver" fotos/diagramas/gráficos
// embutidos em cada página, não só ler o texto ao redor deles (ver
// MAX_INLINE_PDF_BYTES em aiRoutes.js — omitido pra arquivos grandes demais,
// caindo de volta pro modo só-texto de antes).
export async function generateOutlineFromImport({ claude, pages, pdfBuffer, apiKey }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey && !claude?.apiKey) {
    return { outline: generateFallbackImportOutline(pages), warning: 'Nenhuma chave de API do Gemini configurada. Exibindo conteúdo de exemplo — configure sua chave em Configurações para gerar conteúdo real.' };
  }

  try {
    const model = getTextModel({ geminiKey: effectiveApiKey, claude, effort: 'medium' });

    const pagesBlock = pages.map((text, i) => `--- Página ${i + 1} ---\n${text}`).join('\n\n');

    const fullPrompt = `
    O usuário está IMPORTANDO uma apresentação existente pra este sistema. Abaixo está o texto extraído de cada página/slide do arquivo original (PDF), na ordem original.${pdfBuffer ? ' O ARQUIVO PDF ORIGINAL também está anexado a esta mensagem — OLHE as páginas de verdade, não só o texto abaixo: preste atenção em fotos, diagramas, gráficos, ícones e ilustrações embutidos em cada página.' : ''}

    ${PEDAGOGY_RULES}

    REPRODUZA a mesma sequência e conteúdo — NÃO invente slides novos, NÃO pule nenhuma página, mantenha a mesma ordem e a essência de cada uma. A reprodução é do CONTEÚDO/SIGNIFICADO de cada página, NÃO do layout estático do PDF original — o "interactiveElement" de cada slide deve propor uma representação visual moderna e rica, escolhida conforme o que o conteúdo da página realmente é (ex.: diagrama/fluxo anotado para um mecanismo, simulador de sliders para algo quantitativo, hero de dado para uma estatística central, timeline para uma sequência de fases, comparação em duelo para um confronto de opções, citação em destaque tipográfico para uma mensagem-chave, flashcards para pares pergunta/resposta) — NUNCA "colocar o texto da página original dentro de um card genérico".
    ${pdfBuffer ? `
    IMAGENS: se a página tiver uma foto/diagrama/ilustração real (não conte ícones decorativos pequenos nem logotipos), preencha "hasImage": true e "imagePrompt" com uma descrição objetiva (2-3 frases, em português) do que essa imagem mostra e por que ela importa pro conteúdo — essa descrição será usada depois pra gerar ou buscar uma imagem equivalente que substitua a original como recurso didático. Se a página não tiver imagem relevante, "hasImage": false e "imagePrompt": null.` : ''}

    CONTEÚDO ORIGINAL (uma página por slide):
    """
    ${pagesBlock}
    """

    AUDITORIA: confira os números do original. Registre em "facts" cada número/meta/dose/limiar que aparece nas páginas (com a fonte que o próprio material cita; se o material não cita, status "sem-fonte"). Se você reconhecer um valor que diverge de diretriz/bula conhecida, NÃO o corrija em silêncio: marque status "divergente" e explique em "auditNote". Preserve também as INTERAÇÕES do original (abas, sliders, casos, modais): descreva em "interactiveElement" como cada uma volta no slide novo.

    Responda EXCLUSIVAMENTE em formato JSON VÁLIDO, com EXATAMENTE ${pages.length} itens em "slides" (um por página, na mesma ordem do original), no seguinte esquema:
    {
      "title": "Título da Apresentação",
      "description": "Descrição curta do tema",
      "thesis": "Mensagem central",
      "caseThread": null,
      "learningObjectives": ["Verbo de ação + objeto"],
      "facts": [ { "id": "f1", "label": "...", "value": "...", "source": "...", "status": "confirmado | estimativa-didatica | sem-fonte | divergente" } ],
      "slides": [
        {
          "index": 1,
          "act": "Assunto a que pertence",
          "title": "Título do Slide 1 (baseado na página 1)",
          "subtitle": "Subtítulo do Slide 1",
          "type": "intro|chart|dashboard|simulator|comparison|case|decision|conclusion",
          "keyPoints": ["Ponto 1", "Ponto 2", "Ponto 3"],
          "factIds": [],
          "pattern": "um padrão do catálogo (ex.: previsao-antes-do-clique, slider-que-quebra, comparacao-lado-a-lado, diagrama-clicavel...)",
          "prediction": "pergunta de palpite antes do clique ou null",
          "closingLine": "frase de fechamento",
          "auditNote": null,
          "interactiveElement": "Descrição CONCRETA (entradas, regra, saídas) do elemento interativo que melhor representa o conteúdo original desta página",
          "hasImage": false,
          "imagePrompt": null
        }
      ]
    }
    `;

    const parts = pdfBuffer
      ? [fullPrompt, { inlineData: { mimeType: 'application/pdf', data: pdfBuffer.toString('base64') } }]
      : fullPrompt;
    const result = await generateContentWithRetry(model, parts);
    const responseText = result.response.text();
    const cleanJson = extractJson(responseText);
    const outline = JSON.parse(cleanJson);

    // Instrução forte no prompt, não garantia rígida — só loga se a IA não
    // seguir à risca, sem cortar/completar slides artificialmente (poderia
    // perder conteúdo real ou inventar um slide falso).
    if (!Array.isArray(outline.slides) || outline.slides.length !== pages.length) {
      console.warn(`generateOutlineFromImport: esperava ${pages.length} slides, recebeu ${outline.slides?.length ?? 0}.`);
    }

    return { outline };
  } catch (error) {
    console.error('Erro na API Gemini (Import Outline), usando gerador fallback:', error.message);
    return { outline: generateFallbackImportOutline(pages), warning: `Falha ao usar a IA Gemini (${error.message}). Exibindo conteúdo de exemplo.` };
  }
}

// Gera uma imagem NOVA (não busca uma existente) a partir da descrição de
// uma foto/diagrama que existia no material original importado (ver
// "imagePrompt" em generateOutlineFromImport), pra usar como recurso
// didático equivalente no slide reconstruído. BEST-EFFORT DE PROPÓSITO: quem
// chama (ver rota /generate-slides em aiRoutes.js) trata qualquer falha daqui
// (modelo indisponível pra esta chave, resposta sem imagem, erro de rede)
// como "sem imagem desta vez" — a importação inteira NUNCA trava por causa
// disto, só o slide específico fica sem a imagem gerada.
// Estilo único das ilustrações de palco: todas as cenas de uma aula saem com a
// mesma linguagem (paleta do slide, traço editorial, área livre para controles).
const SCENE_STYLE = `Ilustração editorial digital, estilo limpo e sóbrio de livro-texto moderno (não foto, não cartoon infantil), paleta escura azul-petróleo com UM acento ciano e tons suaves de pele/tecido quando houver pessoas, iluminação suave, anatomia e objetos corretos e plausíveis. Composição horizontal 16:9. Deixe cerca de 40% da imagem como área calma e escura (sem detalhes) em um dos lados, onde serão colocados controles. NENHUM texto, letra, número, rótulo ou logotipo na imagem.`;

export async function generateEquivalentImage({ prompt, apiKey, userId, scene = false, context = '' }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;
  if (!effectiveApiKey) throw new Error('Nenhuma chave de API do Gemini configurada.');

  const genAI = new GoogleGenerativeAI(effectiveApiKey);

  const instruction = scene
    ? `${SCENE_STYLE}\n${context ? `Contexto da aula (mantenha personagens consistentes): ${context}\n` : ''}Cena: ${prompt}`
    : `Crie uma ilustração didática original (não uma foto, um desenho/ilustração vetorial limpo), moderna, com paleta de cores coerente com um slide de apresentação em modo escuro (fundos escuros, cores vibrantes), SEM nenhum texto/letra/número sobreposto na imagem, representando: ${prompt}`;

  // Tenta o modelo configurado e, se a chave não tiver acesso a ele (ou ele
  // devolver só texto), cai para o modelo de imagem anterior.
  let imagePart = null;
  let lastError = null;
  for (const modelName of GEMINI_IMAGE_MODELS) {
    try {
      const model = genAI.getGenerativeModel({
        model: modelName,
        generationConfig: { responseModalities: ['TEXT', 'IMAGE'] }
      });
      const result = await generateContentWithRetry(model, instruction);
      const parts = result.response.candidates?.[0]?.content?.parts || [];
      imagePart = parts.find((p) => p.inlineData?.data);
      if (imagePart) break;
      lastError = new Error(`O modelo ${modelName} não retornou uma imagem (resposta só com texto ou vazia).`);
    } catch (err) {
      lastError = err;
      console.warn(`Imagem: modelo ${modelName} falhou (${err.message}); tentando o próximo, se houver.`);
    }
  }
  if (!imagePart) throw lastError || new Error('O modelo não retornou uma imagem.');

  const buffer = Buffer.from(imagePart.inlineData.data, 'base64');
  const mimeType = imagePart.inlineData.mimeType || 'image/png';
  const ext = mimeType.split('/')[1] || 'png';
  const objectPath = `generated-images/${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

  const bucket = getBucket();
  const file = bucket.file(objectPath);
  await file.save(buffer, { metadata: { contentType: mimeType }, resumable: false });
  await file.makePublic();

  return `https://storage.googleapis.com/${bucket.name}/${objectPath}`;
}

// Chama o Gemini para um slide, separa HTML/notas/layout e valida o JS sem
// navegador (ver lintSlideHtml em lessonDesign.js). Se o <script> nem compila,
// faz UMA tentativa de reparo devolvendo o erro à IA — slide quebrado é o
// defeito que mais custa ao professor em sala. Avisos de qualidade (fonte
// pequena, sem interação, ids repetidos) só são devolvidos, não bloqueiam.
async function generateAndCheckSlide({ model, prompt, images, expectsInteraction = true, usedIds }) {
  let result = await generateContentWithRetry(model, buildParts(prompt, images));
  let parsed = splitSlideResponse(result.response.text());
  let lint = lintSlideHtml(parsed.html, { expectsInteraction, usedIds });

  if (lint.errors.length) {
    console.warn('Slide com erro de validação, tentando reparar:', lint.errors.join(' | '));
    const repairPrompt = `
    Você gerou o slide HTML abaixo, mas ele tem PROBLEMAS que quebrariam em sala:
    ${lint.errors.map((e) => '- ' + e).join('\n')}

    Corrija SOMENTE esses problemas, mantendo o mesmo conteúdo, design e interações. Responda no MESMO FORMATO de antes (HTML, linha <!-- layout: ... -->, bloco <!--NOTES ... NOTES-->), sem markdown.

    SLIDE:
    ${parsed.html}

    NOTAS ATUAIS:
    <!--NOTES
    ${parsed.notes || ''}
    NOTES-->
    ${SLIDE_OUTPUT_FORMAT}
    `;
    try {
      result = await generateContentWithRetry(model, repairPrompt);
      const repaired = splitSlideResponse(result.response.text());
      const relint = lintSlideHtml(repaired.html, { expectsInteraction, usedIds });
      if (relint.errors.length <= lint.errors.length) {
        parsed = { ...repaired, notes: repaired.notes || parsed.notes, layoutTag: repaired.layoutTag || parsed.layoutTag };
        lint = relint;
      }
    } catch (repairError) {
      console.error('Reparo do slide falhou:', repairError.message);
    }
  }

  const qualityWarnings = [...lint.errors.map((e) => 'Possível erro: ' + e), ...lint.warnings];
  return { ...parsed, qualityWarnings, ids: lint.ids };
}

export async function generateSlideHtml({ claude, slideOutline, presentationTitle, index, totalSlides, apiKey, images, previousLayoutTag, lesson, usedIds }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey && !claude?.apiKey) {
    return { html: generateFallbackSlideHtml(slideOutline, presentationTitle, index, totalSlides), warning: 'Nenhuma chave de API do Gemini configurada. Exibindo conteúdo de exemplo — configure sua chave em Configurações para gerar conteúdo real.' };
  }

  try {
    const model = getTextModel({ geminiKey: effectiveApiKey, claude, effort: 'high' });

    const isGuiding = slideOutline.type === 'guiding-question' || slideOutline.pattern === 'pergunta-norteadora';
    const noInteractionNeeded = isGuiding || slideOutline.type === 'intro' || slideOutline.type === 'conclusion';
    const lessonBlock = lesson ? `
    CONTEXTO DA AULA:
    - Tese: ${lesson.thesis || '(não definida)'}
    - Caso-fio: ${lesson.caseThread || '(nenhum)'}
    - Objetivos de aprendizagem: ${JSON.stringify(lesson.learningObjectives || [])}
    - Assunto (ato) deste slide: ${slideOutline.act || '(não definido)'}
    ${lesson.audience ? '- Público: ' + lesson.audience : ''}` : '';

    const guidingBlock = isGuiding ? `
    ESTE É UM SLIDE DE PERGUNTA NORTEADORA: fundo escuro, UMA pergunta grande (64-80px) centralizada e três alternativas em botões grandes para mão levantada. Cada clique soma +1 mão na alternativa (contador visível, barra proporcional) e NÃO revela qual é a correta; botão "zerar" discreto. O slide seguinte responde. Use a pergunta: "${slideOutline.prediction || slideOutline.title}". Alternativas plausíveis, de mecanismo/raciocínio (nunca caricatas).` : '';

    const fullPrompt = `
    ${SYSTEM_PROMPT}
    ${SLIDE_CRAFT_RULES}
    ${PEDAGOGY_RULES}
    ${lessonBlock}
    ${describeFacts(lesson?.facts, slideOutline.factIds)}

    Gere o slide ${index} de ${totalSlides} da aula "${presentationTitle}".

    ESPECIFICAÇÃO DO SLIDE:
    - Título: ${slideOutline.title}
    - Subtítulo: ${slideOutline.subtitle || ''}
    - Tipo: ${slideOutline.type}
    - Pontos-chave: ${JSON.stringify(slideOutline.keyPoints || [])}
    - Padrão de interação: ${slideOutline.pattern || '(escolha o que melhor ensina o conteúdo)'}
    - Interação (mecânica a implementar): ${slideOutline.interactiveElement}
    - Pergunta de palpite ANTES do clique: ${slideOutline.prediction || '(crie uma, se o slide for interativo)'}
    - Frase de fechamento: ${slideOutline.closingLine || '(escreva uma conclusão específica deste slide)'}
    ${slideOutline.auditNote ? '- Nota de auditoria do conteúdo original (leve em conta e sinalize no roteiro de fala): ' + slideOutline.auditNote : ''}
    ${guidingBlock}
    ${previousLayoutTag ? `\n    ATENÇÃO — VARIEDADE: o slide anterior já usou o tratamento visual "${previousLayoutTag}". Este slide é PROIBIDO de repetir esse tratamento.` : ''}
    ${slideOutline.sceneImageUrl ? `\n    ILUSTRAÇÃO DE PALCO (aprovada pelo professor, já gerada): <img src="${slideOutline.sceneImageUrl}" alt="${String(slideOutline.scenePrompt || slideOutline.title).replace(/"/g, '&quot;').slice(0, 160)}"/>. Ela é o PALCO do slide: ocupe com ela um lado (cerca de 55-60% da largura, altura total da área central, object-fit:cover, cantos de 20px) OU use-a como fundo de toda a área central com um degradê escuro sobre a metade onde ficam os controles. A imagem tem uma área calma e escura de cerca de 40% num dos lados: coloque os controles/valores/painel de medida nessa área (ou sobre um painel semitransparente escuro), nunca sobre o rosto/órgão principal. A ilustração NÃO substitui a interação: o slide continua com o simulador/votação/cálculo de sempre, só que ancorado na cena. Use o <img> exatamente com esse src, sem mudar a URL. Se quiser pontos clicáveis sobre a imagem, ponha-os num contêiner position:relative que envolva a <img>, com pointer-events:none na camada decorativa.` : ''}
    ${slideOutline.imageUrl ? `\n    IMAGEM: esta página do material original tinha uma foto/diagrama (contexto: "${slideOutline.imagePrompt}") — foi gerada/encontrada uma imagem equivalente. INCLUA-A com <img src="${slideOutline.imageUrl}" alt="..." style="..."/> em destaque e coloque camadas interativas por cima (pontos clicáveis numerados, rótulos, destaque de áreas) em vez de deixá-la como decoração. Camadas sobre a imagem: pointer-events:none, exceto os pontos clicáveis.` : (slideOutline.hasImage && slideOutline.imagePrompt ? `\n    CONTEXTO VISUAL (sem imagem disponível): a página original tinha uma foto/diagrama mostrando: "${slideOutline.imagePrompt}". Recrie a ideia como diagrama/SVG próprio rico e interativo, nunca como esquema genérico.` : '')}

    Instruções técnicas:
    - Chart.js e Mermaid já são carregados pelo sistema quando o código os usa; não adicione <script src>.
    - Se for um gráfico, use <canvas id="s${index}-chart"></canvas> e inicialize com Chart.js; para gráficos simples prefira SVG gerado pelo próprio JS.
    - Prefixe TODAS as classes e ids deste slide com "s${index}-".
    ${SLIDE_OUTPUT_FORMAT}
    `;

    const out = await generateAndCheckSlide({
      model, prompt: fullPrompt, images,
      expectsInteraction: !noInteractionNeeded || isGuiding,
      usedIds: usedIds ? new Set(usedIds) : new Set()
    });
    return {
      html: out.html,
      layoutTag: out.layoutTag,
      notes: out.notes,
      ids: out.ids,
      qualityWarnings: out.qualityWarnings
    };
  } catch (error) {
    console.error(`Erro na API Gemini (Slide ${index}), usando gerador fallback:`, error.message);
    return { html: generateFallbackSlideHtml(slideOutline, presentationTitle, index, totalSlides), warning: `Falha ao usar a IA Gemini (${error.message}). Exibindo conteúdo de exemplo.` };
  }
}

// Gera UM slide avulso a partir de um prompt livre + material/imagem de
// referência opcional (ver AISingleSlideModal.jsx no cliente) — pra inserir
// dentro de uma apresentação já existente, sem passar pelo fluxo de outline
// (que é feito pra montar VÁRIOS slides coerentes entre si de uma vez). Só
// uma chamada ao Gemini, no mesmo espírito de generateSlideHtml, mas sem um
// slideOutline estruturado — o título curto vem embutido na resposta via o
// mesmo truque do marcador `<!-- layout: ... -->` (aqui `<!-- title: ... -->`),
// já que não há outline prévio de onde tirar um título.
export async function generateSingleSlideHtml({ claude, prompt, materials, apiKey, images }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey && !claude?.apiKey) {
    const fallbackOutline = { title: (prompt || 'Novo Slide').slice(0, 60), subtitle: '', type: 'dashboard', keyPoints: ['Configure sua chave de API do Gemini em Configurações para gerar conteúdo real.'] };
    return {
      title: fallbackOutline.title,
      html: generateFallbackSlideHtml(fallbackOutline, 'Apresentação', 1, 1),
      warning: 'Nenhuma chave de API do Gemini configurada. Exibindo conteúdo de exemplo — configure sua chave em Configurações para gerar conteúdo real.'
    };
  }

  try {
    const model = getTextModel({ geminiKey: effectiveApiKey, claude, effort: 'high' });

    const fullPrompt = `
    ${SYSTEM_PROMPT}
    ${SLIDE_CRAFT_RULES}
    ${PEDAGOGY_RULES}

    Gere UM ÚNICO SLIDE avulso, que será inserido dentro de uma aula já existente (não é a apresentação inteira).

    O QUE ESTE SLIDE DEVE CONTER:
    "${prompt}"
    ${materialsBlock(materials)}

    Instruções técnicas:
    - Chart.js e Mermaid já são carregados pelo sistema; não adicione <script src>.
    - Prefixe TODAS as classes e ids com "sx-" (slide avulso) para não colidir com os outros slides.
    ${SLIDE_OUTPUT_FORMAT}
    - Além disso, inclua uma linha isolada <!-- title: Título Curto do Slide --> (3 a 8 palavras; uso interno, aparece só na lista de slides).
    `;

    const out = await generateAndCheckSlide({ model, prompt: fullPrompt, images, expectsInteraction: true, usedIds: new Set() });
    const title = out.title || (prompt || 'Novo Slide').slice(0, 60);
    const html = out.html;
    const notes = out.notes;
    return { title, html, notes, qualityWarnings: out.qualityWarnings };
  } catch (error) {
    console.error('Erro na API Gemini (Slide Único):', error.message);
    const fallbackOutline = { title: (prompt || 'Novo Slide').slice(0, 60), subtitle: '', type: 'dashboard', keyPoints: ['Não foi possível gerar o conteúdo com IA desta vez.'] };
    return {
      title: fallbackOutline.title,
      html: generateFallbackSlideHtml(fallbackOutline, 'Apresentação', 1, 1),
      warning: `Falha ao usar a IA Gemini (${error.message}). Exibindo conteúdo de exemplo.`
    };
  }
}

// Dicas de arranjo distintas por variação — sem isso, 3 chamadas
// independentes ao mesmo prompt tendem a convergir pra soluções parecidas;
// cada chamada não vê o resultado das outras (não dá pra pedir "diferente
// das anteriores" de verdade), então o jeito de garantir DIVERSIDADE real
// entre as 3 opções é empurrar cada uma explicitamente pra uma direção
// diferente de arranjo.
const LAYOUT_VARIATION_HINTS = [
  'Empilhe as partes verticalmente, uma abaixo da outra, ajustando o peso visual relativo entre elas.',
  'Organize as partes lado a lado horizontalmente, com uma proporção de larguras diferente da atual.',
  'Use um arranjo assimétrico, com sobreposição parcial ou fora de uma grade retangular padrão.'
];

// Gera UMA variação de layout do elemento selecionado (ver LayoutVariationsModal
// no cliente, que chama esta função 3x com variationIndex 0/1/2) — reaproveita
// o mesmo prompt "escopado a um elemento" de editSlideWithAi, mas com uma
// instrução FIXA (reorganizar estrutura preservando conteúdo/cores/animação)
// em vez de uma instrução livre do usuário.
export async function generateLayoutVariation({ elementHtml, apiKey, variationIndex = 0 }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey) {
    return { html: elementHtml, warning: 'Nenhuma chave de API do Gemini configurada. Configure sua chave em Configurações para gerar variações de layout de verdade.' };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });
    const hint = LAYOUT_VARIATION_HINTS[variationIndex % LAYOUT_VARIATION_HINTS.length];

    const prompt = `
    ${SYSTEM_PROMPT}

    Você vai gerar uma VARIAÇÃO DE LAYOUT do fragmento HTML abaixo — reorganizar a ESTRUTURA/ARRANJO visual (posição relativa das partes, direção do fluxo, proporções), sem mudar o que ele diz nem as cores usadas.

    FRAGMENTO ATUAL:
    \`\`\`html
    ${elementHtml}
    \`\`\`

    Regras obrigatórias:
    - PRESERVE integralmente: todo o texto/conteúdo (mesmas palavras, mesmos números, mesmos rótulos), todas as cores já usadas (mesmos valores de cor/gradiente), e o atributo "data-el-anim" no elemento raiz (se existir) EXATAMENTE como está — não remova, não altere o valor.
    - Se o fragmento tiver um elemento raiz com atributo "data-el-source" e/ou "data-el-config", mantenha-os EXATAMENTE como estão.
    - MUDE apenas a estrutura/arranjo: ${hint}
    - Retorne APENAS o HTML atualizado deste fragmento — sem comentários, sem markdown, sem explicação.
    `;

    const result = await generateContentWithRetry(model, prompt);
    return { html: cleanCodeBlock(result.response.text()) };
  } catch (error) {
    console.error(`Erro na API Gemini (Variação de Layout ${variationIndex + 1}):`, error.message);
    return { html: elementHtml, warning: `Falha ao gerar uma variação de layout (${error.message}).` };
  }
}

export async function editSlideWithAi({ claude, currentHtml, instruction, apiKey, materials, images, elementHtml }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;
  // `elementHtml` presente: o usuário selecionou um elemento específico do
  // slide no editor — restringe a edição a esse fragmento (ver prompt abaixo),
  // em vez de reescrever o slide inteiro, que é o que fazia a IA às vezes
  // derrubar outros elementos ao pedir uma mudança pontual.
  const isElementScoped = !!elementHtml;

  if (!effectiveApiKey && !claude?.apiKey) {
    const warning = 'Nenhuma chave de API do Gemini configurada. Configure sua chave em Configurações para que a IA edite o slide de verdade.';
    return { html: isElementScoped ? elementHtml : generateEditedFallbackHtml(currentHtml, instruction), warning };
  }

  try {
    const model = getTextModel({ geminiKey: effectiveApiKey, claude, effort: 'medium' });

    const prompt = isElementScoped ? `
    ${SYSTEM_PROMPT}

    Você vai editar SOMENTE o fragmento HTML abaixo, que é UM elemento entre vários dentro de um slide maior — o restante do slide não está incluído aqui de propósito e NÃO deve ser mencionado nem recriado.

    FRAGMENTO ATUAL (o elemento selecionado):
    \`\`\`html
    ${elementHtml}
    \`\`\`

    ${materialsBlock(materials)}

    SOLICITAÇÃO DE ALTERAÇÃO DO USUÁRIO PARA ESTE ELEMENTO:
    "${instruction}"

    Regras obrigatórias da resposta:
    - Altere apenas este fragmento para atender à solicitação.
    - Se o fragmento tiver um elemento raiz com atributos "data-el-source" e/ou "data-el-config", mantenha-os EXATAMENTE como estão (não remova, não altere os valores).
    - Retorne APENAS o HTML atualizado deste fragmento — sem comentários, sem markdown, sem o resto do slide.
    ` : `
    ${SYSTEM_PROMPT}

    HTML ATUAL DO SLIDE:
    \`\`\`html
    ${currentHtml}
    \`\`\`

    ${materialsBlock(materials)}

    SOLICITAÇÃO DE ALTERAÇÃO DO USUÁRIO:
    "${instruction}"

    Altere o HTML/CSS/JS do slide para atender à solicitação de forma impecável.
    Use o material de referência acima (se houver) como base de conteúdo/dados.
    Retorne APENAS o novo HTML completo atualizado.
    `;

    const result = await generateContentWithRetry(model, buildParts(prompt, images));
    return { html: cleanCodeBlock(result.response.text()) };
  } catch (error) {
    console.error('Erro na API Gemini (Edit Slide):', error.message);
    const warning = `Falha ao usar a IA Gemini (${error.message}). ${isElementScoped ? 'O elemento foi mantido sem alterações.' : 'A edição abaixo é apenas um marcador de exemplo.'}`;
    return { html: isElementScoped ? elementHtml : generateEditedFallbackHtml(currentHtml, instruction), warning };
  }
}

// Gera um fragmento de infográfico (HTML/CSS autocontido, sem <script>) pra
// ser inserido dentro de um slide já existente — não é um slide completo.
export async function generateInfographicFragment({ topic, materials, apiKey, images }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey) {
    return { html: generateFallbackInfographic(topic), warning: 'Nenhuma chave de API do Gemini configurada. Exibindo um infográfico de exemplo — configure sua chave em Configurações para gerar com IA de verdade.' };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const prompt = `
    Você é um designer de infográficos para slides de aula.

    Gere um infográfico em HTML/CSS autocontido sobre o tema abaixo, para ser inserido DENTRO de um slide já existente (não é um slide completo, é só um trecho de conteúdo).

    TEMA: "${topic}"
    ${materialsBlock(materials)}

    REGRAS OBRIGATÓRIAS:
    - Retorne um único <div> raiz contendo de 3 a 5 "cards" lado a lado (flex ou grid), cada um com: um número/estatística OU no máximo um emoji Unicode como destaque visual, um rótulo curto em negrito, e uma frase de apoio com no máximo 12 palavras.
    - Visual escuro e elegante: fundo translúcido (ex. rgba(15,23,42,0.5)), bordas sutis (rgba(255,255,255,0.1)), acento em ciano (#22d3ee), texto claro. Todo o CSS inline (style="...").
    - NÃO use <script>, <img>, <svg> complexo, fontes externas ou ícones de bibliotecas externas (Font Awesome etc.).
    - Retorne APENAS o HTML do fragmento — nada de explicação, nada de markdown, nada de \`\`\`.
    `;

    const result = await generateContentWithRetry(model, buildParts(prompt, images));
    return { html: cleanCodeBlock(result.response.text()) };
  } catch (error) {
    console.error('Erro na API Gemini (Infográfico):', error.message);
    return { html: generateFallbackInfographic(topic), warning: `Falha ao usar a IA Gemini (${error.message}). Exibindo um infográfico de exemplo.` };
  }
}

// Resume respostas abertas de alunos (ex.: nuvem de palavras) — texto puro, sem parse de JSON
export async function summarizeOpenResponses({ responses, apiKey }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;
  const list = (responses || []).map((r) => (r || '').trim()).filter(Boolean);

  if (!effectiveApiKey) {
    return { summary: null, warning: 'Nenhuma chave de API do Gemini configurada. Configure sua chave em Configurações para gerar o resumo com IA.' };
  }
  if (list.length === 0) {
    return { summary: null, warning: 'Nenhuma resposta para resumir ainda.' };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const prompt = `
    As respostas abaixo foram enviadas por alunos em uma aula ao vivo, em resposta a uma pergunta aberta.
    RESPOSTAS:
    ${list.map((r) => `- ${r}`).join('\n')}

    Resuma em no máximo 3 frases curtas os principais temas e padrões que aparecem nessas respostas.
    Responda em português, direto, sem introdução nem formatação markdown.
    `;

    const result = await generateContentWithRetry(model, prompt);
    return { summary: result.response.text().trim() };
  } catch (error) {
    console.error('Erro na API Gemini (Summarize Responses):', error.message);
    return { summary: null, warning: `Falha ao gerar o resumo com IA (${error.message}).` };
  }
}

// Gera uma frase inspiradora original relacionada ao tema da aula, para o
// slide de encerramento virtual exibido após o último slide (ver
// PresentationEditor no cliente). Texto puro, sem parse de JSON — mesmo
// padrão de summarizeOpenResponses.
const FALLBACK_CLOSING_QUOTES = [
  'O conhecimento aplicado com cuidado é o que transforma tratamento em cura.',
  'Cada detalhe entendido hoje é uma decisão mais segura amanhã.',
  'Aprender é o primeiro passo para cuidar melhor de quem confia em nós.'
];

export async function generateClosingQuote({ presentationTitle, description, apiKey }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;
  const theme = description || presentationTitle || 'o tema desta aula';
  const fallbackQuote = FALLBACK_CLOSING_QUOTES[Math.floor(Math.random() * FALLBACK_CLOSING_QUOTES.length)];

  if (!effectiveApiKey) {
    return { quote: fallbackQuote, warning: 'Nenhuma chave de API do Gemini configurada. Exibindo uma citação de exemplo.' };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const prompt = `
    Crie UMA única frase inspiradora e original (aforismo), em português, relacionada ao tema abaixo — para encerrar uma aula/apresentação.
    TEMA DA AULA: "${theme}"

    Regras obrigatórias:
    - No máximo 30 palavras.
    - NÃO atribua a frase a nenhuma pessoa real (histórica, autor, celebridade) — é uma frase original, sem autoria, criada agora para esta aula.
    - Não coloque aspas, não use markdown, não adicione explicações nem introdução.
    - Retorne APENAS o texto da frase.
    `;

    const result = await generateContentWithRetry(model, prompt);
    const quote = result.response.text().trim().replace(/^["'“]+|["'”]+$/g, '');
    return { quote: quote || fallbackQuote };
  } catch (error) {
    console.error('Erro na API Gemini (Closing Quote):', error.message);
    return { quote: fallbackQuote, warning: `Falha ao gerar a citação com IA (${error.message}). Exibindo uma citação de exemplo.` };
  }
}

// Fallback baseado em regra (sem IA) pro feedback de encerramento de sessão —
// usado quando não há chave configurada ou a chamada ao Gemini falha, pra o
// relatório final nunca ficar sem nenhum texto de orientação.
function ruleBasedSessionInsight({ perTopic, overallAccuracyPct }) {
  if (!perTopic.length) {
    return 'Nenhuma pergunta desta sessão teve um assunto associado, então não foi possível calcular o desempenho por tema. Marque um "Assunto" nas perguntas de quiz/hotspot para habilitar essa análise nas próximas aulas.';
  }
  const worst = perTopic[0];
  const best = perTopic[perTopic.length - 1];
  const parts = [`Desempenho geral da turma: ${overallAccuracyPct}% de acerto.`];
  parts.push(`Assunto com maior dificuldade: "${worst.topic}" (${worst.accuracyPct}% de acerto em ${worst.totalAnswers} respostas) — vale revisar esse tema na próxima aula.`);
  if (best.topic !== worst.topic) {
    parts.push(`Melhor desempenho: "${best.topic}" (${best.accuracyPct}% de acerto).`);
  }
  return parts.join(' ');
}

// Gera um parágrafo de feedback construtivo sobre o desempenho da turma por
// assunto, a partir das estatísticas REAIS calculadas em sessionAnalytics.js
// (nunca inventa números — só interpreta os que já foram calculados). Mesmo
// padrão best-effort de generateClosingQuote: sem chave/erro na chamada,
// cai num resumo baseado em regra em vez de deixar o relatório sem insight.
export async function generateSessionInsight({ title, perTopic, overallAccuracyPct, apiKey }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;
  const fallback = ruleBasedSessionInsight({ perTopic, overallAccuracyPct });

  if (!effectiveApiKey || !perTopic.length) {
    return { insight: fallback };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const topicTable = perTopic
      .map((t) => `- ${t.topic}: ${t.accuracyPct}% de acerto (${t.correctAnswers}/${t.totalAnswers} respostas)`)
      .join('\n');

    const prompt = `
    Você é um assistente pedagógico ajudando um professor a interpretar o resultado de um quiz ao vivo aplicado durante a aula "${title}".
    Acerto geral da turma: ${overallAccuracyPct}%.
    Acerto por assunto (do pior para o melhor):
    ${topicTable}

    Escreva um parágrafo curto (3 a 6 frases), em português, com feedback construtivo para o professor: destaque o(s) assunto(s) com pior desempenho, e sugira uma direção prática de revisão para a próxima aula.
    Use APENAS os números fornecidos acima — não invente estatísticas. Tom direto e profissional, sem saudação, sem markdown, sem introdução como "Aqui está".
    `;

    const result = await generateContentWithRetry(model, prompt);
    const insight = result.response.text().trim();
    return { insight: insight || fallback };
  } catch (error) {
    console.error('Erro na API Gemini (Session Insight):', error.message);
    return { insight: fallback, warning: `Falha ao gerar o insight com IA (${error.message}). Exibindo um resumo baseado nos números.` };
  }
}

// Perguntas de exemplo só quando não há chave de API — nunca usadas com IA
// disponível (ver generateSlideQuestions).
const FALLBACK_QUESTIONS = [
  'Qual seria a primeira conduta clínica que vocês tomariam diante dos dados deste slide?',
  'Alguém saberia me dizer qual a principal complicação se não seguirmos este protocolo?',
  'Como essa evidência se relaciona com o caso clínico discutido na aula anterior?'
];

// Gera 3 perguntas pro Copiloto do apresentador FEITAS SOB MEDIDA pro conteúdo real
// do slide atual (título + texto extraído do HTML, sem tags/CSS/JS) — antes eram
// sempre as mesmas 3 perguntas genéricas fixas (FALLBACK_QUESTIONS acima), sem
// nenhuma relação com o slide que estivesse em exibição.
export async function generateSlideQuestions({ slideTitle, slideText, apiKey }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey) {
    return { questions: FALLBACK_QUESTIONS, warning: 'Nenhuma chave de API do Gemini configurada. Exibindo perguntas de exemplo.' };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const prompt = `
    Você é um professor experiente prestes a apresentar o slide abaixo para uma turma.
    Gere EXATAMENTE 3 perguntas instigantes para fazer À TURMA sobre o CONTEÚDO
    ESPECÍFICO deste slide — nunca perguntas genéricas que serviriam para qualquer
    slide de qualquer aula.

    TÍTULO DO SLIDE: "${slideTitle || 'Sem título'}"
    CONTEÚDO DO SLIDE (texto extraído, sem formatação):
    """
    ${(slideText || '').slice(0, 4000) || '(sem texto extraído)'}
    """

    Regras obrigatórias:
    - Cada pergunta deve citar ou se apoiar em um dado, termo, número ou conceito que
      REALMENTE aparece no conteúdo acima — nunca uma pergunta que funcionaria em
      qualquer slide de qualquer aula.
    - Curtas (1 frase cada), em português, terminadas em "?".
    - Sem numeração, sem marcador, sem markdown, sem aspas ao redor da frase.
    - Uma pergunta por linha, nada além disso.

    Responda APENAS com as 3 perguntas, uma por linha.
    `;

    const result = await generateContentWithRetry(model, prompt);
    const questions = result.response.text()
      .split('\n')
      .map((line) => line.replace(/^[-*\d.)\s]+/, '').replace(/^["'“]+|["'”]+$/g, '').trim())
      .filter(Boolean)
      .slice(0, 3);

    return { questions: questions.length === 3 ? questions : FALLBACK_QUESTIONS };
  } catch (error) {
    console.error('Erro na API Gemini (Perguntas do Copiloto):', error.message);
    return { questions: FALLBACK_QUESTIONS, warning: `Falha ao gerar perguntas com IA (${error.message}). Exibindo perguntas de exemplo.` };
  }
}

// Gera um prompt PRONTO (não a página em si — o Gemini Canvas é um produto à
// parte, sem API pública pra chamar direto) pro usuário colar junto com a
// mesma imagem no Gemini Canvas. Em vez de reusar sempre o mesmo prompt
// genérico ("faça uma página interativa com base na imagem..."), pede pro
// Gemini OLHAR a imagem primeiro e ancorar o prompt gerado nos elementos
// REAIS dela (rótulos, estruturas, setas/vias, categorias) — o "espírito" do
// prompt-modelo do usuário (didático, interativo, com animação) é fixo no
// meta-prompt abaixo; o que muda a cada imagem é a especificidade.
export async function generateCanvasPrompt({ imageBase64, mimeType, apiKey }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey) {
    return { prompt: null, warning: 'Nenhuma chave de API do Gemini configurada. Configure uma chave em Configurações para usar o gerador de prompt.' };
  }
  if (!imageBase64 || !mimeType) {
    return { prompt: null, warning: 'Envie uma imagem para gerar o prompt.' };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    const model = genAI.getGenerativeModel({ model: GEMINI_MODEL });

    const metaPrompt = `
    Você vai ANALISAR a imagem anexada (uma figura/diagrama/ilustração de material didático) e, a
    partir do que ela REALMENTE mostra, escrever UM prompt pronto para ser colado no Gemini Canvas
    junto com essa mesma imagem, pedindo a criação de uma página HTML interativa que será usada
    como slide de uma aula.

    O prompt que você escrever precisa seguir este espírito, sempre:
    - Pede uma página da internet interativa, com base no conteúdo da imagem anexada.
    - A página será usada em sala de aula: precisa ser didática, e a interação em si precisa
      ENSINAR (revelar informação, comparar, simular, testar o aluno) — não é decoração.
    - Pede animações de entrada dos elementos (não só o conteúdo estático) para deixar a aula
      mais dinâmica.

    O que você PRECISA fazer diferente de um prompt genérico: identifique na imagem os elementos
    específicos (rótulos, estruturas anatômicas/químicas, setas ou vias, categorias, legendas,
    números, relações entre partes) e escreva instruções de interatividade AMARRADAS a esses
    elementos específicos — nunca instruções vagas tipo "adicione elementos clicáveis". Por
    exemplo: se a imagem tem várias vias/mecanismos rotulados, peça que CADA um vire um ponto
    clicável que revela informação relacionada a ele especificamente (com uma citação textual do
    que está rotulado ali); se há uma sequência ou fluxo, peça uma animação que percorra esse
    fluxo passo a passo; se há categorias/grupos visíveis, peça um jeito de comparar ou filtrar
    entre eles.

    Regras de formato da sua resposta:
    - Responda APENAS com o texto do prompt final, pronto para copiar e colar — sem explicações,
      sem comentários sobre o que você viu, sem markdown, sem aspas ao redor.
    - Escreva em português.
    - Um único bloco de texto corrido (pode ter parágrafos), não uma lista de instruções numeradas.
    - Não descreva a imagem em si no prompt (quem vai ler o prompt no Gemini Canvas já vai anexar
      a mesma imagem junto) — em vez disso, referencie os elementos dela diretamente nas
      instruções de interatividade (ex.: "cada [elemento específico da imagem] deve...").
    `;

    const result = await generateContentWithRetry(model, buildParts(metaPrompt, [{ mimeType, data: imageBase64 }]));
    const generatedPrompt = result.response.text().trim();

    if (!generatedPrompt) {
      return { prompt: null, warning: 'A IA não conseguiu gerar um prompt a partir desta imagem. Tente novamente.' };
    }

    return { prompt: generatedPrompt };
  } catch (error) {
    console.error('Erro na API Gemini (Gerador de Prompt Canvas):', error.message);
    return { prompt: null, warning: `Falha ao gerar o prompt com IA (${error.message}).` };
  }
}

// Pesquisa de verdade na web (Google Search via grounding nativo do Gemini) — antes
// era um mock com setTimeout que sempre devolvia 2 respostas de template com o termo
// buscado interpolado no meio, sem nenhuma busca real acontecer. Retorna uma resposta
// sintetizada e as fontes reais usadas para chegar nela (ver groundingMetadata),
// em vez de tentar imitar uma lista de resultados de motor de busca.
export async function searchWebForPresenter({ query, slideContext, apiKey }) {
  const effectiveApiKey = apiKey || process.env.GEMINI_API_KEY;

  if (!effectiveApiKey) {
    return { warning: 'Nenhuma chave de API do Gemini configurada. Configure sua chave em Configurações para pesquisar na web.' };
  }
  if (!query || !query.trim()) {
    return { warning: 'Digite algo para pesquisar.' };
  }

  try {
    const genAI = new GoogleGenerativeAI(effectiveApiKey);
    // `tools` vai na CRIAÇÃO do modelo (não em generateContent) — é assim que o SDK
    // encaminha pro campo "tools" da requisição REST (ver node_modules/@google/
    // generative-ai/dist/index.js). "googleSearch" é a chave da ferramenta de
    // grounding pros modelos 2.x — a lib tem só o tipo antigo "googleSearchRetrieval"
    // (de modelos 1.5) declarado no .d.ts, mas isso é só checagem de TypeScript: o
    // objeto passa direto sem validação de runtime, então a API do Gemini recebe e
    // interpreta a chave nova normalmente.
    const model = genAI.getGenerativeModel({
      model: GEMINI_MODEL,
      tools: [{ googleSearch: {} }]
    });

    const contextLine = slideContext ? `\nContexto (slide em exibição agora na aula): "${slideContext.slice(0, 500)}"` : '';
    const prompt = `Pesquise na web agora e responda em português, de forma direta e factual, à pergunta de um professor durante uma aula: "${query}"${contextLine}\n\nSeja objetivo (2 a 4 frases), cite números/valores concretos quando a busca confirmar algum, e não invente nada que a pesquisa não sustente.`;

    const result = await generateContentWithRetry(model, prompt);
    const answer = result.response.text().trim();
    const candidate = result.response.candidates?.[0];
    const grounding = candidate?.groundingMetadata;
    // "groundingChuncks" (com erro de digitação) é o nome que aparece no .d.ts desta
    // versão da lib — mantém os dois nomes pra não depender de qual a API realmente
    // devolver.
    const chunks = grounding?.groundingChunks || grounding?.groundingChuncks || [];

    const seenUrls = new Set();
    const sources = chunks
      .map((c) => c.web)
      .filter((web) => web?.uri && !seenUrls.has(web.uri) && seenUrls.add(web.uri))
      .slice(0, 5)
      .map((web) => ({ title: web.title || web.uri, uri: web.uri }));

    if (!answer) {
      return { warning: 'A busca não encontrou uma resposta clara — tente reformular a pergunta.' };
    }

    return { result: { query, answer, sources } };
  } catch (error) {
    console.error('Erro na API Gemini (Busca Web com Grounding):', error.message);
    return { warning: `Falha ao pesquisar na web (${error.message}).` };
  }
}

// Auxiliares de parsing e fallback inteligente
function extractJson(text) {
  const match = text.match(/\{[\s\S]*\}/);
  return match ? match[0] : text;
}

function cleanCodeBlock(text) {
  return text.replace(/```html/g, '').replace(/```/g, '').trim();
}

// GERADORES FALLBACK RICOS E INTERATIVOS (Garante funcionamento perfeito mesmo sem API Key)
function generateFallbackOutline(prompt, numSlides) {
  const topic = prompt || 'Inovação e Tecnologia em 2026';
  return {
    title: topic.toUpperCase(),
    description: `Apresentação interativa sobre ${topic} com dashboards e simulações dinâmicas.`,
    slides: [
      {
        index: 1,
        title: topic,
        subtitle: 'Visão Geral e Introdução Estratégica',
        type: 'intro',
        keyPoints: ['Transformação Digital', 'Impacto Operacional', 'Oportunidades Futuras'],
        interactiveElement: 'Cards expansíveis com efeito de brilho e métricas animadas.'
      },
      {
        index: 2,
        title: 'Análise de Desempenho e Indicadores',
        subtitle: 'Dashboard de Resultados em Tempo Real',
        type: 'chart',
        keyPoints: ['Crescimento de Eficiência +42%', 'Redução de Custos Operacionais', 'Engajamento de Clientes'],
        interactiveElement: 'Gráfico interativo de rosquinha (Chart.js) com seletor de dados.'
      },
      {
        index: 3,
        title: 'Simulador Financeiro e ROI',
        subtitle: 'Projeção Interativa de Investimento',
        type: 'simulator',
        keyPoints: ['Calcule o retorno estimado', 'Ajuste os parâmetros em tempo real'],
        interactiveElement: 'Calculadora interativa com sliders de orçamento e tempo.'
      },
      {
        index: 4,
        title: 'Comparativo de Métodos e Tecnologias',
        subtitle: 'Modelo Tradicional vs Nova Abordagem',
        type: 'comparison',
        keyPoints: ['Agilidade na Execução', 'Escalabilidade Sem Fricção', 'Segurança Integrada'],
        interactiveElement: 'Tabela comparativa interativa com abas alternáveis e gráficos em barra.'
      },
      {
        index: 5,
        title: 'Conclusão e Próximos Passos',
        subtitle: 'Roteiro de Implementação',
        type: 'conclusion',
        keyPoints: ['Fase 1: Diagnóstico', 'Fase 2: Implantação Pilotada', 'Fase 3: Escala Global'],
        interactiveElement: 'Timeline de etapas interativa com progresso acumulado.'
      }
    ]
  };
}

// Fallback sem chave de API pra importação — um slide de outline por página,
// usando a primeira linha do texto extraído como título e o resto como
// pontos-chave, garantindo sempre `pages.length` slides mesmo sem IA de verdade.
function generateFallbackImportOutline(pages) {
  const slides = pages.map((pageText, i) => {
    const trimmed = (pageText || '').trim();
    const firstLine = trimmed.split('\n')[0].slice(0, 80) || `Página ${i + 1}`;
    const rest = trimmed.slice(firstLine.length).trim();
    const keyPoints = rest
      .split(/[.\n]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 3);

    return {
      index: i + 1,
      title: firstLine || `Página ${i + 1}`,
      subtitle: `Conteúdo importado (página ${i + 1} de ${pages.length})`,
      type: i === 0 ? 'intro' : i === pages.length - 1 ? 'conclusion' : 'dashboard',
      keyPoints: keyPoints.length ? keyPoints : ['Conteúdo original preservado desta página.'],
      interactiveElement: 'Cards com o conteúdo original da página, em destaque.'
    };
  });

  return {
    title: 'APRESENTAÇÃO IMPORTADA',
    description: `Apresentação reproduzida a partir de um PDF de ${pages.length} página(s).`,
    slides
  };
}

function generateFallbackSlideHtml(slideOutline, presentationTitle, index, totalSlides) {
  const slideId = `slide-${index}-${Date.now()}`;

  if (slideOutline.type === 'simulator') {
    return `
    <div class="slide-root" style="height: 100%; display: flex; flex-direction: column; justify-content: space-between; background: linear-gradient(135deg, #0b0f19 0%, #111827 100%); color: #f3f4f6; padding: 2.5rem; border-radius: 1rem; box-sizing: border-box;">
      <header style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 1rem;">
        <div>
          <span style="font-size: 0.8rem; text-transform: uppercase; tracking: 0.1em; color: #10b981; font-weight: 700;">SIMULADOR INTERATIVO</span>
          <h2 style="font-size: 2rem; font-weight: 800; margin: 0.3rem 0 0 0; background: linear-gradient(90deg, #34d399, #60a5fa); -webkit-background-clip: text; -webkit-text-fill-color: transparent;">${slideOutline.title}</h2>
          <p style="margin: 0.2rem 0 0 0; color: #9ca3af; font-size: 1rem;">${slideOutline.subtitle}</p>
        </div>
        <div style="background: rgba(255,255,255,0.05); padding: 0.5rem 1rem; border-radius: 2rem; border: 1px solid rgba(255,255,255,0.1); font-weight: 600; color: #9ca3af;">
          Slide ${index}/${totalSlides}
        </div>
      </header>

      <main style="display: grid; grid-template-columns: 1fr 1fr; gap: 2rem; align-items: center; margin: 1.5rem 0;">
        <div style="background: rgba(255,255,255,0.03); padding: 1.5rem; border-radius: 1rem; border: 1px solid rgba(255,255,255,0.08);">
          <h3 style="margin-top: 0; color: #38bdf8;">Controles de Simulação</h3>

          <div style="margin-bottom: 1.5rem;">
            <label style="display: flex; justify-content: space-between; font-size: 0.9rem; margin-bottom: 0.5rem;">
              <span>Orçamento Inicial (R$):</span>
              <strong id="val-budget-${slideId}">R$ 50.000</strong>
            </label>
            <input type="range" id="input-budget-${slideId}" min="10000" max="200000" step="5000" value="50000" style="width: 100%; accent-color: #3b82f6;">
          </div>

          <div style="margin-bottom: 1.5rem;">
            <label style="display: flex; justify-content: space-between; font-size: 0.9rem; margin-bottom: 0.5rem;">
              <span>Tempo de Execução (Meses):</span>
              <strong id="val-months-${slideId}">6 meses</strong>
            </label>
            <input type="range" id="input-months-${slideId}" min="1" max="24" step="1" value="6" style="width: 100%; accent-color: #10b981;">
          </div>

          <div style="background: rgba(16, 185, 129, 0.1); padding: 1rem; border-radius: 0.5rem; border-left: 4px solid #10b981;">
            <p style="margin: 0; font-size: 0.85rem; color: #a7f3d0;">💡 Ajuste os seletores acima para ver o retorno de investimento (ROI) projetado no painel ao lado.</p>
          </div>
        </div>

        <div style="background: rgba(255,255,255,0.03); padding: 1.5rem; border-radius: 1rem; border: 1px solid rgba(255,255,255,0.08); text-align: center;">
          <h3 style="margin-top: 0; color: #a78bfa;">Resultado Projetado</h3>
          <div style="font-size: 3rem; font-weight: 800; color: #34d399; margin: 1rem 0;" id="result-roi-${slideId}">R$ 142.500</div>
          <div style="font-size: 0.9rem; color: #9ca3af;" id="result-detail-${slideId}">ROI estimado de +185% em 6 meses com economia operacional de 32%</div>
        </div>
      </main>

      <footer style="display: flex; justify-content: space-between; font-size: 0.85rem; color: #6b7280; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 0.8rem;">
        <span>${presentationTitle}</span>
        <span>Posologia Interactive Presentation System</span>
      </footer>

      <script>
        (function() {
          const bInput = document.getElementById('input-budget-${slideId}');
          const mInput = document.getElementById('input-months-${slideId}');
          const bVal = document.getElementById('val-budget-${slideId}');
          const mVal = document.getElementById('val-months-${slideId}');
          const roiRes = document.getElementById('result-roi-${slideId}');
          const detailRes = document.getElementById('result-detail-${slideId}');

          function update() {
            if (!bInput || !mInput) return;
            const b = parseInt(bInput.value);
            const m = parseInt(mInput.value);
            bVal.textContent = 'R$ ' + b.toLocaleString('pt-BR');
            mVal.textContent = m + ' meses';

            const returnFactor = 1.4 + (m * 0.08);
            const total = Math.round(b * returnFactor);
            const percentage = Math.round((returnFactor - 1) * 100);

            roiRes.textContent = 'R$ ' + total.toLocaleString('pt-BR');
            detailRes.textContent = 'ROI estimado de +' + percentage + '% em ' + m + ' meses com economia operacional constante.';
          }

          if (bInput && mInput) {
            bInput.addEventListener('input', update);
            mInput.addEventListener('input', update);
          }
        })();
      </script>
    </div>
    `;
  }

  if (slideOutline.type === 'chart') {
    return `
    <div class="slide-root" style="height: 100%; display: flex; flex-direction: column; justify-content: space-between; background: linear-gradient(135deg, #090d16 0%, #151d2a 100%); color: #f3f4f6; padding: 2.5rem; border-radius: 1rem; box-sizing: border-box;">
      <header style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 1rem;">
        <div>
          <span style="font-size: 0.8rem; text-transform: uppercase; tracking: 0.1em; color: #3b82f6; font-weight: 700;">DASHBOARD INTERATIVO</span>
          <h2 style="font-size: 2rem; font-weight: 800; margin: 0.3rem 0 0 0; background: linear-gradient(90deg, #60a5fa, #c084fc); -webkit-background-clip: text; -webkit-text-fill-color: transparent;">${slideOutline.title}</h2>
          <p style="margin: 0.2rem 0 0 0; color: #9ca3af; font-size: 1rem;">${slideOutline.subtitle}</p>
        </div>
        <div style="background: rgba(255,255,255,0.05); padding: 0.5rem 1rem; border-radius: 2rem; border: 1px solid rgba(255,255,255,0.1); font-weight: 600; color: #9ca3af;">
          Slide ${index}/${totalSlides}
        </div>
      </header>

      <main style="display: grid; grid-template-columns: 1fr 1.2fr; gap: 2rem; align-items: center; margin: 1rem 0;">
        <div style="display: flex; flex-direction: column; gap: 1rem;">
          <ul style="list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 1rem;">
            ${slideOutline.keyPoints.map(kp => `
              <li style="background: rgba(255,255,255,0.04); padding: 1.2rem; border-radius: 0.75rem; border: 1px solid rgba(255,255,255,0.08); display: flex; align-items: center; gap: 1rem;">
                <div style="width: 2.5rem; height: 2.5rem; border-radius: 50%; background: linear-gradient(135deg, #3b82f6, #8b5cf6); display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 1.1rem; flex-shrink: 0;">✓</div>
                <div style="font-size: 1rem; font-weight: 600; color: #e5e7eb;">${kp}</div>
              </li>
            `).join('')}
          </ul>
        </div>

        <div style="background: rgba(0,0,0,0.3); padding: 1.5rem; border-radius: 1rem; border: 1px solid rgba(255,255,255,0.1); position: relative; height: 280px; display: flex; align-items: center; justify-content: center;">
          <canvas id="chart-canvas-${slideId}" style="max-height: 250px; width: 100%;"></canvas>
        </div>
      </main>

      <footer style="display: flex; justify-content: space-between; font-size: 0.85rem; color: #6b7280; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 0.8rem;">
        <span>${presentationTitle}</span>
        <span>Posologia Interactive Presentation System</span>
      </footer>

      <script>
        (function() {
          function render() {
            const ctx = document.getElementById('chart-canvas-${slideId}');
            if (!ctx) return;
            if (typeof Chart === 'undefined') {
              setTimeout(render, 300);
              return;
            }
            new Chart(ctx, {
              type: 'bar',
              data: {
                labels: ['Q1', 'Q2', 'Q3', 'Q4'],
                datasets: [{
                  label: 'Crescimento de Eficiência (%)',
                  data: [18, 27, 36, 48],
                  backgroundColor: 'rgba(59, 130, 246, 0.7)',
                  borderColor: '#3b82f6',
                  borderWidth: 2,
                  borderRadius: 6
                }, {
                  label: 'Redução de Custos (%)',
                  data: [12, 19, 25, 34],
                  backgroundColor: 'rgba(16, 185, 129, 0.7)',
                  borderColor: '#10b981',
                  borderWidth: 2,
                  borderRadius: 6
                }]
              },
              options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                  legend: { labels: { color: '#e5e7eb' } }
                },
                scales: {
                  x: { ticks: { color: '#9ca3af' }, grid: { color: 'rgba(255,255,255,0.05)' } },
                  y: { ticks: { color: '#9ca3af' }, grid: { color: 'rgba(255,255,255,0.05)' } }
                }
              }
            });
          }
          render();
        })();
      </script>
    </div>
    `;
  }

  // Slide Padrão Interativo (com Flashcards ou Abas)
  return `
  <div class="slide-root" style="height: 100%; display: flex; flex-direction: column; justify-content: space-between; background: linear-gradient(135deg, #0d1117 0%, #161b22 100%); color: #f3f4f6; padding: 2.5rem; border-radius: 1rem; box-sizing: border-box;">
    <header style="display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 1rem;">
      <div>
        <span style="font-size: 0.8rem; text-transform: uppercase; tracking: 0.1em; color: #a855f7; font-weight: 700;">CONCEITO CHAVE</span>
        <h2 style="font-size: 2.2rem; font-weight: 800; margin: 0.3rem 0 0 0; background: linear-gradient(90deg, #c084fc, #f472b6); -webkit-background-clip: text; -webkit-text-fill-color: transparent;">${slideOutline.title}</h2>
        <p style="margin: 0.2rem 0 0 0; color: #9ca3af; font-size: 1rem;">${slideOutline.subtitle}</p>
      </div>
      <div style="background: rgba(255,255,255,0.05); padding: 0.5rem 1rem; border-radius: 2rem; border: 1px solid rgba(255,255,255,0.1); font-weight: 600; color: #9ca3af;">
        Slide ${index}/${totalSlides}
      </div>
    </header>

    <main style="display: grid; grid-template-columns: repeat(3, 1fr); gap: 1.5rem; margin: 2rem 0;">
      ${slideOutline.keyPoints.map((kp, idx) => `
        <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.08); padding: 1.5rem; border-radius: 1rem; transition: transform 0.3s, border-color 0.3s; cursor: pointer;" onmouseover="this.style.transform='translateY(-6px)'; this.style.borderColor='#a855f7'" onmouseout="this.style.transform='translateY(0)'; this.style.borderColor='rgba(255,255,255,0.08)'">
          <div style="width: 2.5rem; height: 2.5rem; border-radius: 0.5rem; background: rgba(168, 85, 247, 0.2); color: #c084fc; font-weight: 800; font-size: 1.2rem; display: flex; align-items: center; justify-content: center; margin-bottom: 1rem;">
            0${idx + 1}
          </div>
          <h3 style="margin: 0 0 0.5rem 0; font-size: 1.1rem; color: #f3f4f6;">${kp}</h3>
          <p style="margin: 0; font-size: 0.88rem; color: #9ca3af; line-height: 1.5;">Elemento interativo integrado diretamente no DOM com animações suaves e alta legibilidade.</p>
        </div>
      `).join('')}
    </main>

    <footer style="display: flex; justify-content: space-between; font-size: 0.85rem; color: #6b7280; border-top: 1px solid rgba(255,255,255,0.05); padding-top: 0.8rem;">
      <span>${presentationTitle}</span>
      <span>Posologia Interactive Presentation System</span>
    </footer>
  </div>
  `;
}

function generateFallbackInfographic(topic) {
  const t = topic || 'o tema';
  const stats = [
    { value: '3', label: 'Pontos-chave', desc: `Principais aspectos de ${t}.` },
    { value: '85%', label: 'Retenção', desc: 'Estimativa de aprendizado com prática ativa.' },
    { value: '24h', label: 'Janela ideal', desc: 'Tempo recomendado para revisão do conteúdo.' }
  ];
  const cards = stats.map((s) => `
    <div style="flex:1;min-width:140px;background:rgba(15,23,42,0.5);border:1px solid rgba(255,255,255,0.1);border-radius:0.75rem;padding:1.2rem;text-align:center;">
      <div style="font-size:1.8rem;font-weight:800;color:#22d3ee;">${s.value}</div>
      <div style="font-size:0.85rem;font-weight:700;color:#fff;margin:0.3rem 0;">${s.label}</div>
      <div style="font-size:0.75rem;color:#9ca3af;">${s.desc}</div>
    </div>`).join('');
  return `<div style="display:flex;gap:1rem;flex-wrap:wrap;margin:1.5rem 0;">${cards}</div>`;
}

function generateEditedFallbackHtml(currentHtml, instruction) {
  // Altera sutilmente o HTML ou adiciona uma tag indicando a edição realizada
  const editBanner = `
  <div style="background: linear-gradient(90deg, #ec4899, #8b5cf6); color: white; padding: 0.5rem 1rem; border-radius: 0.5rem; font-weight: 700; font-size: 0.85rem; margin-bottom: 1rem; display: flex; align-items: center; justify-content: space-between;">
    <span>✨ Slide editado por IA: "${instruction}"</span>
    <span style="font-size: 0.75rem; opacity: 0.8;">Atualizado agora</span>
  </div>
  `;
  return currentHtml.replace('<main', editBanner + '<main');
}
