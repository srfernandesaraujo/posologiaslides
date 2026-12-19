import express from 'express';
import { isBridgeConfigured, getLink, syncLink, deleteLink } from '../services/talkBridge.js';

const router = express.Router();
const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function publicView(link) {
  if (!link) return null;
  return { slug: link.talkSlug, title: link.talkTitle, pollCount: Object.keys(link.polls || {}).length, syncedAt: link.syncedAt };
}

router.get('/:presentationId', asyncHandler(async (req, res) => {
  const link = await getLink(req.params.presentationId, { fresh: true });
  const mine = link && link.userId === req.user.id ? link : null;
  res.json({ success: true, configured: isBridgeConfigured(), link: publicView(mine) });
}));

// Vincula (ou re-sincroniza) a apresentação a uma palestra e espelha as perguntas.
router.put('/:presentationId', asyncHandler(async (req, res) => {
  const { slug, questions } = req.body || {};
  if (!Array.isArray(questions)) return res.status(400).json({ error: 'questions é obrigatório.' });
  try {
    const link = await syncLink(req.params.presentationId, req.user.id, slug, questions);
    res.json({ success: true, link: publicView(link) });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    throw err;
  }
}));

router.delete('/:presentationId', asyncHandler(async (req, res) => {
  try {
    await deleteLink(req.params.presentationId, req.user.id);
    res.json({ success: true });
  } catch (err) {
    res.status(403).json({ error: err.message });
  }
}));

export default router;
