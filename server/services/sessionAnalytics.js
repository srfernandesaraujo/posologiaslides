// Agrega desempenho por assunto e por aluno a partir das respostas reais
// coletadas na sessão ao vivo (session.responses, ver sessionSocket.js) —
// nada de métrica inventada, mesmo espírito de getSessionReport.

const NO_TOPIC = 'Sem assunto';

// Achata session.responses num array de respostas certo/errado com assunto.
// Só quiz (com gabarito definido, ou seja `correct !== undefined`) e hotspot
// têm noção de certo/errado — wordcloud/branch/points ficam de fora, mesma
// regra de scoreAndRecord em sessionSocket.js.
//
// Respostas de PRÉ-teste (a.prePost.phase === 'pre') ficam de fora por padrão:
// são diagnóstico, não nota — não entram no acerto por assunto, no acerto
// geral nem no boletim. Aparecem só na comparação pré/pós (computePrePost).
function scoreableEntries(session, { includePre = false } = {}) {
  const entries = [];
  Object.values(session.responses || {}).forEach((slideData) => {
    (slideData.answers || []).forEach((a) => {
      if (a.correct === undefined) return;
      if (!includePre && a.prePost?.phase === 'pre') return;
      entries.push({ student: a.student, studentEmail: a.studentEmail || null, topic: a.topic || NO_TOPIC, correct: a.correct, prePost: a.prePost || null });
    });
    (slideData.hotspots || []).forEach((h) => {
      entries.push({ student: h.student, studentEmail: h.studentEmail || null, topic: h.topic || NO_TOPIC, correct: h.correct });
    });
  });
  return entries;
}

// Estatística por assunto (ordenada do pior pro melhor acerto) — usada tanto
// pro indicador ao vivo (topic_progress_update) quanto pro relatório final.
export function computeTopicStats(session) {
  const byTopic = new Map();
  scoreableEntries(session).forEach(({ topic, correct }) => {
    const stats = byTopic.get(topic) || { topic, totalAnswers: 0, correctAnswers: 0 };
    stats.totalAnswers += 1;
    if (correct) stats.correctAnswers += 1;
    byTopic.set(topic, stats);
  });

  return [...byTopic.values()]
    .map((s) => ({ ...s, accuracyPct: Math.round((s.correctAnswers / s.totalAnswers) * 100) }))
    .sort((a, b) => a.accuracyPct - b.accuracyPct);
}

// Comparação pré x pós-teste: uma linha por pergunta pareada (mesmo `pair`),
// com % de acerto antes e depois, mais o total geral e, por aluno (e-mail ou
// nome), quantos acertos teve em cada fase. Vazio quando a sessão não teve
// perguntas marcadas como pré/pós-teste.
export function computePrePost(session) {
  const tagged = scoreableEntries(session, { includePre: true }).filter((e) => e.prePost);
  if (!tagged.length) return null;

  const blank = () => ({ correct: 0, total: 0 });
  const add = (b, correct) => { b.total += 1; if (correct) b.correct += 1; };
  const pct = (b) => (b.total ? Math.round((b.correct / b.total) * 100) : null);

  const pairs = new Map();
  const overall = { pre: blank(), post: blank() };
  const students = new Map();

  tagged.forEach(({ student, studentEmail, correct, prePost }) => {
    const { phase, pair, label } = prePost;
    const row = pairs.get(pair) || { pair, label: '', pre: blank(), post: blank() };
    if (label && !row.label) row.label = label;
    add(row[phase], correct);
    pairs.set(pair, row);
    add(overall[phase], correct);

    const key = studentEmail || student;
    const st = students.get(key) || { name: student, email: studentEmail, pre: blank(), post: blank() };
    add(st[phase], correct);
    students.set(key, st);
  });

  const byQuestion = [...pairs.values()]
    .sort((a, b) => Number(a.pair) - Number(b.pair) || a.pair.localeCompare(b.pair))
    .map((r) => ({ pair: r.pair, label: r.label, prePct: pct(r.pre), postPct: pct(r.post), preTotal: r.pre.total, postTotal: r.post.total }));

  // Só quem fez as duas fases entra na evolução individual.
  const perStudent = [...students.values()]
    .filter((s) => s.pre.total && s.post.total)
    .map((s) => ({ name: s.name, email: s.email, prePct: pct(s.pre), postPct: pct(s.post) }));

  return { overallPrePct: pct(overall.pre), overallPostPct: pct(overall.post), preTotal: overall.pre.total, postTotal: overall.post.total, byQuestion, perStudent };
}

// Relatório final completo: desempenho por assunto, por aluno e ranking —
// tudo derivado de session.responses/session.scores, sem estado à parte.
export function buildSessionAnalytics(session) {
  const entries = scoreableEntries(session);
  const perTopic = computeTopicStats(session);

  // Chave de agrupamento: e-mail quando existe (sessão com turma vinculada —
  // estável entre sessões/dias, ver [[project_live_session_persistence]]),
  // senão cai pro nome digitado (sessão sem turma, comportamento de sempre —
  // pode colidir entre alunos homônimos, mas é o mesmo risco que já existia).
  const byStudent = new Map();
  entries.forEach(({ student, studentEmail, topic, correct }) => {
    const key = studentEmail || student;
    const stats = byStudent.get(key) || { name: student, email: studentEmail, correctCount: 0, totalCount: 0, topicTotals: new Map() };
    stats.totalCount += 1;
    if (correct) stats.correctCount += 1;

    const topicStats = stats.topicTotals.get(topic) || { total: 0, correct: 0 };
    topicStats.total += 1;
    if (correct) topicStats.correct += 1;
    stats.topicTotals.set(topic, topicStats);

    byStudent.set(key, stats);
  });

  // session.scores é indexado por socketId (que some quando o aluno
  // desconecta) — usa e-mail (ou nome, sem turma) como chave estável pro
  // cruzamento, mesmo critério do agrupamento acima.
  const scoreByKey = new Map([...session.scores.values()].map((s) => [s.email || s.name, s.score]));

  const perStudent = [...byStudent.values()].map(({ name, email, correctCount, totalCount, topicTotals }) => {
    const weakTopics = [...topicTotals.entries()]
      .filter(([, t]) => t.correct < t.total / 2)
      .map(([topic]) => topic);
    return { name, email, score: scoreByKey.get(email || name) || 0, correctCount, totalCount, weakTopics };
  });

  const ranking = [...perStudent]
    .sort((a, b) => b.score - a.score)
    .map((s, i) => ({ name: s.name, score: s.score, position: i + 1 }));

  const totalAnswers = entries.length;
  const totalCorrect = entries.filter((e) => e.correct).length;
  const overallAccuracyPct = totalAnswers ? Math.round((totalCorrect / totalAnswers) * 100) : null;

  return { perTopic, perStudent, ranking, overallAccuracyPct, prePost: computePrePost(session) };
}
