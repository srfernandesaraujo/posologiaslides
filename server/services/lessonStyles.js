// Estilos de aula do gerador (espelham os estilos da skill revisao-slides-aula:
// references/estilos.md, ponto-de-ajuste.md, expedicao.md). Cada estilo define
// a identidade visual, a narrativa do roteiro e o TIPO DE IMAGEM (a âncora de
// prompt muda por estilo). As fontes próprias dos estilos não existem na
// plataforma: o gerador usa Plus Jakarta Sans / Geist / JetBrains Mono.

export const DEFAULT_STYLE = 'padrao';

export const LESSON_STYLES = {
  padrao: {
    label: 'Padrão (escuro sóbrio)',
    hint: 'Uso geral. Fundo escuro azulado, ciano de destaque, imagem hiperrealista de documentário.',
    visual: '',
    narrative: '',
    image: 'Fotografia hiperrealista no estilo de documentário de ciência: fundo escuro azul-petróleo, luz suave com um acento ciano, tecido úmido e brilhante quando houver anatomia, microdetalhe nítido, profundidade de campo realista. Quadro cheio 16:9. Deixe cerca de 40% da imagem como área calma e escura, sem detalhes, para o painel de controles.',
    frame: 'IMAGEM A 100%: <img> como fundo da área central (posição absoluta dentro do contêiner relativo, inset:0, object-fit:cover) com degradê escuro sobre a metade onde ficam os controles; os controles ficam em painel de vidro escuro (rgba(11,20,27,.72) + backdrop-filter:blur(10px), borda 1px #26394A) sobre a área calma.'
  },

  plantao: {
    label: 'Traço e Plantão (Unidade 2)',
    hint: 'Dor, inflamação, infecção; caso agudo. Noite de plantão, imagem a 100% com câmera, ciano e âmbar.',
    visual: `IDENTIDADE: TRAÇO E PLANTÃO (substitui as cores-base acima). Noite de plantão: fundo #060912, texto #EEF3FF, secundário #BCCAE4. Só duas cores de destaque: ciano #35E0D2 e âmbar #FFB224 (âmbar = urgência/atenção; vermelho #FF6B84 só para fora do limite). Superfícies são VIDRO escuro (rgba(6,9,18,.72), blur) sobre a imagem, nunca cartão chapado nem grade de cartões. Rótulo mono com hora do plantão (ex.: "03:12 · PLANTÃO"). Frases grandes, uma ideia por etapa.`,
    narrative: 'Espinha: UMA NOITE DE PLANTÃO, com relógio e até dois pacientes. Abertura tipo cold open (~17 s, sem fala, imagem e uma pergunta). Fechamento tipo trailer da próxima aula. Interação: câmera que aproxima a imagem, lentes circulares, hotspots numerados e decisões de plantão com consequência visível.',
    image: 'Fotografia hiperrealista no estilo de documentário de ciência, ambiente NOTURNO: fundo escuro #060912, luz ciano e âmbar, tecido úmido e brilhante, microdetalhe nítido para aproximar com a câmera, profundidade de campo realista. Quadro cheio 16:9, sem nenhum texto. Deixe cerca de 40% da imagem como área escura e calma para um painel de vidro.',
    frame: 'IMAGEM A 100%: <img> preenche toda a área do slide (posição absoluta, inset:0, object-fit:cover) com um escurecimento (degradê) onde há texto; título e controles em painéis de vidro escuro sobre a área calma. Nunca uma imagem pequena com painel ao lado.'
  },

  'ponto-de-ajuste': {
    label: 'Ponto de Ajuste (Unidade 1)',
    hint: 'Doença crônica que regula uma variável medida (PA, glicemia, fluxo aéreo, pH). Retornos no tempo, tema claro, imagem em prancha.',
    visual: `IDENTIDADE: PONTO DE AJUSTE (substitui as cores-base acima; tema CLARO "porcelana fria"). Fundo #EDF2F5, superfície #F8FAFB, texto #0C1A25, secundário #41566A, linhas #C5D2DB; destaque teal #0FA39A; alerta/desvio #E8590C; fora do limite #C81E4B. Cor por sistema no selo e no traço: cardiovascular #C81E4B, endócrino #7B4FD3, respiratório #1E7BE8, gastrointestinal #5A9A1E. Cenas de gráfico em papel milimetrado (linhas de 1px rgba(12,26,37,.055) a cada 24px) com a faixa-alvo em teal translúcido. Rótulo mono do retorno (ex.: "RETORNO 1 · 1 MÊS"). Contraste mínimo 4,5:1 com texto escuro sobre fundo claro.`,
    narrative: 'Espinha: RETORNOS NO TEMPO (1, 3 e 12 meses) com UM paciente-fio e UMA variável medida (PA, glicemia, fluxo aéreo, pH, INR...). Abertura de calibração (~40 s: painel apagado, voto, instrumentos acendem). Fechamento: tempo no alvo, prancha de síntese e aposta da turma. Interação: instrumentos com dial, prever antes de ver, duelo de curvas, linha dos retornos.',
    image: 'Fotografia hiperrealista de ESTÚDIO CLARO, high-key: macro anatômico em corte ou objeto/paciente isolado, iluminação suave de estúdio, fundo porcelana cinza-azulado (#E6ECF0), sombras leves, detalhe nítido. Quadro 16:9, sem nenhum texto. O sujeito ocupa o terço esquerdo e o resto é espaço livre e limpo à direita.',
    frame: 'IMAGEM EM PRANCHA EMOLDURADA (nunca a 100%): <figure> com a <img> (object-fit:cover), borda 1px #C5D2DB, fundo #F8FAFB, sombra suave (0 18px 50px rgba(12,26,37,.12)), ocupando cerca de metade da largura da área central, com margem. Chamadas finas (rótulo mono 24px + linha-guia de 2px) apontando para partes da imagem; os instrumentos e controles ficam no espaço livre ao lado.'
  },

  expedicao: {
    label: 'Expedição (Unidade 3, provisório)',
    hint: 'Saúde mental: circuito, receptor, latência, titulação. Expedição por territórios, tema claro, imagem de paisagem ou pessoa.',
    visual: `IDENTIDADE: EXPEDIÇÃO (provisória; substitui as cores-base acima). Tema claro: fundo #F1F5F4, painel #FFFFFF, texto #0E1416; cenas de imagem são escuras com vidro por cima. Cor por território (cor + ícone + nome, nunca só a cor): maré/depressão #2B6FA8, alerta/ansiedade #C2412F, noite/insônia #5B55C9, rede/epilepsia #0A7558; "luz que volta" #F0D58A só para melhora. Rótulo mono com a profundidade ou parada (ex.: "PARADA 3 · PROFUNDIDADE 40%"). Linguagem sem estigma; a pessoa nunca é tratada como paisagem.`,
    narrative: 'Espinha: EXPEDIÇÃO por territórios; o fármaco é um viajante com horário de chegada (entra, circula, chega, age, vai embora) e a variável de toda aula é o TEMPO DE CHEGADA. Um paciente-fio por território, em 1ª pessoa breve e com dignidade ("ficção didática"). Abertura: embarque sem fala, a pessoa antes do diagnóstico, voto de mecanismo. Fechamento: diário de bordo e aposta da turma. Sem número sem fonte, sem método de autolesão, sem convulsão realista nem luz piscando.',
    image: 'Duas famílias de imagem. PAISAGEM: documentário científico, cena bioluminescente do circuito/receptor na cor do território, fundo escuro, microdetalhe. PESSOA: retrato sóbrio e respeitoso, luz natural, rotina cotidiana (sem sofrimento teatral, sem autolesão). Hiperrealista, quadro cheio 16:9, sem nenhum texto, cerca de 40% de área calma para texto.',
    frame: 'IMAGEM A 100% (palco): <img> preenche a área do slide (posição absoluta, inset:0, object-fit:cover), com vidro escuro sobre ela para texto; o texto vai sobre a parte vazia da imagem e o título sai de cima do rosto, se houver pessoa.'
  }
};

export function resolveStyle(key) {
  return LESSON_STYLES[key] ? { key, ...LESSON_STYLES[key] } : { key: DEFAULT_STYLE, ...LESSON_STYLES[DEFAULT_STYLE] };
}

// Lista enxuta para o cliente (seletor do modal).
export function listStyles() {
  return Object.entries(LESSON_STYLES).map(([key, s]) => ({ key, label: s.label, hint: s.hint }));
}
