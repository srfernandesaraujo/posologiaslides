// Importação de slides com "console de votação por mão levantada" (o componente
// <div class="vc"> dos decks gerados pela skill de aula): o slide chega com a
// <div class="vc"> vazia e as perguntas ficam como dado JS dentro do <script>
// (window.AULA.quiz para pré/pós-teste, window.AULA.quizzes[set] para os demais).
// Aqui lemos esse dado SEM executar o JS colado (parser próprio de literais) e
// o convertemos no Quiz ao Vivo do sistema (slide.quizQuestions), pra o aluno
// votar pelo celular via QR code.

const LETTERS = ['A', 'B', 'C', 'D'];
// class="vc" como token exato de classe (não casa vc-bar, vc-q... nem trechos de script).
const VC_CLASS = String.raw`class\s*=\s*(?:"(?:[^"]*\s)?vc(?:\s[^"]*)?"|'(?:[^']*\s)?vc(?:\s[^']*)?')`;

// ---------------------------------------------------------------------------
// Parser mínimo de literais JS (objetos, arrays, strings, números, true/false/
// null, comentários, vírgula sobrando). Qualquer coisa fora disso (variável,
// chamada de função, template com ${}) lança erro — quem chama trata como
// "não detectado" em vez de adivinhar.
// ---------------------------------------------------------------------------
function parseJsLiteral(src, start) {
  let i = start;
  const fail = (msg) => { throw new Error(`${msg} (pos ${i})`); };

  function skip() {
    for (;;) {
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src.startsWith('//', i)) { while (i < src.length && src[i] !== '\n') i++; continue; }
      if (src.startsWith('/*', i)) { const e = src.indexOf('*/', i + 2); if (e < 0) fail('comentário aberto'); i = e + 2; continue; }
      return;
    }
  }

  function str() {
    const q = src[i++];
    let out = '';
    while (i < src.length && src[i] !== q) {
      const ch = src[i++];
      if (ch === '\\') {
        const n = src[i++];
        if (n === 'n') out += '\n';
        else if (n === 't') out += '\t';
        else if (n === 'u') { out += String.fromCharCode(parseInt(src.slice(i, i + 4), 16)); i += 4; }
        else if (n === 'x') { out += String.fromCharCode(parseInt(src.slice(i, i + 2), 16)); i += 2; }
        else if (n === '\n') { /* continuação de linha */ }
        else out += n;
      } else {
        if (q === '`' && ch === '$' && src[i] === '{') fail('template com interpolação');
        out += ch;
      }
    }
    if (src[i] !== q) fail('string aberta');
    i++;
    return out;
  }

  function value() {
    skip();
    const ch = src[i];
    if (ch === '[') {
      i++;
      const arr = [];
      for (;;) {
        skip();
        if (src[i] === ']') { i++; return arr; }
        arr.push(value());
        skip();
        if (src[i] === ',') i++;
        else if (src[i] !== ']') fail('esperava , ou ]');
      }
    }
    if (ch === '{') {
      i++;
      const obj = {};
      for (;;) {
        skip();
        if (src[i] === '}') { i++; return obj; }
        let key;
        if (src[i] === '"' || src[i] === "'") key = str();
        else {
          const m = /^[A-Za-z_$][\w$]*|^\d+/.exec(src.slice(i, i + 80));
          if (!m) fail('chave inválida');
          key = m[0]; i += key.length;
        }
        skip();
        if (src[i] !== ':') fail('esperava :');
        i++;
        obj[key] = value();
        skip();
        if (src[i] === ',') i++;
        else if (src[i] !== '}') fail('esperava , ou }');
      }
    }
    if (ch === '"' || ch === "'" || ch === '`') return str();
    const m = /^(-?\d+(\.\d+)?|true|false|null)(?![\w$])/.exec(src.slice(i, i + 40));
    if (!m) fail('valor não literal');
    i += m[0].length;
    return m[1] === 'true' ? true : m[1] === 'false' ? false : m[1] === 'null' ? null : Number(m[1]);
  }

  return value();
}

// Acha `<marcador> = <literal>` (ou `chave: <literal>`) no texto e devolve o literal já lido.
function readLiteralAfter(html, regex) {
  const m = regex.exec(html);
  if (!m) return null;
  try {
    return parseJsLiteral(html, m.index + m[0].length);
  } catch {
    return null;
  }
}

function readQuizData(html, set) {
  if (set) {
    // Objeto `quizzes: { chave: [...] }` (dentro de window.AULA) ou `AULA.quizzes = {...}`.
    const all = readLiteralAfter(html, /\bquizzes\s*[:=]\s*(?=\{)/);
    return all && Array.isArray(all[set]) ? all[set] : null;
  }
  const q = readLiteralAfter(html, /\bAULA\.quiz\s*=\s*(?=\[)/) || readLiteralAfter(html, /(?<![\w.])quiz\s*:\s*(?=\[)/);
  return Array.isArray(q) ? q : null;
}

// Converte uma pergunta do formato do deck ({q, o:[...], c, w}) no formato de slide.quizQuestions.
function toQuizQuestion(raw, index, prePost, uniqueId) {
  const opts = Array.isArray(raw.o) ? raw.o.map(String) : [];
  const q = {
    id: uniqueId('quizq'),
    question: String(raw.q || ''),
    optionA: opts[0] || '',
    optionB: opts[1] || '',
    optionC: opts[2] || '',
    optionD: opts[3] || '',
    // c < 0 (ou ausente) = enquete sem gabarito
    correctAnswer: Number.isInteger(raw.c) && raw.c >= 0 && raw.c < 4 ? LETTERS[raw.c] : '',
    topic: ''
  };
  if (prePost) q.prePost = { phase: prePost, pair: String(index + 1), label: q.question.slice(0, 160) };
  return q;
}

// Detecta os consoles `.vc` do HTML. Devolve null quando não há nenhum, ou
// { quizQuestions, html, count, mode, set, eyebrow }, onde `html` é o mesmo
// slide com a <div class="vc"> trocada por um cartão simples (as perguntas
// agora moram em quizQuestions, abertas pelo ícone "?").
// `uniqueId` vem de slideHtmlUtils (injetado pra manter este módulo testável fora do navegador).
function importVcConsole(html, uniqueId) {
  if (!html || !new RegExp(VC_CLASS).test(html)) return null;

  // Só o primeiro .vc: um slide = um quiz (o deck de origem tem um console por slide).
  const tag = new RegExp(String.raw`<div\b[^>]*` + VC_CLASS + String.raw`[^>]*>`).exec(html);
  if (!tag) return null;
  const attr = (name) => {
    const m = new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`).exec(tag[0]);
    return m ? m[1] : '';
  };
  const set = attr('data-set');
  const mode = attr('data-mode') || (set ? '' : 'pre'); // 'pre' | 'pos' | ''
  const eyebrow = attr('data-ey');

  const data = readQuizData(html, set);
  if (!data || !data.length) return null;

  const prePost = !set && (mode === 'pre' || mode === 'pos') ? (mode === 'pos' ? 'post' : 'pre') : null;
  const quizQuestions = data
    .filter((r) => r && typeof r.q === 'string' && Array.isArray(r.o))
    .map((r, i) => toQuizQuestion(r, i, prePost, uniqueId));
  if (!quizQuestions.length) return null;

  // Troca o console (e o conteúdo opcional .vc-x, se houver) por um cartão.
  // O <div class="vc"> do deck é gerado vazio (ou com .vc-x), sem div aninhada
  // além disso; fechamos pelo balanceamento de <div>.
  const start = tag.index;
  let depth = 0;
  let end = -1;
  const re = /<(\/?)div\b[^>]*>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) { end = re.lastIndex; break; }
  }
  if (end < 0) return null;

  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const phaseLabel = prePost === 'pre' ? 'Pré-teste' : prePost === 'post' ? 'Pós-teste' : 'Votação';
  const card = `<div data-imported-vote="true" style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:0 8%;color:#e8edf7;">`
    + `<div style="font-size:15px;letter-spacing:.22em;text-transform:uppercase;opacity:.75;">${esc(eyebrow || phaseLabel)}</div>`
    + `<div style="font-size:46px;font-weight:800;line-height:1.15;">${quizQuestions.length} pergunta${quizQuestions.length > 1 ? 's' : ''}</div>`
    + `<div style="font-size:18px;opacity:.7;">Votação pelo celular (QR code) · clique no ? para abrir a pergunta</div>`
    + `</div>`;

  return {
    quizQuestions,
    html: html.slice(0, start) + card + html.slice(end),
    count: quizQuestions.length,
    mode: prePost,
    set,
    eyebrow
  };
}

// ---------------------------------------------------------------------------
// Segundo padrão: sobreposição de pergunta norteadora (<div class="pqo">):
// "Antes de começar" + alternativas A/B/C + "Mãos levantadas: cada clique soma
// uma mão" + botão "Começar", por cima de um slide de conteúdo. Aqui as
// perguntas já estão no HTML (não no JS). É enquete sem gabarito.
// Em vez de remover a sobreposição (o script do slide a consulta e quebraria),
// ela é escondida por CSS e a pergunta vira Quiz ao Vivo no próprio slide.
// ---------------------------------------------------------------------------
const PQO_CLASS = String.raw`class\s*=\s*(?:"(?:[^"]*\s)?pqo(?:\s[^"]*)?"|'(?:[^']*\s)?pqo(?:\s[^']*)?')`;

function decodeText(t) {
  return t
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
}

// Posição logo após o </div> que fecha o <div> aberto em `start`.
function findDivEnd(html, start) {
  let depth = 0;
  const re = /<(\/?)div\b[^>]*>/g;
  re.lastIndex = start;
  let m;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return re.lastIndex;
  }
  return -1;
}

function importPollOverlay(html, uniqueId) {
  const tag = new RegExp(String.raw`<div\b[^>]*` + PQO_CLASS + String.raw`[^>]*>`).exec(html);
  if (!tag) return null;
  const end = findDivEnd(html, tag.index);
  if (end < 0) return null;
  const block = html.slice(tag.index, end);

  const q = /<h3\b[^>]*>([\s\S]*?)<\/h3>/.exec(block);
  const question = q ? decodeText(q[1]) : '';
  const options = [];
  const optRe = /<button\b[^>]*>\s*<b>\s*([A-D])\s*<\/b>\s*<span>([\s\S]*?)<\/span>/g;
  let m;
  while ((m = optRe.exec(block))) options.push(decodeText(m[2]));
  if (!question || options.length < 2) return null;

  const ey = /<div\b[^>]*class\s*=\s*["'][^"']*\bpqo-k\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/.exec(block);
  const eyebrow = ey ? decodeText(ey[1]) : 'Antes de começar';

  const quizQuestions = [{
    id: uniqueId('quizq'),
    question,
    optionA: options[0] || '',
    optionB: options[1] || '',
    optionC: options[2] || '',
    optionD: options[3] || '',
    correctAnswer: '', // enquete: o slide seguinte é que responde
    topic: ''
  }];

  // Esconde a sobreposição em definitivo (vence o "display:flex" do slide e o
  // script que a reabre no 'show'); o resto do slide fica à mostra.
  // Sem a sobreposição ninguém clica em "Começar", e é esse clique que dispara o
  // evento `pqgo` que faz o conteúdo do slide entrar (animações em etapas). Por
  // isso o evento é disparado sozinho a cada abertura do slide, depois dos
  // handlers do próprio slide (setTimeout 0), que limpam o estado no 'show'.
  const autoGo = '<script data-imported-vote="true">(function(){var cs=document.currentScript,s=(cs&&cs.parentElement&&cs.parentElement.closest("section"))||(document.querySelector(".pqo")||{closest:function(){return null}}).closest("section");if(!s)return;function go(){setTimeout(function(){s.dispatchEvent(new Event("pqgo"))},0)}s.addEventListener("show",go);if(s.classList.contains("active"))go()})();<\/script>';
  const hide = '<style data-imported-vote="true">.pqo{display:none !important}</style>' + autoGo;
  return {
    quizQuestions,
    html: html.slice(0, end) + hide + html.slice(end),
    count: 1,
    mode: null,
    set: '',
    eyebrow
  };
}

// Ponto de entrada: tenta o console de votação (.vc) e depois a sobreposição (.pqo).
// Devolve null quando o HTML não tem nenhum dos dois, ou
// { quizQuestions, html, count, mode, set, eyebrow }.
export function importVotingConsole(html, uniqueId) {
  if (!html) return null;
  return importVcConsole(html, uniqueId) || importPollOverlay(html, uniqueId);
}
