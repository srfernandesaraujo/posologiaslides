// Estilo da aula no gerador de IA (espelha server/services/lessonStyles.js e os
// estilos da skill de revisão de aulas). Define identidade visual, narrativa do
// roteiro e o tipo de imagem das ilustrações. A escolha fica neste navegador.
export const LESSON_STYLE_OPTIONS = [
  { value: 'padrao', label: 'Padrão (escuro sóbrio)', hint: 'Uso geral: fundo escuro azulado, ciano, imagem hiperrealista de documentário.' },
  { value: 'plantao', label: 'Traço e Plantão (Unidade 2)', hint: 'Dor, inflamação, infecção. Uma noite de plantão, imagem a 100% com câmera, ciano e âmbar.' },
  { value: 'ponto-de-ajuste', label: 'Ponto de Ajuste (Unidade 1)', hint: 'Doença crônica que regula uma variável medida. Retornos no tempo, tema claro, imagem de estúdio em prancha.' },
  { value: 'expedicao', label: 'Expedição (Unidade 3, provisório)', hint: 'Saúde mental: circuito, receptor, tempo de chegada. Território por cor, paisagem ou retrato.' }
];

const KEY = 'posologia.lessonStyle';

export function getLessonStyle() {
  try {
    const v = localStorage.getItem(KEY);
    return LESSON_STYLE_OPTIONS.some((o) => o.value === v) ? v : 'padrao';
  } catch {
    return 'padrao';
  }
}

export function setLessonStyle(value) {
  try {
    localStorage.setItem(KEY, value);
  } catch {
    // localStorage indisponível: a escolha só vale nesta sessão.
  }
}
