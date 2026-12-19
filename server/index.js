// Precisa ser o primeiro import: módulos abaixo (ex. firebaseAdmin.js, via
// authRoutes.js) lêem process.env no topo do arquivo, então o .env já tem que
// estar carregado antes deles serem avaliados (imports ES module são
// resolvidos em ordem, antes de qualquer código do próprio index.js rodar).
import 'dotenv/config';

import express from 'express';
import http from 'http';
import cors from 'cors';
import authRoutes from './routes/authRoutes.js';
import aiRoutes from './routes/aiRoutes.js';
import materialsRoutes from './routes/materialsRoutes.js';
import sessionsRoutes from './routes/sessionsRoutes.js';
import presentationsRoutes from './routes/presentationsRoutes.js';
import foldersRoutes from './routes/foldersRoutes.js';
import turmasRoutes from './routes/turmasRoutes.js';
import talkLinkRoutes from './routes/talkLinkRoutes.js';
import settingsRoutes from './routes/settingsRoutes.js';
import mediaSearchRoutes from './routes/mediaSearchRoutes.js';
import backupRoutes from './routes/backupRoutes.js';
import publicRoutes from './routes/publicRoutes.js';
import publicSessionsRoutes from './routes/publicSessionsRoutes.js';
import narrationRoutes from './routes/narrationRoutes.js';
import deployWebhookRoutes from './routes/deployWebhookRoutes.js';
import multer from 'multer';
import { requireAuth } from './middleware/auth.js';
import { setupSocketIO, recoverOrphanedCheckpoints } from './sockets/sessionSocket.js';
import { db } from './services/firebaseAdmin.js';

const app = express();
const httpServer = http.createServer(app);
const PORT = process.env.PORT || 3001;

// Configurar Socket.io
const io = setupSocketIO(httpServer);

// Sessões ao vivo que sobraram salvas em checkpoint (ver sessionSocket.js) —
// sinal de que o processo ANTERIOR morreu (crash/deploy/restart) antes de
// encerrar aquela sessão sozinho. Salva o relatório final delas agora, com
// os dados de até ~45s antes da queda, em vez de perder tudo em silêncio.
// Best-effort, nunca atrasa o boot do servidor.
recoverOrphanedCheckpoints().catch((err) => console.error('Falha ao recuperar sessões ao vivo órfãs:', err.message));

// Frontend (Cloudflare Pages) e backend (servidor doméstico) ficam em origens
// diferentes, então CORS precisa de uma lista explícita — `CLIENT_URL` no
// .env aceita uma ou várias origens separadas por vírgula (uma pra cada
// ambiente: produção, preview do Cloudflare, dev local...). O domínio de
// produção fica hardcoded como rede de segurança: se o .env do servidor ficar
// desatualizado ou vazio, o site ainda funciona em vez de travar toda
// gravação silenciosamente (foi exatamente isso que aconteceu — CORS barrando
// todo POST /api/presentations sem nenhum aviso pro usuário).
const PRODUCTION_ORIGIN = 'https://slides.posologia.app';
const allowedOrigins = [
  PRODUCTION_ORIGIN,
  ...(process.env.CLIENT_URL || '').split(',').map((o) => o.trim()).filter(Boolean)
];

app.use(cors({
  origin(origin, callback) {
    // Sem Origin (curl, healthcheck, requisição same-origin) sempre passa.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    callback(new Error(`Origem não permitida pelo CORS: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization']
}));
app.options('*', cors());
// `verify` guarda os bytes crus do corpo em req.rawBody ANTES de parsear —
// necessário pro webhook de deploy validar a assinatura HMAC do GitHub
// (ver deployWebhookRoutes.js), que é calculada sobre o payload exato, não
// sobre o objeto já reserializado. Roda pra toda requisição JSON (custo
// desprezível: já é o mesmo buffer que o parser ia ler de qualquer forma),
// não só pra rota do webhook.
app.use(express.json({ limit: '10mb', verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Healthcheck — também usado pelo deploy.sh pra confirmar que o restart
// funcionou antes de considerar o deploy concluído (ver scripts/deploy.sh).
// De propósito NÃO toca no Firestore nem em nada externo: deploy.sh dá só
// alguns segundos de tolerância pra isso responder, e travar aqui numa
// consulta lenta faria um deploy bom ser revertido por engano — mesma
// armadilha do bug de 2026-08-14 citado no próprio deploy.sh, só que causada
// por este endpoint em vez de por ele. Latência de verdade (Firestore/rede)
// é medida à parte, em /api/health/latency.
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Servidor de Apresentações HTML com IA e Socket.io operacional.' });
});

// Sonda de latência: usada só pelo cron de scripts/healthcheck.js pra
// detectar quando a conexão do servidor com a internet está degradada, não
// pelo deploy.sh (ver comentário acima). Uma consulta mínima ao Firestore
// (documento provavelmente inexistente, tanto faz — o custo é o mesmo) serve
// de "canário": se ELA estiver lenta, qualquer outra chamada real ao
// Firestore (biblioteca, autosave, etc.) também vai estar. Achado real que
// motivou isto: 2026-09-22, uma consulta trivial levou ~26s por causa da
// internet da casa ficar degradada — resolvido reiniciando o roteador, sem
// nada de errado no código. Ver [[project_library_loading_performance]].
app.get('/api/health/latency', async (req, res) => {
  const startedAt = Date.now();
  try {
    await db.collection('_meta').doc('healthcheck').get();
    res.json({ ok: true, firestoreMs: Date.now() - startedAt });
  } catch (err) {
    res.status(503).json({ ok: false, firestoreMs: Date.now() - startedAt, error: err.message });
  }
});

// Webhook do GitHub (push → auto-deploy, ver deployWebhookRoutes.js) — sem
// requireAuth de propósito: o GitHub não tem como mandar um Bearer token do
// Firebase. A segurança aqui vem da assinatura HMAC (DEPLOY_WEBHOOK_SECRET),
// verificada dentro da própria rota.
app.use('/api/deploy-webhook', deployWebhookRoutes);

// Rotas da API
app.use('/api/auth', authRoutes);
app.use('/api/ai', requireAuth, aiRoutes);
app.use('/api/materials', requireAuth, materialsRoutes);
app.use('/api/sessions', requireAuth, sessionsRoutes);
app.use('/api/presentations', requireAuth, presentationsRoutes);
app.use('/api/folders', requireAuth, foldersRoutes);
app.use('/api/turmas', requireAuth, turmasRoutes);
app.use('/api/talk-link', requireAuth, talkLinkRoutes);
app.use('/api/settings', requireAuth, settingsRoutes);
app.use('/api/media-search', requireAuth, mediaSearchRoutes);
app.use('/api/backup', requireAuth, backupRoutes);
// Pública, de propósito (sem requireAuth) — serve apresentações via link de
// compartilhamento só-visualização, sem exigir login (ver publicRoutes.js).
app.use('/api/public/presentations', publicRoutes);
// Pública, de propósito (sem requireAuth) — o aluno nunca está logado (ver
// publicSessionsRoutes.js).
app.use('/api/public/sessions', publicSessionsRoutes);
// Pública, de propósito (sem requireAuth) — proxy de narração por IA pra
// slides de código (ver narrationRoutes.js). Também roda num link de
// apresentação compartilhado, sem login, então a chave do ElevenLabs precisa
// ficar só no servidor em vez de embutida no HTML do slide.
app.use('/api/public/narration', narrationRoutes);

// Tratador de erro genérico — SEM isto, qualquer erro que escape de uma rota
// (ex.: multer rejeitando um arquivo grande demais, antes mesmo do handler da
// rota rodar) cai no tratador padrão do Express, que devolve uma página HTML
// de erro. O cliente sempre espera JSON (`res.json()`), então essa página
// HTML quebra com "Unexpected token '<' ... is not valid JSON" — um erro real
// de arquivo vira uma mensagem sem sentido pro usuário. Precisa ser o último
// `app.use`, depois de todas as rotas.
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'Arquivo muito grande para o limite permitido.' });
  }
  console.error('Erro não tratado:', err);
  // `err.status` marca um erro deliberadamente seguro de mostrar (mensagem
  // já pensada pra não vazar nada sensível) — ver diagnosedError em
  // store.js#savePresentation. Sem isso, todo erro vira o genérico abaixo.
  if (err.status) {
    return res.status(err.status).json({ error: err.message });
  }
  res.status(500).json({ error: 'Erro interno do servidor.' });
});

httpServer.listen(PORT, () => {
  console.log(`🚀 Servidor e WebSockets rodando em http://localhost:${PORT}`);
});
