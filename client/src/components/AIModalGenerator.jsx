import React, { useState, useEffect } from 'react';
import { Sparkles, Upload, Link, FileText, X, Loader2, Image as ImageIcon, FileUp, ClipboardPaste } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { LLM_OPTIONS, getLlmChoice, setLlmChoice } from '../lib/llmChoice';
import { LESSON_STYLE_OPTIONS, getLessonStyle, setLessonStyle } from '../lib/lessonStyle';

export default function AIModalGenerator({ isOpen, onClose, onGenerate }) {
  // 'generate' = criar do zero (fluxo original); 'import' = reproduzir um PDF
  // existente via texto+visão do Gemini (ver handleSubmitImport) — mesma
  // modal, só muda a origem do outline (etapa 1); a etapa 2 (gerar o HTML de
  // cada slide) é idêntica. 'paste' = colar um JSON de apresentação já
  // pronto (ver handleSubmitPaste) — sem nenhuma chamada de IA/servidor:
  // pensado pra quando o próprio usuário (com a ajuda de um assistente de
  // código, ex. Claude Code lendo o PDF direto) já monta o conteúdo dos
  // slides "na mão" com mais cuidado/qualidade do que a IA do sistema
  // conseguiria sozinha, e só precisa carregar o resultado aqui.
  const [mode, setMode] = useState('generate');
  const [pasteJson, setPasteJson] = useState('');
  const [pasteError, setPasteError] = useState('');
  const [prompt, setPrompt] = useState('');
  const [numSlides, setNumSlides] = useState(15);
  const [linkUrl, setLinkUrl] = useState('');
  const [uploadedMaterial, setUploadedMaterial] = useState(null);
  const [uploadedImages, setUploadedImages] = useState([]);
  const [importFile, setImportFile] = useState(null);
  const [apiKey, setApiKey] = useState('');
  // Contexto pedagógico da aula (método de revisão de aulas): público, duração,
  // caso-fio e os dois tipos de slide que a skill trata como regra do professor.
  const [llm, setLlm] = useState(getLlmChoice);
  const [lessonStyle, setLessonStyleState] = useState(getLessonStyle);
  const [audience, setAudience] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('');
  const [caseThread, setCaseThread] = useState('');
  const [wantGuidingQuestions, setWantGuidingQuestions] = useState(true);
  const [wantPolls, setWantPolls] = useState(true);
  // Roteiro gerado aguardando aprovação do professor antes de construir os
  // slides (fase "plano" do método): { outline, images, slidesImages, source }.
  const [plan, setPlan] = useState(null);
  const [loading, setLoading] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState('');
  // Ilustração de palco por slide (índice -> gerando? / erro).
  const [sceneBusy, setSceneBusy] = useState({});
  const [sceneError, setSceneError] = useState({});
  // Prompt + material específicos de cada slide individual (modo "gerar do
  // zero") — além do tema geral acima, cada slide pode ter sua própria
  // instrução e anexo, pra IA ter contexto preciso por slide em vez de só um
  // prompt/material genérico pra apresentação inteira.
  const [slidesConfig, setSlidesConfig] = useState(() =>
    Array.from({ length: numSlides }, () => ({ prompt: '', materialText: null, materialLabel: null, images: [] }))
  );

  // Redimensiona a lista de configs por slide quando o número de slides muda,
  // preservando o que já foi preenchido nos slides que continuam existindo.
  useEffect(() => {
    setSlidesConfig((prev) => {
      const next = prev.slice(0, numSlides);
      while (next.length < numSlides) {
        next.push({ prompt: '', materialText: null, materialLabel: null, images: [] });
      }
      return next;
    });
  }, [numSlides]);

  if (!isOpen) return null;

  const updateSlidePrompt = (index, value) => {
    setSlidesConfig((prev) => prev.map((s, i) => (i === index ? { ...s, prompt: value } : s)));
  };

  const removeSlideMaterial = (index) => {
    setSlidesConfig((prev) => prev.map((s, i) => (i === index ? { ...s, materialText: null, materialLabel: null } : s)));
  };

  const removeSlideImage = (index, imageId) => {
    setSlidesConfig((prev) => prev.map((s, i) => (i === index ? { ...s, images: s.images.filter((img) => img.id !== imageId) } : s)));
  };

  const handleSlideFileUpload = async (index, e) => {
    const file = e.target.files[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await apiFetch('/api/materials/upload-file', { method: 'POST', body: formData });
      const data = await res.json();
      if (!data.success) {
        alert(data.error || 'Erro ao processar arquivo.');
        return;
      }
      setSlidesConfig((prev) => prev.map((s, i) => {
        if (i !== index) return s;
        if (data.mimeType && data.mimeType.startsWith('image/')) {
          return { ...s, images: [...s.images, { id: Date.now().toString(), name: data.filename, mimeType: data.mimeType, data: data.base64 }] };
        }
        return { ...s, materialText: data.text, materialLabel: data.filename };
      }));
    } catch (err) {
      alert('Erro ao carregar arquivo: ' + err.message);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    setLoadingStatus('Extraindo conteúdo do arquivo...');
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await apiFetch('/api/materials/upload-file', {
        method: 'POST',
        body: formData
      });
      const data = await res.json();
      if (data.success) {
        if (data.mimeType && data.mimeType.startsWith('image/')) {
          setUploadedImages(prev => [...prev, { id: Date.now().toString(), name: data.filename, mimeType: data.mimeType, data: data.base64 }]);
        } else {
          setUploadedMaterial(`[Arquivo: ${data.filename}]\n${data.text}`);
        }
      } else {
        alert(data.error || 'Erro ao processar arquivo.');
      }
    } catch (err) {
      alert('Erro ao carregar arquivo: ' + err.message);
    } finally {
      setLoadingStatus('');
    }
  };

  const removeUploadedImage = (id) => {
    setUploadedImages(prev => prev.filter(img => img.id !== id));
  };

  const handleParseUrl = async () => {
    if (!linkUrl) return;
    setLoadingStatus('Raspando conteúdo da URL...');
    try {
      const res = await apiFetch('/api/materials/parse-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: linkUrl })
      });
      const data = await res.json();
      if (data.success) {
        setUploadedMaterial(`[Link: ${linkUrl}]\n${data.text}`);
        alert('Conteúdo da URL importado com sucesso!');
      } else {
        alert(data.error);
      }
    } catch (err) {
      alert('Erro ao ler URL: ' + err.message);
    } finally {
      setLoadingStatus('');
    }
  };

  const generateSlidesFromOutline = async (outline, images, slidesImagesConfig) => {
    const total = outline.slides ? outline.slides.length : 0;
    const generatedSlides = [];
    let firstWarning = null;
    let previousLayoutTag = null;
    const usedIds = [];
    const qualityNotes = [];
    const lesson = {
      thesis: outline.thesis || null,
      caseThread: outline.caseThread || caseThread || null,
      learningObjectives: Array.isArray(outline.learningObjectives) ? outline.learningObjectives : [],
      facts: Array.isArray(outline.facts) ? outline.facts : [],
      audience: audience || null,
      style: lessonStyle
    };

    for (let i = 0; i < total; i++) {
      const slideOutline = outline.slides[i];
      setLoadingStatus(`Gerando slide ${i + 1} de ${total}: "${slideOutline.title || 'Slide'}"...`);

      const perSlideImages = slidesImagesConfig?.[i]?.images;
      const effectiveImages = (perSlideImages && perSlideImages.length) ? perSlideImages : images;

      const res = await apiFetch('/api/ai/generate-slide-step', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          presentationTitle: outline.title,
          slideOutline,
          index: i + 1,
          totalSlides: total,
          apiKey,
          images: effectiveImages,
          previousLayoutTag,
          lesson,
          usedIds,
          llm
        })
      });

      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error || `Erro ao construir o slide ${i + 1}.`);
      }

      if (data.layoutTag) previousLayoutTag = data.layoutTag;
      if (Array.isArray(data.ids)) usedIds.push(...data.ids);
      if (data.warning && !firstWarning) firstWarning = data.warning;
      if (Array.isArray(data.qualityWarnings) && data.qualityWarnings.length) {
        qualityNotes.push(`Slide ${i + 1} (${slideOutline.title || 'sem título'}): ${data.qualityWarnings.join(' ')}`);
      }

      generatedSlides.push(data.slide);
    }

    // Avisos da validação estática (JS com erro, fonte pequena, sem interação...)
    // — só informativos: o professor decide se ajusta no editor.
    const qualityReport = qualityNotes.length
      ? `Revisão automática dos slides — vale conferir:\n\n${qualityNotes.slice(0, 8).join('\n')}${qualityNotes.length > 8 ? `\n... e mais ${qualityNotes.length - 8} slide(s).` : ''}`
      : null;

    return {
      presentation: {
        title: outline.title,
        description: outline.description,
        slides: generatedSlides
      },
      warning: firstWarning,
      qualityReport
    };
  };


  const updatePlanSlide = (idx, patch) => {
    setPlan((prev) => prev && ({ ...prev, outline: { ...prev.outline, slides: prev.outline.slides.map((s, i) => (i === idx ? { ...s, ...patch } : s)) } }));
  };

  // Ilustração de palco por slide: gera no servidor (Gemini de imagem), guarda a
  // URL em outline.slides[i].sceneImageUrl e o slide a usa como cenário.
  const generateScene = async (idx) => {
    const sl = plan?.outline?.slides?.[idx];
    if (!sl?.scenePrompt || sl.scenePrompt.trim().length < 5) return;
    setSceneBusy((prev) => ({ ...prev, [idx]: true }));
    setSceneError((prev) => ({ ...prev, [idx]: '' }));
    try {
      const context = [plan.outline.caseThread, plan.outline.title].filter(Boolean).join(' — ');
      const res = await apiFetch('/api/ai/generate-scene-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: sl.scenePrompt, context, apiKey, style: lessonStyle })
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.error || 'Falha ao gerar a ilustração.');
      updatePlanSlide(idx, { sceneImageUrl: data.url });
    } catch (err) {
      setSceneError((prev) => ({ ...prev, [idx]: err.message }));
    } finally {
      setSceneBusy((prev) => ({ ...prev, [idx]: false }));
    }
  };

  const generateAllScenes = async () => {
    const slides = plan?.outline?.slides || [];
    for (let i = 0; i < slides.length; i++) {
      if (slides[i].scenePrompt && !slides[i].sceneImageUrl) {
        // eslint-disable-next-line no-await-in-loop
        await generateScene(i);
      }
    }
  };

  const removePlanSlide = (idx) => {
    setPlan((prev) => {
      if (!prev || prev.outline.slides.length <= 1) return prev;
      const slides = prev.outline.slides.filter((_, i) => i !== idx);
      const slidesImages = prev.slidesImages ? prev.slidesImages.filter((_, i) => i !== idx) : prev.slidesImages;
      return { ...prev, outline: { ...prev.outline, slides }, slidesImages };
    });
  };

  const handleBuildFromPlan = async () => {
    if (!plan) return;
    setLoading(true);
    try {
      const slidesData = await generateSlidesFromOutline(plan.outline, plan.images, plan.slidesImages);
      const combinedWarning = plan.warning || slidesData.warning;
      if (combinedWarning) {
        // alert (não o estado local) porque a modal pode desmontar logo em
        // seguida ao trocar de tela para o editor — precisa ficar visível.
        alert('⚠️ ' + combinedWarning);
      }
      if (slidesData.qualityReport) alert('🔎 ' + slidesData.qualityReport);
      onGenerate(slidesData.presentation);
      setPlan(null);
      onClose();
    } catch (err) {
      alert('Erro na geração: ' + err.message);
    } finally {
      setLoading(false);
      setLoadingStatus('');
    }
  };

  const handleSubmitGenerate = async () => {
    if (!prompt.trim()) {
      alert('Por favor, digite o tema ou assunto da sua apresentação.');
      return;
    }

    setLoading(true);
    setLoadingStatus('Gerando estrutura e slides interativos com IA...');

    const images = uploadedImages.map(({ mimeType, data }) => ({ mimeType, data }));
    const slidesConfigPayload = slidesConfig.map((s) => ({ prompt: s.prompt, materialText: s.materialText }));

    try {
      const outlineRes = await apiFetch('/api/ai/generate-outline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt, materials: uploadedMaterial, numSlides, apiKey, images, slidesConfig: slidesConfigPayload, llm,
          audience: audience.trim() || undefined,
          durationMinutes: Number(durationMinutes) || undefined,
          caseThread: caseThread.trim() || undefined,
          wantGuidingQuestions, wantPolls,
          style: lessonStyle
        })
      });
      const outlineData = await outlineRes.json();
      if (!outlineData.success) {
        throw new Error(outlineData.error || 'Erro ao gerar estrutura.');
      }

      // Etapa de aprovação: o professor revê (e pode ajustar) o roteiro antes
      // de gastar uma chamada de IA por slide.
      const slidesImagesPayload = slidesConfig.map((s) => ({ images: s.images.map(({ mimeType, data }) => ({ mimeType, data })) }));
      setPlan({ outline: outlineData.outline, images, slidesImages: slidesImagesPayload, warning: outlineData.warning || null });
      setLoadingStatus('');
      setLoading(false);
      return;
    } catch (err) {
      alert('Erro na geração: ' + err.message);
    } finally {
      setLoading(false);
      setLoadingStatus('');
    }
  };

  const handleSubmitImport = async () => {
    if (!importFile) {
      alert('Selecione um arquivo PDF da apresentação existente.');
      return;
    }

    setLoading(true);

    try {
      setLoadingStatus('Extraindo o texto de cada página do PDF...');
      const formData = new FormData();
      formData.append('file', importFile);
      const uploadRes = await apiFetch('/api/materials/upload-presentation', { method: 'POST', body: formData });
      const uploadData = await uploadRes.json();
      if (!uploadData.success) {
        throw new Error(uploadData.error || 'Erro ao processar o PDF.');
      }

      setLoadingStatus(`Reconstruindo o roteiro das ${uploadData.pageCount} página(s) importada(s)...`);
      // Reenvia o PDF (não só o texto já extraído) — o Gemini entende PDF
      // nativamente como entrada multimodal, então consegue "ver" fotos/
      // diagramas embutidos em cada página, não só ler o texto ao redor.
      const outlineFormData = new FormData();
      outlineFormData.append('file', importFile);
      outlineFormData.append('pages', JSON.stringify(uploadData.pages));
      if (apiKey) outlineFormData.append('apiKey', apiKey);
      outlineFormData.append('llm', llm);
      const outlineRes = await apiFetch('/api/ai/import-outline', { method: 'POST', body: outlineFormData });
      const outlineData = await outlineRes.json();
      if (!outlineData.success) {
        throw new Error(outlineData.error || 'Erro ao gerar estrutura a partir do PDF.');
      }

      setPlan({ outline: outlineData.outline, images: [], slidesImages: undefined, warning: outlineData.warning || null });
      setLoadingStatus('');
      setLoading(false);
      return;
    } catch (err) {
      alert('Erro na importação: ' + err.message);
    } finally {
      setLoading(false);
      setLoadingStatus('');
    }
  };

  // Carrega uma apresentação já pronta em JSON — sem nenhuma chamada de
  // rede: valida o formato mínimo esperado ({ title, slides: [{ html }] } —
  // ver onGenerate em App.jsx, que só faz setPresentation(...) com isto e
  // deixa o autosave normal do editor persistir) e completa qualquer campo
  // que falte (id/title por slide) em vez de exigir que o JSON seja perfeito.
  const handleSubmitPaste = () => {
    setPasteError('');
    let parsed;
    try {
      parsed = JSON.parse(pasteJson);
    } catch {
      setPasteError('JSON inválido — confira se colou o conteúdo completo, sem cortar o início/fim.');
      return;
    }

    if (!parsed || !Array.isArray(parsed.slides) || parsed.slides.length === 0) {
      setPasteError('O JSON precisa ter um campo "slides" com pelo menos um item.');
      return;
    }
    if (parsed.slides.some((s) => typeof s?.html !== 'string' || !s.html.trim())) {
      setPasteError('Todo slide precisa ter um campo "html" (string) com o conteúdo do slide.');
      return;
    }

    const presentation = {
      title: parsed.title || 'Apresentação Importada',
      description: parsed.description,
      slides: parsed.slides.map((s, i) => ({
        id: s.id || `slide-${Date.now()}-${i}`,
        title: s.title || `Slide ${i + 1}`,
        html: s.html,
        ...(typeof s.notes === 'string' && s.notes.trim() ? { notes: s.notes } : {})
      }))
    };

    onGenerate(presentation);
    onClose();
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (mode === 'import') handleSubmitImport();
    else if (mode === 'paste') handleSubmitPaste();
    else handleSubmitGenerate();
  };

  return (
    <div className="modal-overlay">
      <div className="modal-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{ background: 'linear-gradient(135deg, #22d3ee, #3b82f6)', padding: '0.5rem', borderRadius: '0.5rem' }}>
              <Sparkles size={24} color="#fff" />
            </div>
            <div>
              <h2 style={{ fontSize: '1.4rem', fontWeight: 800 }}>Nova Apresentação com IA</h2>
              <p style={{ fontSize: '0.85rem', color: '#9ca3af', margin: 0 }}>Crie slides HTML interativos a partir de temas, arquivos ou links</p>
            </div>
          </div>
          <button className="btn-icon" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {/* Alterna entre gerar do zero (fluxo original) e importar um PDF de
            uma apresentação já pronta (ver handleSubmitImport). */}
        <div style={{ display: plan ? 'none' : 'flex', gap: '0.5rem', marginBottom: '1.25rem' }}>
          <button
            type="button"
            onClick={() => setMode('generate')}
            style={{
              flex: 1, padding: '0.5rem', borderRadius: '0.5rem', border: 'none', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700,
              background: mode === 'generate' ? 'var(--accent-primary)' : 'rgba(255,255,255,0.05)',
              color: mode === 'generate' ? '#071019' : '#9ca3af'
            }}
          >
            Gerar do zero
          </button>
          <button
            type="button"
            onClick={() => setMode('import')}
            style={{
              flex: 1, padding: '0.5rem', borderRadius: '0.5rem', border: 'none', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700,
              background: mode === 'import' ? 'var(--accent-primary)' : 'rgba(255,255,255,0.05)',
              color: mode === 'import' ? '#071019' : '#9ca3af'
            }}
          >
            Importar apresentação existente
          </button>
          <button
            type="button"
            onClick={() => setMode('paste')}
            style={{
              flex: 1, padding: '0.5rem', borderRadius: '0.5rem', border: 'none', cursor: 'pointer', fontSize: '0.82rem', fontWeight: 700,
              background: mode === 'paste' ? 'var(--accent-primary)' : 'rgba(255,255,255,0.05)',
              color: mode === 'paste' ? '#071019' : '#9ca3af'
            }}
          >
            Colar apresentação (JSON)
          </button>
        </div>

        {plan && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800 }}>{plan.outline.title}</h3>
              {plan.outline.thesis && <p style={{ margin: '0.35rem 0 0', fontSize: '0.85rem', color: '#9ca3af' }}><b>Tese:</b> {plan.outline.thesis}</p>}
              {plan.outline.caseThread && <p style={{ margin: '0.35rem 0 0', fontSize: '0.85rem', color: '#9ca3af' }}><b>Caso-fio:</b> {plan.outline.caseThread}</p>}
              {Array.isArray(plan.outline.learningObjectives) && plan.outline.learningObjectives.length > 0 && (
                <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.2rem', fontSize: '0.8rem', color: '#9ca3af' }}>
                  {plan.outline.learningObjectives.map((o, i) => <li key={i}>{o}</li>)}
                </ul>
              )}
            </div>

            {Array.isArray(plan.outline.facts) && plan.outline.facts.length > 0 && (
              <details style={{ fontSize: '0.8rem', color: '#d1d5db' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 700 }}>Números da aula e suas fontes ({plan.outline.facts.length}) — confira antes de construir</summary>
                <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.2rem' }}>
                  {plan.outline.facts.map((fact) => (
                    <li key={fact.id} style={{ color: fact.status === 'confirmado' ? '#d1d5db' : '#fbbf24' }}>
                      {fact.label}: <b>{fact.value}</b> — {fact.source} <em>({fact.status})</em>
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {plan.outline.slides.some((s) => s.scenePrompt) && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.8rem', color: '#9ca3af' }}>
                <button type="button" className="btn-secondary" disabled={loading || Object.values(sceneBusy).some(Boolean)} onClick={generateAllScenes} style={{ padding: '0.4rem 0.9rem', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                  <ImageIcon size={15} /> Gerar todas as ilustrações
                </button>
                <span>Cada ilustração leva alguns segundos e usa sua chave Gemini. Slides sem imagem seguem normalmente.</span>
              </div>
            )}

            <div style={{ maxHeight: '45vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              {plan.outline.slides.map((sl, i) => (
                <div key={i} style={{ background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '0.6rem', padding: '0.6rem 0.75rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <span style={{ fontWeight: 800, color: '#38bdf8', minWidth: '1.6rem' }}>{i + 1}</span>
                    <input
                      className="chat-input"
                      style={{ flex: 1, padding: '0.3rem 0.5rem' }}
                      value={sl.title || ''}
                      onChange={(e) => updatePlanSlide(i, { title: e.target.value })}
                    />
                    <button type="button" className="btn-icon" title="Remover slide do roteiro" onClick={() => removePlanSlide(i)}><X size={16} /></button>
                  </div>
                  <div style={{ fontSize: '0.74rem', color: '#9ca3af', marginTop: '0.35rem', lineHeight: 1.4 }}>
                    {sl.act && <span style={{ color: '#a78bfa' }}>{sl.act} · </span>}
                    {sl.pattern && <span style={{ color: '#22d3ee' }}>{sl.pattern}</span>}
                    {sl.minutes ? <span> · {sl.minutes} min</span> : null}
                    {sl.essential === false ? <span> · aprofundamento</span> : null}
                    <div>{sl.interactiveElement}</div>
                    {sl.prediction && <div style={{ color: '#d1d5db' }}>Palpite antes do clique: {sl.prediction}</div>}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', marginTop: '0.45rem' }}>
                    {sl.sceneImageUrl && (
                      <img src={sl.sceneImageUrl} alt="Ilustração de palco" style={{ width: '120px', aspectRatio: '16 / 9', objectFit: 'cover', borderRadius: '0.4rem', border: '1px solid rgba(255,255,255,0.12)', flex: 'none' }} />
                    )}
                    <textarea
                      className="chat-input"
                      rows={2}
                      style={{ flex: 1, padding: '0.3rem 0.5rem', fontSize: '0.75rem', resize: 'vertical' }}
                      placeholder="Ilustração de palco (opcional): descreva a cena, sem texto na imagem"
                      value={sl.scenePrompt || ''}
                      onChange={(e) => updatePlanSlide(i, { scenePrompt: e.target.value })}
                    />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem', flex: 'none' }}>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={loading || sceneBusy[i] || !sl.scenePrompt || sl.scenePrompt.trim().length < 5}
                        onClick={() => generateScene(i)}
                        style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.3rem' }}
                      >
                        {sceneBusy[i] ? <Loader2 size={13} className="animate-spin" /> : <ImageIcon size={13} />}
                        {sl.sceneImageUrl ? 'Regerar' : 'Gerar'}
                      </button>
                      {sl.sceneImageUrl && (
                        <button type="button" className="btn-secondary" disabled={loading || sceneBusy[i]} onClick={() => updatePlanSlide(i, { sceneImageUrl: null })} style={{ padding: '0.3rem 0.6rem', fontSize: '0.75rem' }}>
                          Remover
                        </button>
                      )}
                    </div>
                  </div>
                  {sceneError[i] && <div style={{ color: '#f87171', fontSize: '0.74rem', marginTop: '0.25rem' }}>{sceneError[i]}</div>}
                </div>
              ))}
            </div>

            {loadingStatus && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--accent-primary)', fontSize: '0.85rem' }}>
                <Loader2 className="animate-spin" size={18} />
                <span>{loadingStatus}</span>
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="btn-secondary" disabled={loading} onClick={() => setPlan(null)} style={{ padding: '0.6rem 1.2rem' }}>
                Voltar e ajustar
              </button>
              <button type="button" className="btn-primary" disabled={loading} onClick={handleBuildFromPlan}>
                {loading ? <Loader2 size={18} className="animate-spin" /> : <Sparkles size={18} />}
                Aprovar e construir {plan.outline.slides.length} slides
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} style={{ display: plan ? 'none' : 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {mode !== 'paste' && (
            <div>
              <label style={{ display: 'block', fontSize: '0.9rem', fontWeight: 700, marginBottom: '0.5rem', color: '#e5e7eb' }}>
                {mode === 'import' ? 'Instruções adicionais (Opcional)' : 'Tema ou Prompt Principal da Apresentação *'}
              </label>
              <textarea
                className="chat-input"
                rows={3}
                style={{ width: '100%', resize: 'vertical' }}
                placeholder={mode === 'import'
                  ? 'Ex: Dê mais ênfase ao capítulo de farmacocinética...'
                  : 'Ex: Apresentação para investidores sobre novo produto de inteligência artificial na saúde com comparativo de ROI...'}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </div>
          )}

          {mode === 'paste' && (
            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '1rem', borderRadius: '0.75rem', border: '1px solid rgba(255,255,255,0.08)' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.75rem' }}>
                <ClipboardPaste size={16} /> Colar Apresentação Pronta (JSON) *
              </span>
              <p style={{ fontSize: '0.72rem', color: '#6b7280', marginTop: 0, marginBottom: '0.6rem' }}>
                Pra quando o conteúdo já foi montado fora daqui (ex.: peça pro Claude Code ler seu PDF e gerar o JSON) — carrega direto, sem nenhuma chamada de IA. Formato esperado:
              </p>
              <pre style={{ fontSize: '0.68rem', color: '#9ca3af', background: 'rgba(0,0,0,0.3)', padding: '0.6rem', borderRadius: '0.4rem', overflowX: 'auto', marginBottom: '0.6rem' }}>
{`{
  "title": "Título da Apresentação",
  "slides": [
    { "title": "Slide 1", "html": "<div class=\\"slide-root\\">...</div>" }
  ]
}`}
              </pre>
              <textarea
                className="chat-input"
                rows={8}
                style={{ width: '100%', resize: 'vertical', fontFamily: 'monospace', fontSize: '0.75rem' }}
                placeholder='Cole o JSON aqui...'
                value={pasteJson}
                onChange={(e) => { setPasteJson(e.target.value); setPasteError(''); }}
              />
              {pasteError && (
                <p style={{ fontSize: '0.75rem', color: '#f87171', marginTop: '0.5rem', marginBottom: 0 }}>{pasteError}</p>
              )}
            </div>
          )}

          {mode === 'import' && (
            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '1rem', borderRadius: '0.75rem', border: '1px solid rgba(255,255,255,0.08)' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.75rem' }}>
                <FileUp size={16} /> Apresentação Existente (PDF) *
              </span>
              <label className="btn-primary" style={{ background: 'rgba(255,255,255,0.1)', color: '#e5e7eb', fontSize: '0.82rem', padding: '0.4rem 0.8rem', cursor: 'pointer', display: 'inline-flex' }}>
                <Upload size={16} /> {importFile ? importFile.name : 'Selecionar PDF'}
                <input type="file" accept=".pdf" style={{ display: 'none' }} onChange={(e) => setImportFile(e.target.files[0] || null)} />
              </label>
              <p style={{ fontSize: '0.72rem', color: '#6b7280', marginTop: '0.6rem', marginBottom: 0 }}>
                Exporte sua apresentação (PowerPoint, Keynote ou Google Slides) como PDF antes de enviar. A IA reproduz a mesma sequência de slides, um por página do PDF, no formato deste sistema.
              </p>
            </div>
          )}

          {mode === 'generate' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.4rem', color: '#9ca3af' }}>
                  Número de Slides
                </label>
                <select
                  className="chat-input"
                  style={{ width: '100%' }}
                  value={numSlides}
                  onChange={(e) => setNumSlides(Number(e.target.value))}
                >
                  <option value={3}>3 Slides (Apresentação Curta)</option>
                  <option value={5}>5 Slides (Padrão Executivo)</option>
                  <option value={7}>7 Slides (Detalhado)</option>
                  <option value={10}>10 Slides</option>
                  <option value={15}>15 Slides (Aula Completa)</option>
                  <option value={20}>20 Slides</option>
                  <option value={30}>30 Slides (Aula Longa)</option>
                </select>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.4rem', color: '#9ca3af' }}>
                  Sobrescrever Chave Gemini (Opcional)
                </label>
                <input
                  type="password"
                  className="chat-input"
                  style={{ width: '100%' }}
                  placeholder="Deixe vazio para usar a chave salva em Configurações"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                />
              </div>
            </div>
          )}

          {mode !== 'paste' && (
            <div>
              <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: 700, marginBottom: '0.4rem', color: '#9ca3af' }}>
                Motor de IA
              </label>
              <select
                className="chat-input"
                style={{ width: '100%' }}
                value={llm}
                onChange={(e) => { setLlm(e.target.value); setLlmChoice(e.target.value); }}
              >
                {LLM_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <p style={{ fontSize: '0.72rem', color: '#6b7280', margin: '0.35rem 0 0' }}>
                Claude usa a chave Anthropic salva em Configurações (cobrança por uso, separada do Gemini). Sem a chave, o sistema usa o Gemini.
              </p>
            </div>
          )}

          {mode === 'generate' && (
            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '1rem', borderRadius: '0.75rem', border: '1px solid rgba(255,255,255,0.08)' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#38bdf8', display: 'block', marginBottom: '0.75rem' }}>
                Método de aula (opcional, melhora muito o resultado)
              </span>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 700, color: '#9ca3af', marginBottom: '0.3rem' }}>Estilo da aula (identidade visual, narrativa e tipo de imagem)</label>
              <select
                className="chat-input"
                style={{ width: '100%', marginBottom: '0.3rem' }}
                value={lessonStyle}
                onChange={(e) => { setLessonStyleState(e.target.value); setLessonStyle(e.target.value); }}
              >
                {LESSON_STYLE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <p style={{ fontSize: '0.72rem', color: '#6b7280', margin: '0 0 0.75rem' }}>
                {LESSON_STYLE_OPTIONS.find((o) => o.value === lessonStyle)?.hint}
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                <input className="chat-input" placeholder="Público (ex.: 5º período de Farmácia)" value={audience} onChange={(e) => setAudience(e.target.value)} />
                <input className="chat-input" type="number" min="10" max="240" placeholder="Duração da aula (min)" value={durationMinutes} onChange={(e) => setDurationMinutes(e.target.value)} />
              </div>
              <textarea
                className="chat-input"
                rows={2}
                style={{ width: '100%', resize: 'vertical', marginTop: '0.75rem' }}
                placeholder="Caso-fio: paciente/problema que atravessa a aula (deixe vazio para a IA propor, se o tema comportar)"
                value={caseThread}
                onChange={(e) => setCaseThread(e.target.value)}
              />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1.25rem', marginTop: '0.75rem', fontSize: '0.82rem', color: '#d1d5db' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                  <input type="checkbox" checked={wantGuidingQuestions} onChange={(e) => setWantGuidingQuestions(e.target.checked)} />
                  Pergunta norteadora antes de cada assunto
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer' }}>
                  <input type="checkbox" checked={wantPolls} onChange={(e) => setWantPolls(e.target.checked)} />
                  Votação em sala (mão levantada)
                </label>
              </div>
            </div>
          )}

          {/* Seção de Materiais (Upload de arquivos e Links) — só no modo "gerar do zero" */}
          {mode === 'generate' && (
            <div style={{ background: 'rgba(255,255,255,0.03)', padding: '1rem', borderRadius: '0.75rem', border: '1px solid rgba(255,255,255,0.08)' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '0.4rem', marginBottom: '0.75rem' }}>
                <FileText size={16} /> Materiais Gerais da Apresentação (Opcional)
              </span>

              <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '0.75rem' }}>
                <label className="btn-primary" style={{ background: 'rgba(255,255,255,0.1)', color: '#e5e7eb', fontSize: '0.82rem', padding: '0.4rem 0.8rem', cursor: 'pointer' }}>
                  <Upload size={16} /> Anexar PDF / TXT / Imagem
                  <input type="file" accept=".pdf,.txt,image/*" style={{ display: 'none' }} onChange={handleFileUpload} />
                </label>

                <div style={{ display: 'flex', flex: 1, gap: '0.4rem' }}>
                  <input
                    type="url"
                    className="chat-input"
                    placeholder="https://exemplo.com/artigo"
                    style={{ fontSize: '0.82rem', padding: '0.4rem 0.8rem' }}
                    value={linkUrl}
                    onChange={(e) => setLinkUrl(e.target.value)}
                  />
                  <button type="button" className="btn-icon" onClick={handleParseUrl} style={{ background: 'rgba(255,255,255,0.1)' }}>
                    <Link size={16} />
                  </button>
                </div>
              </div>

              {uploadedMaterial && (
                <div style={{ fontSize: '0.78rem', color: '#10b981', background: 'rgba(16,185,129,0.1)', padding: '0.5rem', borderRadius: '0.4rem', marginBottom: uploadedImages.length ? '0.5rem' : 0 }}>
                  ✓ Material de base anexado ({uploadedMaterial.substring(0, 60)}...)
                </div>
              )}

              {uploadedImages.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
                  {uploadedImages.map(img => (
                    <div key={img.id} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', background: 'rgba(56,189,248,0.1)', color: '#38bdf8', fontSize: '0.75rem', padding: '0.3rem 0.5rem', borderRadius: '0.4rem' }}>
                      <ImageIcon size={12} />
                      <span style={{ maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{img.name}</span>
                      <button type="button" onClick={() => removeUploadedImage(img.id)} style={{ background: 'none', border: 'none', color: '#38bdf8', cursor: 'pointer', display: 'flex' }}>
                        <X size={12} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Prompt + material individual de cada slide — dá mais precisão que
              só o tema geral acima, principalmente em apresentações maiores. */}
          {mode === 'generate' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <span style={{ fontSize: '0.85rem', fontWeight: 700, color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <FileText size={16} /> Prompt e Material por Slide (Opcional)
              </span>

              {slidesConfig.map((slide, idx) => (
                <div key={idx} style={{ background: 'rgba(255,255,255,0.03)', padding: '0.85rem', borderRadius: '0.75rem', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                  <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#9ca3af', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Slide {idx + 1}
                  </span>
                  <textarea
                    className="chat-input"
                    rows={2}
                    style={{ width: '100%', resize: 'vertical', fontSize: '0.85rem' }}
                    placeholder="Ex: Explique o mecanismo de ação com um diagrama passo a passo..."
                    value={slide.prompt}
                    onChange={(e) => updateSlidePrompt(idx, e.target.value)}
                  />
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <label className="btn-primary" style={{ background: 'rgba(255,255,255,0.1)', color: '#e5e7eb', fontSize: '0.78rem', padding: '0.35rem 0.7rem', cursor: 'pointer', display: 'inline-flex' }}>
                      <Upload size={14} /> Anexar material
                      <input type="file" accept=".pdf,.txt,image/*" style={{ display: 'none' }} onChange={(e) => handleSlideFileUpload(idx, e)} />
                    </label>

                    {slide.materialLabel && (
                      <span style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', color: '#10b981', background: 'rgba(16,185,129,0.1)', padding: '0.25rem 0.5rem', borderRadius: '0.4rem' }}>
                        {slide.materialLabel}
                        <button type="button" onClick={() => removeSlideMaterial(idx)} style={{ background: 'none', border: 'none', color: '#10b981', cursor: 'pointer', display: 'flex' }}>
                          <X size={11} />
                        </button>
                      </span>
                    )}

                    {slide.images.map((img) => (
                      <span key={img.id} style={{ display: 'flex', alignItems: 'center', gap: '0.3rem', fontSize: '0.72rem', color: '#38bdf8', background: 'rgba(56,189,248,0.1)', padding: '0.25rem 0.5rem', borderRadius: '0.4rem' }}>
                        <ImageIcon size={11} />
                        <span style={{ maxWidth: '120px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{img.name}</span>
                        <button type="button" onClick={() => removeSlideImage(idx, img.id)} style={{ background: 'none', border: 'none', color: '#38bdf8', cursor: 'pointer', display: 'flex' }}>
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

          {loadingStatus && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: 'var(--accent-primary)', fontSize: '0.85rem' }}>
              <Loader2 className="animate-spin" size={18} />
              <span>{loadingStatus}</span>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem', marginTop: '0.5rem' }}>
            <button type="button" className="btn-secondary" onClick={onClose} style={{ padding: '0.6rem 1.2rem' }}>
              Cancelar
            </button>
            <button type="submit" className="btn-primary" disabled={loading}>
              {loading ? <Loader2 size={18} className="animate-spin" /> : (mode === 'paste' ? <ClipboardPaste size={18} /> : <Sparkles size={18} />)}
              {mode === 'import' ? 'Importar Apresentação' : mode === 'paste' ? 'Carregar Apresentação' : 'Gerar Apresentação'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
