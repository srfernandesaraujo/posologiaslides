import vm from 'node:vm';

// Método de construção de aula derivado da skill "revisao-slides-aula" (fases
// de análise, auditoria de conteúdo, plano, construção, autocrítica de
// interatividade e revisão visual), adaptado ao que o sistema consegue fazer
// sozinho: gerar um plano (outline) e depois um slide HTML por vez dentro do
// iframe 1920x1080.
//
// O que NÃO foi trazido da skill (depende de ferramentas locais, não da API):
// captura de tela, clique real via Chrome/CDP, leitura da literatura em PDF,
// imagens geradas pelo professor. No lugar, há uma validação estática barata
// (lintSlideHtml) e um reparo automático quando o JS do slide nem compila.

// ---------------------------------------------------------------------------
// Princípios pedagógicos e de conteúdo (Fases 0-2 da skill)
// ---------------------------------------------------------------------------
export const PEDAGOGY_RULES = `
MÉTODO DE AULA (obrigatório, vale para o roteiro e para cada slide):
1. UM FIO CONDUTOR. A aula tem uma tese e, quando o tema é clínico, um CASO-FIO (paciente/problema) que reaparece nos slides. Cada slide responde uma pergunta e prepara a seguinte. Nada de slides soltos.
2. UMA IDEIA POR SLIDE, uma pergunta por interação, e uma frase de fechamento depois do último clique.
3. PERGUNTA NORTEADORA antes de cada ASSUNTO novo (não de cada slide): tela escura, uma pergunta grande, 3 alternativas para mão levantada (clicar soma uma mão, sem revelar a resposta). O slide seguinte responde.
4. PREVER, OBSERVAR, EXPLICAR. Toda interação deve permitir o palpite ANTES do clique (escolher, estimar, votar) e só depois mostrar o resultado.
5. RESULTADO CALCULADO, NÃO DECORADO. Casos e simuladores computam o desfecho com uma regra explícita no JS (fórmula, tabela, limiar), e a explicação nasce do cálculo.
6. O ERRO INSTRUTIVO. Inclua ao menos um caso em que a resposta "óbvia" falha, quando o tema permitir.
7. HONESTIDADE CIENTÍFICA (regra mais importante):
   - NUNCA invente número, dose, meta, limiar, percentual de efeito adverso, estudo ou diretriz. Use apenas valores presentes no MATERIAL fornecido ou conhecimento consolidado de diretriz/bula que você consiga nomear (ex.: "Diretriz X, ano").
   - Se um valor é estimativa, simplificação ou caso construído, ROTULE no slide ("modelo didático", "caso fictício", "valor aproximado").
   - Se não tem fonte, não coloque o número: descreva qualitativamente.
   - Todo valor clínico vem da lista FATOS DA AULA (quando fornecida) e deve ser copiado idêntico em todos os slides; nunca duplique com valores diferentes.
8. Se o material do usuário contiver imagem, esquema ou simulador, ele precisa REAPARECER (recriado ou usado) — nunca troque uma figura rica por texto genérico.
`;

// Catálogo de padrões interativos (references/padroes-interativos.md)
export const INTERACTION_PATTERNS = [
  'votacao-mao-levantada',     // contadores +1 por clique, barra de acerto, sem revelar antes
  'previsao-antes-do-clique',  // escolha/estimativa, depois revela e explica
  'slider-que-quebra',         // slider mostra onde a regra/conceito deixa de valer
  'comparacao-lado-a-lado',    // A x B (duelo) que muda com a categoria/contexto
  'caso-clinico-calculado',    // desfecho computado pelo modelo, inclui o caso que falha
  'grafico-ao-vivo',           // SVG/Chart.js recalculando com controles
  'diagrama-clicavel',         // alvos clicáveis sobre esquema/mecanismo/via
  'fluxo-passo-a-passo',       // etapas reveladas por clique (setas do teclado)
  'arvore-de-decisao',         // botões levam a ramos de um fluxograma de diretriz
  'ordenar-ou-classificar',    // clicar para ordenar/classificar e conferir
  'cartoes-que-viram',         // pergunta/resposta, termo/definição
  'linha-do-tempo',            // fases, seguimento
  'hero-de-dado',              // um número gigante como protagonista
  'pergunta-norteadora',       // tela escura + pergunta + 3 alternativas
  'sintese-e-checklist'        // objetivos de aprendizagem de volta como checklist
];

// ---------------------------------------------------------------------------
// Regras de execução do slide (Fases 4-6 da skill + contrato do sistema)
// ---------------------------------------------------------------------------
export const SLIDE_CRAFT_RULES = `
ESCALA DE PROJEÇÃO (o slide é um canvas fixo de 1920x1080, projetado em sala):
- Texto de corpo >= 24px; rótulos pequenos >= 20px (nada abaixo disso); título 64-80px.
- O conteúdo termina antes de y=960px. Reserve para dentro dos 1080px qualquer painel que só aparece após um clique (altura fixa, só o texto interno muda). Nada de rolagem.
- Contraste alto (fundo escuro, texto claro). Verde = meta atingida/ok, âmbar = atenção, vermelho = fora/erro, ciano = neutro informativo. NUNCA só cor: acompanhe de texto ou ícone.
- Elementos clicáveis precisam de pista visual (borda, cursor:pointer, rótulo "clique"/"?").

INTERATIVIDADE (autocrítica obrigatória antes de responder):
Pergunte-se: "isto é só texto? uma simulação, votação, previsão, arrastar, comparar ou clicar ensinaria mais?". Se o slide não for de abertura/encerramento, ele deve ter ao menos UMA interação que ensina (não decorativa), com efeito VISÍVEL a cada clique (muda o gráfico, o painel, o paciente). Botão que não muda nada é defeito.
- Clique/toque via Pointer Events ou "click"; nunca apenas mousedown/mouseup.
- Elemento decorativo ou de efeito (brilho, camada, legenda sobreposta) deve ter pointer-events:none; só os alvos têm pointer-events:auto, senão uma camada invisível bloqueia o clique.
- Classes e ids com PREFIXO ÚNICO do slide (ex.: "s7-card", id="s7-out"): vários slides convivem na mesma apresentação e nomes genéricos (.card, .hot, #out) colidem.
- JS sem erros: nada de variável não declarada, todo getElementById apontando para um id que existe no próprio slide, nenhum código que dependa de outro slide.

REVELAR PASSO A PASSO (quando o slide tem etapas por seta/espaço):
- Marque cada etapa com class="step" e data-step="1", "2"... (ordem de revelação), começando ocultas (opacity:0; transform:translateY(12px); transition .4s) e visíveis com a classe "on".
- Declare no <script>: window.__slideOwnsKeys = true; e trate ArrowRight/ArrowDown/PageDown/Espaço (avança) e ArrowLeft/ArrowUp/PageUp (volta) em document.addEventListener('keydown', ...) com preventDefault. Mostre um contador discreto "passo 2/5". Sem isso, a seta troca de slide e as etapas nunca aparecem.
- Se o slide NÃO usa etapas, NÃO declare __slideOwnsKeys.

FECHAMENTO: depois do último clique, mostre uma frase de fechamento (a conclusão do slide, não um resumo genérico). Pode haver um gancho curto "A seguir:" apontando o próximo assunto.

ROTEIRO DE FALA (notas do professor): para CADA slide escreva 3 a 6 frases que o professor falaria, a pergunta a fazer à turma, o tempo estimado e o cuidado (o erro comum). As notas NÃO aparecem no slide; saem num bloco separado (formato abaixo). Fontes e a história do dado vão nas notas, não no rodapé do slide (no slide, no máximo uma citação curta como "Diretriz X, 2023" e o aviso "modelo didático").
`;

// ---------------------------------------------------------------------------
// Outline (Fases 1-3): plano com fio condutor, atos, fatos e interações
// ---------------------------------------------------------------------------
export function outlineSchemaDescription(count) {
  return `{
  "title": "Título da aula",
  "description": "Uma frase: a tese da aula",
  "thesis": "A mensagem central que o aluno leva (1 frase)",
  "caseThread": "O caso-fio: paciente/problema que atravessa a aula (2-3 frases) ou null se o tema não comporta um caso",
  "learningObjectives": ["Verbo de ação + objeto (ex.: Calcular...)", "..."],
  "facts": [
    { "id": "f1", "label": "o que é o número (ex.: Meta de LDL-c, risco muito alto)", "value": "valor exato com unidade", "source": "fonte nomeada (diretriz/bula/artigo + ano) ou 'material do usuário'", "status": "confirmado | estimativa-didatica | sem-fonte" }
  ],
  "slides": [
    {
      "index": 1,
      "act": "Nome curto do ato/assunto a que o slide pertence",
      "title": "Título do slide (afirmação ou pergunta, não só um rótulo)",
      "subtitle": "Subtítulo",
      "type": "intro|guiding-question|chart|dashboard|simulator|comparison|case|decision|conclusion",
      "keyPoints": ["Ponto 1", "Ponto 2", "Ponto 3"],
      "factIds": ["f1"],
      "pattern": "UM item de: ${INTERACTION_PATTERNS.join(' | ')}",
      "interactiveElement": "Descrição concreta da interação: o que o aluno prevê/mexe/clica, o que muda na tela e qual regra calcula o resultado",
      "prediction": "A pergunta de palpite que vem ANTES do clique (ou null)",
      "closingLine": "A frase de fechamento do slide",
      "minutes": 2,
      "essential": true
    }
  ]
}
Com EXATAMENTE ${count} itens em "slides".`;
}

export function buildOutlineRules({ count, audience, durationMinutes, caseThread, wantGuidingQuestions = true, wantPolls = true }) {
  const extra = [];
  if (audience) extra.push(`Público: ${audience}.`);
  if (durationMinutes) extra.push(`Duração da aula: ${durationMinutes} minutos (some "minutes" dos slides e fique perto disso; marque "essential": false nos slides que podem ser cortados se faltar tempo).`);
  if (caseThread) extra.push(`CASO-FIO informado pelo professor (use-o, não invente outro): ${caseThread}`);
  return `
${PEDAGOGY_RULES}

COMO MONTAR O ROTEIRO:
- Estruture em ATOS (3 a 6 assuntos). O slide 1 abre com gancho (caso ou pergunta), o último fecha com síntese e checklist dos objetivos de aprendizagem.
${wantGuidingQuestions ? '- Antes de cada ato novo (exceto o primeiro, que já abre com gancho) coloque um slide type "guiding-question" com pattern "pergunta-norteadora". Eles contam no total de slides.' : '- Não inclua slides de pergunta norteadora.'}
${wantPolls ? '- Use votação por mão levantada em pelo menos dois slides em que a turma tem de se posicionar.' : ''}
- Preencha "facts" com TODO número, meta, dose ou limiar que aparecerá nos slides (fonte única da verdade). Se não tiver fonte nomeável, não crie o fato; se for simplificação, status "estimativa-didatica". Cada slide lista em "factIds" os fatos que usa.
- Varie o "pattern": nenhum padrão pode se repetir em slides consecutivos e nenhum slide (exceto intro, guiding-question e conclusion) pode ser só texto.
- "interactiveElement" tem que descrever a MECÂNICA (entradas, regra/fórmula, saídas), não só "um gráfico interativo".
${extra.join('\n')}
`;
}

// ---------------------------------------------------------------------------
// Prompt de um slide
// ---------------------------------------------------------------------------
export const SLIDE_OUTPUT_FORMAT = `
FORMATO DA RESPOSTA (exato):
1) O fragmento HTML do slide (com <style> e <script> embutidos). Raiz: <div class="slide-root" ...> ocupando 100% de largura e altura, box-sizing:border-box, font-family:'Plus Jakarta Sans',sans-serif.
2) Uma linha isolada: <!-- layout: nome-curto-em-kebab-case --> (2 a 4 palavras, o tratamento visual dominante; uso interno).
3) O roteiro de fala, num bloco isolado no final, exatamente assim:
<!--NOTES
Fala: ...
Pergunte à turma: ...
Tempo: ... min
Cuidado: ...
Fontes: ...
NOTES-->
Nada de markdown, nada de \`\`\` e nenhuma explicação fora disso.
`;

export function describeFacts(facts, factIds) {
  if (!Array.isArray(facts) || !facts.length) return '';
  const wanted = Array.isArray(factIds) && factIds.length
    ? facts.filter((f) => factIds.includes(f.id))
    : [];
  const list = wanted.length ? wanted : [];
  const all = facts.map((f) => `- [${f.id}] ${f.label}: ${f.value} (${f.source}; ${f.status})`).join('\n');
  const mine = list.length ? list.map((f) => `- [${f.id}] ${f.label}: ${f.value} (${f.source}; ${f.status})`).join('\n') : '(este slide não depende de nenhum fato numérico específico)';
  return `
FATOS DA AULA (fonte única de números; copie os valores IDÊNTICOS, nunca arredonde nem invente outros):
Fatos que ESTE slide usa:
${mine}
Todos os fatos da aula (para consistência):
${all}
Se status = "estimativa-didatica", escreva no slide que é modelo/valor didático.`;
}

// ---------------------------------------------------------------------------
// Parsing da resposta e validação estática (Fase 6, versão sem navegador)
// ---------------------------------------------------------------------------
export function splitSlideResponse(raw) {
  let text = String(raw || '').replace(/```html/gi, '').replace(/```/g, '').trim();
  let notes = null;
  const notesMatch = text.match(/<!--\s*NOTES\s*([\s\S]*?)\s*NOTES\s*-->/i);
  if (notesMatch) {
    notes = notesMatch[1].trim();
    text = text.replace(notesMatch[0], '').trim();
  }
  let layoutTag = null;
  const layoutMatch = text.match(/<!--\s*layout:\s*([a-z0-9-]+)\s*-->/i);
  if (layoutMatch) {
    layoutTag = layoutMatch[1].toLowerCase();
    text = text.replace(layoutMatch[0], '').trim();
  }
  const titleMatch = text.match(/<!--\s*title:\s*(.+?)\s*-->/i);
  let title = null;
  if (titleMatch) {
    title = titleMatch[1].trim();
    text = text.replace(titleMatch[0], '').trim();
  }
  return { html: text, notes, layoutTag, title };
}

function inlineScripts(html) {
  const scripts = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    if (/\bsrc\s*=/.test(m[1])) continue;
    scripts.push(m[2]);
  }
  return scripts;
}

/**
 * Valida o slide sem navegador. Devolve { errors, warnings }.
 * `errors` são problemas que justificam uma tentativa de reparo (JS que nem
 * compila); `warnings` são avisos de qualidade, só registrados.
 */
export function lintSlideHtml(html, { expectsInteraction = true, usedIds = new Set() } = {}) {
  const errors = [];
  const warnings = [];

  // 1) JS precisa compilar (new vm.Script só compila, não executa nada).
  inlineScripts(html).forEach((code, i) => {
    try {
      new vm.Script(code, { filename: `slide-script-${i + 1}.js` });
    } catch (e) {
      errors.push(`O <script> nº ${i + 1} tem erro de sintaxe: ${e.message}`);
    }
  });

  // 2) Raiz esperada.
  if (!/class\s*=\s*["'][^"']*\bslide-root\b/.test(html)) {
    warnings.push('Sem elemento raiz com class="slide-root".');
  }

  // 3) Texto pequeno demais para projeção.
  const tiny = [];
  const fsRe = /font-size\s*:\s*([\d.]+)\s*(px|rem|em)/gi;
  let m;
  while ((m = fsRe.exec(html))) {
    const n = parseFloat(m[1]);
    const px = m[2].toLowerCase() === 'px' ? n : n * 16;
    if (px < 20) tiny.push(`${m[1]}${m[2]}`);
  }
  if (tiny.length) warnings.push(`Fonte menor que 20px (ruim para projeção): ${[...new Set(tiny)].slice(0, 5).join(', ')}.`);

  // 4) Só eventos de mouse (não funcionam em toque/caneta).
  if (/addEventListener\(\s*['"]mouse(down|move|up)['"]/.test(html) && !/pointer(down|move|up)/.test(html)) {
    warnings.push('Usa apenas eventos de mouse; no tablet/caneta não responde (use Pointer Events).');
  }

  // 5) Slide que deveria ser interativo mas não tem nada clicável.
  if (expectsInteraction) {
    const interactive = /<button\b|<input\b|<select\b|onclick\s*=|addEventListener\(\s*['"](click|pointerdown|input|change|keydown)['"]|data-step\s*=/i.test(html);
    if (!interactive) warnings.push('Slide sem nenhum elemento interativo.');
  }

  // 6) Ids que colidem com os de slides já gerados da mesma apresentação.
  const ids = [...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map((x) => x[1]);
  const dup = ids.filter((id) => usedIds.has(id));
  if (dup.length) warnings.push(`Ids já usados em outro slide: ${[...new Set(dup)].slice(0, 5).join(', ')}.`);

  // 7) __slideOwnsKeys sem etapas (travaria as setas) e etapas sem __slideOwnsKeys.
  const hasSteps = /data-step\s*=/.test(html);
  const owns = /__slideOwnsKeys\s*=\s*true/.test(html);
  if (owns && !hasSteps) errors.push('Declara window.__slideOwnsKeys sem ter nenhum elemento com data-step: as setas ficariam sem efeito e o professor não conseguiria avançar.');
  if (hasSteps && !owns) warnings.push('Tem data-step mas não declara window.__slideOwnsKeys = true: a seta troca de slide em vez de revelar etapas.');

  // 8) Dependências externas além das embutidas no sistema.
  const ext = [...html.matchAll(/<(?:script|link)\b[^>]*(?:src|href)\s*=\s*["'](https?:\/\/[^"']+)["']/gi)]
    .map((x) => x[1])
    .filter((u) => !/fonts\.(googleapis|gstatic)\.com/.test(u));
  if (ext.length) warnings.push(`Dependência externa (precisa de internet na sala): ${ext.slice(0, 3).join(', ')}.`);

  return { errors, warnings, ids };
}
