import React, { useState, useRef, useEffect, useLayoutEffect } from 'react';
import PresentationViewer, { SLIDE_EDITOR_MESSAGE_SOURCE, measureIframeEdgeBackground } from './PresentationViewer';
import DrawingCanvas from './DrawingCanvas';
import PresentationControls from './PresentationControls';
import { forwardKeyToOwningSlide } from '../lib/slideKeyOwnership';
import SlideList from './SlideList';
import ActiveMethodologiesOverlay from './ActiveMethodologiesOverlay';
import MediaLibraryDrawer from './MediaLibraryDrawer';
import WidgetLibraryDrawer from './WidgetLibraryDrawer';
import SlideTemplateGallery from './SlideTemplateGallery';
import SlideTrashModal from './SlideTrashModal';
import AISingleSlideModal from './AISingleSlideModal';
import CodeSlideModal from './CodeSlideModal';
import SlideBackgroundModal from './SlideBackgroundModal';
import SlideBrandingModal from './SlideBrandingModal';
import LayoutVariationsModal from './LayoutVariationsModal';
import TableFieldEditor from './TableFieldEditor';
import RelatedPresentationPicker from './RelatedPresentationPicker';
import PresenterWindow from './PresenterWindow';
import PresentationReportModal from './PresentationReportModal';
import ShareLinkModal from './ShareLinkModal';
import RemoteControlModal from './RemoteControlModal';
import ExportModal from './ExportModal';
import PromptGeneratorModal from './PromptGeneratorModal';
import QuizQuestionsModal from './QuizQuestionsModal';
import { io } from 'socket.io-client';
import { apiFetch, API_URL } from '../lib/api';
import { getLlmChoice } from '../lib/llmChoice';
import { auth } from '../lib/firebase';
import {
  appendIntoRoot, getElementAt, removeElementAt, replaceElementAt, replaceElementInnerAt,
  moveElementAt, bringToFrontAt, sendToBackAt, regenerateElementIds, setAlignmentAt, groupWithNeighborAt, ungroupAt, isGroupedAt, getElementMeta,
  applyInteractivityBadgeToSlideHtml, removeInteractivityBadgeFromSlideHtml, hasInteractivityBadge, uniqueId,
  setAnimationEntryAt, getAnimationsAt, clearAnimationEntryAt, setAllAnimationsAt, setPositionAt, clearPositionAt, isPositionedAt,
  setCropAt, clearCropAt, isCroppedAt, setTextStyleAt, getTextStyleAt,
  hasTableAt, getTableRowsAt, setTableRowsAt,
  getSlideBackground, setSlideBackground, applyBrandingToSlideHtml, removeBrandingFromSlideHtml,
  getSlideScrollable, setSlideScrollable,
  isSlideColorInverted, setSlideColorInverted, invertColorForFilter,
  scaleSlideToCanvas, unscaleSlideFromCanvas, isSlideScaledToCanvas, getSlideScaleRatio
} from '../lib/slideHtmlUtils';
import { ANIMATION_PRESETS, ANIMATION_CATEGORIES, ANIMATION_TRIGGERS, ANIMATION_DEFAULTS } from '../lib/animationCatalog';
import { FONT_OPTIONS, TEXT_COLOR_SWATCHES, BG_COLOR_SWATCHES, GRADIENT_SWATCHES } from '../lib/fontCatalog';
import { TRANSITION_PRESETS, TRANSITION_DEFAULTS, TRANSITION_DURATION_RANGE, resolveTransition } from '../lib/transitionCatalog';
import { buildClosingSlideHtml, RELATED_LINK_MESSAGE_SOURCE } from '../lib/closingSlideTemplate';
import useCanvasFit from '../lib/useCanvasFit';
import { SLIDE_NATIVE_WIDTH, SLIDE_NATIVE_HEIGHT, LEGACY_SLIDE_WIDTH, LEGACY_SLIDE_HEIGHT, STAGE_BOTTOM_RESERVE, ZOOM_EDIT_RANGE, ZOOM_PRESENT_RANGE, ZOOM_STEP } from '../lib/canvasConstants';
import useUndoHistory from '../lib/useUndoHistory';
import useScreenWakeLock from '../lib/useScreenWakeLock';
import { isIOSFullscreenSwipeDownQuirk } from '../lib/platformQuirks';
import { useAuth } from '../context/AuthContext';
import {
  Bot, Send, Sparkles, Download, Play, Code, Image, BarChart3, Tv, Paperclip, Link as LinkIcon, X, FileText, Loader2, Puzzle, Menu, Upload,
  AlignLeft, AlignCenter, AlignRight, ArrowUp, ArrowDown, Columns2, Rows3, Pencil, Trash2, Target, Wand2, Save, PinOff, ArrowLeftRight, Undo2, Redo2, Share2, Crop,
  GitBranch, Plus, BringToFront, SendToBack, Milestone, Copy, ClipboardPaste, ClipboardCopy, Baseline, Shuffle, Table2, Palette, UserCheck, ScrollText, Maximize2, StickyNote,
  Smartphone, MousePointer2, Minus, SunMoon, HelpCircle, Move
} from 'lucide-react';

// Trackpad do controle remoto (ver RemoteControl.jsx): os deltas que chegam
// do celular já vêm em % da própria área de toque dele (não pixels crus, pra
// não depender do tamanho de tela do aparelho — ver remote_cursor_move em
// sessionSocket.js). Estes multiplicadores é que decidem o quanto isso se
// traduz em movimento real aqui — CURSOR_SENSITIVITY calibrado pra um arrasto
// de ponta a ponta da área de toque não passar muito de metade do slide de
// uma vez (controle preciso); SCROLL_SENSITIVITY só precisa "parecer" uma
// rolagem normal de página.
const CURSOR_SENSITIVITY = 2.5;
const SCROLL_SENSITIVITY = 6;

// O DOM normaliza valores de estilo ao ler de volta (cor hex vira "rgb(...)",
// aspas de font-family podem mudar) — estas duas convertem pra uma forma
// canônica só pra COMPARAR com as opções do painel "Texto" (swatch ativo,
// item selecionado no <select> de fonte); o valor de fato aplicado ao slide
// continua sendo o que `setTextStyleAt` grava, sem passar por aqui.
function colorToHex(color) {
  if (!color) return '';
  if (color.startsWith('#')) return color.toLowerCase();
  const m = color.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return '';
  const toHex = (n) => Number(n).toString(16).padStart(2, '0');
  return `#${toHex(m[1])}${toHex(m[2])}${toHex(m[3])}`;
}

function normalizeFontValue(value) {
  return (value || '').replace(/["']/g, '').trim().toLowerCase();
}

// Perguntas de um Quiz ao Vivo — sempre um array (pelo menos 1 item) uma vez
// migrado (ver ensureQuizQuestions abaixo); a pergunta/alternativas em si
// NUNCA ficam em texto dentro de slide.html (só um ícone "?" clicável, ver
// applyInteractivityBadgeToSlideHtml em slideHtmlUtils.js) — evita tanto poluir slides
// com outros conteúdos quanto o bloco de texto "perder a referência" ao ser
// arrastado/alinhado no canvas (bug da v1 anterior desta feature).
function getQuizQuestions(slide) {
  return slide?.quizQuestions?.length ? slide.quizQuestions : [];
}

// Letras (A-D) das alternativas que o professor de fato preencheu nesta
// pergunta — direto do dado, sem precisar ler/escrever nada no HTML do slide
// (era assim que getActiveQuizOptions fazia antes, quando a pergunta ainda
// virava texto real no canvas).
function getActiveQuizOptionsFromQuestion(q) {
  const letters = ['A', 'B', 'C', 'D'].filter((l) => (q?.[`option${l}`] || '').trim());
  return letters.length ? letters : ['A', 'B', 'C', 'D'];
}

// Garante que um slide de quiz tenha `quizQuestions` (migra do formato
// antigo — widget de texto no canvas + slide.correctAnswer/topic — na
// primeira vez que o slide é aberto depois desta mudança) e o ícone "?" no
// HTML. `widgetIndex`/`getElementMeta` só entram em jogo pra ler o texto de
// um widget antigo que ainda exista; slides novos não têm nada pra migrar.
function ensureQuizQuestions(slide) {
  if (slide?.quizQuestions?.length) {
    return { quizQuestions: slide.quizQuestions, html: hasInteractivityBadge(slide.html) ? slide.html : applyInteractivityBadgeToSlideHtml(slide.html, slide.quizQuestions.length) };
  }

  const widgetIndex = findLegacyQuizWidgetIndex(slide?.html);
  const meta = widgetIndex >= 0 ? getElementMeta(slide.html, widgetIndex) : null;
  const migrated = {
    id: uniqueId('quizq'),
    question: meta?.config?.question || '',
    optionA: meta?.config?.optionA || '',
    optionB: meta?.config?.optionB || '',
    optionC: meta?.config?.optionC || '',
    optionD: meta?.config?.optionD || '',
    correctAnswer: slide?.correctAnswer || '',
    topic: slide?.topic || ''
  };
  const htmlWithoutOldWidget = widgetIndex >= 0 ? removeElementAt(slide.html, widgetIndex) : slide.html;
  return { quizQuestions: [migrated], html: applyInteractivityBadgeToSlideHtml(htmlWithoutOldWidget, 1) };
}

// Acha o índice (filho direto de ".slide-root") do widget de pergunta da
// versão anterior desta feature (data-el-source="interativos:quiz-question")
// — só usada pela migração acima; slides criados depois desta mudança nunca
// têm esse widget.
function findLegacyQuizWidgetIndex(html) {
  if (!html || !html.includes('data-el-source="interativos:quiz-question"')) return -1;
  const template = document.createElement('template');
  template.innerHTML = html;
  const container = template.content.querySelector('.slide-root') || template.content;
  let el = container.querySelector('[data-el-source="interativos:quiz-question"]');
  if (!el) return -1;
  while (el.parentElement && el.parentElement !== container) {
    el = el.parentElement;
  }
  return Array.from(container.children).indexOf(el);
}

export default function PresentationEditor({ presentation, setPresentation, onOpenModal, onOpenPresentation }) {
  const { user } = useAuth();
  // Desfazer/Refazer: `commit`/`commitDebounced` substituem `setPresentation`
  // direto em todo handler que muda `presentation` (ver troca abaixo) — só
  // handlers de leitura/estado de UI (seleção, painéis abertos) continuam
  // usando os setters normais, esses não fazem parte do histórico.
  const { commit, commitDebounced, undo, redo, canUndo, canRedo } = useUndoHistory(presentation, setPresentation);
  const [activeIndex, setActiveIndex] = useState(0);
  // Qual pergunta do quiz está ATIVA pros alunos agora (ver
  // handleActivateQuizQuestion abaixo) — sempre volta pra 0 ao trocar de
  // slide, mesmo espírito do reset de `submitted` no celular do aluno. Não
  // tem relação com qual pergunta está sendo EDITADA no modal (isso é estado
  // local do próprio QuizQuestionsModal.jsx).
  const [activeQuizQuestionIndex, setActiveQuizQuestionIndex] = useState(0);
  // Abre/fecha o modal de edição das perguntas do quiz (clique no ícone "?"
  // do slide fora de apresentação, ou no botão da barra de ferramentas).
  const [quizModalOpen, setQuizModalOpen] = useState(false);
  // Clique no ícone "?" do slide revela/esconde o painel de resultados ao
  // vivo no canto (quiz, nuvem de palavras, TBL/iRAT, hotspot, distribuir
  // pontos — ver ActiveMethodologiesOverlay.jsx). Um só booleano serve pra
  // qualquer tipo porque `slide.type` é sempre um único valor por vez (o
  // dropdown de interatividade é mutuamente exclusivo) — nunca há dois
  // painéis concorrendo pelo mesmo ícone no mesmo slide.
  const [interactivityRevealed, setInteractivityRevealed] = useState(false);
  useEffect(() => {
    setActiveQuizQuestionIndex(0);
    setInteractivityRevealed(false);
    setQuizModalOpen(false);
    setShowMoveInteractivityPanel(false);
    setMoveInteractivityTargetId('');
  }, [activeIndex]);
  // Refs "sempre frescas" — usadas só por handlers que continuam depois de um
  // `await` (upload de mídia, resposta da IA no chat): a variável `presentation`/
  // `activeIndex` capturada por closure nesses handlers é a versão de QUANDO
  // o handler começou, não a atual. Se o usuário inserir/editar outros slides
  // por outro caminho (síncrono) enquanto isso, commitar `{ ...presentation,
  // slides: X }` construído a partir da closure antiga sobrescreve — e
  // descarta — essas mudanças concorrentes (bug relatado: slides recém-
  // inseridos, e até um slide preexistente, somem depois do autosave). Ler
  // destas refs no momento do commit em vez da variável capturada resolve,
  // sem afetar handlers síncronos (a ref já está em dia nesse caso).
  const presentationRef = useRef(presentation);
  const activeIndexRef = useRef(activeIndex);
  useEffect(() => { presentationRef.current = presentation; }, [presentation]);
  useEffect(() => { activeIndexRef.current = activeIndex; }, [activeIndex]);
  // Slide de encerramento virtual: exibido ao avançar a partir do último
  // slide real, nunca é gravado em presentation.slides (ver handleNext /
  // currentSlide abaixo).
  const [atClosingSlide, setAtClosingSlide] = useState(false);
  const [closingQuote, setClosingQuote] = useState(null);
  const [closingQuoteLoading, setClosingQuoteLoading] = useState(false);
  const [activeTool, setActiveTool] = useState('pointer');
  const [activeColor, setActiveColor] = useState('#ef4444');
  const [clearTrigger, setClearTrigger] = useState(0);
  // Modo destaque: liga/desliga independente das ferramentas de desenho —
  // só tem efeito de verdade em apresentação real (ver spotlightEnabled
  // passado a PresentationViewer abaixo), mas fica "armado" mesmo editando.
  const [spotlightOn, setSpotlightOn] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showCodeEditor, setShowCodeEditor] = useState(false);
  const [isMediaDrawerOpen, setIsMediaDrawerOpen] = useState(false);
  const [isWidgetDrawerOpen, setIsWidgetDrawerOpen] = useState(false);
  const [showBranchPanel, setShowBranchPanel] = useState(false);
  // Painel "Mover atividade" (ver handleMoveInteractivity abaixo) — deixa
  // levar quiz/nuvem/TBL/hotspot/pontos deste slide pra outro sem perder os
  // dados, pra poder apagar/atualizar o conteúdo deste slide depois sem
  // perder a interatividade configurada nele.
  const [showMoveInteractivityPanel, setShowMoveInteractivityPanel] = useState(false);
  const [moveInteractivityTargetId, setMoveInteractivityTargetId] = useState('');
  // A barra de ferramentas rola HORIZONTALMENTE (overflowX:'auto' na linha
  // dos botões) — por uma regra do próprio CSS, isso converte o overflow-y
  // dela (deixado no padrão "visible") pra "auto" também, então um painel
  // position:absolute normal dentro dela fica cortado por baixo (some sem
  // erro nenhum, só não aparece — foi o bug relatado pelo usuário). Em vez
  // de position:absolute relativo ao botão, calcula a posição em tela
  // (position:fixed) no clique, escapando desse corte.
  const moveInteractivityBtnRef = useRef(null);
  const [moveInteractivityPanelPos, setMoveInteractivityPanelPos] = useState({ top: 0, left: 0 });
  const [isReportOpen, setIsReportOpen] = useState(false);
  // true quando o relatório foi aberto automaticamente ao chegar no slide de
  // encerramento (ver handleNext) — nesse caso o modal chama POST /:pin/end
  // (ranking + desempenho por assunto); false no clique manual do ícone
  // "Relatórios da sessão", que mantém o GET /:pin/report básico de sempre.
  const [reportFinalize, setReportFinalize] = useState(false);
  const [isShareOpen, setIsShareOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [promptGeneratorOpen, setPromptGeneratorOpen] = useState(false);
  const [showPresenterWindow, setShowPresenterWindow] = useState(false);
  // Painel de anotações do apresentador (como o painel de notas do
  // PowerPoint), embaixo do canvas — fechado por padrão pra não encolher o
  // slide em telas mais baixas logo de cara; o usuário liga quando precisa.
  const [notesPanelOpen, setNotesPanelOpen] = useState(false);
  // Em telas compactas (≤1024px), a lista de slides e o chat de IA viram
  // gavetas off-canvas em vez de colunas fixas — abertas/fechadas por aqui.
  const [mobileSlideListOpen, setMobileSlideListOpen] = useState(false);
  // Galeria de templates (ver SlideTemplateGallery) — `templateInsertIndex`
  // guarda onde o slide escolhido deve entrar (fim da lista ou logo após uma
  // miniatura específica), decidido no momento em que a galeria é aberta.
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false);
  const [templateInsertIndex, setTemplateInsertIndex] = useState(0);
  // Lixeira de slides desta apresentação (ver SlideTrashModal) — os slides
  // apagados ficam em `presentation.trashedSlides` até serem restaurados ou
  // apagados de vez, salvos junto do resto no mesmo autosave.
  const [slideTrashOpen, setSlideTrashOpen] = useState(false);
  // Modal "Novo Slide com IA" (ver AISingleSlideModal) — reaproveita
  // `templateInsertIndex` acima pra guardar onde o slide gerado deve entrar.
  const [aiSingleSlideOpen, setAiSingleSlideOpen] = useState(false);
  // Modal "Novo Slide por Código" (ver CodeSlideModal)
  const [codeSlideOpen, setCodeSlideOpen] = useState(false);
  // Modais de Fundo de Slide e Informações Identificadoras (Branding)
  const [slideBgModalOpen, setSlideBgModalOpen] = useState(false);
  const [slideBrandingModalOpen, setSlideBrandingModalOpen] = useState(false);
  // Modal "Trocar Layout" (ver LayoutVariationsModal) — sempre escopado ao
  // elemento selecionado no momento em que abre (mesmo `selectedEl` da barra
  // de ação), não precisa de índice próprio.
  const [layoutVariationsOpen, setLayoutVariationsOpen] = useState(false);
  // Modal "Editar tabela" — mesma ideia, escopado ao `selectedEl` atual;
  // edita o PRIMEIRO <table> dentro do elemento (ver hasTableAt/getTableRowsAt/
  // setTableRowsAt), funciona mesmo em elementos sem metadado de catálogo
  // (ex.: tabela dentro de um template escrito à mão).
  const [tableEditOpen, setTableEditOpen] = useState(false);
  const [tableDraft, setTableDraft] = useState('');
  // Só recarrega o rascunho quando o modal ABRE (não a cada render enquanto
  // fica aberto) — senão qualquer novo render do componente pai (não raro,
  // já que `currentSlide.html` muda a cada tecla se algo mais estivesse
  // editando ao mesmo tempo) apagaria as edições feitas na grade.
  useEffect(() => {
    if (tableEditOpen && selectedEl) {
      setTableDraft(getTableRowsAt(currentSlide.html, selectedEl.index) || '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableEditOpen]);
  // Aula relacionada (ver RelatedPresentationPicker) — link mostrado no slide
  // de encerramento virtual, guardado como relatedPresentationId/Title direto
  // no objeto `presentation` (persistido pelo autosave normal).
  const [relatedPickerOpen, setRelatedPickerOpen] = useState(false);
  // Copiar/colar elemento entre slides — guarda o outerHTML exato do elemento
  // copiado (inclui data-el-source/config, posição livre, recorte, animação,
  // já que tudo isso vive como atributo/estilo no próprio nó de topo). Fica só
  // em memória (React state): não precisa sobreviver a um recarregamento de
  // página pra atender o pedido ("copiar de um slide, colar em outro").
  const [elementClipboard, setElementClipboard] = useState(null);
  // Igual acima, mas guarda a lista de entradas de `data-el-anim` de um
  // elemento (ver getAnimationsAt) pra "copiar animação de um objeto, colar
  // em outro" — inclusive entre slides diferentes, mesmo espírito.
  const [animationClipboard, setAnimationClipboard] = useState(null);
  // Chat de IA: painel flutuante que só aparece quando aberto (não é mais só
  // uma gaveta mobile — em qualquer largura de tela ele fica escondido até
  // ser aberto por este botão ou por "Editar este elemento com IA").
  const [chatOpen, setChatOpen] = useState(false);
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const handleSaveTitle = () => {
    setIsEditingTitle(false);
    if (titleDraft.trim() && titleDraft.trim() !== presentation?.title) {
      commit({ ...presentation, title: titleDraft.trim() });
    }
  };

  // Elemento de topo selecionado no slide (clique dentro do iframe editável)
  // — { index, scope, rect } | null. `scope` distingue filhos de ".slide-root"
  // dos de <body> direto (slides sem ".slide-root", ex. slide em branco novo).
  const [selectedEl, setSelectedEl] = useState(null);
  // Elemento pré-carregado no WidgetLibraryDrawer pra edição de campos (reabrir
  // o mesmo formulário de configuração usado na inserção original).
  const [editingWidgetContext, setEditingWidgetContext] = useState(null);
  // Quando setado, a próxima mensagem do chat de IA edita só este elemento
  // (envia o fragmento, não o slide inteiro) — ver handleSendChatMessage.
  const [chatScope, setChatScope] = useState(null);
  // Painel "Animar" do elemento selecionado — aberto/fechado + duração/atraso
  // configurados no momento (pré-preenchidos com a animação já aplicada, se houver).
  const [animPanelOpen, setAnimPanelOpen] = useState(false);
  // Painel "Texto" (cor da fonte + família) do elemento selecionado — mesmo
  // espírito do animPanelOpen: persiste ao trocar de elemento dentro do mesmo
  // slide, reseta ao desselecionar/trocar de slide/desfazer.
  const [textStylePanelOpen, setTextStylePanelOpen] = useState(false);
  // Modo de recorte (aparar bordas) do elemento selecionado — troca as alças
  // de redimensionar por 4 alças de borda no palco (ver PresentationViewer/
  // buildEditorScript). Mesmo espírito do animPanelOpen: persiste ao trocar
  // de elemento selecionado dentro do mesmo slide, reseta ao desselecionar
  // ou trocar de slide (ver handleMessage/'deselect' e o efeito de troca de
  // slide mais abaixo).
  const [cropMode, setCropMode] = useState(false);
  const [hotspotUploading, setHotspotUploading] = useState(false);
  const [hotspotUploadError, setHotspotUploadError] = useState('');
  const [animDuration, setAnimDuration] = useState(ANIMATION_DEFAULTS.duration);
  const [animDelay, setAnimDelay] = useState(ANIMATION_DEFAULTS.delay);
  const [animTrigger, setAnimTrigger] = useState(ANIMATION_DEFAULTS.trigger);
  // Categoria (Entrada/Ênfase/Saída) exibida no momento no painel "Animar" —
  // só filtra quais presets aparecem no grid; duração/atraso/gatilho exibidos
  // são os da entrada JÁ APLICADA nessa categoria (elemento pode ter uma
  // entrada por categoria ao mesmo tempo, ver ANIMATION_CATEGORIES). Ver
  // useEffect abaixo (sincroniza ao selecionar um elemento novo) e
  // handleSelectAnimCategory (sincroniza ao trocar de aba).
  const [animCategory, setAnimCategory] = useState('entrance');
  // Painel "Transição" do slide atual (como este slide entra em cena) —
  // aberto/fechado igual ao painel "Animar" de elemento, mas em escopo de slide.
  const [transitionPanelOpen, setTransitionPanelOpen] = useState(false);
  // Editor de HTML bruto do elemento selecionado — alternativa ao "Editar
  // campos" pra elementos sem metadado de catálogo (títulos, texto solto,
  // diagramas/gráficos escritos direto pela IA na geração do slide), que por
  // não terem vindo da gaveta "Inserir Conteúdo" não têm um formulário
  // estruturado pra reabrir. String com o HTML em edição quando aberto, null
  // quando fechado.
  const [elementHtmlDraft, setElementHtmlDraft] = useState(null);

  // Sockets & PIN para sessão ao vivo
  const [socket, setSocket] = useState(null);
  const [pin, setPin] = useState('849201');
  // Turmas do professor (ver TurmasModal.jsx) — carregadas uma vez pro
  // seletor no painel de QR Code (ActiveMethodologiesOverlay), e a turma
  // escolhida pra ESTA sessão ao vivo (null = sem turma, comportamento de
  // sempre: aluno só digita nome, sem checagem de e-mail). A sessão em si já
  // nasce automaticamente ao abrir o editor (ver create_session abaixo),
  // antes do professor decidir — por isso um evento à parte (set_session_turma)
  // em vez de virar parâmetro de create_session.
  const [turmas, setTurmas] = useState([]);
  const [selectedTurmaId, setSelectedTurmaId] = useState('');

  // Vínculo com uma Palestra do outro sistema (vision-to-voice-engine, ver
  // server/services/talkBridge.js): as perguntas interativas daqui viram
  // enquetes de lá, e cada resposta do aluno é espelhada pra análise. Mão
  // única — a apresentação continua mostrando tudo ao vivo como sempre.
  const [talkLink, setTalkLink] = useState(null); // { slug, title, pollCount } | null
  const [talkBridgeConfigured, setTalkBridgeConfigured] = useState(true);
  const [talkBusy, setTalkBusy] = useState(false);
  const [talkMsg, setTalkMsg] = useState('');

  // Lista de perguntas "espelháveis" dos slides atuais. `key` é estável (id do
  // slide + id da pergunta) pra re-sincronizar sem duplicar enquetes;
  // slideIndex/questionIndex/responseType dizem ao servidor de qual resposta
  // ao vivo (submit_response) cada enquete é.
  const buildTalkQuestions = () => {
    const out = [];
    (presentation.slides || []).forEach((slide, slideIndex) => {
      if (slide.type === 'quiz') {
        getQuizQuestions(slide).forEach((q, questionIndex) => {
          const letters = getActiveQuizOptionsFromQuestion(q);
          if (!(q.question || '').trim()) return;
          out.push({
            key: `${slide.id}:${q.id || questionIndex}`, slideIndex, questionIndex, responseType: 'quiz', kind: 'choice',
            question: q.question.trim(), letters, options: letters.map((l) => (q[`option${l}`] || l).trim())
          });
        });
      }
      if (slide.type === 'wordcloud' && (slide.wordcloudConfig?.question || '').trim()) {
        out.push({ key: `${slide.id}:wc`, slideIndex, questionIndex: 0, responseType: 'wordcloud', kind: 'word', question: slide.wordcloudConfig.question.trim(), options: [] });
      }
      const branchTexts = (slide.branches || []).map((b, i) => (b.optionText || '').trim() || `Opção ${i + 1}`);
      if ((slide.branches || []).filter((b) => (b.optionText || '').trim()).length >= 2) {
        out.push({ key: `${slide.id}:branch`, slideIndex, questionIndex: 0, responseType: 'branch', kind: 'choice', question: (slide.title || '').trim() || 'Trilha de decisão', options: branchTexts });
      }
    });
    return out;
  };

  const syncTalkLink = async (slug, { silent = false } = {}) => {
    if (!presentation.id) { setTalkMsg('Salve a apresentação antes de conectar.'); return; }
    setTalkBusy(true);
    if (!silent) setTalkMsg('');
    try {
      const res = await apiFetch(`/api/talk-link/${presentation.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, questions: buildTalkQuestions() })
      });
      const data = await res.json();
      if (!res.ok) { if (!silent) setTalkMsg(data.error || 'Falha ao conectar.'); return; }
      setTalkLink(data.link);
      if (!silent) setTalkMsg(`${data.link.pollCount} pergunta(s) enviada(s) à palestra.`);
    } catch {
      if (!silent) setTalkMsg('Sem conexão com o servidor.');
    } finally {
      setTalkBusy(false);
    }
  };

  const disconnectTalk = async () => {
    if (!presentation.id) return;
    setTalkBusy(true);
    try {
      await apiFetch(`/api/talk-link/${presentation.id}`, { method: 'DELETE' });
      setTalkLink(null);
      setTalkMsg('');
    } finally {
      setTalkBusy(false);
    }
  };

  // Carrega o vínculo existente e re-sincroniza em silêncio uma vez ao abrir o
  // editor — assim as perguntas editadas/reordenadas desde a última vez já
  // chegam certas na palestra antes de a sessão ao vivo começar.
  useEffect(() => {
    if (!presentation.id) return;
    let cancelled = false;
    apiFetch(`/api/talk-link/${presentation.id}`)
      .then((r) => r.json())
      .then((data) => {
        if (cancelled || !data.success) return;
        setTalkBridgeConfigured(data.configured);
        setTalkLink(data.link);
        if (data.link && data.configured) syncTalkLink(data.link.slug, { silent: true });
      })
      .catch(() => {});
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation.id]);

  useEffect(() => {
    apiFetch('/api/turmas')
      .then((res) => res.json())
      .then((data) => { if (data.success) setTurmas(data.turmas); })
      .catch(() => {}); // seletor de turma só fica vazio — não é crítico pro editor funcionar
  }, []);

  // Avisa o servidor sempre que a turma escolhida mudar — pin/socket podem
  // ainda não existir no primeiro render (a sessão leva um instante pra ser
  // criada, ver create_session abaixo), então este efeito roda de novo
  // assim que qualquer um dos três mudar, não só selectedTurmaId.
  useEffect(() => {
    if (!socket || !pin) return;
    socket.emit('set_session_turma', { pin, turmaId: selectedTurmaId || null });
  }, [socket, pin, selectedTurmaId]);

  const [remoteControlOpen, setRemoteControlOpen] = useState(false);
  // Amplia o painel de QR Code/resultados ao vivo (ActiveMethodologiesOverlay)
  // pra turma ver melhor — ver botão dedicado dentro do próprio overlay.
  const [overlayExpanded, setOverlayExpanded] = useState(false);
  // handleNext/handlePrev são recriadas a cada render (fecham sobre
  // activeIndex/presentation atuais) — o listener de 'remote_navigate' vive
  // dentro do useEffect que cria o socket, que só roda de novo quando
  // presentation.title muda, então chamaria sempre a versão do PRIMEIRO
  // render sem essas refs (index/slides desatualizados assim que o
  // apresentador avançasse um slide). As refs são realinhadas a cada render
  // no useEffect logo abaixo da definição de handleNext/handlePrev.
  const handleNextRef = useRef(() => {});
  const handlePrevRef = useRef(() => {});
  const handleZoomInRef = useRef(() => {});
  const handleZoomOutRef = useRef(() => {});

  // Trackpad do controle remoto (ver RemoteControl.jsx): posição do cursor
  // virtual, em % do canvas nativo (0-100), null enquanto o celular não
  // mandou nenhum movimento ainda — só aparece em tela cheia (ver JSX do
  // overlay). `stageIframeRef` aponta pro <iframe> do slide sendo exibido
  // agora (mesmo PresentationViewer usado em edição e apresentação, ver
  // `ref={stageIframeRef}` mais abaixo) — usado tanto pra simular o clique
  // (elementFromPoint + dispatchEvent) quanto pra rolar o documento do slide.
  const stageIframeRef = useRef(null);
  const [remoteCursor, setRemoteCursor] = useState(null);
  const remoteCursorRef = useRef(null);
  useEffect(() => { remoteCursorRef.current = remoteCursor; }, [remoteCursor]);

  // Chat com IA
  const [chatMessages, setChatMessages] = useState([
    { sender: 'ai', text: 'Olá! Sou seu assistente de IA. Selecione um slide e me peça para alterar cores, adicionar gráficos, simuladores ou novos conteúdos!' }
  ]);
  const [chatInput, setChatInput] = useState('');
  // Auto-cresce o campo de instrução (textarea) conforme o texto ganha linhas
  // — ver useEffect logo abaixo, que recalcula a altura toda vez que
  // `chatInput` muda (digitação OU limpeza programática ao enviar).
  const chatInputRef = useRef(null);
  const CHAT_INPUT_MAX_HEIGHT = 140;
  const [chatLoading, setChatLoading] = useState(false);
  const [chatAttachments, setChatAttachments] = useState([]);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [attachLinkUrl, setAttachLinkUrl] = useState('');
  const [attachLoading, setAttachLoading] = useState(false);

  // Canvas nativo fixo (1920x1080) escalado via CSS transform pra caber na
  // caixa real do palco — mesma matemática de layout em edição e apresentação
  // (só o multiplicador `scale` muda entre os dois modos). `bottomReserve`
  // garante uma faixa inferior sempre livre pra PresentationControls nunca
  // ficar atrás do conteúdo do slide.
  // Já foi tentado deixar a barra flutuante SOBREPOR o slide em tela cheia
  // (sem reserva nenhuma), mas slides densos (dashboards com conteúdo até a
  // borda de baixo, ex. relatado pelo usuário) tinham a última linha
  // coberta pela barra de forma incômoda — voltou a reservar espaço sempre.
  // A faixa reservada mostra a cor de fundo REAL do slide (ver stageBg/
  // measureIframeEdgeBackground abaixo), não mais o preto fixo do CSS.
  const { outerRef: stageRef, scale: canvasScale } = useCanvasFit(SLIDE_NATIVE_WIDTH, SLIDE_NATIVE_HEIGHT, { bottomReserve: STAGE_BOTTOM_RESERVE });
  const chatMessagesRef = useRef(null);

  // Cor de fundo REAL do slide atual, medida ao vivo no DOM do iframe (ver
  // measureIframeEdgeBackground em PresentationViewer.jsx) assim que ele
  // termina de renderizar (onReady, repassado pro <PresentationViewer>
  // abaixo) — usada só em tela cheia, pra colorir a faixa reservada
  // (STAGE_BOTTOM_RESERVE) igual o fundo de verdade do slide em vez do
  // preto fixo da caixa. Medir ao vivo (em vez de ler o HTML bruto do
  // slide) é o que funciona pra QUALQUER slide, inclusive os que definem a
  // cor via CSS customizado embutido (não via style inline de .slide-root,
  // onde uma tentativa anterior falhava). null = ainda não mediu (ou não
  // achou nada opaco) — nesse caso cai pro CSS padrão da caixa.
  const [stageBg, setStageBg] = useState(null);
  const handleStageReady = () => {
    const raw = measureIframeEdgeBackground(stageIframeRef.current);
    if (!raw) { setStageBg(null); return; }
    setStageBg(isSlideColorInverted(currentSlide.html) ? invertColorForFilter(raw) : raw);
  };

  // Zoom manual (multiplicador em cima de canvasScale — ver ZOOM_EDIT_RANGE/
  // ZOOM_PRESENT_RANGE em canvasConstants.js): estado de UI pura, nunca entra
  // no histórico de desfazer/refazer. `scrollOffset` acompanha a rolagem do
  // `.zoom-scrollport` (novo wrapper, ver JSX abaixo) só pra manter a barra de
  // ação do elemento selecionado alinhada — a navegação em si (arrastar a
  // visão) é rolagem nativa do navegador, sem nenhum código de arraste.
  const [zoom, setZoom] = useState(1);
  const [scrollOffset, setScrollOffset] = useState({ top: 0, left: 0 });
  const zoomScrollportRef = useRef(null);
  const effectiveScale = canvasScale * zoom;

  const clampZoom = (z) => {
    const [min, max] = isFullscreen ? ZOOM_PRESENT_RANGE : ZOOM_EDIT_RANGE;
    return Math.min(max, Math.max(min, z));
  };
  // Diferencia zoom escolhido pelo USUÁRIO (botões, pinça/roda, controle
  // remoto) de zoom aplicado automaticamente por "Ajustar tamanho" (ver
  // useEffect mais abaixo) — sem isto, o zoom automático de um slide
  // marcado "vazava" pros slides seguintes (que nunca pediram ampliação),
  // porque o zoom sempre carrega entre slides de propósito (pedido
  // explícito do usuário antes, ver comentário do efeito de reset abaixo) e
  // não havia como saber se o valor atual era uma escolha manual (deveria
  // continuar) ou só uma ampliação automática que ficou pra trás (deveria
  // voltar a 1 ao chegar num slide sem a marca) — relatado ao vivo:
  // afetava a apresentação inteira, não só o slide marcado.
  const manualZoomRef = useRef(false);
  const handleZoomIn = () => { manualZoomRef.current = true; setZoom((z) => clampZoom(z + ZOOM_STEP)); };
  const handleZoomOut = () => { manualZoomRef.current = true; setZoom((z) => clampZoom(z - ZOOM_STEP)); };
  const handleZoomReset = () => { manualZoomRef.current = true; setZoom(1); };

  // Recentraliza a rolagem quando o zoom muda (botões +/-, gesto de
  // pinça/roda em apresentação) — sem isto, `.zoom-sizer` cresce mas o
  // scrollLeft/scrollTop fica no mesmo valor em pixels de antes, então o
  // ponto que estava no centro da tela passa a ficar cada vez mais perto do
  // canto superior esquerdo conforme amplia (o conteúdo parece "fugir" pro
  // canto em vez de crescer a partir do centro). Guarda o `effectiveScale`
  // anterior numa ref pra calcular a razão de crescimento e escalar a
  // posição de rolagem na mesma proporção, mantendo o mesmo ponto do slide
  // centralizado na tela antes e depois da mudança. useLayoutEffect (não
  // useEffect) pra aplicar antes do navegador pintar o novo tamanho, sem
  // o "pulo" de um frame com a rolagem ainda desatualizada.
  //
  // nextRecenterModeRef: usado pelo useEffect de "Ajustar tamanho" mais
  // abaixo pra trocar o comportamento desta recentralização quando o zoom
  // muda por causa da preferência do slide, não de um gesto do usuário —
  // "preservar o centro da visão ATUAL" (comportamento padrão, null) faz
  // sentido pra pinça (a pessoa já está olhando pra algo específico), mas
  // não faz sentido logo que um slide carrega (a rolagem acabou de voltar
  // pro canto 0,0) — preservar o centro dali deslocava a visão e cortava a
  // borda esquerda/de cima (relatado ao vivo). 'center-content' centraliza
  // no MEIO do conteúdo inteiro em vez de preservar posição nenhuma —
  // usado ao entrar num slide com zoom automático, pra sempre abrir
  // centralizado (pedido explícito do usuário) em vez de encostado num
  // canto com toda a sobra de um lado só.
  const nextRecenterModeRef = useRef(null);
  const prevEffectiveScaleRef = useRef(effectiveScale);
  useLayoutEffect(() => {
    const port = zoomScrollportRef.current;
    if (nextRecenterModeRef.current === 'center-content') {
      nextRecenterModeRef.current = null;
      if (port) {
        port.scrollLeft = Math.max(0, (port.scrollWidth - port.clientWidth) / 2);
        port.scrollTop = Math.max(0, (port.scrollHeight - port.clientHeight) / 2);
      }
      prevEffectiveScaleRef.current = effectiveScale;
      return;
    }
    const prevScale = prevEffectiveScaleRef.current;
    if (port && prevScale && Math.abs(prevScale - effectiveScale) > 0.0001) {
      const ratio = effectiveScale / prevScale;
      const centerX = port.scrollLeft + port.clientWidth / 2;
      const centerY = port.scrollTop + port.clientHeight / 2;
      port.scrollLeft = Math.max(0, centerX * ratio - port.clientWidth / 2);
      port.scrollTop = Math.max(0, centerY * ratio - port.clientHeight / 2);
    }
    prevEffectiveScaleRef.current = effectiveScale;
  }, [effectiveScale]);

  // Arrastar-pra-navegar (ver buildZoomGestureScript em PresentationViewer)
  // TAMBÉM precisa existir aqui, fora do iframe: o script injetado só
  // intercepta arrastos que começam EM CIMA do conteúdo do slide (dentro do
  // iframe — eventos de toque lá dentro nunca borbulham pro documento pai,
  // fronteira de documento). Mas o `.zoom-scrollport` costuma sobrar mais
  // área do que o iframe cobre (o slide é 16:9 fixo; a tela do iPad quase
  // nunca é exatamente 16:9), então tem uma faixa de fundo ao redor do
  // slide ampliado que só existe no documento PAI — um arrasto que começa
  // ali nunca passava pelo fix do iframe, caía na rolagem nativa de sempre
  // e reproduzia o mesmo bug (derrubava a apresentação no iPad). Mesma
  // lógica de limiar/captura do script do iframe, só que em React puro
  // (sem os cuidados de citação de template string).
  const scrollPanStateRef = useRef({ pointerId: null, startX: 0, startY: 0, startScrollLeft: 0, startScrollTop: 0, dragging: false });
  const PAN_DRAG_THRESHOLD = 6;

  const handleScrollportPointerDown = (e) => {
    if (!isFullscreen || zoom <= 1.01) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const port = zoomScrollportRef.current;
    if (!port) return;
    scrollPanStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startScrollLeft: port.scrollLeft,
      startScrollTop: port.scrollTop,
      dragging: false
    };
  };

  const handleScrollportPointerMove = (e) => {
    const state = scrollPanStateRef.current;
    if (state.pointerId !== e.pointerId) return;
    const port = zoomScrollportRef.current;
    if (!port) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.dragging) {
      if (Math.abs(dx) < PAN_DRAG_THRESHOLD && Math.abs(dy) < PAN_DRAG_THRESHOLD) return;
      state.dragging = true;
      try { port.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
    e.preventDefault();
    port.scrollLeft = Math.max(0, state.startScrollLeft - dx);
    port.scrollTop = Math.max(0, state.startScrollTop - dy);
  };

  const handleScrollportPointerEnd = (e) => {
    const state = scrollPanStateRef.current;
    if (state.pointerId !== e.pointerId) return;
    scrollPanStateRef.current = { pointerId: null, startX: 0, startY: 0, startScrollLeft: 0, startScrollTop: 0, dragging: false };
  };

  useEffect(() => {
    let newSocket;
    let cancelled = false;

    (async () => {
      const token = auth.currentUser ? await auth.currentUser.getIdToken() : null;
      if (cancelled) return;

      newSocket = io(API_URL || window.location.origin, { auth: { token } });
      setSocket(newSocket);

      // Diagnóstico temporário (bug "2a pergunta não chega") — o socket do
      // professor nunca teve log de connect/disconnect, diferente do aluno
      // (ver StudentJoin.jsx); sem isto não tinha como saber se ele caiu
      // silenciosamente no intervalo entre perguntas.
      newSocket.on('connect', () => {
        console.log(`[quiz-debug] socket do professor conectou (id=${newSocket.id})`);
      });
      newSocket.on('disconnect', (reason) => {
        console.log(`[quiz-debug] socket do professor desconectou: ${reason}`);
      });
      newSocket.on('reconnect', (attempt) => {
        console.log(`[quiz-debug] socket do professor RECONECTOU (tentativa ${attempt}, novo id=${newSocket.id})`);
      });

      const firstSlide = presentation.slides?.[0];
      const firstSlideQuizQuestions = getQuizQuestions(firstSlide);
      const firstQuizQuestion = firstSlideQuizQuestions?.[0] || null;
      newSocket.emit('create_session', {
        presentationId: presentation.id || 'p-1',
        title: presentation.title || 'Apresentação',
        slideType: firstSlide?.type || null,
        correctAnswer: firstQuizQuestion ? (firstQuizQuestion.correctAnswer || null) : (firstSlide?.correctAnswer || null),
        topic: firstQuizQuestion ? (firstQuizQuestion.topic || null) : (firstSlide?.topic || null),
        prePost: firstQuizQuestion?.prePost || null,
        hotspotConfig: firstSlide?.hotspotConfig || null,
        pointsConfig: firstSlide?.pointsConfig || null,
        wordcloudConfig: firstSlide?.wordcloudConfig || null,
        branches: firstSlide?.branches || null,
        totalQuestions: firstSlideQuizQuestions?.length || 1,
        slideTitle: firstSlide?.title || null,
        slideNotes: firstSlide?.notes || null,
        totalSlides: presentation.slides?.length || null
      });

      newSocket.on('session_created', ({ pin: newPin }) => {
        setPin(newPin);
      });

      // Controle remoto (celular) pediu pra avançar/voltar — ver
      // RemoteControlModal/RemoteControl.jsx. Usa as refs (não handleNext/
      // handlePrev direto) porque este listener é registrado uma vez só,
      // dentro de um efeito que não roda de novo a cada troca de slide.
      newSocket.on('remote_navigate', ({ direction }) => {
        if (direction === 'next') handleNextRef.current();
        else if (direction === 'prev') handlePrevRef.current();
      });

      // Botões +/- de zoom do controle remoto (celular) — mesma ref pelo
      // mesmo motivo de handleNextRef/handlePrevRef acima: este listener é
      // registrado uma vez só (efeito roda ao montar), então chamar
      // handleZoomIn/handleZoomOut direto capturaria o `isFullscreen` de
      // quando o socket conectou (quase sempre false, antes de entrar em
      // apresentação) e sempre clamparia pro range de EDIÇÃO
      // (ZOOM_EDIT_RANGE), mesmo com o zoom pedido durante apresentação de
      // verdade — via ref sempre pega a versão mais recente da função.
      newSocket.on('remote_zoom', ({ direction }) => {
        if (direction === 'in') handleZoomInRef.current();
        else if (direction === 'out') handleZoomOutRef.current();
      });

      // Trackpad do controle remoto — modo cursor: acumula o delta recebido
      // (ver CURSOR_SENSITIVITY acima) na posição atual do cursor virtual,
      // sempre travado entre 0-100% do canvas nativo. Lido a partir do valor
      // anterior via updater function (não closure), então não precisa de
      // ref pra "current remoteCursor" aqui.
      newSocket.on('remote_cursor_move', ({ dxPercent, dyPercent }) => {
        setRemoteCursor((prev) => {
          const base = prev || { xPct: 50, yPct: 50 };
          return {
            xPct: Math.min(100, Math.max(0, base.xPct + (dxPercent || 0) * CURSOR_SENSITIVITY)),
            yPct: Math.min(100, Math.max(0, base.yPct + (dyPercent || 0) * CURSOR_SENSITIVITY))
          };
        });
      });

      // Trackpad — toque curto no modo cursor: simula um clique de verdade no
      // elemento que está embaixo do cursor virtual DENTRO do documento do
      // slide (mesma origem do app, ver PresentationViewer.jsx — por isso dá
      // pra acessar contentDocument direto). elementFromPoint usa coordenadas
      // de VIEWPORT do iframe, que é sempre 1920x1080 "de verdade" (o zoom da
      // apresentação é só um transform CSS no container de fora, não muda o
      // tamanho de layout interno do iframe) — não precisa descontar zoom
      // nem rolagem aqui.
      newSocket.on('remote_cursor_click', () => {
        const iframe = stageIframeRef.current;
        const cursor = remoteCursorRef.current;
        const doc = iframe?.contentDocument;
        if (!doc || !cursor) return;

        const x = (cursor.xPct / 100) * SLIDE_NATIVE_WIDTH;
        const y = (cursor.yPct / 100) * SLIDE_NATIVE_HEIGHT;
        const target = doc.elementFromPoint(x, y);
        if (!target) return;

        const eventInit = { bubbles: true, cancelable: true, view: iframe.contentWindow, clientX: x, clientY: y };
        target.dispatchEvent(new PointerEvent('pointerdown', eventInit));
        target.dispatchEvent(new MouseEvent('mousedown', eventInit));
        target.dispatchEvent(new PointerEvent('pointerup', eventInit));
        target.dispatchEvent(new MouseEvent('mouseup', eventInit));
        target.dispatchEvent(new MouseEvent('click', eventInit));
      });

      // Trackpad — modo rolar: aplica o delta direto no scroll de verdade.
      // Dois alvos possíveis, escolhidos pelo estado ATUAL do DOM (não por
      // uma flag de estado React capturada no fechamento deste efeito, que
      // rodou uma vez só ao conectar e ficaria obsoleta — mesmo problema que
      // handleNextRef/handlePrevRef existem pra evitar, só que aqui dá pra
      // checar direto no elemento em vez de precisar de mais uma ref):
      // 1) `.zoom-scrollport` (ver zoomScrollportRef/pan-gesture acima), se
      //    a apresentação está com ZOOM aplicado — aí o scrollport tem
      //    conteúdo maior que sua própria área visível nos dois eixos, e é
      //    isso (não o documento do slide) que precisa rolar, inclusive na
      //    HORIZONTAL (só existia arrastando com o dedo direto em cima do
      //    slide antes, ver panEnabled/buildZoomGestureScript).
      // 2) o <body> do iframe (overflow-y:auto, ver PresentationViewer.jsx),
      //    pro caso de sempre: slide mais alto que os 1080px nativos (ver
      //    data-scrollable) sem zoom nenhum aplicado — só no eixo vertical,
      //    o slide é sempre 1920px de largura fixa (overflow-x:hidden por
      //    design, nunca há o que rolar na horizontal aqui).
      newSocket.on('remote_scroll', ({ dxPercent, dyPercent }) => {
        const port = zoomScrollportRef.current;
        const isZoomedIn = port && (port.scrollWidth > port.clientWidth + 1 || port.scrollHeight > port.clientHeight + 1);
        if (isZoomedIn) {
          port.scrollLeft = Math.max(0, port.scrollLeft + (dxPercent || 0) * SCROLL_SENSITIVITY);
          port.scrollTop = Math.max(0, port.scrollTop + (dyPercent || 0) * SCROLL_SENSITIVITY);
          return;
        }

        const doc = stageIframeRef.current?.contentDocument;
        // Quem rola de verdade é o <body> (overflow-y:auto, ver
        // PresentationViewer.jsx) — o <html> tem overflow:hidden de
        // propósito ali (evita scrollbar duplicada), então
        // `document.scrollingElement` (que aponta pro <html> em modo
        // standards) NUNCA é null e o `||` abaixo nunca chegava a usar o
        // body de verdade. Corrigido: usa body primeiro.
        const scrollEl = doc?.body || doc?.scrollingElement;
        if (!scrollEl) return;
        scrollEl.scrollTop += (dyPercent || 0) * SCROLL_SENSITIVITY;
      });
    })();

    return () => {
      cancelled = true;
      if (newSocket) newSocket.close();
    };
  }, [presentation.title]);

  const currentSlide = atClosingSlide
    ? {
        title: 'Encerramento',
        html: buildClosingSlideHtml({
          presentationTitle: presentation?.title,
          userName: user?.name,
          quote: closingQuote,
          quoteLoading: !closingQuote,
          relatedPresentation: presentation?.relatedPresentationId
            ? { id: presentation.relatedPresentationId, title: presentation.relatedPresentationTitle }
            : null
        })
      }
    : presentation?.slides?.[activeIndex] || {
        title: 'Slide Inicial',
        html: '<div style="color:white; padding:2rem;">Nenhum slide gerado ainda.</div>'
      };

  // Migra pra badge um slide de quiz salvo ANTES desta mudança (widget de
  // texto no canvas em vez do ícone "?") na primeira vez que ele é aberto —
  // ver ensureQuizQuestions acima. Só roda quando falta mesmo (hasInteractivityBadge
  // falso), então não recommита nada em slides já migrados.
  useEffect(() => {
    if (atClosingSlide || !presentation?.slides?.[activeIndex]) return;
    const slide = presentation.slides[activeIndex];
    if (slide.type !== 'quiz' || hasInteractivityBadge(slide.html)) return;
    const { quizQuestions, html } = ensureQuizQuestions(slide);
    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = { ...slide, html, quizQuestions };
    commit({ ...presentation, slides: updatedSlides });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, atClosingSlide]);

  const isCurrentSlideScrollable = currentSlide ? getSlideScrollable(currentSlide.html) : false;

  const handleToggleSlideScrollable = () => {
    if (atClosingSlide || !currentSlide) return;
    const nextScrollable = !isCurrentSlideScrollable;
    const nextHtml = setSlideScrollable(currentSlide.html, nextScrollable);
    const updatedSlides = presentation.slides.map((s, idx) =>
      idx === activeIndex ? { ...s, html: nextHtml } : s
    );
    commit({ ...presentation, slides: updatedSlides });
  };

  const isCurrentSlideInverted = currentSlide ? isSlideColorInverted(currentSlide.html) : false;

  // Alterna o slide ativo entre o tema em que foi desenhado e o seu oposto
  // (claro<->escuro) — ver setSlideColorInverted em slideHtmlUtils.js: não
  // troca só o fundo (isso o botão de Paleta já faz), inverte o slide INTEIRO
  // via filtro CSS, pra ficar legível numa sala iluminada/projetor mesmo um
  // slide desenhado originalmente em tema escuro.
  const handleToggleSlideColorMode = () => {
    if (atClosingSlide || !currentSlide) return;
    const nextInverted = !isCurrentSlideInverted;
    const nextHtml = setSlideColorInverted(currentSlide.html, nextInverted);
    const updatedSlides = presentation.slides.map((s, idx) =>
      idx === activeIndex ? { ...s, html: nextHtml } : s
    );
    commit({ ...presentation, slides: updatedSlides });
  };

  const isCurrentSlideNativeScaled = currentSlide ? isSlideScaledToCanvas(currentSlide.html) : false;

  // Slide feito pro tamanho antigo do canvas (1280x720, ver LEGACY_SLIDE_*
  // acima) ficando pequeno/desconfigurado dentro do canvas atual, maior (ver
  // SLIDE_NATIVE_WIDTH/HEIGHT) — em vez de reescrever fonte/espaçamento um por
  // um, GRAVA a preferência de ampliação no slide (ver scaleSlideToCanvas) e
  // o efeito visual em si vem do zoom manual do palco (ver useEffect logo
  // abaixo de "Zoom só reseta pra 100%..." — reaproveita o mesmo mecanismo
  // da pinça/controle remoto, não mexe em nada dentro do HTML do slide).
  // Também serve como atalho geral pra aumentar a legibilidade de qualquer
  // slide (não só os migrados do canvas antigo). Clicar de novo com o slide
  // já ajustado desfaz (volta pro zoom normal).
  const handleToggleNativeScale = () => {
    if (atClosingSlide || !currentSlide) return;
    const nextHtml = isCurrentSlideNativeScaled
      ? unscaleSlideFromCanvas(currentSlide.html)
      : scaleSlideToCanvas(currentSlide.html, LEGACY_SLIDE_WIDTH, LEGACY_SLIDE_HEIGHT, SLIDE_NATIVE_WIDTH, SLIDE_NATIVE_HEIGHT);
    const updatedSlides = presentation.slides.map((s, idx) =>
      idx === activeIndex ? { ...s, html: nextHtml } : s
    );
    commit({ ...presentation, slides: updatedSlides });
  };

  // Centraliza a troca de slide ativo: atualiza o estado local e avisa a
  // sessão ao vivo (se houver) do novo índice E do tipo de interatividade
  // do slide, pra o celular do aluno já saber o que mostrar. `slidesOverride`
  // só é usado por quem acabou de `commit`ar um array novo (ex.:
  // handleMoveInteractivity) — `presentation` ainda não refletiria essa
  // mudança no mesmo tick, e sem isto o socket avisaria o tipo/config ANTIGO
  // do slide de destino (o que ele tinha ANTES da interatividade chegar).
  const emitSlideChanged = (newIndex, slidesOverride) => {
    setActiveIndex(newIndex);
    setAtClosingSlide(false);
    if (socket) {
      const slide = (slidesOverride || presentation.slides)[newIndex];
      // Slide de quiz com várias perguntas: entrar no slide sempre começa
      // pela pergunta 0 (ver reset de activeQuizQuestionIndex acima) — o
      // gabarito/assunto/opções enviados aqui são os DA PRIMEIRA pergunta;
      // as demais só ficam disponíveis quando o professor clicar "Liberar
      // próxima pergunta" (ver handleActivateQuizQuestion).
      const quizQuestions = getQuizQuestions(slide);
      const firstQuestion = quizQuestions[0] || null;
      socket.emit('slide_changed', {
        pin,
        newIndex,
        slideType: slide?.type || null,
        correctAnswer: firstQuestion?.correctAnswer || null,
        topic: firstQuestion?.topic || null,
        prePost: firstQuestion?.prePost || null,
        hotspotConfig: slide?.hotspotConfig || null,
        pointsConfig: slide?.pointsConfig || null,
        wordcloudConfig: slide?.wordcloudConfig || null,
        branches: slide?.branches || null,
        quizOptions: firstQuestion ? getActiveQuizOptionsFromQuestion(firstQuestion) : null,
        totalQuestions: quizQuestions.length || 1,
        slideTitle: slide?.title || null,
        slideNotes: slide?.notes || null,
        totalSlides: (slidesOverride || presentation.slides).length
      });
    }
  };

  // Gera a citação de encerramento (relacionada ao tema da aula) assim que o
  // slide de encerramento é alcançado pela primeira vez — não refaz a busca
  // se o apresentador voltar e avançar de novo (mesma citação durante a sessão).
  useEffect(() => {
    if (!atClosingSlide || closingQuote || closingQuoteLoading) return;
    let cancelled = false;
    setClosingQuoteLoading(true);
    (async () => {
      try {
        const res = await apiFetch('/api/ai/generate-quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ presentationTitle: presentation?.title, description: presentation?.description })
        });
        const data = await res.json();
        if (!cancelled) {
          // Mesmo se a API responder mas sem sucesso (ex.: sessão expirada,
          // erro 500), cai pro mesmo texto de fallback — sem isso o slide
          // ficava preso no placeholder "Preparando..." pra sempre, já que
          // fetch só rejeita em falha de rede, não em respostas de erro HTTP.
          setClosingQuote(data.success ? data.quote : 'Que o aprendizado de hoje ilumine decisões mais seguras amanhã.');
        }
      } catch {
        if (!cancelled) setClosingQuote('Que o aprendizado de hoje ilumine decisões mais seguras amanhã.');
      } finally {
        if (!cancelled) setClosingQuoteLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [atClosingSlide]);

  const handleChangeSlideType = (type) => {
    const updatedSlides = [...presentation.slides];
    let targetSlide = { ...updatedSlides[activeIndex], type: type || undefined };
    if (type === 'quiz') {
      // Garante quizQuestions (migra a pergunta antiga se houver, ou cria
      // uma em branco) e troca qualquer widget de texto antigo pelo ícone
      // "?" — ver ensureQuizQuestions acima.
      const { quizQuestions, html } = ensureQuizQuestions(targetSlide);
      targetSlide = { ...targetSlide, html, quizQuestions };
    } else if (type) {
      // Qualquer outro tipo de interatividade (nuvem de palavras, TBL/iRAT,
      // hotspot, distribuir pontos) leva o mesmo ícone "?" do quiz — só sem
      // a bolinha de contagem, que só faz sentido pra várias perguntas.
      targetSlide = { ...targetSlide, html: applyInteractivityBadgeToSlideHtml(targetSlide.html, 1) };
    } else if (hasInteractivityBadge(targetSlide.html)) {
      // Trocou pra "Sem interatividade" — só tira o ícone do slide;
      // quizQuestions/wordcloudConfig/etc. ficam guardados (voltam a
      // aparecer se o professor marcar o mesmo tipo de novo).
      targetSlide = { ...targetSlide, html: removeInteractivityBadgeFromSlideHtml(targetSlide.html) };
    }
    updatedSlides[activeIndex] = targetSlide;
    commit({ ...presentation, slides: updatedSlides });
    if (type === 'quiz') setQuizModalOpen(true);
  };

  // Rótulo de cada tipo, igual ao texto das <option> do seletor de
  // interatividade acima — reaproveitado no aviso de conflito de
  // handleMoveInteractivity.
  const INTERACTIVITY_TYPE_LABELS = {
    quiz: 'Quiz ao Vivo',
    wordcloud: 'Nuvem de Palavras',
    tbl: 'TBL — Verificação Individual (iRAT)',
    hotspot: 'Hotspot em Imagem',
    points: 'Distribuir 100 Pontos'
  };

  // Campos de dado (além de `type`) que carregam a config de cada
  // interatividade — usado por handleMoveInteractivity pra saber o que
  // copiar pro destino e limpar da origem. `topic` só entra junto no hotspot
  // porque é o único tipo cujo assunto (usado no relatório por assunto) fica
  // direto no slide — o do quiz mora em cada item de quizQuestions.
  const INTERACTIVITY_FIELDS_BY_TYPE = {
    quiz: ['quizQuestions'],
    wordcloud: ['wordcloudConfig'],
    tbl: [],
    hotspot: ['hotspotConfig', 'topic'],
    points: ['pointsConfig']
  };

  // Move a interatividade ATIVA deste slide (quiz/nuvem/TBL/hotspot/pontos,
  // com todos os dados — perguntas, config, contagem) pra outro slide,
  // limpando este. Pensado pra quando o professor precisa substituir o
  // conteúdo de um slide (ex.: atualizar o caso clínico) sem perder a
  // interatividade já configurada nele: move pra um slide novo, depois
  // apaga o antigo (ver onDeleteSlide — já manda pra lixeira, então nada se
  // perde mesmo se o professor esquecer de mover antes). Bloqueia (em vez de
  // sobrescrever) se o destino já tiver uma interatividade diferente
  // configurada — decisão do usuário, pra nunca perder dados de um slide por
  // engano só por ter escolhido o destino errado.
  const handleMoveInteractivity = (targetSlideId) => {
    const sourceSlide = presentation.slides[activeIndex];
    const type = sourceSlide?.type;
    if (!type) return;
    const targetIdx = presentation.slides.findIndex((s) => s.id === targetSlideId);
    if (targetIdx === -1 || targetIdx === activeIndex) return;
    const targetSlide = presentation.slides[targetIdx];

    if (targetSlide.type) {
      alert(`O slide "${targetSlide.title || `Slide ${targetIdx + 1}`}" já tem uma interatividade configurada (${INTERACTIVITY_TYPE_LABELS[targetSlide.type] || targetSlide.type}). Escolha outro slide de destino, ou remova a interatividade dele antes de mover esta pra lá.`);
      return;
    }

    const fields = INTERACTIVITY_FIELDS_BY_TYPE[type] || [];
    const patch = { type };
    fields.forEach((f) => { patch[f] = sourceSlide[f]; });
    const questionCount = type === 'quiz' ? (sourceSlide.quizQuestions?.length || 1) : 1;

    const clearedSource = { ...sourceSlide, type: undefined, html: removeInteractivityBadgeFromSlideHtml(sourceSlide.html) };
    fields.forEach((f) => { clearedSource[f] = undefined; });

    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = clearedSource;
    updatedSlides[targetIdx] = { ...targetSlide, ...patch, html: applyInteractivityBadgeToSlideHtml(targetSlide.html, questionCount) };
    commit({ ...presentation, slides: updatedSlides });

    setShowMoveInteractivityPanel(false);
    setMoveInteractivityTargetId('');
    // Vai pro slide de destino — deixa o professor confirmar visualmente que
    // a interatividade chegou lá antes de voltar e apagar o slide de origem.
    // `updatedSlides` (não `presentation.slides`, que só reflete o commit
    // acima depois de renderizar de novo) garante que a sessão ao vivo seja
    // avisada do tipo/config NOVO do slide de destino, não do antigo (vazio).
    emitSlideChanged(targetIdx, updatedSlides);
  };

  // Transição de ENTRADA deste slide específico — cada slide guarda a sua
  // própria (slide.transition = { type, duration }), independente dos demais.
  // commitDebounced porque também é chamado a cada pixel arrastado no slider
  // de duração (ver painel de transição), não só nos botões de preset.
  const handleChangeSlideTransition = (patch) => {
    if (atClosingSlide) return;
    const updatedSlides = [...presentation.slides];
    const current = resolveTransition(updatedSlides[activeIndex].transition);
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], transition: { ...current, ...patch } };
    commitDebounced({ ...presentation, slides: updatedSlides });
  };

  // Assunto do slide — usado pro relatório final agrupar acerto/erro por
  // tema, ver PresentationReportModal. Hoje só o painel de Hotspot usa isto
  // direto (quiz tem assunto POR PERGUNTA, editado no QuizQuestionsModal).
  const handleChangeTopic = (topic) => {
    if (atClosingSlide) return;
    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], topic: topic || undefined };
    commitDebounced({ ...presentation, slides: updatedSlides });
  };

  // "Concluir" do QuizQuestionsModal — grava as perguntas editadas e
  // atualiza o número na bolinha do ícone "?" do slide.
  const handleSaveQuizQuestions = (updatedQuestions) => {
    const updatedSlides = [...presentation.slides];
    const slide = updatedSlides[activeIndex];
    updatedSlides[activeIndex] = {
      ...slide,
      quizQuestions: updatedQuestions,
      html: applyInteractivityBadgeToSlideHtml(slide.html, updatedQuestions.length)
    };
    commit({ ...presentation, slides: updatedSlides });
  };

  // Libera a pergunta `idx` pro celular dos alunos SEM navegar de slide — só
  // atualiza qual pergunta está ativa (estado de apresentação, não dado do
  // slide, por isso não faz commit nenhum) e avisa a sessão ao vivo via
  // socket (gabarito/assunto só trafegam por aqui, nunca no HTML do slide).
  // Clicar no ícone "?" durante a apresentação revela isto no
  // ActiveMethodologiesOverlay (ver handleMessage/interactivity-badge-click abaixo).
  const handleActivateQuizQuestion = (idx) => {
    const slide = presentation.slides[activeIndex];
    const questions = getQuizQuestions(slide);
    const q = questions[idx];
    if (!q) return;

    setActiveQuizQuestionIndex(idx);

    if (socket && pin) {
      // Diagnóstico temporário (bug "2a pergunta não chega") — o servidor
      // não recebe NADA quando isto falha (confirmado via pm2 logs), então
      // suspeita agora é o socket do PRÓPRIO professor caído/zumbi na hora
      // do clique (sem tratamento de connect/disconnect nele, diferente do
      // lado do aluno). Loga o estado exato do socket bem no instante do clique.
      console.log(`[quiz-debug] clique em liberar pergunta ${idx} — socket.connected=${socket.connected} socket.id=${socket.id}`);
      // .timeout(...) + callback (ack do Socket.IO): antes disto, se o
      // pedido não chegasse a valer no servidor (sessão sumida, aluno caído
      // da sala) não havia ERRO NENHUM — só "mudou na minha tela e não na do
      // aluno", sem pista do motivo. Agora qualquer falha (sem resposta
      // nenhuma, ou resposta dizendo que a sessão não existe mais) vira um
      // aviso claro pro professor, na hora.
      socket.timeout(5000).emit('activate_quiz_question', {
        pin,
        questionIndex: idx,
        totalQuestions: questions.length,
        correctAnswer: q.correctAnswer || null,
        topic: q.topic || null,
        prePost: q.prePost || null,
        quizOptions: getActiveQuizOptionsFromQuestion(q)
      }, (err, ack) => {
        if (err) {
          alert('Não foi possível confirmar com o servidor que a pergunta foi liberada (sem resposta em 5s) — verifique sua conexão. Os alunos podem não ter recebido.');
        } else if (!ack?.success) {
          alert('A sessão ao vivo não foi encontrada no servidor — ela pode ter caído. Recarregue a página e comece uma nova sessão (o PIN muda; avise a turma).');
        } else if (ack.participantCount === 0) {
          alert('A pergunta foi liberada, mas não há nenhum aluno conectado à sessão agora. Peça pra eles recarregarem a página e entrarem de novo com o PIN.');
        }
      });
    }
  };

  // Anotações do apresentador para o slide atual (painel embaixo do canvas,
  // ver notesPanelOpen) — commitDebounced porque roda a cada tecla digitada,
  // igual ao restante dos campos de texto livre desta lista.
  const handleChangeSlideNotes = (text) => {
    if (atClosingSlide) return;
    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], notes: text };
    commitDebounced({ ...presentation, slides: updatedSlides });
  };

  // commitDebounced: cobre tanto digitação contínua (URL da imagem, raio) quanto
  // o clique de marcar o ponto certo na miniatura — todos passam por aqui,
  // inclusive depois de um `await` (upload da imagem do hotspot, ver
  // handleUploadHotspotImage), por isso lê das refs "sempre frescas" (ver
  // presentationRef acima) em vez de `presentation`/`activeIndex` direto.
  const handleChangeHotspotConfig = (patch) => {
    const latestPresentation = presentationRef.current;
    const latestIndex = activeIndexRef.current;
    const updatedSlides = [...latestPresentation.slides];
    const prevConfig = updatedSlides[latestIndex].hotspotConfig || { imageUrl: '', x: null, y: null, radius: 10 };
    updatedSlides[latestIndex] = { ...updatedSlides[latestIndex], hotspotConfig: { ...prevConfig, ...patch } };
    commitDebounced({ ...latestPresentation, slides: updatedSlides });
  };

  // Distribuir 100 Pontos: pergunta livre + rótulo de cada uma das 4 opções
  // (A/B/C/D continuam sendo as chaves internas de alocação/pontuação, ver
  // StudentJoin.jsx/ActiveMethodologiesOverlay.jsx — só o TEXTO exibido pro
  // aluno/apresentador é customizável aqui).
  const handleChangePointsConfig = (patch) => {
    const updatedSlides = [...presentation.slides];
    const prevConfig = updatedSlides[activeIndex].pointsConfig || { question: '', labels: { A: '', B: '', C: '', D: '' } };
    const nextConfig = { ...prevConfig, ...patch };
    if (patch.labels) nextConfig.labels = { ...prevConfig.labels, ...patch.labels };
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], pointsConfig: nextConfig };
    commitDebounced({ ...presentation, slides: updatedSlides });
  };

  // Nuvem de Palavras: pergunta disparadora exibida pro apresentador e pro
  // aluno (ver ActiveMethodologiesOverlay/StudentJoin) — sem isso, o aluno só
  // via um campo genérico "envie uma palavra" sem saber sobre o quê.
  const handleChangeWordcloudConfig = (patch) => {
    const updatedSlides = [...presentation.slides];
    const prevConfig = updatedSlides[activeIndex].wordcloudConfig || { question: '' };
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], wordcloudConfig: { ...prevConfig, ...patch } };
    commitDebounced({ ...presentation, slides: updatedSlides });
  };

  // Trilha de Decisão: cada branch é { optionText, targetSlideId } — ver
  // ActiveMethodologiesOverlay (painel "Tomada de Decisão") e StudentJoin
  // (votação da turma). Independente de `currentSlide.type` (pode coexistir
  // com quiz/wordcloud/etc.), por isso fica num botão/painel à parte.
  const handleChangeBranches = (branches) => {
    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], branches };
    commit({ ...presentation, slides: updatedSlides });
  };

  const handleAddBranch = () => {
    const others = presentation.slides.filter((s) => s.id !== currentSlide.id);
    const nextBranches = [...(currentSlide.branches || []), { optionText: '', targetSlideId: others[0]?.id || '' }];
    handleChangeBranches(nextBranches);
  };

  const handleUpdateBranch = (idx, patch) => {
    const nextBranches = (currentSlide.branches || []).map((b, i) => (i === idx ? { ...b, ...patch } : b));
    handleChangeBranches(nextBranches);
  };

  const handleRemoveBranch = (idx) => {
    const nextBranches = (currentSlide.branches || []).filter((_, i) => i !== idx);
    handleChangeBranches(nextBranches);
  };

  // Cria um slide em branco pronto pro professor montar do zero (chat de IA,
  // biblioteca de blocos/mídia) — usado tanto por "Adicionar Novo Slide Vazio"
  // (sempre no fim) quanto pelo botão "+" que aparece ao passar o mouse numa
  // miniatura (logo depois dela, ver SlideList/onInsertSlideAfter abaixo).
  const handleAddSlideAt = (insertIndex) => {
    const newSlide = {
      id: `slide-${Date.now()}`,
      title: 'Novo Slide',
      html: '<div class="slide-root" data-blank-placeholder="true" style="display:flex; align-items:center; justify-content:center; height:100%; padding:2rem; color:#4b5563; font-size:1.05rem; text-align:center;">Slide em branco — use o chat de IA ou a biblioteca de blocos pra começar.</div>'
    };
    const newSlides = [...presentation.slides];
    newSlides.splice(insertIndex, 0, newSlide);
    commit({ ...presentation, slides: newSlides });
    emitSlideChanged(insertIndex);
  };

  // Limite de slides guardados na lixeira desta apresentação — sem um teto,
  // apagar/restaurar repetidamente ao longo de uma aula faria esse array
  // crescer sem parar dentro do MESMO documento do Firestore (que já tem
  // histórico de bater no limite de 1 MiB, ver FIRESTORE_MAX_DOCUMENT_BYTES
  // em store.js); os mais antigos caem fora quando o limite é excedido.
  const TRASHED_SLIDES_LIMIT = 20;

  const handleRestoreTrashedSlide = (trashIndex) => {
    const trashed = presentation.trashedSlides || [];
    const { trashedAt, ...slide } = trashed[trashIndex];
    const newTrashed = trashed.filter((_, i) => i !== trashIndex);
    commit({ ...presentation, slides: [...presentation.slides, slide], trashedSlides: newTrashed });
  };

  const handleDeleteTrashedSlideForever = (trashIndex) => {
    const newTrashed = (presentation.trashedSlides || []).filter((_, i) => i !== trashIndex);
    commit({ ...presentation, trashedSlides: newTrashed });
  };

  const handleEmptyTrashedSlides = () => {
    commit({ ...presentation, trashedSlides: [] });
  };

  // Abre a galeria de templates (ver SlideTemplateGallery/slideTemplateCatalog.js)
  // guardando ONDE o slide escolhido deve entrar — mesma convenção de índice
  // do "+" simples acima (fim da lista ou logo após uma miniatura específica).
  const handleOpenTemplateGallery = (insertIndex) => {
    setTemplateInsertIndex(insertIndex);
    setTemplateGalleryOpen(true);
  };

  const handleSelectTemplate = (html, title) => {
    const newSlide = { id: `slide-${Date.now()}`, title, html };
    const newSlides = [...presentation.slides];
    newSlides.splice(templateInsertIndex, 0, newSlide);
    commit({ ...presentation, slides: newSlides });
    setTemplateGalleryOpen(false);
    emitSlideChanged(templateInsertIndex);
  };

  // Mesma convenção de índice de handleOpenTemplateGallery/handleSelectTemplate
  // acima, só que o slide vem de um prompt de IA (ver AISingleSlideModal) em
  // vez de um template pronto — reaproveita `templateInsertIndex` pra não
  // duplicar o rastreio de "onde entra o próximo slide".
  const handleOpenAISingleSlide = (insertIndex) => {
    setTemplateInsertIndex(insertIndex);
    setAiSingleSlideOpen(true);
  };

  const handleInsertAISlide = (title, html, notes) => {
    const newSlide = { id: `slide-${Date.now()}`, title, html, ...(notes ? { notes } : {}) };
    const newSlides = [...presentation.slides];
    newSlides.splice(templateInsertIndex, 0, newSlide);
    commit({ ...presentation, slides: newSlides });
    setAiSingleSlideOpen(false);
    emitSlideChanged(templateInsertIndex);
  };

  // Modal "Novo Slide por Código" (ver CodeSlideModal)
  const handleOpenCodeSlide = (insertIndex) => {
    setTemplateInsertIndex(insertIndex);
    setCodeSlideOpen(true);
  };

  const handleInsertCodeSlide = (title, html, extra) => {
    // `extra` vem da detecção de votação na importação: { type: 'quiz', quizQuestions }
    const newSlide = { id: `slide-${Date.now()}`, title: title || 'Slide por Código', html, ...(extra || {}) };
    const newSlides = [...presentation.slides];
    newSlides.splice(templateInsertIndex, 0, newSlide);
    commit({ ...presentation, slides: newSlides });
    setCodeSlideOpen(false);
    emitSlideChanged(templateInsertIndex);
  };

  // Gestão de Cor de Fundo do Slide
  const handleApplySlideBackgroundCurrent = (bgValue) => {
    if (!currentSlide) return;
    const newHtml = setSlideBackground(currentSlide.html, bgValue);
    const newSlides = presentation.slides.map((s, i) => (i === activeIndex ? { ...s, html: newHtml } : s));
    commit({ ...presentation, slides: newSlides });
  };

  const handleApplySlideBackgroundAll = (bgValue) => {
    const newSlides = presentation.slides.map((s) => ({ ...s, html: setSlideBackground(s.html, bgValue) }));
    commit({ ...presentation, slides: newSlides });
  };

  // Gestão de Identificação / Branding do Apresentador (Rodapé)
  const handleApplyBrandingAll = (brandingData) => {
    const newSlides = presentation.slides.map((s) => ({ ...s, html: applyBrandingToSlideHtml(s.html, brandingData) }));
    commit({ ...presentation, slides: newSlides });
  };

  const handleApplyBrandingCurrent = (brandingData) => {
    if (!currentSlide) return;
    const newHtml = applyBrandingToSlideHtml(currentSlide.html, brandingData);
    const newSlides = presentation.slides.map((s, i) => (i === activeIndex ? { ...s, html: newHtml } : s));
    commit({ ...presentation, slides: newSlides });
  };

  const handleRemoveBrandingAll = () => {
    const newSlides = presentation.slides.map((s) => ({ ...s, html: removeBrandingFromSlideHtml(s.html) }));
    commit({ ...presentation, slides: newSlides });
  };

  // "Trocar layout" — abre a galeria de variações (LayoutVariationsModal)
  // escopada ao elemento selecionado; a troca em si (aplicar a variação
  // escolhida) acontece em handleSelectLayoutVariation, chamada pelo modal.
  const handleOpenLayoutVariations = () => {
    if (!selectedEl) return;
    setLayoutVariationsOpen(true);
  };

  // Substitui o elemento selecionado pela variação escolhida — mesmo índice,
  // só troca o HTML (replaceElementAt), igual a como a resposta de um chat
  // de IA escopado a um elemento é aplicada em handleSendChatMessage. Mantém
  // a seleção (não usa mutateCurrentSlideHtml) pra continuar editando o
  // elemento (ex. reaplicar uma animação) sem precisar reclicar nele.
  const handleSelectLayoutVariation = (html) => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((currentHtml) => replaceElementAt(currentHtml, selectedEl.index, html));
  };

  const handleSelectRelatedPresentation = (id, title) => {
    commit({ ...presentation, relatedPresentationId: id, relatedPresentationTitle: title });
    setRelatedPickerOpen(false);
  };

  const handleClearRelatedPresentation = () => {
    commit({ ...presentation, relatedPresentationId: null, relatedPresentationTitle: null });
    setRelatedPickerOpen(false);
  };

  // Mesmo endpoint/fluxo já usado pelo upload de mídia da biblioteca (ver
  // handleFileUpload em MediaLibraryDrawer.jsx): manda pro Cloud Storage e
  // guarda só a URL retornada — o slide (documento inteiro no Firestore, com
  // limite de 1 MiB) nunca embute o arquivo em si, só a referência.
  const handleUploadHotspotImage = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setHotspotUploadError('');
    setHotspotUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await apiFetch('/api/materials/upload-media', { method: 'POST', body: formData });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Falha ao enviar imagem.');
      handleChangeHotspotConfig({ imageUrl: data.url });
    } catch (err) {
      setHotspotUploadError(err.message || 'Falha ao enviar imagem.');
    } finally {
      setHotspotUploading(false);
    }
  };

  const handleMarkHotspotPoint = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    handleChangeHotspotConfig({ x, y });
  };

  const handleToggleHideSlide = (idxToToggle) => {
    const newSlides = [...presentation.slides];
    if (!newSlides[idxToToggle]) return;
    newSlides[idxToToggle] = { ...newSlides[idxToToggle], hidden: !newSlides[idxToToggle].hidden };
    commit({ ...presentation, slides: newSlides });
  };

  const handleNext = () => {
    if (atClosingSlide) return;
    if (isFullscreen) {
      let nextIdx = -1;
      for (let i = activeIndex + 1; i < presentation.slides.length; i++) {
        if (!presentation.slides[i].hidden) {
          nextIdx = i;
          break;
        }
      }
      if (nextIdx !== -1) {
        emitSlideChanged(nextIdx);
      } else {
        setAtClosingSlide(true);
        if (socket) {
          socket.emit('slide_changed', { pin, newIndex: presentation.slides.length, slideType: null, correctAnswer: null, hotspotConfig: null, pointsConfig: null, wordcloudConfig: null, branches: null, slideTitle: 'Encerramento', slideNotes: null, totalSlides: presentation.slides.length });
          // Sessão ao vivo chegou ao fim — mostra o ranking + desempenho por
          // assunto automaticamente (ver PresentationReportModal/finalize).
          setReportFinalize(true);
          setIsReportOpen(true);
        }
      }
    } else {
      if (activeIndex < presentation.slides.length - 1) {
        emitSlideChanged(activeIndex + 1);
      } else {
        setAtClosingSlide(true);
        if (socket) {
          socket.emit('slide_changed', { pin, newIndex: presentation.slides.length, slideType: null, correctAnswer: null, hotspotConfig: null, pointsConfig: null, wordcloudConfig: null, branches: null, slideTitle: 'Encerramento', slideNotes: null, totalSlides: presentation.slides.length });
          setReportFinalize(true);
          setIsReportOpen(true);
        }
      }
    }
  };

  const handlePrev = () => {
    if (atClosingSlide) {
      setAtClosingSlide(false);
      return;
    }
    if (isFullscreen) {
      let prevIdx = -1;
      for (let i = activeIndex - 1; i >= 0; i--) {
        if (!presentation.slides[i].hidden) {
          prevIdx = i;
          break;
        }
      }
      if (prevIdx !== -1) {
        emitSlideChanged(prevIdx);
      }
    } else {
      if (activeIndex > 0) {
        emitSlideChanged(activeIndex - 1);
      }
    }
  };

  useEffect(() => {
    handleNextRef.current = handleNext;
    handlePrevRef.current = handlePrev;
    handleZoomInRef.current = handleZoomIn;
    handleZoomOutRef.current = handleZoomOut;
  });

  // iPad/iPhone: a Fullscreen API REAL tem um gesto de sistema do WebKit
  // (arrastar de cima pra baixo em qualquer ponto da tela) que sai da tela
  // cheia imediatamente, sem forma de bloquear via JS (touch-action/
  // preventDefault não alcançam esse nível — confirmado testando no app
  // real). Único jeito de evitar o gesto é nunca abrir a sessão nativa
  // nesses aparelhos (ver isIOSFullscreenSwipeDownQuirk) — abaixo, o toggle
  // e o efeito de sincronização se ramificam nesse caso pra usar só um
  // estado próprio do app (mesmo CSS .fullscreen-stage de sempre), sem
  // nunca chamar requestFullscreen()/exitFullscreen(). Em outras
  // plataformas (desktop, Android) nada muda — o bug é específico do
  // WebKit/iOS, então mantemos a Fullscreen API real (Esc, chrome do
  // navegador escondido de verdade, tela cheia em múltiplos monitores).
  const toggleFullscreen = () => {
    if (isIOSFullscreenSwipeDownQuirk()) {
      setIsFullscreen((prev) => {
        const next = !prev;
        if (!next) setOverlayExpanded(false);
        return next;
      });
      return;
    }
    if (!stageRef.current) return;
    if (!document.fullscreenElement) {
      stageRef.current.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  // Mantém isFullscreen sincronizado com o estado real do navegador: cobre a
  // saída nativa (tecla Esc, UI do navegador), que não passa por toggleFullscreen
  // e por isso deixava a UI (lista de slides, chat) escondida mesmo após sair.
  // Ignorado no ramo iOS acima — lá `isFullscreen` é só estado do app,
  // nunca chega a existir document.fullscreenElement nenhum pra sincronizar;
  // sem este guard, um 'fullscreenchange' de QUALQUER origem (mesmo sem
  // relação com este componente) reveria `isFullscreen` pra `false` via
  // `!!document.fullscreenElement` e derrubaria silenciosamente o estado
  // manual que o toggle acabou de ligar.
  useEffect(() => {
    const handleFullscreenChange = () => {
      if (isIOSFullscreenSwipeDownQuirk()) return;
      setIsFullscreen(!!document.fullscreenElement);
      // Saindo de tela cheia: o overlay ampliado (position:fixed, cobre a
      // tela toda) não faz sentido em cima do editor — evita deixar a UI de
      // edição obscurecida sem querer.
      if (!document.fullscreenElement) setOverlayExpanded(false);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Inibe a hibernação e o desligamento da tela enquanto estiver em modo Tela Cheia
  useScreenWakeLock(isFullscreen);

  // Rola o chat até o fim sempre que uma mensagem nova ou o indicador de
  // "digitando" aparece — sem isso o feedback de carregamento podia ficar
  // fora da área visível e passar despercebido.
  useEffect(() => {
    if (chatMessagesRef.current) {
      chatMessagesRef.current.scrollTop = chatMessagesRef.current.scrollHeight;
    }
  }, [chatMessages, chatLoading]);

  // Recebe a seleção de elemento vinda do script injetado no iframe do slide
  // (ver PresentationViewer). Só um PresentationViewer "editable" existe por
  // vez (o palco principal, fora do modo tela cheia), então o identificador
  // na mensagem já é suficiente pra distinguir do resto do app.
  useEffect(() => {
    const handleMessage = (e) => {
      const data = e.data;
      if (!data) return;
      // Clique no link "Aula Relacionada" do slide de encerramento (ver
      // closingSlideTemplate.js) — roda SEMPRE (editando ou apresentando de
      // verdade), diferente do resto deste handler, que só existe pro script
      // do modo editável (buildEditorScript). Reseta o palco pro slide 0 da
      // nova apresentação; sem isso, `activeIndex`/`atClosingSlide` ficavam
      // com o valor de antes (este componente não desmonta ao trocar de
      // apresentação, só o objeto `presentation` muda) e a nova apresentação
      // abria direto no PRÓPRIO encerramento em vez do primeiro slide.
      if (data.source === RELATED_LINK_MESSAGE_SOURCE && data.type === 'open-related') {
        if (data.id && onOpenPresentation) {
          setAtClosingSlide(false);
          setActiveIndex(0);
          setClosingQuote(null);
          onOpenPresentation(data.id);
        }
        return;
      }
      if (data.source !== SLIDE_EDITOR_MESSAGE_SOURCE) return;
      if (data.type === 'select') {
        setSelectedEl({ index: data.index, scope: data.scope, rect: data.rect });
        setElementHtmlDraft(null);
      } else if (data.type === 'deselect') {
        setSelectedEl(null);
        setAnimPanelOpen(false);
        setTextStylePanelOpen(false);
        setCropMode(false);
        setElementHtmlDraft(null);
      } else if (data.type === 'reposition') {
        // Arrasto/redimensionamento solto no palco (ver buildEditorScript) —
        // grava a posição livre em % e atualiza o rect da seleção pra barra de
        // ação acompanhar o elemento na nova posição/tamanho, sem perder a
        // seleção (mesmo espírito de `updateCurrentSlideHtml`, usado pelas
        // animações). `heightPct` só vem preenchido quando foi um
        // redimensionamento de verdade (ver sendReposition/resizeState).
        updateCurrentSlideHtml((html) => setPositionAt(html, data.index, {
          leftPct: data.leftPct, topPct: data.topPct, widthPct: data.widthPct, heightPct: data.heightPct
        }));
        setSelectedEl({ index: data.index, scope: data.scope, rect: data.rect });
      } else if (data.type === 'crop') {
        // Alça de recorte solta (ver buildEditorScript/sendCrop) — antes de
        // gravar o recorte em si, persiste a mesma caixa "livre" (posição/
        // tamanho fixados em %) que detach() já tinha aplicado ao vivo no
        // iframe; sem isto o elemento (se ainda não estivesse "livre" antes,
        // ex. imagem recém-inserida) voltava pro fluxo normal no próximo
        // recarregamento e o corte deixava de bater com a caixa real.
        updateCurrentSlideHtml((html) => {
          const positioned = setPositionAt(html, data.index, {
            leftPct: data.posLeftPct, topPct: data.posTopPct, widthPct: data.posWidthPct, heightPct: data.posHeightPct
          });
          return setCropAt(positioned, data.index, {
            topPct: data.topPct, rightPct: data.rightPct, bottomPct: data.bottomPct, leftPct: data.leftPct
          });
        });
      } else if (data.type === 'reset-crop') {
        // Duplo clique num elemento recortado (ver buildEditorScript) — mesma
        // ação do botão "Remover recorte" na barra flutuante, só que disparada
        // direto no palco, sem precisar selecionar e depois clicar no ícone.
        updateCurrentSlideHtml((html) => clearCropAt(html, data.index));
      } else if (data.type === 'zoom-gesture') {
        // Pinça de dois dedos ou Ctrl+roda do mouse (ver buildZoomGestureScript,
        // só ativo em apresentação de verdade) — o script só manda o FATOR de
        // variação; quem decide o valor final e aplica o limite é aqui.
        manualZoomRef.current = true;
        setZoom((z) => clampZoom(z * data.factor));
      } else if (data.type === 'pan-gesture') {
        // Arrasto de 1 ponteiro (dedo/mouse) dentro do iframe com zoom
        // aplicado (ver buildZoomGestureScript/panEnabled) — substitui a
        // rolagem nativa do `.zoom-scrollport` por rolagem manual, pra não
        // depender do navegador interpretar corretamente um arrasto que
        // começa em cima de um iframe (no iPad isso era interpretado como
        // gesto de navegação e derrubava a apresentação). dx/dy positivos
        // (arrastou pra direita/baixo) reduzem scrollLeft/scrollTop — o
        // conteúdo "segue o dedo", mesma convenção de mapa/visualizador de
        // imagem. `Math.max(0, ...)` só cobre o limite inferior; o superior
        // já é clampado pelo próprio navegador ao atribuir scrollLeft/Top
        // além do intervalo válido.
        const port = zoomScrollportRef.current;
        if (port) {
          port.scrollLeft = Math.max(0, port.scrollLeft - data.dx);
          port.scrollTop = Math.max(0, port.scrollTop - data.dy);
        }
      } else if (data.type === 'nav-key') {
        // Setas do teclado com o foco dentro do iframe (ver buildEditorScript
        // em PresentationViewer) — mesma navegação usada pelo teclado da
        // janela pai (PresentationControls). Só chega aqui quando `editable`
        // é true, ou seja, sempre fora de tela cheia (handleNext/handlePrev
        // caem no ramo sem socket/pin, então não há estado obsoleto a
        // considerar pelas deps deste efeito).
        if (data.direction === 'next') handleNext();
        else if (data.direction === 'prev') handlePrev();
      } else if (data.type === 'interactivity-badge-click') {
        // Clique no ícone "?" do slide (ver applyInteractivityBadgeToSlideHtml
        // em slideHtmlUtils.js). Quiz fora de tela cheia é o único caso
        // especial: abre o modal de edição de perguntas em vez de
        // revelar/esconder o painel, porque é ali que o professor de fato
        // edita a pergunta. Todo o resto (quiz apresentando, e qualquer
        // outro tipo em qualquer modo) alterna o painel de resultados ao
        // vivo no canto (ver ActiveMethodologiesOverlay.jsx).
        const slideType = presentation?.slides?.[activeIndex]?.type;
        if (!isFullscreen && slideType === 'quiz') setQuizModalOpen(true);
        else setInteractivityRevealed((v) => !v);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [presentation, activeIndex, isFullscreen]);

  // Índices de seleção só fazem sentido pro slide/estado atual — trocar de
  // slide ou entrar/sair de tela cheia sempre recarrega o iframe do zero.
  // A ROLAGEM (posição da visão) também sempre volta pro canto aqui — sem
  // isso o próximo slide "herdaria" a posição rolada do slide anterior, que
  // não faz sentido pra um conteúdo diferente. O NÍVEL DE ZOOM em si não é
  // resetado aqui de propósito (ver efeito separado abaixo) — pedido
  // explícito do usuário: trocar de slide em apresentação deveria manter o
  // zoom aplicado, só a posição volta pro topo/esquerda do slide novo.
  useEffect(() => {
    setSelectedEl(null);
    setChatScope(null);
    setAnimPanelOpen(false);
    setTextStylePanelOpen(false);
    setCropMode(false);
    setElementHtmlDraft(null);
    setTransitionPanelOpen(false);
    setScrollOffset({ top: 0, left: 0 });
    zoomScrollportRef.current?.scrollTo(0, 0);
  }, [activeIndex, isFullscreen, atClosingSlide]);

  // Zoom só reseta pra 100% ao entrar/sair de tela cheia de verdade — NÃO ao
  // trocar de slide (esse caso fica só no efeito acima, cuidando da
  // rolagem). Reset manual (botão "-"/clicar na porcentagem/atalho "0")
  // continua funcionando via handleZoomReset, sem depender deste efeito.
  useEffect(() => {
    manualZoomRef.current = false;
    setZoom(1);
  }, [isFullscreen]);

  // "Ajustar tamanho" (botão de setas diagonais, ver isCurrentSlideNativeScaled/
  // handleToggleNativeScale abaixo) aplica o mesmo zoom MANUAL do palco acima
  // (pinça/controle remoto) em vez de zoom interno do <html> do slide — ver
  // comentário longo de scaleSlideToCanvas em slideHtmlUtils.js pra entender
  // por que a versão anterior (zoom interno) foi abandonada (colidia de forma
  // imprevisível com o sistema de rolagem em slides gerados por IA). Roda
  // DEPOIS do efeito acima (mesma ordem de declaração = mesma ordem de
  // execução), pra a preferência do slide sempre vencer o reset de zoom ao
  // entrar/sair de tela cheia. Depende de currentSlide?.html (não só
  // activeIndex) pra reagir também quando o próprio botão liga/desliga o
  // ajuste no slide atual, sem precisar trocar de slide pra ver o efeito.
  useEffect(() => {
    if (!currentSlide) return;
    const ratio = getSlideScaleRatio(currentSlide.html);
    if (ratio) {
      nextRecenterModeRef.current = 'center-content';
      manualZoomRef.current = false;
      setZoom(clampZoom(ratio));
    } else if (!manualZoomRef.current) {
      // Slide SEM a marca: só força de volta pro zoom normal se o valor
      // atual não foi uma escolha manual do usuário (pinça/botões/controle
      // remoto) — sem este cuidado, o zoom automático aplicado num slide
      // marcado "vazava" pros slides seguintes (relatado ao vivo: afetava a
      // apresentação inteira), já que o zoom normalmente CARREGA entre
      // slides de propósito (pedido explícito do usuário, ver efeito acima
      // que só reseta ao entrar/sair de tela cheia). Se o usuário zoomou
      // manualmente antes de chegar aqui, respeita a escolha dele — mesmo
      // comportamento de sempre.
      nextRecenterModeRef.current = 'center-content';
      setZoom(1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, isFullscreen, currentSlide?.html]);

  // Ao selecionar um elemento novo, pré-preenche os controles de duração/atraso
  // do painel "Animar" com a animação já aplicada a ele (se houver) — sem isso,
  // ajustar os sliders num elemento recém-selecionado partiria de valores
  // deixados por uma seleção anterior, em vez do que já está de fato aplicado.
  useEffect(() => {
    if (!selectedEl) return;
    const entries = getAnimationsAt(currentSlide.html, selectedEl.index);
    // Abre direto na primeira categoria (ordem entrada/ênfase/saída) que já
    // tem um efeito aplicado — evita cair sempre em "Entrada" vazia quando o
    // elemento só tem, por exemplo, uma saída configurada.
    const firstWithEntry = ANIMATION_CATEGORIES.find((cat) => entries.some((e) => e.category === cat.id));
    const cat = firstWithEntry?.id ?? 'entrance';
    setAnimCategory(cat);
    const entry = entries.find((e) => e.category === cat);
    setAnimDuration(entry?.duration ?? ANIMATION_DEFAULTS.duration);
    setAnimDelay(entry?.delay ?? ANIMATION_DEFAULTS.delay);
    setAnimTrigger(entry?.trigger ?? ANIMATION_DEFAULTS.trigger);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEl?.index]);

  // Troca de aba (Entrada/Ênfase/Saída) dentro do painel "Animar" — sincroniza
  // os sliders/gatilho exibidos com o que JÁ está aplicado nessa categoria
  // (ou os valores padrão, se ainda não houver nenhum efeito nela).
  const handleSelectAnimCategory = (cat) => {
    setAnimCategory(cat);
    if (!selectedEl) return;
    const entry = getAnimationsAt(currentSlide.html, selectedEl.index).find((e) => e.category === cat);
    setAnimDuration(entry?.duration ?? ANIMATION_DEFAULTS.duration);
    setAnimDelay(entry?.delay ?? ANIMATION_DEFAULTS.delay);
    setAnimTrigger(entry?.trigger ?? ANIMATION_DEFAULTS.trigger);
  };

  // Desfazer/Refazer: além de trocar `presentation`, limpa seleção/painéis
  // abertos (igual a qualquer outra troca estrutural de HTML, ver o efeito
  // acima) e reajusta `activeIndex` se o slide que estava aberto deixou de
  // existir no estado restaurado — mesmo cuidado já usado ao apagar um slide.
  const handleUndo = () => {
    const restored = undo();
    if (!restored) return;
    setSelectedEl(null);
    setChatScope(null);
    setAnimPanelOpen(false);
    setTextStylePanelOpen(false);
    setElementHtmlDraft(null);
    setTransitionPanelOpen(false);
    setActiveIndex((i) => Math.min(i, restored.slides.length - 1));
  };

  const handleRedo = () => {
    const restored = redo();
    if (!restored) return;
    setSelectedEl(null);
    setChatScope(null);
    setAnimPanelOpen(false);
    setTextStylePanelOpen(false);
    setElementHtmlDraft(null);
    setTransitionPanelOpen(false);
    setActiveIndex((i) => Math.min(i, restored.slides.length - 1));
  };

  // Atalho de teclado Ctrl/Cmd+Z (desfazer) e Ctrl/Cmd+Shift+Z ou Ctrl/Cmd+Y
  // (refazer) — listener dedicado (não em PresentationControls, que só cuida
  // de navegação/tela cheia), com a mesma proteção contra digitação em campo
  // de texto que aquele já usa.
  useEffect(() => {
    const handleUndoKeydown = (e) => {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((key === 'z' && e.shiftKey) || key === 'y') {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', handleUndoKeydown);
    return () => window.removeEventListener('keydown', handleUndoKeydown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [undo, redo]);

  const handleNavigateBranch = (targetSlideId) => {
    const targetIndex = presentation.slides.findIndex(s => s.id === targetSlideId || s.title.includes(targetSlideId));
    if (targetIndex !== -1) {
      emitSlideChanged(targetIndex);
    } else {
      handleNext();
    }
  };

  const handleInsertMedia = (media) => {
    let mediaTag = '';
    if (media.type === 'image') {
      mediaTag = `<img src="${media.url}" alt="${media.name}" style="max-width: 100%; height: auto; border-radius: 0.5rem; margin: 1rem 0;" />`;
    } else if (media.type === 'image-credited') {
      // Fotos/GIFs vindos de busca externa (Unsplash, Pexels, GIPHY) — os termos
      // de uso dessas APIs pedem crédito visível ao autor/serviço de origem.
      const creditLine = media.credit?.name
        ? `<div style="font-size:0.7rem;color:#6b7280;margin:-0.75rem 0 1rem;">Foto: <a href="${media.credit.url || '#'}" target="_blank" rel="noopener noreferrer" style="color:#9ca3af;">${media.credit.name}</a>${media.source ? ` via ${media.source}` : ''}</div>`
        : '';
      mediaTag = `<img src="${media.url}" alt="${media.name}" style="max-width: 100%; height: auto; border-radius: 0.5rem; margin: 1rem 0 0;" />${creditLine}`;
    } else if (media.type === 'video') {
      mediaTag = `<video src="${media.url}" controls style="max-width: 100%; border-radius: 0.5rem; margin: 1rem 0;"></video>`;
    } else if (media.type === 'audio') {
      mediaTag = `<audio src="${media.url}" controls style="width: 100%; margin: 1rem 0;"></audio>`;
    } else if (media.type === 'webpage') {
      mediaTag = `<div style="position: relative; width: 100%; aspect-ratio: 16/9; margin: 1rem 0; border-radius: 0.5rem; overflow: hidden;"><iframe src="${media.url}" style="position:absolute; top:0; left:0; width:100%; height:100%; border:0;" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen loading="lazy"></iframe></div>`;
    }

    // Lê o estado mais recente (não a variável `presentation`/`activeIndex`
    // capturada por closure): chamado tanto de forma síncrona (clique na
    // Biblioteca de Mídias) quanto depois de um `await` (colar imagem via
    // Ctrl+V, ver handlePasteImageFile) — no segundo caso, `presentation`
    // pode já estar desatualizada se o usuário mexeu em outros slides
    // enquanto o upload rodava.
    const latestPresentation = presentationRef.current;
    const latestIndex = activeIndexRef.current;
    const updatedSlides = [...latestPresentation.slides];
    updatedSlides[latestIndex] = {
      ...updatedSlides[latestIndex],
      html: appendIntoRoot(updatedSlides[latestIndex].html, mediaTag)
    };
    commit({ ...latestPresentation, slides: updatedSlides });
    setIsMediaDrawerOpen(false);
  };

  // `meta` ({ source, config }) só vem preenchido pra itens com formulário de
  // configuração (blocos/layouts/diagramas/widgets/ícones) — habilita a ação
  // "Editar campos" depois de inserido. Mídia e infográfico de IA não passam meta.
  const handleInsertWidget = (widgetHtml, meta) => {
    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = {
      ...updatedSlides[activeIndex],
      html: appendIntoRoot(currentSlide.html, widgetHtml, meta)
    };
    commit({ ...presentation, slides: updatedSlides });
    setIsWidgetDrawerOpen(false);
  };

  // Aplica uma mutação estrutural (alinhar/mover/agrupar/apagar/substituir) ao
  // HTML do slide atual e limpa a seleção — o iframe recarrega do zero com o
  // novo HTML, então manter um índice de seleção "antigo" não faz sentido.
  const mutateCurrentSlideHtml = (mutator) => {
    updateCurrentSlideHtml(mutator);
    setSelectedEl(null);
  };

  // Igual a `mutateCurrentSlideHtml`, mas mantém a seleção — usada por ações
  // que não mudam a posição do elemento na lista (animar), pra deixar a barra
  // e o painel abertos e testar vários presets em sequência sem reclicar.
  // `debounced` é usado só pelo slider de duração/atraso de animação
  // (handleAnimSliderChange), que dispara a cada pixel arrastado.
  const updateCurrentSlideHtml = (mutator, { debounced = false } = {}) => {
    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], html: mutator(currentSlide.html) };
    const next = { ...presentation, slides: updatedSlides };
    if (debounced) commitDebounced(next); else commit(next);
  };

  const handleAlignElement = (align) => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => setAlignmentAt(html, selectedEl.index, align));
  };

  const handleMoveElement = (direction) => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => moveElementAt(html, selectedEl.index, direction));
  };

  // Camadas: pula o elemento direto pro topo/fundo da pilha (ver
  // bringToFrontAt/sendToBackAt em slideHtmlUtils.js) — diferente das setas
  // "mover para cima/baixo" acima, que trocam de posição com o vizinho um
  // passo de cada vez. Mais importante pra elementos com posição livre (ver
  // `positioned` abaixo) que ficam sobrepostos ao arrastar.
  const handleLayerElement = (edge) => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => (edge === 'front' ? bringToFrontAt : sendToBackAt)(html, selectedEl.index));
  };

  // Copiar/colar entre slides: "copiar" só guarda o outerHTML do elemento
  // selecionado; "colar" insere no slide ATIVO no momento do clique (pode ser
  // outro slide — o usuário seleciona o elemento, copia, troca de slide, cola)
  // via appendIntoRoot, igual a qualquer inserção da Biblioteca de Conteúdo.
  // Não usa mutateCurrentSlideHtml (que exige `selectedEl` e limpa a seleção)
  // porque colar não depende de nenhum elemento estar selecionado no destino.
  const handleCopyElement = () => {
    if (!selectedEl) return;
    const html = getElementAt(currentSlide.html, selectedEl.index);
    if (!html) return;
    setElementClipboard(html);
    // Sobrescreve o clipboard de verdade do SO com uma string vazia: sem
    // isso, uma imagem copiada de fora do app (print, imagem da internet)
    // ANTES continuava "ganhando" na hora de colar (handleWindowPaste
    // prioriza imagem do SO) mesmo depois de copiar um elemento aqui — o
    // usuário quer que valha sempre o último copiado, e é assim que se
    // apaga o formato de imagem que ainda estivesse lá. Falha silenciosa se
    // o navegador negar (fora de foco, sem permissão): não é crítico.
    navigator.clipboard?.writeText?.('').catch(() => {});
  };

  const handlePasteElement = () => {
    if (!elementClipboard) return;
    const pastedHtml = regenerateElementIds(elementClipboard);
    const updatedSlides = [...presentation.slides];
    updatedSlides[activeIndex] = { ...updatedSlides[activeIndex], html: appendIntoRoot(currentSlide.html, pastedHtml) };
    commit({ ...presentation, slides: updatedSlides });
  };

  // Sobe uma imagem (mesma rota que o upload de arquivo da Biblioteca de
  // Mídias já usa) e insere no slide ativo — compartilhado pelo Ctrl+V de
  // imagem do clipboard do SO (ver listener de 'paste' abaixo).
  const handlePasteImageFile = async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    try {
      const res = await apiFetch('/api/materials/upload-media', { method: 'POST', body: formData });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Falha ao colar a imagem.');
      handleInsertMedia({ type: data.type, url: data.url, name: data.name });
    } catch (err) {
      alert('Não foi possível colar a imagem: ' + err.message);
    }
  };

  // Atalho de teclado Ctrl/Cmd+C (copiar elemento selecionado) — mesma
  // proteção contra digitação em campo de texto do atalho de desfazer/refazer
  // acima. NÃO usa uma lista de dependências estreita: `selectedEl` muda a
  // cada seleção, e um closure "velho" faria Ctrl+C copiar o elemento errado
  // (ou nada) até a próxima renderização que recriasse o listener por outro
  // motivo.
  useEffect(() => {
    const handleCopyKeydown = (e) => {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
      if (!(e.ctrlKey || e.metaKey) || atClosingSlide) return;
      if (e.key.toLowerCase() === 'c' && selectedEl) {
        e.preventDefault();
        handleCopyElement();
      }
    };
    window.addEventListener('keydown', handleCopyKeydown);
    return () => window.removeEventListener('keydown', handleCopyKeydown);
  }, [selectedEl, atClosingSlide, currentSlide]);

  // Ctrl/Cmd+V no palco (fora de campos de texto — o chat tem seu próprio
  // onPaste, ver handleChatInputPaste) usa o evento nativo 'paste' em vez de
  // 'keydown': só ele dá acesso a `e.clipboardData`, necessário pra colar uma
  // imagem copiada de fora do app (print, imagem da internet). Prioriza a
  // imagem do clipboard do sistema operacional quando presente; só cai pro
  // "colar elemento copiado dentro do app" (elementClipboard) se não houver
  // nenhuma imagem — evita colar os dois de uma vez no raro caso de o SO ter
  // uma imagem no clipboard AO MESMO TEMPO que um elemento copiado no app.
  useEffect(() => {
    const handleWindowPaste = (e) => {
      const tag = e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.target.isContentEditable) return;
      if (atClosingSlide) return;
      const items = Array.from(e.clipboardData?.items || []);
      const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'));
      if (imageItem) {
        e.preventDefault();
        const file = imageItem.getAsFile();
        if (file) handlePasteImageFile(file);
      } else if (elementClipboard) {
        e.preventDefault();
        handlePasteElement();
      }
    };
    // Mesma lógica acima, mas pro caso em que o foco está DENTRO do iframe do
    // slide (ex.: logo depois de clicar num elemento pra selecioná-lo) — ali
    // o 'paste' nativo dispara no document do IFRAME, não no desta janela, e
    // o listener acima nunca é chamado. buildEditorScript (PresentationViewer)
    // intercepta lá dentro e reencaminha pra cá via postMessage; só falta
    // tratar os 3 formatos que ele manda (mesma prioridade de sempre: bytes
    // reais de imagem > URL de um <img> achado no HTML colado > elemento
    // copiado dentro do app).
    const handleIframePasteMessage = (e) => {
      const data = e.data;
      if (!data || data.source !== SLIDE_EDITOR_MESSAGE_SOURCE || atClosingSlide) return;
      if (data.type === 'paste-image-file') {
        handlePasteImageFile(data.file);
      } else if (data.type === 'paste-image-url') {
        handleInsertMedia({ type: 'image', url: data.url, name: 'Imagem colada' });
      } else if (data.type === 'paste-fallback' && elementClipboard) {
        handlePasteElement();
      }
    };
    window.addEventListener('paste', handleWindowPaste);
    window.addEventListener('message', handleIframePasteMessage);
    return () => {
      window.removeEventListener('paste', handleWindowPaste);
      window.removeEventListener('message', handleIframePasteMessage);
    };
  }, [elementClipboard, atClosingSlide, currentSlide, activeIndex, presentation]);

  const handleGroupElement = (neighbor) => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => groupWithNeighborAt(html, selectedEl.index, neighbor));
  };

  const handleUngroupElement = () => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => ungroupAt(html, selectedEl.index));
  };

  const handleDeleteElement = () => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => removeElementAt(html, selectedEl.index));
  };

  // Abre o drawer de widgets pré-carregado no item/valores que geraram o
  // elemento selecionado, pra editar os campos sem precisar apagar e reinserir.
  const handleEditElementFields = () => {
    if (!selectedEl) return;
    const meta = getElementMeta(currentSlide.html, selectedEl.index);
    if (!meta) return;
    setEditingWidgetContext({ index: selectedEl.index, source: meta.source, config: meta.config });
    setIsWidgetDrawerOpen(true);
  };

  const handleUpdateWidgetElement = (index, newInnerHtml, config) => {
    mutateCurrentSlideHtml((html) => replaceElementInnerAt(html, index, newInnerHtml, config));
    setIsWidgetDrawerOpen(false);
    setEditingWidgetContext(null);
  };

  // Alternativa ao "Editar campos" pra elementos sem metadado de catálogo —
  // abre o HTML bruto do elemento selecionado (título, texto, diagrama etc.
  // gerado direto pela IA) num textarea pra edição manual.
  const handleOpenElementHtmlEdit = () => {
    if (!selectedEl) return;
    setAnimPanelOpen(false);
    setTextStylePanelOpen(false);
    setElementHtmlDraft(getElementAt(currentSlide.html, selectedEl.index) || '');
  };

  const handleSaveElementHtml = () => {
    if (!selectedEl || elementHtmlDraft == null || !elementHtmlDraft.trim()) return;
    const draft = elementHtmlDraft;
    mutateCurrentSlideHtml((html) => replaceElementAt(html, selectedEl.index, draft));
    setElementHtmlDraft(null);
  };

  // Aplica um preset de animação ao elemento selecionado, na categoria (entrada/
  // ênfase/saída) do próprio preset, com a duração/atraso/gatilho configurados
  // no momento — troca só a entrada DAQUELA categoria (ver setAnimationEntryAt),
  // as outras categorias já aplicadas ao elemento continuam intactas. A troca
  // de HTML já recarrega o palco, então um efeito 'auto' toca na hora, servindo
  // de preview automático ('click'/'with-previous'/'after-previous' só tocam
  // de verdade na apresentação em tela cheia, ver buildAnimationTriggerScript).
  const handleApplyAnimation = (preset) => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((html) => setAnimationEntryAt(html, selectedEl.index, preset.category, {
      presetId: preset.id, keyframe: preset.keyframe, loop: preset.loop, duration: animDuration, delay: animDelay, trigger: animTrigger
    }));
  };

  // Mexer nos sliders só reaplica ao vivo se a categoria em exibição já tiver
  // um efeito — caso contrário, os valores só ficam prontos pro próximo
  // preset escolhido.
  const handleAnimSliderChange = (field, value) => {
    if (field === 'duration') setAnimDuration(value); else setAnimDelay(value);
    if (!selectedEl) return;
    const current = getAnimationsAt(currentSlide.html, selectedEl.index).find((e) => e.category === animCategory);
    if (!current) return;
    updateCurrentSlideHtml((html) => setAnimationEntryAt(html, selectedEl.index, animCategory, {
      presetId: current.presetId,
      keyframe: current.keyframe,
      loop: current.loop,
      duration: field === 'duration' ? value : animDuration,
      delay: field === 'delay' ? value : animDelay,
      trigger: current.trigger
    }), { debounced: true });
  };

  // Troca só o GATILHO do efeito já aplicado na categoria em exibição (ver
  // ANIMATION_TRIGGERS) — não mexe em duração/atraso/preset.
  const handleSetAnimTrigger = (trigger) => {
    setAnimTrigger(trigger);
    if (!selectedEl) return;
    const current = getAnimationsAt(currentSlide.html, selectedEl.index).find((e) => e.category === animCategory);
    if (!current) return;
    updateCurrentSlideHtml((html) => setAnimationEntryAt(html, selectedEl.index, animCategory, { ...current, trigger }));
  };

  const handleClearAnimation = () => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((html) => clearAnimationEntryAt(html, selectedEl.index, animCategory));
  };

  // Copiar/colar animação entre elementos (inclusive de outro slide): guarda
  // TODAS as entradas do elemento selecionado (entrada + ênfase + saída, se
  // houver) — "colar" troca o elemento de destino inteiro por essa lista via
  // setAllAnimationsAt, mesmo espírito de handleCopyElement/handlePasteElement
  // mas pro efeito, não pro elemento em si.
  const handleCopyAnimation = () => {
    if (!selectedEl) return;
    const entries = getAnimationsAt(currentSlide.html, selectedEl.index);
    if (!entries.length) return;
    setAnimationClipboard(entries);
  };

  const handlePasteAnimation = () => {
    if (!selectedEl || !animationClipboard) return;
    updateCurrentSlideHtml((html) => setAllAnimationsAt(html, selectedEl.index, animationClipboard));
  };

  // Cor da fonte e família tipográfica do elemento selecionado (painel
  // "Texto") — `updateCurrentSlideHtml` (não `mutateCurrentSlideHtml`) mantém
  // a seleção e o painel aberto, mesmo espírito do preset de animação: dá pra
  // testar várias cores/fontes em sequência sem reclicar no elemento.
  // `debounced` no arrasto do seletor de cor nativo evita um commit de
  // undo/redo por pixel de matiz percorrido.
  const handleSetTextColor = (color) => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((html) => setTextStyleAt(html, selectedEl.index, { color }), { debounced: true });
  };

  const handleSetFontFamily = (fontFamily) => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((html) => setTextStyleAt(html, selectedEl.index, { fontFamily }));
  };

  // Lê o tamanho JÁ RENDERIZADO do elemento selecionado direto do iframe
  // (getComputedStyle) — títulos/parágrafos não têm font-size inline por
  // padrão (vem da tag <h1>/<p> ou do CSS que a IA gerou), então sem isto o
  // botão "+"/"-" não teria de onde partir na primeira vez que o usuário
  // mexe no tamanho.
  const getSelectedElComputedFontSize = () => {
    if (!selectedEl) return null;
    const doc = stageIframeRef.current?.contentDocument;
    const container = doc?.querySelector('.slide-root') || doc?.body;
    const el = container?.children?.[selectedEl.index];
    if (!el) return null;
    const size = parseFloat(doc.defaultView.getComputedStyle(el).fontSize);
    return Number.isFinite(size) ? Math.round(size) : null;
  };

  const handleSetFontSize = (fontSizePx) => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((html) => setTextStyleAt(html, selectedEl.index, { fontSize: fontSizePx ? `${fontSizePx}px` : '' }), { debounced: true });
  };

  // Fundo da CAIXA de texto (não confundir com o fundo do slide inteiro) —
  // aceita tanto uma cor sólida ("#123456") quanto um `linear-gradient(...)`
  // pronto (ver GRADIENT_SWATCHES/handleSetTextBackgroundGradient abaixo).
  const handleSetTextBackground = (background) => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((html) => setTextStyleAt(html, selectedEl.index, { background }), { debounced: true });
  };

  const handleSetTextBackgroundGradient = (from, to) => {
    handleSetTextBackground(`linear-gradient(135deg, ${from}, ${to})`);
  };

  const handleClearTextStyle = () => {
    if (!selectedEl) return;
    updateCurrentSlideHtml((html) => setTextStyleAt(html, selectedEl.index, { color: '', fontFamily: '', fontSize: '', background: '' }));
  };

  // Desfaz o arrasto (ver 'reposition' em handleMessage): devolve o elemento
  // pro fluxo normal do slide-root.
  const handleClearPosition = () => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => clearPositionAt(html, selectedEl.index));
  };

  const handleClearCrop = () => {
    if (!selectedEl) return;
    mutateCurrentSlideHtml((html) => clearCropAt(html, selectedEl.index));
  };

  // Restringe a próxima mensagem da IA a editar só o elemento selecionado —
  // evita o problema de pedir uma mudança pontual e a IA reescrever/derrubar
  // o resto do slide (ela só recebe e só devolve o fragmento deste elemento).
  const handleScopeChatToSelection = () => {
    if (!selectedEl) return;
    setChatScope({ index: selectedEl.index });
    setChatOpen(true);
  };

  // Lê um File direto no navegador e devolve só a parte base64 (sem o prefixo
  // "data:...;base64,") — mesmo formato que a rota /upload-file já devolve
  // pra anexos de imagem (ver handleAttachFile abaixo), mas sem precisar
  // fazer uma viagem ao servidor só pra reencodar um arquivo que já está no
  // navegador (útil pro paste de imagem, que não passa por <input type=file>).
  const readFileAsBase64 = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Falha ao ler o arquivo.'));
    reader.readAsDataURL(file);
  });

  // Colar (Ctrl+V) uma imagem copiada de fora (print, imagem da internet)
  // direto no campo de instrução do chat — útil pra mostrar exatamente o
  // elemento/trecho do slide que o professor quer alterar, em vez de só
  // descrever em texto. Só intercepta quando o clipboard tem de fato um
  // ARQUIVO de imagem; colar texto normal continua funcionando do jeito
  // padrão do navegador (sem preventDefault nesse caso).
  const handleChatInputPaste = async (e) => {
    const items = Array.from(e.clipboardData?.items || []);
    const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'));
    if (!imageItem) return;
    e.preventDefault();
    const file = imageItem.getAsFile();
    if (!file) return;
    try {
      const data = await readFileAsBase64(file);
      setChatAttachments((prev) => [...prev, { id: Date.now().toString(), kind: 'image', name: 'Imagem colada', mimeType: file.type, data }]);
    } catch {
      alert('Não foi possível colar a imagem.');
    }
  };

  const handleAttachFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;

    setAttachLoading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await apiFetch('/api/materials/upload-file', { method: 'POST', body: formData });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Falha ao anexar arquivo.');

      if (data.mimeType && data.mimeType.startsWith('image/')) {
        setChatAttachments(prev => [...prev, { id: Date.now().toString(), kind: 'image', name: data.filename, mimeType: data.mimeType, data: data.base64 }]);
      } else {
        setChatAttachments(prev => [...prev, { id: Date.now().toString(), kind: 'text', name: data.filename, content: data.text }]);
      }
    } catch (err) {
      alert('Erro ao anexar arquivo: ' + err.message);
    } finally {
      setAttachLoading(false);
      setShowAttachMenu(false);
    }
  };

  const handleAttachLink = async () => {
    if (!attachLinkUrl.trim()) return;
    setAttachLoading(true);

    try {
      const res = await apiFetch('/api/materials/parse-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: attachLinkUrl })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Falha ao ler o link.');

      setChatAttachments(prev => [...prev, { id: Date.now().toString(), kind: 'text', name: attachLinkUrl, content: data.text }]);
      setAttachLinkUrl('');
    } catch (err) {
      alert('Erro ao anexar link: ' + err.message);
    } finally {
      setAttachLoading(false);
      setShowAttachMenu(false);
    }
  };

  const removeAttachment = (id) => {
    setChatAttachments(prev => prev.filter(a => a.id !== id));
  };

  // Recalcula a altura do textarea a cada mudança de `chatInput` — cresce com
  // o texto (até CHAT_INPUT_MAX_HEIGHT, depois rola por dentro) e encolhe de
  // volta pra uma linha tanto ao apagar manualmente quanto ao ENVIAR (que
  // limpa `chatInput` via setChatInput('') em handleSendChatMessage, sem
  // passar pelo onChange do campo — por isso o efeito, não só o onChange).
  useEffect(() => {
    const el = chatInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, CHAT_INPUT_MAX_HEIGHT) + 'px';
  }, [chatInput]);

  // Enter sozinho envia (comportamento de sempre); Shift+Enter insere uma
  // quebra de linha — como <textarea> não tem um "onSubmit" nativo pra
  // Enter, precisa deste onKeyDown chamando o mesmo handler do botão de
  // enviar/form (ele já faz e.preventDefault(), funciona igual vindo de um
  // KeyboardEvent).
  const handleChatInputKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      handleSendChatMessage(e);
    }
  };

  const handleSendChatMessage = async (e) => {
    e.preventDefault();
    if (!chatInput.trim() || chatLoading) return;

    const userText = chatInput;
    const attachmentsSent = chatAttachments;
    const scopeAtSend = chatScope;
    // Fixa QUAL slide está sendo editado (por id, não por índice numérico) —
    // a resposta da IA só chega depois de vários segundos, tempo em que o
    // usuário pode navegar pra outro slide ou inserir/remover slides antes
    // deste, o que mudaria o índice numérico sem mudar o slide em si.
    const targetSlideId = currentSlide.id;
    setChatInput('');
    setChatAttachments([]);
    setChatScope(null);
    setChatMessages(prev => [...prev, { sender: 'user', text: userText, attachments: attachmentsSent }]);
    setChatLoading(true);

    const materials = attachmentsSent.filter(a => a.kind === 'text').map(a => `[${a.name}]\n${a.content}`).join('\n\n');
    const images = attachmentsSent.filter(a => a.kind === 'image').map(({ mimeType, data }) => ({ mimeType, data }));
    const elementHtml = scopeAtSend ? getElementAt(currentSlide.html, scopeAtSend.index) : null;

    try {
      const res = await apiFetch('/api/ai/edit-slide', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          llm: getLlmChoice(),
          currentHtml: currentSlide.html,
          instruction: userText,
          materials: materials || undefined,
          images: images.length ? images : undefined,
          elementHtml: elementHtml || undefined
        })
      });
      const data = await res.json();

      if (data.success && data.newHtml) {
        // Lê o estado mais recente (não `presentation`/`activeIndex`
        // capturados por closure antes do await acima) e localiza o slide
        // alvo pelo id fixado no início — o usuário pode ter navegado,
        // inserido ou reordenado slides enquanto a IA respondia; usar o
        // array desatualizado sobrescreveria (e descartaria) essas mudanças.
        const latestPresentation = presentationRef.current;
        const targetIndex = latestPresentation.slides.findIndex((s) => s.id === targetSlideId);

        if (targetIndex === -1) {
          setChatMessages(prev => [...prev, { sender: 'ai', text: '⚠️ O slide que estava sendo editado não existe mais (foi apagado enquanto a IA respondia).' }]);
        } else {
          const baseHtml = latestPresentation.slides[targetIndex].html;
          // Com escopo: a resposta é só o fragmento do elemento selecionado —
          // substitui apenas ele, preservando o resto do slide intacto.
          const updatedHtml = scopeAtSend
            ? replaceElementAt(baseHtml, scopeAtSend.index, data.newHtml)
            : data.newHtml;
          const updatedSlides = [...latestPresentation.slides];
          updatedSlides[targetIndex] = {
            ...updatedSlides[targetIndex],
            html: updatedHtml
          };
          commit({ ...latestPresentation, slides: updatedSlides });
          const successText = scopeAtSend
            ? `✨ Elemento selecionado atualizado com sucesso!`
            : `✨ Slide #${targetIndex + 1} atualizado com sucesso!`;
          setChatMessages(prev => [
            ...prev,
            { sender: 'ai', text: data.warning ? `${successText}\n⚠️ ${data.warning}` : successText }
          ]);
        }
      } else {
        throw new Error(data.error || 'Falha ao atualizar.');
      }
    } catch (err) {
      setChatMessages(prev => [...prev, { sender: 'ai', text: `❌ Erro: ${err.message}` }]);
    } finally {
      setChatLoading(false);
    }
  };

  if (showPresenterWindow) {
    return (
      <PresenterWindow
        slides={presentation.slides}
        currentIndex={activeIndex}
        atClosingSlide={atClosingSlide}
        closingSlide={atClosingSlide ? currentSlide : null}
        onNext={handleNext}
        onPrev={handlePrev}
        onClose={() => setShowPresenterWindow(false)}
        speakerNotes={currentSlide.notes}
      />
    );
  }

  // Traço fino entre grupos da toolbar do editor — mesma linguagem visual do
  // separador já usado em PublicViewerControls.jsx, só reaproveitado aqui.
  const ToolbarDivider = () => (
    <div style={{ width: '1px', height: '22px', background: 'rgba(255,255,255,0.12)', flexShrink: 0, margin: '0 0.1rem' }} />
  );

  return (
    <div className={`main-layout ${isFullscreen ? 'full-presentation' : ''}`}>
      {/* Gaveta móvel da lista de slides usa uma sobreposição pra fechar ao tocar
          fora — o chat flutuante não (fecha só pelo próprio X, como os
          painéis de transição/animação). */}
      {!isFullscreen && mobileSlideListOpen && (
        <div
          className="mobile-drawer-backdrop below-header"
          onClick={() => setMobileSlideListOpen(false)}
        />
      )}

      {/* Sidebar Esquerda (Miniaturas de Slides) — fica sempre montada
          (mesmo em tela cheia, só escondida via CSS) em vez de
          desmontar/remontar com `isFullscreen`: cada miniatura carrega o
          próprio slide num iframe (ver LazySlidePreview em SlideList.jsx,
          que só monta a prévia real quando ela entra na viewport uma vez e
          nunca desmonta depois). Desmontar o componente inteiro toda vez que
          entra/sai da apresentação (F, botão de tela cheia) reiniciava esse
          estado do zero, e voltar pra este painel recarregava TODAS as
          miniaturas já visíveis de novo, uma a uma — exatamente o
          "carregando e recarregando" relatado. */}
      <SlideList
        style={isFullscreen ? { display: 'none' } : undefined}
        className={mobileSlideListOpen ? 'mobile-open' : ''}
        slides={presentation.slides}
        activeIndex={activeIndex}
        onSelectSlide={(idx) => {
          emitSlideChanged(idx);
          setMobileSlideListOpen(false);
        }}
        onClose={() => setMobileSlideListOpen(false)}
        onAddSlide={() => handleAddSlideAt(presentation.slides.length)}
        onAddTemplate={() => handleOpenTemplateGallery(activeIndex + 1)}
        onAddSlideWithAI={() => handleOpenAISingleSlide(activeIndex + 1)}
        onAddSlideWithCode={() => handleOpenCodeSlide(activeIndex + 1)}
        onOpenPromptGenerator={() => setPromptGeneratorOpen(true)}
        onInsertSlideAfter={(idx) => handleAddSlideAt(idx + 1)}
        onToggleHideSlide={handleToggleHideSlide}
        trashedSlidesCount={(presentation.trashedSlides || []).length}
        onOpenSlideTrash={() => setSlideTrashOpen(true)}
        onDeleteSlide={(idxToDelete) => {
          if (presentation.slides.length <= 1) return;
          const deletedSlide = presentation.slides[idxToDelete];
          const newSlides = presentation.slides.filter((_, i) => i !== idxToDelete);
          // Vai pra lixeira desta apresentação em vez de sumir de vez — ver
          // SlideTrashModal/handleRestoreTrashedSlide acima.
          const newTrashed = [...(presentation.trashedSlides || []), { ...deletedSlide, trashedAt: Date.now() }].slice(-TRASHED_SLIDES_LIMIT);
          commit({ ...presentation, slides: newSlides, trashedSlides: newTrashed });
          // Sem isto, apagar o slide ativo (ou qualquer um antes dele) deixava
          // activeIndex apontando para fora do novo array — o palco caía no
          // placeholder "Nenhum slide gerado" e parecia que nada tinha acontecido.
          setActiveIndex((prev) => {
            const shifted = idxToDelete < prev ? prev - 1 : prev;
            return Math.min(shifted, newSlides.length - 1);
          });
        }}
        onDuplicateSlide={(idxToDuplicate) => {
          // Clona o slide inteiro (mesmo html/branches/type/etc.) só com um
          // id novo — insere logo depois do original e já seleciona a cópia,
          // pra editar o conteúdo dela sem afetar a original.
          const original = presentation.slides[idxToDuplicate];
          const duplicate = { ...original, id: `slide-${Date.now()}` };
          const newSlides = [...presentation.slides];
          newSlides.splice(idxToDuplicate + 1, 0, duplicate);
          commit({ ...presentation, slides: newSlides });
          setActiveIndex(idxToDuplicate + 1);
        }}
        onReorderSlides={(fromIndex, toIndex) => {
          const newSlides = [...presentation.slides];
          const [moved] = newSlides.splice(fromIndex, 1);
          newSlides.splice(toIndex, 0, moved);
          commit({ ...presentation, slides: newSlides });
          // Reordenar não deve trocar QUAL slide está selecionado — só
          // recalcula onde esse mesmo slide foi parar no array novo.
          setActiveIndex((prevActive) => {
            if (prevActive === fromIndex) return toIndex;
            if (fromIndex < prevActive && toIndex >= prevActive) return prevActive - 1;
            if (fromIndex > prevActive && toIndex <= prevActive) return prevActive + 1;
            return prevActive;
          });
        }}
      />

      {/* Palco Principal de Apresentação */}
      <div className="stage-container">
        {!isFullscreen && (
          <div style={{ display: 'flex', flexWrap: 'wrap', rowGap: '0.5rem', gap: '0.5rem', marginBottom: '1rem', width: '100%', maxWidth: '1100px', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <button
                className="btn-icon mobile-toggle-btn"
                onClick={() => setMobileSlideListOpen(true)}
                title="Ver Lista de Slides"
                style={{ background: 'rgba(255,255,255,0.08)' }}
              >
                <Menu size={18} />
              </button>
              {isEditingTitle ? (
                <form
                  onSubmit={(e) => { e.preventDefault(); handleSaveTitle(); }}
                  style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  <input
                    type="text"
                    autoFocus
                    className="chat-input"
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    onBlur={handleSaveTitle}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveTitle();
                      if (e.key === 'Escape') setIsEditingTitle(false);
                    }}
                    style={{ fontSize: '0.95rem', fontWeight: 700, padding: '0.2rem 0.5rem', width: '240px' }}
                  />
                </form>
              ) : (
                <h1
                  onClick={() => { setIsEditingTitle(true); setTitleDraft(presentation.title || ''); }}
                  title="Clique para renomear a apresentação"
                  style={{ fontSize: '1.1rem', fontWeight: 800, color: '#f3f4f6', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                >
                  <span>{presentation.title}</span>
                  <Pencil size={13} style={{ opacity: 0.6 }} />
                  <span style={{ fontSize: '0.85rem', fontWeight: 400, color: '#9ca3af' }}>({atClosingSlide ? 'Encerramento' : `${activeIndex + 1}/${presentation.slides.length}`})</span>
                </h1>
              )}
            </div>

            <div style={{ display: 'flex', flexWrap: 'nowrap', columnGap: '0.6rem', alignItems: 'center', overflowX: 'auto', minWidth: 0, flex: '1 1 auto', paddingBottom: '2px' }}>
            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexShrink: 0 }}>
              {!atClosingSlide && (() => {
                const currentTransition = resolveTransition(currentSlide.transition);
                const currentPreset = TRANSITION_PRESETS.find((p) => p.id === currentTransition.type) || TRANSITION_PRESETS[0];
                return (
                  <div style={{ position: 'relative' }}>
                    <button
                      className={`btn-primary ${transitionPanelOpen ? 'active' : ''}`}
                      onClick={() => setTransitionPanelOpen((v) => !v)}
                      title="Transição de entrada deste slide"
                      style={{ background: 'rgba(255,255,255,0.08)', fontSize: '0.78rem', padding: '0.4rem 0.6rem' }}
                    >
                      <ArrowLeftRight size={15} /> <span className="btn-label">{currentPreset.label}</span>
                    </button>

                    {transitionPanelOpen && (
                      <div
                        className="glass-panel"
                        style={{
                          position: 'absolute',
                          top: 'calc(100% + 6px)',
                          left: 0,
                          zIndex: 41,
                          width: '250px',
                          padding: '0.7rem',
                          background: 'rgba(15, 23, 42, 0.97)'
                        }}
                      >
                        <div style={{ fontSize: '0.7rem', color: '#9ca3af', marginBottom: '0.5rem' }}>
                          Como este slide entra em cena
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.35rem', marginBottom: '0.65rem' }}>
                          {TRANSITION_PRESETS.map((preset) => {
                            const active = currentTransition.type === preset.id;
                            return (
                              <button
                                key={preset.id}
                                onClick={() => handleChangeSlideTransition({ type: preset.id })}
                                style={{
                                  fontSize: '0.7rem',
                                  fontWeight: 700,
                                  padding: '0.4rem 0.3rem',
                                  borderRadius: '0.4rem',
                                  cursor: 'pointer',
                                  border: active ? '1px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.1)',
                                  background: active ? 'rgba(34,211,238,0.15)' : 'rgba(255,255,255,0.04)',
                                  color: active ? '#67e8f9' : '#e5e7eb'
                                }}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                        </div>

                        <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', color: '#9ca3af', marginBottom: '0.15rem' }}>
                          <span>Duração</span><span>{currentTransition.duration.toFixed(1)}s</span>
                        </label>
                        <input
                          type="range"
                          min={TRANSITION_DURATION_RANGE.min}
                          max={TRANSITION_DURATION_RANGE.max}
                          step={TRANSITION_DURATION_RANGE.step}
                          value={currentTransition.duration}
                          disabled={currentTransition.type === 'none'}
                          onChange={(e) => handleChangeSlideTransition({ duration: Number(e.target.value) })}
                          style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
                        />
                      </div>
                    )}
                  </div>
                );
              })()}
              <select
                className="chat-input"
                value={currentSlide.type || ''}
                onChange={(e) => handleChangeSlideType(e.target.value)}
                title="Modo de Interatividade deste Slide (ativa o painel de resultados ao vivo para o apresentador)"
                disabled={atClosingSlide}
                style={{ fontSize: '0.72rem', padding: '0.35rem 0.45rem', width: 'auto' }}
              >
                <option value="">Sem interatividade</option>
                <option value="quiz">Quiz ao Vivo</option>
                <option value="wordcloud">Nuvem de Palavras</option>
                <option value="tbl">TBL — Verificação Individual (iRAT)</option>
                <option value="hotspot">Hotspot em Imagem</option>
                <option value="points">Distribuir 100 Pontos</option>
              </select>

              {!atClosingSlide && currentSlide.type && (
                <>
                  <button
                    ref={moveInteractivityBtnRef}
                    className={`btn-icon ${showMoveInteractivityPanel ? 'active' : ''}`}
                    onClick={() => {
                      if (!showMoveInteractivityPanel) {
                        const rect = moveInteractivityBtnRef.current.getBoundingClientRect();
                        setMoveInteractivityPanelPos({ top: rect.bottom + 6, left: rect.left });
                      }
                      setShowMoveInteractivityPanel((v) => !v);
                    }}
                    title="Mover esta interatividade pra outro slide (mantém as perguntas/config; útil pra atualizar o conteúdo deste slide sem perder o que já foi configurado)"
                  >
                    <Move size={16} />
                  </button>

                  {showMoveInteractivityPanel && (
                    <div
                      className="glass-panel"
                      style={{
                        position: 'fixed',
                        top: `${moveInteractivityPanelPos.top}px`,
                        left: `${moveInteractivityPanelPos.left}px`,
                        zIndex: 500,
                        width: '280px',
                        padding: '0.7rem',
                        background: 'rgba(15, 23, 42, 0.97)'
                      }}
                    >
                      <div style={{ fontSize: '0.72rem', color: '#9ca3af', marginBottom: '0.5rem' }}>
                        Move {INTERACTIVITY_TYPE_LABELS[currentSlide.type] || 'esta interatividade'} deste slide pra outro, sem perder os dados. Este slide fica sem interatividade depois.
                      </div>
                      <select
                        className="chat-input"
                        value={moveInteractivityTargetId}
                        onChange={(e) => setMoveInteractivityTargetId(e.target.value)}
                        style={{ width: '100%', fontSize: '0.78rem', marginBottom: '0.55rem' }}
                      >
                        <option value="">Escolha o slide de destino...</option>
                        {presentation.slides.map((s, sIdx) => (
                          s.id === currentSlide.id ? null : (
                            <option key={s.id} value={s.id} style={{ background: '#111827', color: '#e5e7eb' }}>
                              #{sIdx + 1} — {s.title || `Slide ${sIdx + 1}`}{s.type ? ` (já tem ${INTERACTIVITY_TYPE_LABELS[s.type] || s.type})` : ''}
                            </option>
                          )
                        ))}
                      </select>
                      <button
                        className="btn-primary"
                        onClick={() => handleMoveInteractivity(moveInteractivityTargetId)}
                        disabled={!moveInteractivityTargetId}
                        style={{ width: '100%', justifyContent: 'center', fontSize: '0.78rem', padding: '0.4rem' }}
                      >
                        <Move size={14} /> Mover
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>

            <ToolbarDivider />

            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexShrink: 0 }}>
              <button className="btn-icon" onClick={handleUndo} disabled={!canUndo} title="Desfazer (Ctrl+Z)">
                <Undo2 size={18} />
              </button>
              <button className="btn-icon" onClick={handleRedo} disabled={!canRedo} title="Refazer (Ctrl+Shift+Z)">
                <Redo2 size={18} />
              </button>
            </div>

            <ToolbarDivider />

            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexShrink: 0 }}>
              <button className="btn-icon" onClick={() => setIsMediaDrawerOpen(!isMediaDrawerOpen)} title="Biblioteca de Mídias (Drag & Drop)">
                <Image size={18} />
              </button>
              <button className="btn-icon" onClick={() => setIsWidgetDrawerOpen(!isWidgetDrawerOpen)} title="Inserir Blocos, Layouts e Widgets Interativos">
                <Puzzle size={18} />
              </button>
              <button className="btn-icon" onClick={() => setSlideBgModalOpen(true)} title="Alterar Cor de Fundo do Slide Ativo (Cor ou Gradiente)">
                <Palette size={18} />
              </button>
              <button
                className={`btn-icon ${isCurrentSlideInverted ? 'active' : ''}`}
                onClick={handleToggleSlideColorMode}
                disabled={atClosingSlide}
                title={isCurrentSlideInverted ? "Desfazer Inversão de Cores neste Slide (voltar à aparência original)" : "Inverter Cores deste Slide (escuro↔claro, ideal para sala iluminada/projetor — a Cor de Fundo escolhida na Paleta continua independente)"}
                style={isCurrentSlideInverted ? { background: 'rgba(250, 204, 21, 0.18)', color: '#facc15' } : undefined}
              >
                <SunMoon size={18} />
              </button>
              <button className="btn-icon" onClick={() => setSlideBrandingModalOpen(true)} title="Informações Identificadoras (Aplicar Rodapé/Autor em todos os slides)">
                <UserCheck size={18} />
              </button>
              <button
                className={`btn-icon ${isCurrentSlideScrollable ? 'active' : ''}`}
                onClick={handleToggleSlideScrollable}
                disabled={atClosingSlide}
                title={isCurrentSlideScrollable ? "Desativar barra de rolagem no slide" : "Ativar barra de rolagem no slide (Permite rolar o conteúdo caso ultrapasse a tela)"}
                style={isCurrentSlideScrollable ? { background: 'rgba(56, 189, 248, 0.18)', color: '#38bdf8' } : undefined}
              >
                <ScrollText size={18} />
              </button>
              <button
                className={`btn-icon ${isCurrentSlideNativeScaled ? 'active' : ''}`}
                onClick={handleToggleNativeScale}
                disabled={atClosingSlide}
                title={isCurrentSlideNativeScaled ? "Desfazer ajuste de tamanho (voltar ao zoom normal)" : "Ajustar tamanho — amplia o slide (zoom) pra ler melhor, sempre que ele aparecer"}
                style={isCurrentSlideNativeScaled ? { background: 'rgba(167, 139, 250, 0.18)', color: '#a78bfa' } : undefined}
              >
                <Maximize2 size={18} />
              </button>
              <button
                className={`btn-icon ${showBranchPanel ? 'active' : ''}`}
                onClick={() => setShowBranchPanel(!showBranchPanel)}
                title="Configurar Trilha de Decisão (votação da turma ao vivo)"
                disabled={atClosingSlide}
                style={currentSlide.branches?.length > 0 ? { background: 'rgba(56, 189, 248, 0.18)', color: '#38bdf8' } : undefined}
              >
                <GitBranch size={18} />
              </button>
              <button className="btn-icon" onClick={() => setShowCodeEditor(!showCodeEditor)} title="Ver / Editar HTML do Slide">
                <Code size={18} />
              </button>
              <button
                className="btn-icon"
                onClick={handlePasteElement}
                disabled={!elementClipboard || atClosingSlide}
                title={elementClipboard ? 'Colar elemento copiado neste slide' : 'Copie um elemento primeiro (botão "Copiar" na barra do elemento selecionado)'}
              >
                <ClipboardPaste size={18} />
              </button>
            </div>

            <ToolbarDivider />

            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexShrink: 0 }}>
              <button
                className={`btn-icon ${presentation.relatedPresentationId ? 'active' : ''}`}
                onClick={() => setRelatedPickerOpen(true)}
                title={presentation.relatedPresentationId ? `Aula relacionada: ${presentation.relatedPresentationTitle}` : 'Vincular aula relacionada (aparece no encerramento)'}
              >
                <Milestone size={18} />
              </button>
              <button
                className="btn-icon"
                onClick={() => setIsShareOpen(true)}
                disabled={!presentation.id}
                title={presentation.id ? 'Gerar link público só-visualização' : 'Salve a apresentação antes de compartilhar'}
              >
                <Share2 size={18} />
              </button>
              <button className="btn-icon" onClick={() => { setReportFinalize(false); setIsReportOpen(true); }} title="Relatórios da sessão">
                <BarChart3 size={18} />
              </button>
              <button className="btn-icon" onClick={() => setRemoteControlOpen(true)} title="Controle remoto pelo celular (avançar/voltar slide à distância)">
                <Smartphone size={18} />
              </button>
              <button className="btn-icon" onClick={() => setExportModalOpen(true)} disabled={!presentation.slides?.length} title="Baixar apresentação em PDF ou PPTX">
                <Download size={18} />
              </button>
              {!atClosingSlide && (
                <button
                  className={`btn-icon ${notesPanelOpen ? 'active' : ''}`}
                  onClick={() => setNotesPanelOpen((v) => !v)}
                  title={notesPanelOpen ? 'Ocultar anotações do apresentador' : 'Mostrar anotações do apresentador (visíveis só pra você)'}
                  style={currentSlide.notes ? { color: '#38bdf8' } : undefined}
                >
                  <StickyNote size={18} />
                </button>
              )}
              <button
                className={`btn-icon ${chatOpen ? 'active' : ''}`}
                onClick={() => setChatOpen((v) => !v)}
                title="Editar Slide com IA"
              >
                <Bot size={18} />
              </button>
            </div>
            </div>

            {/* Fora do grupo acima (que tem seu próprio flex-wrap e pode quebrar
                em telas mais estreitas) — como item de nível externo com
                margin-left:auto, "Exibição"/"Apresentar" ficam sempre grudados
                na borda direita da MESMA linha, mesmo se o resto do menu tiver
                quebrado por falta de espaço (antes, por estarem dentro daquele
                grupo, quebravam junto e caíam soltos à esquerda numa segunda
                linha — ver captura de tela do usuário). */}
            <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginLeft: 'auto', flexShrink: 0 }}>
              <button className="btn-primary" onClick={() => setShowPresenterWindow(true)} title="Visão Apresentador (janela separada com notas e controles)" style={{ background: 'rgba(255,255,255,0.08)', fontSize: '0.82rem' }}>
                <Tv size={16} /> <span className="btn-label">Exibição</span>
              </button>
              <button className="btn-primary" onClick={toggleFullscreen} style={{ fontSize: '0.82rem' }}>
                <Play size={16} /> <span className="btn-label">Apresentar (F)</span>
              </button>
            </div>
          </div>
        )}

        {!isFullscreen && currentSlide.type === 'quiz' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', width: '100%', maxWidth: '1100px' }}>
            <button
              className="btn-secondary"
              onClick={() => setQuizModalOpen(true)}
              style={{ fontSize: '0.8rem', fontWeight: 700, gap: '0.4rem' }}
            >
              <HelpCircle size={15} /> Editar perguntas do quiz ({getQuizQuestions(currentSlide).length || 1})
            </button>
            <span style={{ fontSize: '0.75rem', color: '#6b7280' }}>
              ou clique no ícone "?" no canto do slide
            </span>
          </div>
        )}

        {!isFullscreen && currentSlide.type === 'wordcloud' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', width: '100%', maxWidth: '1100px' }}>
            <input
              type="text"
              className="chat-input"
              placeholder='Pergunta disparadora (ex: "Qual a primeira palavra que vem à mente sobre efeitos adversos?")'
              value={currentSlide.wordcloudConfig?.question || ''}
              onChange={(e) => handleChangeWordcloudConfig({ question: e.target.value })}
              style={{ flex: 1, fontSize: '0.8rem', boxSizing: 'border-box' }}
            />
            <span style={{ fontSize: '0.75rem', color: '#6b7280', flexShrink: 0 }}>
              clique no ícone "?" no canto do slide pra ver os resultados
            </span>
          </div>
        )}

        {!isFullscreen && currentSlide.type === 'hotspot' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'flex-start', marginBottom: '0.75rem', width: '100%', maxWidth: '1100px', padding: '0.75rem', background: 'rgba(255,255,255,0.03)', borderRadius: '0.5rem' }}>
            <div style={{ flex: 1 }}>
              <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <input
                  type="text"
                  className="chat-input"
                  placeholder="URL da imagem"
                  value={currentSlide.hotspotConfig?.imageUrl || ''}
                  onChange={(e) => handleChangeHotspotConfig({ imageUrl: e.target.value })}
                  style={{ flex: 1, fontSize: '0.8rem', boxSizing: 'border-box' }}
                />
                <label
                  className="btn-secondary"
                  style={{ flexShrink: 0, padding: '0 0.7rem', gap: '0.35rem', fontSize: '0.78rem', fontWeight: 600, opacity: hotspotUploading ? 0.7 : 1, pointerEvents: hotspotUploading ? 'none' : 'auto' }}
                  title="Fazer upload de uma imagem do seu computador"
                >
                  {hotspotUploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                  {hotspotUploading ? 'Enviando...' : 'Upload'}
                  <input type="file" accept="image/*" style={{ display: 'none' }} onChange={handleUploadHotspotImage} disabled={hotspotUploading} />
                </label>
              </div>
              {hotspotUploadError && (
                <p style={{ fontSize: '0.72rem', color: '#f87171', marginTop: '-0.2rem', marginBottom: '0.5rem' }}>{hotspotUploadError}</p>
              )}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <label style={{ fontSize: '0.75rem', color: '#9ca3af' }}>Raio de tolerância (%)</label>
                <input
                  type="number"
                  className="chat-input"
                  min="3"
                  max="40"
                  value={currentSlide.hotspotConfig?.radius ?? 10}
                  onChange={(e) => handleChangeHotspotConfig({ radius: Number(e.target.value) })}
                  style={{ width: '70px', fontSize: '0.8rem' }}
                />
                <input
                  type="text"
                  list="quiz-topic-options"
                  className="chat-input"
                  placeholder="Assunto (ex: Farmacocinética)"
                  value={currentSlide.topic || ''}
                  onChange={(e) => handleChangeTopic(e.target.value)}
                  style={{ flex: 1, fontSize: '0.8rem', boxSizing: 'border-box' }}
                  title="Agrupa esta pergunta no relatório final de desempenho por assunto"
                />
                <datalist id="quiz-topic-options">
                  {[...new Set(presentation.slides.map((s) => s.topic).filter(Boolean))].map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
              <p style={{ fontSize: '0.72rem', color: '#6b7280', marginTop: '0.4rem' }}>
                Clique na miniatura ao lado para marcar o ponto correto. Pra ver os resultados ao vivo, clique no ícone "?" no canto do slide.
              </p>
            </div>

            {currentSlide.hotspotConfig?.imageUrl && (
              <div style={{ position: 'relative', width: '160px', flexShrink: 0, cursor: 'crosshair' }} onClick={handleMarkHotspotPoint}>
                <img src={currentSlide.hotspotConfig.imageUrl} alt="Prévia do hotspot" style={{ width: '100%', borderRadius: '0.5rem', display: 'block' }} />
                {currentSlide.hotspotConfig?.x != null && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${currentSlide.hotspotConfig.x}%`,
                      top: `${currentSlide.hotspotConfig.y}%`,
                      transform: 'translate(-50%, -50%)',
                      width: '14px',
                      height: '14px',
                      borderRadius: '50%',
                      background: 'var(--accent-primary)',
                      border: '2px solid #fff',
                      boxShadow: '0 0 8px rgba(34,211,238,0.8)',
                      pointerEvents: 'none'
                    }}
                  />
                )}
              </div>
            )}
          </div>
        )}

        {!isFullscreen && currentSlide.type === 'points' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.75rem', width: '100%', maxWidth: '1100px', padding: '0.75rem', background: 'rgba(255,255,255,0.03)', borderRadius: '0.5rem' }}>
            <input
              type="text"
              className="chat-input"
              placeholder="Pergunta (ex: Como você distribuiria o orçamento entre estas condutas?)"
              value={currentSlide.pointsConfig?.question || ''}
              onChange={(e) => handleChangePointsConfig({ question: e.target.value })}
              style={{ width: '100%', fontSize: '0.8rem', boxSizing: 'border-box' }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.5rem' }}>
              {['A', 'B', 'C', 'D'].map((key) => (
                <input
                  key={key}
                  type="text"
                  className="chat-input"
                  placeholder={`Alternativa ${key}`}
                  value={currentSlide.pointsConfig?.labels?.[key] || ''}
                  onChange={(e) => handleChangePointsConfig({ labels: { [key]: e.target.value } })}
                  style={{ width: '100%', fontSize: '0.8rem', boxSizing: 'border-box' }}
                />
              ))}
            </div>
            <p style={{ fontSize: '0.72rem', color: '#6b7280', margin: 0 }}>
              Deixe em branco pra usar "Opção A/B/C/D" (padrão). Pra ver os resultados ao vivo, clique no ícone "?" no canto do slide.
            </p>
          </div>
        )}

        {!isFullscreen && showBranchPanel && !atClosingSlide && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '0.75rem', width: '100%', maxWidth: '1100px', padding: '0.75rem', background: 'rgba(255,255,255,0.03)', borderRadius: '0.5rem', border: '1px solid rgba(56, 189, 248, 0.25)' }}>
            <div style={{ fontSize: '0.78rem', color: '#9ca3af' }}>
              Cada opção leva a turma pra um slide diferente. Ao apresentar, os alunos votam pelo celular em qual conduta seguir antes de você revelar o caminho e avançar.
            </div>

            {(currentSlide.branches || []).map((branch, idx) => (
              <div key={idx} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                <input
                  type="text"
                  className="chat-input"
                  placeholder={`Texto da opção ${idx + 1} (ex.: Iniciar Antimicrobiano de Largo Espectro)`}
                  value={branch.optionText}
                  onChange={(e) => handleUpdateBranch(idx, { optionText: e.target.value })}
                  style={{ flex: 1, fontSize: '0.8rem' }}
                />
                <select
                  className="chat-input"
                  value={branch.targetSlideId}
                  onChange={(e) => handleUpdateBranch(idx, { targetSlideId: e.target.value })}
                  style={{ fontSize: '0.8rem', width: 'auto', maxWidth: '220px' }}
                >
                  <option value="">Ir para...</option>
                  {presentation.slides.map((s, sIdx) => (
                    s.id === currentSlide.id ? null : (
                      <option key={s.id} value={s.id}>#{sIdx + 1} — {s.title || `Slide ${sIdx + 1}`}</option>
                    )
                  ))}
                </select>
                <button className="btn-icon" onClick={() => handleRemoveBranch(idx)} title="Remover trilha" style={{ width: '28px', height: '28px' }}>
                  <X size={14} />
                </button>
              </div>
            ))}

            {(currentSlide.branches || []).length < 4 && (
              <button className="btn-primary" onClick={handleAddBranch} style={{ alignSelf: 'flex-start', background: 'rgba(255,255,255,0.08)', fontSize: '0.78rem', padding: '0.45rem 0.8rem' }}>
                <Plus size={14} /> Adicionar trilha
              </button>
            )}
          </div>
        )}

        {/* Palco do Slide com Overlay de Metodologias Ativas */}
        <div
          ref={stageRef}
          className={`presentation-stage ${isFullscreen ? 'fullscreen-stage' : ''}`}
          style={isFullscreen && stageBg ? { background: stageBg } : undefined}
        >
          {/* Viewport de rolagem nativa pro zoom manual — só este elemento
              rola (mouse/trackpad/toque/barra de rolagem, tudo de graça do
              navegador); a barra de ação/overlay/barra flutuante abaixo ficam
              FORA daqui, então continuam fixas na tela mesmo com a visão
              rolada. overflow só vira "auto" quando o zoom não é 100% (com
              tolerância de arredondamento), pra nunca aparecer uma barra de
              rolagem de 1px por erro de ponto flutuante em zoom normal. */}
          <div
            ref={zoomScrollportRef}
            className="zoom-scrollport"
            onScroll={(e) => setScrollOffset({ top: e.currentTarget.scrollTop, left: e.currentTarget.scrollLeft })}
            onPointerDown={handleScrollportPointerDown}
            onPointerMove={handleScrollportPointerMove}
            onPointerUp={handleScrollportPointerEnd}
            onPointerCancel={handleScrollportPointerEnd}
            style={{
              position: 'absolute',
              inset: 0,
              overflow: Math.abs(zoom - 1) < 0.01 ? 'hidden' : 'auto',
              scrollbarGutter: 'stable both-edges',
              // touch-action:none só quando de fato zoomado em apresentação —
              // sem isto o navegador (iPad) decide rolar nativamente ANTES do
              // JS acima ter chance de interceptar (preventDefault sozinho não
              // basta, mesmo raciocínio do buildZoomGestureScript no iframe).
              // Fora desse caso continua 'auto' — não interfere na rolagem
              // normal do editor (fora de tela cheia) nem em zoom 100%.
              touchAction: (isFullscreen && zoom > 1.01) ? 'none' : 'auto',
              // Sempre 'grab' (não reflete 'grabbing' ao vivo durante o
              // arrasto — isso é estado numa ref, não dispara re-render de
              // propósito, pra não re-renderizar a cada pointermove só por
              // causa do cursor; o iframe por baixo já mostra 'grabbing' de
              // verdade via classe CSS, essa faixa de fundo é só a borda).
              cursor: (isFullscreen && zoom > 1.01) ? 'grab' : 'default'
            }}
          >
            <div
              className="zoom-sizer"
              style={{
                position: 'relative',
                width: `${SLIDE_NATIVE_WIDTH * effectiveScale}px`,
                height: `${SLIDE_NATIVE_HEIGHT * effectiveScale}px`
              }}
            >
              <div
                className="canvas-native-layer"
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: `${SLIDE_NATIVE_WIDTH}px`,
                  height: `${SLIDE_NATIVE_HEIGHT}px`,
                  // scale3d (não scale) + backface-visibility:hidden força o Safari a
                  // promover esta camada pra compositing de GPU de verdade — sem isso,
                  // o WebKit não re-rasteriza o <iframe> filho na resolução ampliada e
                  // ele fica borrado/pixelizado em zoom alto (bug conhecido do WebKit
                  // com transform:scale ancestral de iframe; Chromium não tem esse
                  // problema, então passava despercebido em Chrome/Edge).
                  //
                  // SEM will-change:transform de propósito: essa propriedade fazia
                  // parte da correção original, mas no Chromium ela tem o efeito
                  // colateral oposto — avisa o compositor que a escala vai mudar com
                  // frequência, e ele reage escolhendo uma resolução de raster mais
                  // baixa/conservadora pro layer (pra poder reescalar via GPU depois
                  // sem recustar), em vez de rasterizar já na resolução final. Como o
                  // slide fica parado a maior parte do tempo (principalmente em
                  // apresentação em tela cheia, sem zoom manual), isso deixava o texto
                  // visivelmente mais borrado no Chrome/Edge — regressão introduzida
                  // junto da correção do Safari. scale3d + backface-visibility sozinhos
                  // já bastam pra forçar a promoção de camada no WebKit.
                  transform: `scale3d(${effectiveScale}, ${effectiveScale}, 1)`,
                  transformOrigin: 'top left',
                  WebkitBackfaceVisibility: 'hidden',
                  backfaceVisibility: 'hidden'
                }}
              >
                <div
                  key={`${atClosingSlide ? 'closing' : activeIndex}-${!!closingQuote}`}
                  className={`slide-transition-wrapper pos-transition-${atClosingSlide ? TRANSITION_DEFAULTS.type : resolveTransition(currentSlide.transition).type}`}
                  style={{ '--pos-transition-duration': `${atClosingSlide ? TRANSITION_DEFAULTS.duration : resolveTransition(currentSlide.transition).duration}s` }}
                >
                  <PresentationViewer
                    ref={stageIframeRef}
                    htmlContent={currentSlide.html}
                    editable={!isFullscreen && !atClosingSlide}
                    spotlightEnabled={isFullscreen && spotlightOn}
                    zoomGestureEnabled={isFullscreen}
                    panEnabled={isFullscreen && zoom > 1.01}
                    animationTriggersEnabled={isFullscreen && !atClosingSlide}
                    selectedElement={selectedEl}
                    cropMode={cropMode}
                    onReady={isFullscreen ? handleStageReady : undefined}
                  />
                </div>

                {/* Cursor virtual do trackpad do controle remoto (celular) —
                    posicionado em % do canvas nativo, então fica dentro da
                    MESMA camada com o transform:scale acima e acompanha o
                    zoom/apresentação automaticamente, sem conta própria.
                    pointerEvents:none pra nunca atrapalhar cliques reais do
                    mouse/caneta/laser na tela. Só existe durante apresentação
                    de verdade (isFullscreen) — em edição não faz sentido. */}
                {isFullscreen && remoteCursor && (
                  <div
                    style={{
                      position: 'absolute',
                      left: `${remoteCursor.xPct}%`,
                      top: `${remoteCursor.yPct}%`,
                      transform: 'translate(-4px, -4px)',
                      pointerEvents: 'none',
                      zIndex: 2147483647
                    }}
                  >
                    <MousePointer2 size={38} color="#22d3ee" fill="#0e7490" strokeWidth={1.5} style={{ filter: 'drop-shadow(0 2px 6px rgba(0,0,0,0.7))' }} />
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Barra de ação do elemento selecionado (clique num elemento de topo do slide) */}
          {!isFullscreen && selectedEl && (() => {
            const elementMeta = getElementMeta(currentSlide.html, selectedEl.index);
            const grouped = isGroupedAt(currentSlide.html, selectedEl.index);
            const animEntries = getAnimationsAt(currentSlide.html, selectedEl.index);
            const currentAnim = animEntries.find((e) => e.category === animCategory);
            const positioned = isPositionedAt(currentSlide.html, selectedEl.index);
            const cropped = isCroppedAt(currentSlide.html, selectedEl.index);
            const hasTable = hasTableAt(currentSlide.html, selectedEl.index);
            const textStyle = getTextStyleAt(currentSlide.html, selectedEl.index);
            // Sem override ainda: parte do tamanho REALMENTE renderizado (não
            // um valor fixo qualquer) pro "+"/"-" da primeira mexida já fazer
            // sentido — um título grande e um texto pequeno não deveriam
            // começar do mesmo número.
            const displayFontSize = parseInt(textStyle.fontSize, 10) || getSelectedElComputedFontSize() || 24;
            const bgIsGradient = textStyle.background?.startsWith('linear-gradient');
            const gradientMatch = bgIsGradient && textStyle.background.match(/linear-gradient\([^,]+,\s*([^,]+),\s*([^)]+)\)/);
            const gradientFrom = gradientMatch ? gradientMatch[1].trim() : GRADIENT_SWATCHES[0].from;
            const gradientTo = gradientMatch ? gradientMatch[2].trim() : GRADIENT_SWATCHES[0].to;
            const btnStyle = { width: '30px', height: '30px' };
            const divider = <div style={{ width: '1px', height: '20px', background: 'rgba(255,255,255,0.15)', margin: '0 0.15rem' }} />;
            // Fixa no topo/centro do CANVAS (não mais junto do elemento) —
            // antes a barra acompanhava `selectedEl.rect`, e um elemento perto
            // de qualquer borda (principalmente a direita, já que a barra é
            // larga) empurrava boa parte dos botões pra fora da área visível,
            // sem como clicar neles. `toolbarCenterX` + `translateX(-50%)` no
            // estilo (abaixo) centraliza sem precisar medir a largura real da
            // barra (varia conforme quais botões aparecem pra cada elemento).
            // Esta barra fica fora da camada escalada (canvas-native-layer) E
            // fora do .zoom-scrollport (que pode estar rolado, se o usuário
            // deu zoom) — por isso a conversão por `effectiveScale` (canvasScale
            // * zoom) E a subtração da rolagem atual, pra continuar alinhada
            // com o TOPO DO SLIDE (não mais com o elemento) mesmo rolado.
            const toolbarTop = Math.max(4, 12 - scrollOffset.top);
            const toolbarCenterX = (SLIDE_NATIVE_WIDTH * effectiveScale) / 2 - scrollOffset.left;

            return (
              <>
                <div
                  className="glass-panel"
                  style={{
                    position: 'absolute',
                    top: `${toolbarTop}px`,
                    left: `${toolbarCenterX}px`,
                    transform: 'translateX(-50%)',
                    zIndex: 40,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.15rem',
                    padding: '0.3rem',
                    background: 'rgba(15, 23, 42, 0.95)'
                  }}
                >
                  <button className="btn-icon" style={btnStyle} title="Alinhar à esquerda" onClick={() => handleAlignElement('left')}><AlignLeft size={15} /></button>
                  <button className="btn-icon" style={btnStyle} title="Centralizar" onClick={() => handleAlignElement('center')}><AlignCenter size={15} /></button>
                  <button className="btn-icon" style={btnStyle} title="Alinhar à direita" onClick={() => handleAlignElement('right')}><AlignRight size={15} /></button>
                  {divider}
                  <button
                    className={`btn-icon ${textStylePanelOpen ? 'active' : ''}`}
                    style={btnStyle}
                    title="Cor e fonte do texto"
                    onClick={() => { setAnimPanelOpen(false); setElementHtmlDraft(null); setTextStylePanelOpen((v) => !v); }}
                  >
                    <Baseline size={15} />
                  </button>
                  {divider}
                  <button className="btn-icon" style={btnStyle} title="Mover para cima" onClick={() => handleMoveElement('up')}><ArrowUp size={15} /></button>
                  <button className="btn-icon" style={btnStyle} title="Mover para baixo" onClick={() => handleMoveElement('down')}><ArrowDown size={15} /></button>
                  {divider}
                  <button className="btn-icon" style={btnStyle} title="Trazer para frente (camadas)" onClick={() => handleLayerElement('front')}><BringToFront size={15} /></button>
                  <button className="btn-icon" style={btnStyle} title="Enviar para trás (camadas)" onClick={() => handleLayerElement('back')}><SendToBack size={15} /></button>
                  {divider}
                  <button className="btn-icon" style={btnStyle} title="Copiar elemento (colar em outro slide com o botão da barra principal)" onClick={handleCopyElement}><Copy size={15} /></button>
                  {divider}
                  <button
                    className="btn-icon"
                    style={btnStyle}
                    title={animEntries.length ? 'Copiar animação deste elemento (colar em outro com o botão ao lado)' : 'Este elemento não tem animação pra copiar'}
                    onClick={handleCopyAnimation}
                    disabled={!animEntries.length}
                  >
                    <ClipboardCopy size={15} />
                  </button>
                  <button
                    className="btn-icon"
                    style={btnStyle}
                    title={animationClipboard ? 'Colar animação copiada neste elemento' : 'Copie a animação de um elemento primeiro (botão ao lado)'}
                    onClick={handlePasteAnimation}
                    disabled={!animationClipboard}
                  >
                    <ClipboardPaste size={15} />
                  </button>
                  {divider}
                  {grouped ? (
                    <button className="btn-icon" style={btnStyle} title="Desagrupar" onClick={handleUngroupElement}><Rows3 size={15} /></button>
                  ) : (
                    <>
                      <button className="btn-icon" style={btnStyle} title="Colocar ao lado do anterior" onClick={() => handleGroupElement('prev')}><Columns2 size={15} /></button>
                      <button className="btn-icon" style={btnStyle} title="Colocar ao lado do próximo" onClick={() => handleGroupElement('next')}><Columns2 size={15} style={{ transform: 'scaleX(-1)' }} /></button>
                    </>
                  )}
                  {divider}
                  <button
                    className={`btn-icon ${cropMode ? 'active' : ''}`}
                    style={btnStyle}
                    title="Recortar (aparar bordas)"
                    onClick={() => setCropMode((v) => !v)}
                  >
                    <Crop size={15} />
                  </button>
                  {cropped && (
                    <button className="btn-icon" style={btnStyle} title="Remover recorte" onClick={handleClearCrop}><X size={15} /></button>
                  )}
                  {divider}
                  <button
                    className={`btn-icon ${animPanelOpen ? 'active' : ''}`}
                    style={btnStyle}
                    title="Animar elemento"
                    onClick={() => { setTextStylePanelOpen(false); setElementHtmlDraft(null); setAnimPanelOpen((v) => !v); }}
                  >
                    <Wand2 size={15} />
                  </button>
                  {divider}
                  <button
                    className="btn-icon"
                    style={btnStyle}
                    title="Trocar layout (IA reorganiza a estrutura, mantendo texto/cores/animação)"
                    onClick={handleOpenLayoutVariations}
                  >
                    <Shuffle size={15} />
                  </button>
                  {hasTable && (
                    <>
                      {divider}
                      <button
                        className="btn-icon"
                        style={btnStyle}
                        title="Editar tabela (grade em vez de HTML)"
                        onClick={() => setTableEditOpen(true)}
                      >
                        <Table2 size={15} />
                      </button>
                    </>
                  )}
                  {elementMeta ? (
                    <>
                      {divider}
                      <button className="btn-icon" style={btnStyle} title="Editar campos" onClick={handleEditElementFields}><Pencil size={15} /></button>
                    </>
                  ) : (
                    // Título, texto solto ou diagrama/gráfico escrito direto pela IA na
                    // geração do slide — não veio da gaveta "Inserir Conteúdo", então não
                    // tem um formulário de campos pra reabrir. Fallback: editar o HTML
                    // bruto do elemento diretamente.
                    <>
                      {divider}
                      <button className={`btn-icon ${elementHtmlDraft != null ? 'active' : ''}`} style={btnStyle} title="Editar HTML" onClick={handleOpenElementHtmlEdit}><Code size={15} /></button>
                    </>
                  )}
                  {positioned && (
                    <>
                      {divider}
                      <button className="btn-icon" style={btnStyle} title="Devolver ao fluxo normal (desfazer posição livre)" onClick={handleClearPosition}><PinOff size={15} /></button>
                    </>
                  )}
                  {divider}
                  <button className="btn-icon" style={btnStyle} title="Editar este elemento com IA" onClick={handleScopeChatToSelection}><Bot size={15} /></button>
                  <button className="btn-icon" style={{ ...btnStyle, color: '#f87171' }} title="Apagar elemento" onClick={handleDeleteElement}><Trash2 size={15} /></button>
                </div>

                {animPanelOpen && (
                  <div
                    className="glass-panel"
                    style={{
                      position: 'absolute',
                      top: `${toolbarTop + 40}px`,
                      left: `${toolbarCenterX}px`,
                      transform: 'translateX(-50%)',
                      zIndex: 41,
                      width: '230px',
                      padding: '0.7rem',
                      background: 'rgba(15, 23, 42, 0.97)'
                    }}
                  >
                    <div style={{ display: 'flex', gap: '0.25rem', marginBottom: '0.5rem' }}>
                      {ANIMATION_CATEGORIES.map((cat) => {
                        const hasEntry = animEntries.some((e) => e.category === cat.id);
                        return (
                          <button
                            key={cat.id}
                            onClick={() => handleSelectAnimCategory(cat.id)}
                            style={{
                              flex: 1,
                              position: 'relative',
                              fontSize: '0.68rem',
                              fontWeight: 700,
                              padding: '0.3rem 0.2rem',
                              borderRadius: '0.35rem',
                              cursor: 'pointer',
                              border: animCategory === cat.id ? '1px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.1)',
                              background: animCategory === cat.id ? 'rgba(34,211,238,0.15)' : 'rgba(255,255,255,0.04)',
                              color: animCategory === cat.id ? '#67e8f9' : '#9ca3af'
                            }}
                          >
                            {cat.label}
                            {/* Bolinha indicando que essa categoria já tem um efeito aplicado
                                (elemento pode ter entrada + ênfase + saída ao mesmo tempo) —
                                sem isto, trocar de aba escondia efeitos já configurados sem
                                nenhum sinal de que ainda estavam lá. */}
                            {hasEntry && (
                              <span style={{ position: 'absolute', top: '2px', right: '2px', width: '5px', height: '5px', borderRadius: '50%', background: '#34d399' }} />
                            )}
                          </button>
                        );
                      })}
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.35rem', marginBottom: '0.65rem' }}>
                      {ANIMATION_PRESETS.filter((preset) => preset.category === animCategory).map((preset) => {
                        const active = currentAnim?.presetId === preset.id;
                        return (
                          <button
                            key={preset.id}
                            onClick={() => handleApplyAnimation(preset)}
                            style={{
                              fontSize: '0.7rem',
                              fontWeight: 700,
                              padding: '0.4rem 0.3rem',
                              borderRadius: '0.4rem',
                              cursor: 'pointer',
                              border: active ? '1px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.1)',
                              background: active ? 'rgba(34,211,238,0.15)' : 'rgba(255,255,255,0.04)',
                              color: active ? '#67e8f9' : '#e5e7eb'
                            }}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', color: '#9ca3af', marginBottom: '0.15rem' }}>
                      <span>Duração</span><span>{animDuration.toFixed(1)}s</span>
                    </label>
                    <input
                      type="range" min="0.2" max="1.5" step="0.1" value={animDuration}
                      onChange={(e) => handleAnimSliderChange('duration', Number(e.target.value))}
                      style={{ width: '100%', accentColor: 'var(--accent-primary)', marginBottom: '0.5rem' }}
                    />

                    <label style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', color: '#9ca3af', marginBottom: '0.15rem' }}>
                      <span>{animCategory === 'exit' ? 'Some depois de' : 'Atraso'}</span><span>{animDelay.toFixed(1)}s</span>
                    </label>
                    <input
                      type="range" min="0" max={animCategory === 'exit' ? 5 : 1.5} step="0.1" value={animDelay}
                      onChange={(e) => handleAnimSliderChange('delay', Number(e.target.value))}
                      style={{ width: '100%', accentColor: 'var(--accent-primary)' }}
                    />

                    {currentAnim && (
                      <>
                        <label style={{ display: 'block', fontSize: '0.68rem', color: '#9ca3af', margin: '0.6rem 0 0.25rem' }}>Disparo</label>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.3rem' }}>
                          {ANIMATION_TRIGGERS.map((trig) => (
                            <button
                              key={trig.id}
                              onClick={() => handleSetAnimTrigger(trig.id)}
                              style={{
                                fontSize: '0.66rem',
                                fontWeight: 700,
                                padding: '0.3rem 0.2rem',
                                borderRadius: '0.35rem',
                                cursor: 'pointer',
                                border: animTrigger === trig.id ? '1px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.1)',
                                background: animTrigger === trig.id ? 'rgba(34,211,238,0.15)' : 'rgba(255,255,255,0.04)',
                                color: animTrigger === trig.id ? '#67e8f9' : '#9ca3af'
                              }}
                            >
                              {trig.label}
                            </button>
                          ))}
                        </div>
                        {animTrigger !== 'auto' && (
                          <p style={{ fontSize: '0.65rem', color: '#6b7280', margin: '0.4rem 0 0' }}>
                            Só dispara na apresentação em tela cheia — aqui no editor o elemento fica no estado final, sem tocar o efeito.
                          </p>
                        )}
                      </>
                    )}

                    {currentAnim && (
                      <button
                        className="btn-icon"
                        style={{ width: '100%', marginTop: '0.6rem', color: '#f87171', fontSize: '0.75rem', gap: '0.35rem' }}
                        onClick={handleClearAnimation}
                      >
                        <Trash2 size={13} /> Remover animação
                      </button>
                    )}
                  </div>
                )}

                {textStylePanelOpen && (
                  <div
                    className="glass-panel"
                    style={{
                      position: 'absolute',
                      top: `${toolbarTop + 40}px`,
                      left: `${toolbarCenterX}px`,
                      transform: 'translateX(-50%)',
                      zIndex: 41,
                      width: '230px',
                      padding: '0.7rem',
                      background: 'rgba(15, 23, 42, 0.97)'
                    }}
                  >
                    <label style={{ display: 'block', fontSize: '0.68rem', color: '#9ca3af', marginBottom: '0.35rem' }}>Cor do texto</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.4rem', marginBottom: '0.65rem' }}>
                      {TEXT_COLOR_SWATCHES.map((swatch) => (
                        <button
                          key={swatch}
                          title={swatch}
                          onClick={() => handleSetTextColor(swatch)}
                          style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: '50%',
                            background: swatch,
                            cursor: 'pointer',
                            padding: 0,
                            border: colorToHex(textStyle.color) === swatch ? '2px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.25)'
                          }}
                        />
                      ))}
                      <label
                        title="Cor personalizada"
                        style={{
                          width: '22px',
                          height: '22px',
                          borderRadius: '50%',
                          cursor: 'pointer',
                          border: '1px solid rgba(255,255,255,0.25)',
                          background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)',
                          position: 'relative',
                          overflow: 'hidden',
                          display: 'block'
                        }}
                      >
                        <input
                          type="color"
                          value={colorToHex(textStyle.color) || '#ffffff'}
                          onChange={(e) => handleSetTextColor(e.target.value)}
                          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', border: 0, padding: 0 }}
                        />
                      </label>
                      {textStyle.color && (
                        <button className="btn-icon" style={{ width: '22px', height: '22px' }} title="Remover cor (herdar do slide)" onClick={() => handleSetTextColor('')}>
                          <X size={12} />
                        </button>
                      )}
                    </div>

                    <label style={{ display: 'block', fontSize: '0.68rem', color: '#9ca3af', marginBottom: '0.35rem' }}>Fonte</label>
                    <select
                      className="chat-input"
                      style={{ width: '100%', fontSize: '0.78rem' }}
                      value={FONT_OPTIONS.find((f) => normalizeFontValue(f.value) === normalizeFontValue(textStyle.fontFamily))?.id || 'default'}
                      onChange={(e) => {
                        const opt = FONT_OPTIONS.find((f) => f.id === e.target.value);
                        handleSetFontFamily(opt ? opt.value : '');
                      }}
                    >
                      {FONT_OPTIONS.map((f) => (
                        <option key={f.id} value={f.id}>{f.label}</option>
                      ))}
                    </select>

                    <label style={{ display: 'block', fontSize: '0.68rem', color: '#9ca3af', margin: '0.65rem 0 0.35rem' }}>Tamanho da fonte</label>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                      <button
                        className="btn-icon"
                        style={{ width: '26px', height: '26px', flexShrink: 0 }}
                        title="Diminuir fonte"
                        onClick={() => handleSetFontSize(Math.max(6, displayFontSize - 2))}
                      >
                        <Minus size={13} />
                      </button>
                      <input
                        type="number"
                        className="chat-input"
                        min="6"
                        max="400"
                        value={displayFontSize}
                        onChange={(e) => handleSetFontSize(e.target.value)}
                        style={{ width: '100%', textAlign: 'center', fontSize: '0.78rem' }}
                      />
                      <button
                        className="btn-icon"
                        style={{ width: '26px', height: '26px', flexShrink: 0 }}
                        title="Aumentar fonte"
                        onClick={() => handleSetFontSize(displayFontSize + 2)}
                      >
                        <Plus size={13} />
                      </button>
                    </div>

                    <label style={{ display: 'block', fontSize: '0.68rem', color: '#9ca3af', margin: '0.65rem 0 0.35rem' }}>Fundo da caixa</label>
                    <div style={{ display: 'flex', gap: '0.35rem', marginBottom: '0.5rem' }}>
                      <button
                        className="btn-icon"
                        style={{ flex: 1, height: '24px', fontSize: '0.68rem', fontWeight: 700, background: !bgIsGradient ? 'var(--accent-primary)' : undefined, color: !bgIsGradient ? '#071019' : undefined }}
                        onClick={() => handleSetTextBackground(textStyle.background && !bgIsGradient ? textStyle.background : BG_COLOR_SWATCHES[0])}
                      >
                        Sólido
                      </button>
                      <button
                        className="btn-icon"
                        style={{ flex: 1, height: '24px', fontSize: '0.68rem', fontWeight: 700, background: bgIsGradient ? 'var(--accent-primary)' : undefined, color: bgIsGradient ? '#071019' : undefined }}
                        onClick={() => handleSetTextBackgroundGradient(gradientFrom, gradientTo)}
                      >
                        Gradiente
                      </button>
                    </div>

                    {bgIsGradient ? (
                      <>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.5rem' }}>
                          {GRADIENT_SWATCHES.map((g) => (
                            <button
                              key={g.from + g.to}
                              title={`${g.from} → ${g.to}`}
                              onClick={() => handleSetTextBackgroundGradient(g.from, g.to)}
                              style={{
                                width: '22px',
                                height: '22px',
                                borderRadius: '50%',
                                background: `linear-gradient(135deg, ${g.from}, ${g.to})`,
                                cursor: 'pointer',
                                padding: 0,
                                border: (gradientFrom === g.from && gradientTo === g.to) ? '2px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.25)'
                              }}
                            />
                          ))}
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.68rem', color: '#9ca3af' }}>
                            De
                            <input type="color" value={gradientFrom} onChange={(e) => handleSetTextBackgroundGradient(e.target.value, gradientTo)} style={{ width: '26px', height: '26px', padding: 0, border: 'none', cursor: 'pointer' }} />
                          </label>
                          <label style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.68rem', color: '#9ca3af' }}>
                            Até
                            <input type="color" value={gradientTo} onChange={(e) => handleSetTextBackgroundGradient(gradientFrom, e.target.value)} style={{ width: '26px', height: '26px', padding: 0, border: 'none', cursor: 'pointer' }} />
                          </label>
                        </div>
                      </>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '0.4rem' }}>
                        {BG_COLOR_SWATCHES.map((swatch) => (
                          <button
                            key={swatch}
                            title={swatch}
                            onClick={() => handleSetTextBackground(swatch)}
                            style={{
                              width: '22px',
                              height: '22px',
                              borderRadius: '50%',
                              background: swatch,
                              cursor: 'pointer',
                              padding: 0,
                              border: colorToHex(textStyle.background) === swatch ? '2px solid var(--accent-primary)' : '1px solid rgba(255,255,255,0.25)'
                            }}
                          />
                        ))}
                        <label
                          title="Cor personalizada"
                          style={{
                            width: '22px',
                            height: '22px',
                            borderRadius: '50%',
                            cursor: 'pointer',
                            border: '1px solid rgba(255,255,255,0.25)',
                            background: 'conic-gradient(red, yellow, lime, cyan, blue, magenta, red)',
                            position: 'relative',
                            overflow: 'hidden',
                            display: 'block'
                          }}
                        >
                          <input
                            type="color"
                            value={colorToHex(textStyle.background) || '#0f172a'}
                            onChange={(e) => handleSetTextBackground(e.target.value)}
                            style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0, cursor: 'pointer', border: 0, padding: 0 }}
                          />
                        </label>
                      </div>
                    )}

                    {(textStyle.color || textStyle.fontFamily || textStyle.fontSize || textStyle.background) && (
                      <button
                        className="btn-icon"
                        style={{ width: '100%', marginTop: '0.6rem', color: '#f87171', fontSize: '0.75rem', gap: '0.35rem' }}
                        onClick={handleClearTextStyle}
                      >
                        <Trash2 size={13} /> Restaurar padrão
                      </button>
                    )}
                  </div>
                )}

                {elementHtmlDraft != null && (
                  <div
                    className="glass-panel"
                    style={{
                      position: 'absolute',
                      top: `${toolbarTop + 40}px`,
                      left: `${toolbarCenterX}px`,
                      transform: 'translateX(-50%)',
                      zIndex: 41,
                      width: '380px',
                      maxWidth: 'calc(100vw - 2rem)',
                      padding: '0.7rem',
                      background: 'rgba(15, 23, 42, 0.97)'
                    }}
                  >
                    <div style={{ fontSize: '0.72rem', color: '#9ca3af', marginBottom: '0.5rem' }}>
                      Editar HTML do elemento selecionado — título, texto ou diagrama/gráfico gerado direto pela IA (sem formulário de campos próprio):
                    </div>
                    <textarea
                      className="chat-input"
                      rows={10}
                      style={{ width: '100%', boxSizing: 'border-box', fontFamily: 'monospace', fontSize: '0.72rem', resize: 'vertical' }}
                      value={elementHtmlDraft}
                      onChange={(e) => setElementHtmlDraft(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem' }}>
                      <button className="btn-secondary" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setElementHtmlDraft(null)}>Cancelar</button>
                      <button className="btn-primary" style={{ flex: 1, justifyContent: 'center', fontSize: '0.82rem' }} onClick={handleSaveElementHtml}>
                        <Save size={15} /> Salvar
                      </button>
                    </div>
                  </div>
                )}
              </>
            );
          })()}

          <ActiveMethodologiesOverlay
            socket={socket}
            pin={pin}
            turmas={turmas}
            selectedTurmaId={selectedTurmaId}
            onSelectTurma={setSelectedTurmaId}
            talkLink={talkLink}
            talkBridgeConfigured={talkBridgeConfigured}
            talkBusy={talkBusy}
            talkMsg={talkMsg}
            onConnectTalk={syncTalkLink}
            onDisconnectTalk={disconnectTalk}
            currentSlide={currentSlide}
            slideIndex={activeIndex}
            onNavigateBranch={handleNavigateBranch}
            expanded={overlayExpanded}
            onToggleExpand={() => setOverlayExpanded((v) => !v)}
            isFullscreen={isFullscreen}
            quizQuestions={getQuizQuestions(currentSlide)}
            activeQuizQuestionIndex={activeQuizQuestionIndex}
            onActivateQuizQuestion={handleActivateQuizQuestion}
            interactivityRevealed={interactivityRevealed}
            onCloseInteractivityReveal={() => setInteractivityRevealed(false)}
          />

          <DrawingCanvas
            tool={activeTool}
            color={activeColor}
            clearTrigger={clearTrigger}
          />

          <PresentationControls
            currentIndex={activeIndex}
            totalSlides={presentation.slides.length}
            atClosingSlide={atClosingSlide}
            onPrev={handlePrev}
            onNext={handleNext}
            onSlideKey={(e) => forwardKeyToOwningSlide(stageIframeRef.current, e)}
            activeTool={activeTool}
            setActiveTool={setActiveTool}
            activeColor={activeColor}
            setActiveColor={setActiveColor}
            onClearDrawing={() => setClearTrigger(prev => prev + 1)}
            isFullscreen={isFullscreen}
            toggleFullscreen={toggleFullscreen}
            spotlightOn={spotlightOn}
            onToggleSpotlight={() => setSpotlightOn((v) => !v)}
            zoom={zoom}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onZoomReset={handleZoomReset}
          />
        </div>

        {/* Anotações do Apresentador (como o painel de notas do PowerPoint) —
            fora de .presentation-stage de propósito: aquele elemento é
            escalado/recortado pro tamanho do canvas (aspect-ratio 16:9), não
            é um lugar pra encaixar um bloco de altura variável. */}
        {!isFullscreen && !atClosingSlide && notesPanelOpen && (
          <div className="glass-panel" style={{ width: '100%', maxWidth: '1100px', marginTop: '0.75rem', padding: '0.75rem 1rem', flexShrink: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.4rem', fontSize: '0.78rem', fontWeight: 700, color: '#9ca3af' }}>
              <StickyNote size={14} /> Anotações do Apresentador (visíveis só pra você, não aparecem pros alunos)
            </div>
            <textarea
              className="chat-input"
              value={currentSlide.notes || ''}
              onChange={(e) => handleChangeSlideNotes(e.target.value)}
              placeholder="Ex.: reforçar o ponto X, lembrar de citar o estudo Y..."
              rows={3}
              style={{ width: '100%', resize: 'vertical', fontSize: '0.85rem', boxSizing: 'border-box' }}
            />
          </div>
        )}
      </div>

      {/* Sidebar Direita (Chat de IA) */}
      {!isFullscreen && (
        <div className={`chat-panel ${chatOpen ? 'open' : ''}`}>
          <div className="chat-header">
            <Bot size={18} color="var(--accent-primary)" />
            <span style={{ flex: 1 }}>Editar Slide #{activeIndex + 1} com IA</span>
            <button className="btn-icon" onClick={() => setChatOpen(false)} style={{ width: '28px', height: '28px' }}>
              <X size={16} />
            </button>
          </div>

          {chatScope && (
            <div style={{ margin: '0.75rem 1rem 0', padding: '0.4rem 0.7rem', background: 'rgba(34,211,238,0.1)', border: '1px solid rgba(34,211,238,0.3)', borderRadius: '0.5rem', display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.78rem', color: '#67e8f9' }}>
              <Target size={13} /> Editando só o elemento selecionado
              <button type="button" onClick={() => setChatScope(null)} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#67e8f9', cursor: 'pointer', display: 'flex' }}>
                <X size={13} />
              </button>
            </div>
          )}

          <div className="chat-messages" ref={chatMessagesRef}>
            {chatMessages.map((msg, i) => (
              <div key={i} className={`chat-msg ${msg.sender}`} style={{ whiteSpace: 'pre-line' }}>
                {msg.text}
                {msg.attachments && msg.attachments.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', marginTop: '0.5rem' }}>
                    {msg.attachments.map(a => (
                      <span key={a.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.25rem', fontSize: '0.72rem', background: 'rgba(255,255,255,0.08)', padding: '0.2rem 0.4rem', borderRadius: '0.3rem' }}>
                        {a.kind === 'image' ? <Image size={11} /> : <FileText size={11} />} {a.name}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {chatLoading && (
              <div className="chat-msg ai" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Loader2 size={14} className="animate-spin" />
                <span>A IA está editando o slide...</span>
              </div>
            )}
          </div>

          {chatAttachments.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', padding: '0 1rem 0.5rem' }}>
              {chatAttachments.map(a => (
                <span key={a.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.75rem', background: 'rgba(56,189,248,0.1)', color: '#38bdf8', padding: '0.25rem 0.5rem', borderRadius: '0.4rem' }}>
                  {a.kind === 'image' ? <Image size={12} /> : <FileText size={12} />}
                  <span style={{ maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                  <button type="button" onClick={() => removeAttachment(a.id)} style={{ background: 'none', border: 'none', color: '#38bdf8', cursor: 'pointer', display: 'flex' }}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}

          {showAttachMenu && (
            <div style={{ margin: '0 1rem 0.5rem', padding: '0.75rem', background: 'rgba(255,255,255,0.04)', border: '1px solid var(--border-glass)', borderRadius: '0.5rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <label className="btn-secondary" style={{ padding: '0.4rem 0.7rem', justifyContent: 'flex-start', gap: '0.4rem', cursor: 'pointer' }}>
                <Paperclip size={14} /> <span style={{ fontSize: '0.78rem' }}>Anexar PDF / TXT / Imagem</span>
                <input type="file" accept=".pdf,.txt,image/*" style={{ display: 'none' }} onChange={handleAttachFile} disabled={attachLoading} />
              </label>
              <div style={{ display: 'flex', gap: '0.4rem' }}>
                <input
                  type="url"
                  className="chat-input"
                  placeholder="https://exemplo.com/artigo"
                  style={{ fontSize: '0.78rem', padding: '0.4rem 0.6rem' }}
                  value={attachLinkUrl}
                  onChange={(e) => setAttachLinkUrl(e.target.value)}
                />
                <button type="button" className="btn-icon" onClick={handleAttachLink} disabled={attachLoading} style={{ background: 'rgba(255,255,255,0.1)' }}>
                  <LinkIcon size={14} />
                </button>
              </div>
            </div>
          )}

          <form onSubmit={handleSendChatMessage} className="chat-input-area">
            <button type="button" className="btn-icon" onClick={() => setShowAttachMenu(!showAttachMenu)} disabled={chatLoading} title="Anexar material de referência (PDF, imagem, link)">
              <Paperclip size={16} />
            </button>
            <textarea
              ref={chatInputRef}
              rows={1}
              className="chat-input"
              placeholder={chatLoading ? 'Aguarde a IA terminar...' : 'Instrua a IA sobre este slide... (cole um print com Ctrl+V, Shift+Enter pra quebrar linha)'}
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={handleChatInputKeyDown}
              onPaste={handleChatInputPaste}
              disabled={chatLoading}
              style={{ resize: 'none', overflowY: 'auto', maxHeight: `${CHAT_INPUT_MAX_HEIGHT}px`, fontFamily: 'inherit', lineHeight: '1.4' }}
            />
            <button type="submit" className="btn-primary" style={{ padding: '0.6rem 0.8rem' }} disabled={chatLoading}>
              {chatLoading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </form>
        </div>
      )}

      {/* Drawer de Mídias */}
      <MediaLibraryDrawer
        isOpen={isMediaDrawerOpen}
        onClose={() => setIsMediaDrawerOpen(false)}
        onInsertMedia={handleInsertMedia}
      />

      {/* Drawer de Widgets Interativos */}
      <WidgetLibraryDrawer
        isOpen={isWidgetDrawerOpen}
        onClose={() => { setIsWidgetDrawerOpen(false); setEditingWidgetContext(null); }}
        onInsertWidget={handleInsertWidget}
        editingContext={editingWidgetContext}
        onUpdateElement={handleUpdateWidgetElement}
      />

      {/* Galeria de Templates de Slide */}
      <SlideTemplateGallery
        isOpen={templateGalleryOpen}
        onClose={() => setTemplateGalleryOpen(false)}
        onSelectTemplate={handleSelectTemplate}
      />

      {/* Lixeira de slides desta apresentação */}
      <SlideTrashModal
        isOpen={slideTrashOpen}
        trashedSlides={presentation.trashedSlides || []}
        onClose={() => setSlideTrashOpen(false)}
        onRestore={handleRestoreTrashedSlide}
        onDeleteForever={handleDeleteTrashedSlideForever}
        onEmpty={handleEmptyTrashedSlides}
      />

      {/* Novo Slide com IA (prompt + arquivo de referência) */}
      <AISingleSlideModal
        isOpen={aiSingleSlideOpen}
        onClose={() => setAiSingleSlideOpen(false)}
        onInsert={handleInsertAISlide}
      />

      {/* Novo Slide por Código (HTML, JSON, Markdown) */}
      <CodeSlideModal
        isOpen={codeSlideOpen}
        onClose={() => setCodeSlideOpen(false)}
        onInsert={handleInsertCodeSlide}
      />

      {/* Perguntas do Quiz ao Vivo — aberto pelo ícone "?" no slide ou pelo
          botão "Editar perguntas" na barra de ferramentas. */}
      <QuizQuestionsModal
        isOpen={quizModalOpen}
        questions={getQuizQuestions(currentSlide)}
        existingTopics={presentation.slides.flatMap((s) => (s.quizQuestions || []).map((q) => q.topic)).filter(Boolean)}
        onClose={() => setQuizModalOpen(false)}
        onSave={handleSaveQuizQuestions}
      />

      {/* Alterar Cor de Fundo do Slide */}
      <SlideBackgroundModal
        isOpen={slideBgModalOpen}
        onClose={() => setSlideBgModalOpen(false)}
        currentSlideHtml={currentSlide?.html}
        onApplyCurrent={handleApplySlideBackgroundCurrent}
        onApplyAll={handleApplySlideBackgroundAll}
      />

      {/* Cadastrar e Aplicar Informações Identificadoras (Rodapé) */}
      <SlideBrandingModal
        isOpen={slideBrandingModalOpen}
        onClose={() => setSlideBrandingModalOpen(false)}
        onApplyAll={handleApplyBrandingAll}
        onApplyCurrent={handleApplyBrandingCurrent}
        onRemoveAll={handleRemoveBrandingAll}
      />

      {/* Trocar Layout (galeria de variações via IA) */}
      <LayoutVariationsModal
        isOpen={layoutVariationsOpen}
        elementHtml={selectedEl ? getElementAt(currentSlide.html, selectedEl.index) : null}
        onClose={() => setLayoutVariationsOpen(false)}
        onSelect={handleSelectLayoutVariation}
      />

      {/* Editar Tabela em grade (qualquer <table> dentro do elemento selecionado,
          com ou sem metadado de catálogo — ver hasTableAt/getTableRowsAt) */}
      {tableEditOpen && selectedEl && (
        <div className="modal-overlay" onClick={() => setTableEditOpen(false)}>
          <div className="modal-card" style={{ maxWidth: '620px', width: '95%' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.1rem', fontWeight: 800, margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <Table2 size={18} /> Editar Tabela
              </h3>
              <button className="btn-icon" onClick={() => setTableEditOpen(false)}><X size={18} /></button>
            </div>
            <TableFieldEditor value={tableDraft} onChange={setTableDraft} />
            <button
              className="btn-primary"
              style={{ width: '100%', justifyContent: 'center', marginTop: '1rem' }}
              onClick={() => {
                updateCurrentSlideHtml((html) => setTableRowsAt(html, selectedEl.index, tableDraft));
                setTableEditOpen(false);
              }}
            >
              <Save size={15} /> Salvar Alterações
            </button>
          </div>
        </div>
      )}

      {/* Seletor de Aula Relacionada */}
      <RelatedPresentationPicker
        isOpen={relatedPickerOpen}
        onClose={() => setRelatedPickerOpen(false)}
        currentPresentationId={presentation.id}
        currentRelated={presentation.relatedPresentationId ? { id: presentation.relatedPresentationId, title: presentation.relatedPresentationTitle } : null}
        onSelect={handleSelectRelatedPresentation}
        onClear={handleClearRelatedPresentation}
      />

      {/* Modal de Link Público (Compartilhar) */}
      <ShareLinkModal
        isOpen={isShareOpen}
        onClose={() => setIsShareOpen(false)}
        presentationId={presentation.id}
        presentationTitle={presentation.title}
      />

      {/* Modal de Controle Remoto (QR/PIN pro celular) */}
      <RemoteControlModal
        isOpen={remoteControlOpen}
        onClose={() => setRemoteControlOpen(false)}
        pin={pin}
      />

      {/* Modal de Exportar (PDF/PPTX) */}
      <ExportModal
        isOpen={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        presentation={presentation}
      />

      {/* Modal do Gerador de Prompt (Gemini Canvas) */}
      <PromptGeneratorModal
        isOpen={promptGeneratorOpen}
        onClose={() => setPromptGeneratorOpen(false)}
      />

      {/* Modal de Relatório Pós-Aula */}
      <PresentationReportModal
        isOpen={isReportOpen}
        onClose={() => setIsReportOpen(false)}
        presentationTitle={presentation.title}
        presentationId={presentation.id}
        pin={pin}
        slides={presentation.slides}
        finalize={reportFinalize}
      />
    </div>
  );
}
