import crypto from 'crypto';
import { db } from './firebaseAdmin.js';

// Ponte Slides -> Palestras (projeto vision-to-voice-engine, Supabase).
//
// Mão única: as perguntas interativas da apresentação (quiz, nuvem de
// palavras, trilha de decisão) viram enquetes (`talk_polls`) da palestra
// vinculada, e cada resposta de aluno dada no celular via PIN/QR é gravada
// também como voto (`talk_poll_votes`) — pra análise na página da palestra.
// A apresentação continua mostrando tudo ao vivo como sempre; a palestra é
// só um destino extra. Falha aqui NUNCA pode atrapalhar a aula.
//
// Acesso ao Supabase da palestra: REST (PostgREST) com a chave de serviço,
// só no servidor (as tabelas só aceitam voto anônimo em enquete aberta, e as
// enquetes espelhadas ficam FECHADAS ao público de propósito — o aluno já
// responde pelos slides, não deve votar duas vezes).
//   TALK_SUPABASE_URL          ex.: https://xxxx.supabase.co
//   TALK_SUPABASE_SERVICE_KEY  chave "service_role" do projeto da palestra

const COLLECTION = 'talkLinks';
const CACHE_TTL_MS = 60 * 1000;
const linkCache = new Map(); // presentationId -> { link, at }

export function isBridgeConfigured() {
  return Boolean(process.env.TALK_SUPABASE_URL && process.env.TALK_SUPABASE_SERVICE_KEY);
}

async function rest(path, { method = 'GET', body, prefer } = {}) {
  const base = process.env.TALK_SUPABASE_URL.replace(/\/+$/, '');
  const key = process.env.TALK_SUPABASE_SERVICE_KEY;
  const res = await fetch(`${base}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Supabase ${method} ${path.split('?')[0]} -> ${res.status} ${text.slice(0, 200)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// Aceita o slug puro ("minha-palestra") ou a URL pública inteira
// (".../palestra/minha-palestra").
export function normalizeSlug(input) {
  const raw = String(input || '').trim();
  const m = raw.match(/\/palestra\/([^/?#\s]+)/);
  return (m ? m[1] : raw).replace(/^\/+|\/+$/g, '');
}

async function findTalkBySlug(slug) {
  const rows = await rest(`talks?public_slug=eq.${encodeURIComponent(slug)}&select=id,title,user_id,public_slug&limit=1`);
  return rows?.[0] || null;
}

export async function getLink(presentationId, { fresh = false } = {}) {
  if (!presentationId) return null;
  const cached = linkCache.get(presentationId);
  if (!fresh && cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.link;
  const snap = await db.collection(COLLECTION).doc(String(presentationId)).get();
  const link = snap.exists ? snap.data() : null;
  linkCache.set(presentationId, { link, at: Date.now() });
  return link;
}

export async function deleteLink(presentationId, userId) {
  const link = await getLink(presentationId, { fresh: true });
  if (link && link.userId !== userId) throw new Error('Sem permissão.');
  await db.collection(COLLECTION).doc(String(presentationId)).delete();
  linkCache.delete(presentationId);
}

// questions: [{ key, slideIndex, questionIndex, responseType, kind, question, options, letters? }]
//   key = chave ESTÁVEL (id do slide + id da pergunta) — é ela que evita criar
//   enquete duplicada a cada nova sincronização.
export async function syncLink(presentationId, userId, slugInput, questions) {
  if (!isBridgeConfigured()) {
    const err = new Error('Servidor sem TALK_SUPABASE_URL / TALK_SUPABASE_SERVICE_KEY configurados.');
    err.status = 503;
    throw err;
  }
  const slug = normalizeSlug(slugInput);
  if (!slug) {
    const err = new Error('Informe o endereço (slug) da palestra.');
    err.status = 400;
    throw err;
  }
  const previous = await getLink(presentationId, { fresh: true });
  if (previous && previous.userId !== userId) {
    const err = new Error('Sem permissão.');
    err.status = 403;
    throw err;
  }

  const talk = await findTalkBySlug(slug);
  if (!talk) {
    const err = new Error('Palestra não encontrada para esse endereço. Ela precisa ter o link público (slug) criado.');
    err.status = 404;
    throw err;
  }

  // Trocar de palestra descarta o mapeamento antigo (as enquetes de lá não
  // existem na nova).
  const sameTalk = previous && previous.talkId === talk.id;
  const oldPolls = sameTalk ? (previous.polls || {}) : {};

  let nextOrder = 0;
  try {
    const existing = await rest(`talk_polls?talk_id=eq.${talk.id}&select=order&order=order.desc&limit=1`);
    nextOrder = existing?.[0] ? Number(existing[0].order) + 1 : 0;
  } catch { /* ordem é só cosmética */ }

  const polls = {};
  const index = {};
  for (const q of questions) {
    if (!q?.key || !q.question || !['choice', 'word'].includes(q.kind)) continue;
    const options = q.kind === 'choice' ? (q.options || []) : [];
    if (q.kind === 'choice' && options.length < 2) continue;
    const fields = { question: q.question, kind: q.kind, options };

    let pollId = oldPolls[q.key]?.pollId || null;
    if (pollId) {
      const updated = await rest(`talk_polls?id=eq.${pollId}&talk_id=eq.${talk.id}`, { method: 'PATCH', body: fields, prefer: 'return=representation' });
      if (!updated?.length) pollId = null; // enquete apagada lá: recria
    }
    if (!pollId) {
      const created = await rest('talk_polls', {
        method: 'POST',
        prefer: 'return=representation',
        body: { ...fields, talk_id: talk.id, user_id: talk.user_id, is_open: false, show_results: false, order: nextOrder++ }
      });
      pollId = created[0].id;
    }
    polls[q.key] = { pollId, kind: q.kind };
    index[`${q.slideIndex}:${q.questionIndex || 0}:${q.responseType}`] = { key: q.key, pollId, kind: q.kind, letters: q.letters || null };
  }

  const link = {
    userId,
    presentationId: String(presentationId),
    talkId: talk.id,
    talkSlug: talk.public_slug,
    talkTitle: talk.title,
    polls,
    index,
    syncedAt: Date.now()
  };
  await db.collection(COLLECTION).doc(String(presentationId)).set(link);
  linkCache.set(presentationId, { link, at: Date.now() });
  return link;
}

// Identificador anônimo e estável por aluno (a palestra não precisa do e-mail).
function voterId(pin, identity) {
  return `slides-${pin}-${crypto.createHash('sha1').update(String(identity)).digest('hex').slice(0, 16)}`;
}

async function postVote(row) {
  let lastErr;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await rest('talk_poll_votes', { method: 'POST', body: row, prefer: 'return=minimal' });
      return;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
  console.error('Ponte palestra: voto não enviado após 3 tentativas:', lastErr?.message);
}

// Chamada por submit_response, depois de a resposta já estar registrada na
// sessão. Fire-and-forget: nunca lança nem bloqueia a aula.
export function forwardVote(session, { slideIndex, questionIndex, responseType, answer, identity }) {
  if (!isBridgeConfigured() || !session?.presentationId) return;
  (async () => {
    const link = await getLink(session.presentationId);
    if (!link) return;
    const entry = link.index?.[`${slideIndex}:${questionIndex || 0}:${responseType}`];
    if (!entry) return;

    const row = { poll_id: entry.pollId, talk_id: link.talkId, session_id: voterId(session.pin, identity) };
    if (entry.kind === 'word') {
      const word = String(answer || '').trim();
      if (!word) return;
      row.word = word.slice(0, 80);
    } else if (responseType === 'quiz') {
      const idx = (entry.letters || []).indexOf(answer);
      if (idx < 0) return;
      row.choice_index = idx;
    } else if (responseType === 'branch') {
      if (!Number.isInteger(answer)) return;
      row.choice_index = answer;
    } else {
      return;
    }
    await postVote(row);
  })().catch((err) => console.error('Ponte palestra:', err.message));
}
