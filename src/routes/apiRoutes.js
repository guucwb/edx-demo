const express = require('express');
const { createIncident, getIncidentByNumber, updateIncidentComment, resolveIncident } = require('../services/serviceNowClient');
const { getLogs, getStats, addLog, LOG_TYPES, updateStats } = require('../services/logger');
const { getAllSessions, resetAllSessions, resetSession } = require('../services/sessionStore');
const { handleHandoff } = require('../services/flexHandoffService');
const { getSession } = require('../services/sessionStore');

const router = express.Router();

router.get('/logs', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
  res.json({ logs: getLogs(limit) });
});

router.get('/stats', (req, res) => {
  res.json(getStats());
});

router.get('/sessions', (req, res) => {
  res.json({ sessions: getAllSessions() });
});

router.post('/sessions/reset', (req, res) => {
  const { phone } = req.body;
  if (phone) {
    resetSession(phone);
    addLog(LOG_TYPES.SESSION_RESET, `Session reset via API for ${phone}`);
    return res.json({ reset: 'single', phone });
  }
  resetAllSessions();
  addLog(LOG_TYPES.SESSION_RESET, 'All sessions reset via API');
  res.json({ reset: 'all' });
});

router.post('/incidents', async (req, res) => {
  const { short_description, description, urgency = '2', impact = '2', category = 'software', contact_type = 'self-service' } = req.body;
  if (!short_description) return res.status(400).json({ error: 'short_description is required' });

  try {
    const incident = await createIncident({ short_description, description, urgency, impact, category, contact_type });
    res.status(201).json(incident);
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `POST /api/incidents: ${err.message}`);
    res.status(err.response?.status || 500).json({ error: err.message });
  }
});

router.get('/incidents/:number', async (req, res) => {
  const { number } = req.params;
  if (!/^INC\d+$/i.test(number)) return res.status(400).json({ error: 'Invalid format. Expected INCxxxxxxx.' });

  try {
    const incident = await getIncidentByNumber(number);
    res.json(incident);
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `GET /api/incidents/${number}: ${err.message}`);
    res.status(err.message.includes('não encontrado') ? 404 : 500).json({ error: err.message });
  }
});

router.patch('/incidents/:number/comments', async (req, res) => {
  const { number } = req.params;
  const { comment } = req.body;
  if (!/^INC\d+$/i.test(number)) return res.status(400).json({ error: 'Invalid format. Expected INCxxxxxxx.' });
  if (!comment?.trim()) return res.status(400).json({ error: 'comment is required.' });

  try {
    const result = await updateIncidentComment(number, comment.trim());
    res.json(result);
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `PATCH /api/incidents/${number}/comments: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

router.patch('/incidents/:number/resolve', async (req, res) => {
  const { number } = req.params;
  const { resolution_note } = req.body;
  if (!/^INC\d+$/i.test(number)) return res.status(400).json({ error: 'Invalid format.' });
  try {
    const result = await resolveIncident(number, resolution_note);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Demo shortcuts
router.post('/demo/create', async (req, res) => {
  try {
    const incident = await createIncident({
      short_description: 'Demo: Suporte solicitado via WhatsApp — Twilio Day EDX',
      description: 'Incidente de demonstração criado pelo painel da demo Twilio + ServiceNow.',
      urgency: '2', impact: '2', category: 'software', contact_type: 'self-service',
    });
    res.status(201).json(incident);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/demo/handoff', async (req, res) => {
  // Simulate handoff from a demo session
  const demoFrom = 'whatsapp:+demo';
  const session = getSession(demoFrom);
  session.lastAiTriage = session.lastAiTriage || {
    intent: 'access_issue',
    summary: 'Demo: cliente não consegue acessar o portal após troca de senha.',
    recommendedAction: 'Verificar conta no AD e resetar credenciais.',
    needsHuman: true,
    urgency: '2',
    impact: '2',
    confidence: 0.95,
  };

  try {
    const result = await handleHandoff({ session, incident: null, aiTriage: session.lastAiTriage });
    updateStats('lastFlexHandoff', { ...result, timestamp: new Date().toISOString() });
    res.json({ ...result, session: { flex: session.flex } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
