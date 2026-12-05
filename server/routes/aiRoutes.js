import express from 'express';
import multer from 'multer';
import { generatePresentationOutline, generateOutlineFromSlidePrompts, generateOutlineFromImport, generateEquivalentImage, generateSlideHtml, generateSingleSlideHtml, editSlideWithAi, generateLayoutVariation, generateInfographicFragment, generateClosingQuote, generateSlideQuestions, searchWebForPresenter, generateCanvasPrompt } from '../services/aiService.js';
import { getUserSettings } from '../services/store.js';
import { CLAUDE_MODELS, DEFAULT_CLAUDE_MODEL } from '../services/llmProvider.js';

const router = express.Router();
// PDF original reenviado pra /import-outline (ver rota 1b abaixo) — o Gemini
// entende PDF nativamente como entrada multimodal (enxerga imagens/diagramas
// embutidos, não só o texto já extraído por materialsRoutes.js), mas só até
// ~15MB inline; arquivo maior que isso cai de volta pro modo só-texto.
const uploadImportPdf = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const MAX_INLINE_PDF_BYTES = 15 * 1024 * 1024;

// Resolve a chave efetiva: prioriza um valor enviado explicitamente na
// requisição (uso avançado/pontual) e cai para a chave salva na nuvem
// (Firestore, por usuário) — assim funciona em qualquer dispositivo, sem
// depender de localStorage do navegador.
export async function resolveApiKey(userId, requestApiKey) {
  if (requestApiKey) return requestApiKey;
  const { geminiApiKey } = await getUserSettings(userId);
  return geminiApiKey || undefined;
}

// Escolhe o motor de IA para geração/edição de slides. `llm` vem do cliente:
//  - 'auto' (ou ausente): Claude se o usuário salvou a chave Anthropic, senão Gemini;
//  - 'gemini': força Gemini;
//  - ID de modelo Claude da lista fechada (CLAUDE_MODELS): força esse modelo.
// Sem chave Anthropic salva, qualquer escolha de Claude cai para o Gemini.
export async function resolveClaude(userId, llm) {
  if (llm === 'gemini') return undefined;
  const { anthropicApiKey } = await getUserSettings(userId);
  if (!anthropicApiKey) return undefined;
  const model = CLAUDE_MODELS[llm] ? llm : DEFAULT_CLAUDE_MODEL;
  return { apiKey: anthropicApiKey, model };
}

// Contexto da aula (tese, caso-fio, objetivos, fatos numéricos) que acompanha
// cada slide gerado — vem do outline aprovado pelo professor. Os fatos são a
// "fonte única de números" do método de revisão de aulas.
function lessonFromOutline(outline, audience, style) {
  return {
    style: style || null,
    thesis: outline.thesis || null,
    caseThread: outline.caseThread || null,
    learningObjectives: Array.isArray(outline.learningObjectives) ? outline.learningObjectives : [],
    facts: Array.isArray(outline.facts) ? outline.facts : [],
    audience: audience || null
  };
}

// Rota 1: Gerar Outline da Apresentação
router.post('/generate-outline', async (req, res) => {
  try {
    const { prompt, materials, numSlides, apiKey, images, slidesConfig, audience, durationMinutes, caseThread, wantGuidingQuestions, wantPolls, style } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: 'O prompt principal é obrigatório.' });
    }

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const claude = await resolveClaude(req.user.id, req.body.llm);
    // Se o usuário preencheu instrução/material pra pelo menos um slide
    // individual, ancora o outline nessas instruções em vez do tema genérico.
    const hasPerSlideConfig = Array.isArray(slidesConfig) && slidesConfig.some((s) => (s?.prompt || '').trim() || (s?.materialText || '').trim());
    const { outline, warning } = hasPerSlideConfig
      ? await generateOutlineFromSlidePrompts({ theme: prompt, materials, numSlides, slidesConfig, apiKey: effectiveApiKey, claude, audience, durationMinutes, caseThread, wantPolls, style })
      : await generatePresentationOutline({ prompt, materials, numSlides, apiKey: effectiveApiKey, claude, images, audience, durationMinutes, caseThread, wantGuidingQuestions, wantPolls, style });
    res.json({ success: true, outline, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota generate-outline:', error);
    res.status(500).json({ error: 'Falha ao gerar o roteiro da apresentação.' });
  }
});

// Rota 1b: Gerar Outline a partir de uma apresentação IMPORTADA (páginas de
// um PDF já extraídas, ver materialsRoutes.js /upload-presentation) — mesma
// forma de resposta de /generate-outline, só a origem do outline muda.
// Recebe o PDF de novo aqui (multipart, campo "file") — não só o texto já
// extraído — pra poder mandar pro Gemini como entrada multimodal, permitindo
// à IA "ver" fotos/diagramas/gráficos embutidos no PDF original, não só ler
// o texto ao redor deles.
router.post('/import-outline', uploadImportPdf.single('file'), async (req, res) => {
  try {
    const pages = JSON.parse(req.body.pages || '[]');
    const { apiKey } = req.body;
    if (!Array.isArray(pages) || pages.length === 0) {
      return res.status(400).json({ error: 'A lista de páginas do PDF é obrigatória.' });
    }

    // Arquivo grande demais pro Gemini aceitar inline: segue só com o texto
    // (comportamento anterior), sem travar a importação por causa disto.
    const pdfBuffer = req.file && req.file.size <= MAX_INLINE_PDF_BYTES ? req.file.buffer : null;

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const claude = await resolveClaude(req.user.id, req.body.llm);
    const { outline, warning } = await generateOutlineFromImport({ pages, pdfBuffer, apiKey: effectiveApiKey, claude });
    res.json({ success: true, outline, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota import-outline:', error);
    res.status(500).json({ error: 'Falha ao gerar o roteiro a partir da apresentação importada.' });
  }
});

// Rota 2: Gerar Slides HTML a partir do Outline
router.post('/generate-slides', async (req, res) => {
  try {
    const { outline, apiKey, images, slidesConfig } = req.body;
    if (!outline || !outline.slides) {
      return res.status(400).json({ error: 'O outline com lista de slides é obrigatório.' });
    }

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const claude = await resolveClaude(req.user.id, req.body.llm);
    const generatedSlides = [];
    let firstWarning = null;
    // Rastreia o tratamento visual dominante do slide anterior (ver
    // generateSlideHtml/layoutTag) só pra pedir variedade ao próximo — nenhum
    // outro dado do slide anterior é reaproveitado, mantém o custo baixo.
    let previousLayoutTag = null;
    const usedIds = [];
    const lesson = lessonFromOutline(outline, req.body.audience, req.body.style);
    for (let i = 0; i < outline.slides.length; i++) {
      const slideInfo = outline.slides[i];
      // Imagem anexada especificamente a este slide (ver AIModalGenerator,
      // "Prompt e Material por Slide") tem prioridade sobre as imagens gerais
      // da apresentação inteira — só cai pra elas se este slide não tiver a sua.
      const perSlideImages = slidesConfig?.[i]?.images;
      const effectiveImages = (perSlideImages && perSlideImages.length) ? perSlideImages : images;

      // Slide importado cuja página original tinha uma foto/diagrama (ver
      // "hasImage"/"imagePrompt" em generateOutlineFromImport) — tenta gerar
      // uma imagem equivalente ANTES de montar o HTML, pra generateSlideHtml
      // já poder embuti-la (ver slideOutline.imageUrl ali). Best-effort: se
      // falhar (modelo indisponível, sem imagem na resposta, etc.), loga e
      // segue sem imagem — nunca derruba a importação inteira por isso.
      if (slideInfo.hasImage && slideInfo.imagePrompt) {
        try {
          slideInfo.imageUrl = await generateEquivalentImage({ prompt: slideInfo.imagePrompt, apiKey: effectiveApiKey, userId: req.user.id });
        } catch (imgError) {
          console.error(`Falha ao gerar imagem equivalente pro slide ${i + 1}:`, imgError.message);
        }
      }

      const { html, warning, layoutTag, notes, ids, qualityWarnings } = await generateSlideHtml({
        slideOutline: slideInfo,
        presentationTitle: outline.title,
        index: i + 1,
        totalSlides: outline.slides.length,
        apiKey: effectiveApiKey, claude,
        images: effectiveImages,
        previousLayoutTag,
        lesson,
        usedIds
      });
      if (layoutTag) previousLayoutTag = layoutTag;
      if (ids) usedIds.push(...ids);
      if (warning && !firstWarning) firstWarning = warning;

      generatedSlides.push({
        id: `slide-${i + 1}-${Date.now()}`,
        index: i + 1,
        title: slideInfo.title,
        html,
        ...(notes ? { notes } : {}),
        ...(qualityWarnings && qualityWarnings.length ? { qualityWarnings } : {})
      });
    }

    res.json({
      success: true,
      presentation: {
        title: outline.title,
        description: outline.description,
        slides: generatedSlides
      },
      warning: firstWarning
    });
  } catch (error) {
    console.error('Erro na rota generate-slides:', error);
    res.status(500).json({ error: 'Falha ao gerar os slides da apresentação.' });
  }
});

function isOwnStorageUrl(url) {
  return typeof url === 'string' && /^https:\/\/storage\.googleapis\.com\/[\w.-]+\/generated-images\/[\w\-./]+$/.test(url);
}

// Rota 2a: Gerar a ilustração de palco de UM slide (acionada no passo de
// aprovação do plano, com botão de regerar). Devolve { url }.
router.post('/generate-scene-image', async (req, res) => {
  try {
    const { prompt, context, apiKey, style } = req.body;
    if (!prompt || typeof prompt !== 'string' || prompt.trim().length < 5) {
      return res.status(400).json({ error: 'Descreva a cena da ilustração.' });
    }
    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const url = await generateEquivalentImage({
      prompt: prompt.trim().slice(0, 600),
      apiKey: effectiveApiKey,
      userId: req.user.id,
      scene: true,
      style,
      context: typeof context === 'string' ? context.slice(0, 600) : ''
    });
    res.json({ success: true, url });
  } catch (error) {
    console.error('Erro na rota generate-scene-image:', error);
    res.status(500).json({ error: `Não consegui gerar a ilustração (${error.message}).` });
  }
});

// Rota 2b: Gerar UM slide individual durante o fluxo em lote acionado pelo cliente
router.post('/generate-slide-step', async (req, res) => {
  // Um slide com Claude pode levar mais de 100 s; o Cloudflare corta conexões
  // sem resposta nesse prazo (524, sem cabeçalho CORS -> o navegador mostra
  // "Failed to fetch"). Então já devolvemos o status 200 e mandamos um espaço
  // em branco a cada 15 s para manter a conexão viva; o JSON vem no final
  // (res.json() do cliente ignora o espaço inicial). Erros viajam no corpo
  // como { success: false, error }, que o cliente já trata.
  let heartbeat = null;
  const startHeartbeat = () => {
    res.status(200).set({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(' ');
    heartbeat = setInterval(() => { if (!res.writableEnded) res.write(' '); }, 15000);
  };
  const finish = (payload) => {
    if (heartbeat) clearInterval(heartbeat);
    if (!res.writableEnded) res.end(JSON.stringify(payload));
  };
  res.on('close', () => { if (heartbeat) clearInterval(heartbeat); });

  try {
    const { presentationTitle, slideOutline, index, totalSlides, apiKey, images, previousLayoutTag, lesson, usedIds } = req.body;
    if (!slideOutline) {
      return res.status(400).json({ error: 'O outline do slide é obrigatório.' });
    }
    startHeartbeat();

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const claude = await resolveClaude(req.user.id, req.body.llm);
    const slideInfo = { ...slideOutline };

    // A ilustração de palco vem do cliente (aprovada no plano): só aceita URL
    // do nosso bucket, para não injetar endereço arbitrário no HTML do slide.
    if (slideInfo.sceneImageUrl && !isOwnStorageUrl(slideInfo.sceneImageUrl)) delete slideInfo.sceneImageUrl;

    if (slideInfo.hasImage && slideInfo.imagePrompt) {
      try {
        slideInfo.imageUrl = await generateEquivalentImage({ prompt: slideInfo.imagePrompt, apiKey: effectiveApiKey, userId: req.user.id });
      } catch (imgError) {
        console.error(`Falha ao gerar imagem equivalente pro slide ${index}:`, imgError.message);
      }
    }

    const { html, warning, layoutTag, notes, ids, qualityWarnings } = await generateSlideHtml({
      slideOutline: slideInfo,
      presentationTitle: presentationTitle || 'Apresentação',
      index: Number(index) || 1,
      totalSlides: Number(totalSlides) || 1,
      apiKey: effectiveApiKey, claude,
      images,
      previousLayoutTag,
      lesson,
      usedIds: Array.isArray(usedIds) ? usedIds : []
    });

    const slide = {
      id: `slide-${index}-${Date.now()}`,
      index: Number(index),
      title: slideInfo.title,
      html,
      ...(notes ? { notes } : {})
    };

    finish({
      success: true,
      slide,
      layoutTag: layoutTag || null,
      ids: ids || [],
      qualityWarnings: qualityWarnings || [],
      warning: warning || null
    });
  } catch (error) {
    console.error('Erro na rota generate-slide-step:', error);
    if (heartbeat) finish({ success: false, error: 'Falha ao gerar o slide.' });
    else res.status(500).json({ error: 'Falha ao gerar o slide.' });
  }
});


// Rota 3: Editar slide específico via Prompt do Usuário
router.post('/edit-slide', async (req, res) => {
  try {
    const { currentHtml, instruction, apiKey, materials, images, elementHtml } = req.body;
    if (!currentHtml || !instruction) {
      return res.status(400).json({ error: 'HTML atual e instrução são obrigatórios.' });
    }

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const claude = await resolveClaude(req.user.id, req.body.llm);
    // `elementHtml` presente: usuário selecionou um elemento específico do
    // slide — a IA edita e devolve só esse fragmento, sem reescrever (e sem
    // risco de derrubar) o resto do slide.
    const { html: newHtml, warning } = await editSlideWithAi({ currentHtml, instruction, apiKey: effectiveApiKey, claude, materials, images, elementHtml });
    res.json({ success: true, newHtml, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota edit-slide:', error);
    res.status(500).json({ error: 'Falha ao editar o slide com IA.' });
  }
});

// Rota 3b: Gerar UM slide avulso via IA (prompt + material/imagem de
// referência opcional) pra inserir dentro de uma apresentação já existente —
// ver AISingleSlideModal.jsx (botão "+ Slide com IA" na lista de slides).
router.post('/generate-single-slide', async (req, res) => {
  try {
    const { prompt, materials, apiKey, images } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: 'Descreva o que o slide deve conter.' });
    }

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const claude = await resolveClaude(req.user.id, req.body.llm);
    const { title, html, notes, qualityWarnings, warning } = await generateSingleSlideHtml({ prompt, materials, apiKey: effectiveApiKey, claude, images });
    res.json({ success: true, title, html, notes: notes || null, qualityWarnings: qualityWarnings || [], warning: warning || null });
  } catch (error) {
    console.error('Erro na rota generate-single-slide:', error);
    res.status(500).json({ error: 'Falha ao gerar o slide com IA.' });
  }
});

// Rota 3c: Gerar variações de layout de um elemento (ver LayoutVariationsModal
// no cliente, botão "Trocar layout" na barra do elemento selecionado) —
// chamadas SEQUENCIAIS (não Promise.all) de propósito: a free tier do Gemini
// tem limite de requisições/minuto (ver generateContentWithRetry acima) e
// disparar várias de uma vez só aumenta a chance de 429 logo de cara.
router.post('/layout-variations', async (req, res) => {
  try {
    const { elementHtml, apiKey, count } = req.body;
    if (!elementHtml) {
      return res.status(400).json({ error: 'O HTML do elemento é obrigatório.' });
    }
    const effectiveCount = Math.min(Math.max(Number(count) || 3, 1), 4);

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const variations = [];
    let firstWarning = null;
    for (let i = 0; i < effectiveCount; i++) {
      const { html, warning } = await generateLayoutVariation({ elementHtml, apiKey: effectiveApiKey, variationIndex: i });
      variations.push(html);
      if (warning && !firstWarning) firstWarning = warning;
    }

    res.json({ success: true, variations, warning: firstWarning });
  } catch (error) {
    console.error('Erro na rota layout-variations:', error);
    res.status(500).json({ error: 'Falha ao gerar variações de layout.' });
  }
});

// Rota 4: Gerar fragmento de infográfico (pra inserir dentro de um slide)
router.post('/generate-infographic', async (req, res) => {
  try {
    const { topic, materials, apiKey, images } = req.body;
    if (!topic) {
      return res.status(400).json({ error: 'O tema do infográfico é obrigatório.' });
    }

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const { html, warning } = await generateInfographicFragment({ topic, materials, apiKey: effectiveApiKey, images });
    res.json({ success: true, html, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota generate-infographic:', error);
    res.status(500).json({ error: 'Falha ao gerar o infográfico com IA.' });
  }
});

// Rota 5: Gerar citação de encerramento (slide virtual pós-último slide)
router.post('/generate-quote', async (req, res) => {
  try {
    const { presentationTitle, description, apiKey } = req.body;
    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const { quote, warning } = await generateClosingQuote({ presentationTitle, description, apiKey: effectiveApiKey });
    res.json({ success: true, quote, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota generate-quote:', error);
    res.status(500).json({ error: 'Falha ao gerar a citação de encerramento.' });
  }
});

// Rota 6: Perguntas do Copiloto (Visão do Apresentador) contextualizadas no slide atual
router.post('/generate-questions', async (req, res) => {
  try {
    const { slideTitle, slideText, apiKey } = req.body;
    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const { questions, warning } = await generateSlideQuestions({ slideTitle, slideText, apiKey: effectiveApiKey });
    res.json({ success: true, questions, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota generate-questions:', error);
    res.status(500).json({ error: 'Falha ao gerar as perguntas do Copiloto.' });
  }
});

// Rota 7: Pesquisa real na web (Visão do Apresentador) via grounding do Gemini
router.post('/web-search', async (req, res) => {
  try {
    const { query, slideContext, apiKey } = req.body;
    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const { result, warning } = await searchWebForPresenter({ query, slideContext, apiKey: effectiveApiKey });
    res.json({ success: true, result: result || null, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota web-search:', error);
    res.status(500).json({ error: 'Falha ao pesquisar na web.' });
  }
});

// Rota 8: Gerar um prompt específico (a partir de uma imagem) pra colar no
// Gemini Canvas — ver PromptGeneratorModal.jsx. Não gera slide nenhum aqui;
// o HTML que o usuário trouxer de volta do Gemini Canvas entra pelo fluxo que
// já existe (botão "Código" da lista de slides).
router.post('/generate-canvas-prompt', async (req, res) => {
  try {
    const { imageBase64, mimeType, apiKey } = req.body;
    if (!imageBase64 || !mimeType) {
      return res.status(400).json({ error: 'Envie uma imagem para gerar o prompt.' });
    }

    const effectiveApiKey = await resolveApiKey(req.user.id, apiKey);
    const { prompt, warning } = await generateCanvasPrompt({ imageBase64, mimeType, apiKey: effectiveApiKey });
    res.json({ success: !!prompt, prompt: prompt || null, warning: warning || null });
  } catch (error) {
    console.error('Erro na rota generate-canvas-prompt:', error);
    res.status(500).json({ error: 'Falha ao gerar o prompt.' });
  }
});

export { lessonFromOutline };
export default router;
