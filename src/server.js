require('dotenv').config();
const express = require('express');
const path = require('path');
const { addLog, LOG_TYPES } = require('./services/logger');

const app = express();
const PORT = process.env.PORT || 3000;

const REQUIRED_ENV = ['SERVICENOW_INSTANCE_URL', 'SERVICENOW_USERNAME', 'SERVICENOW_PASSWORD'];
const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missing.length > 0) {
  console.error(`[STARTUP] Missing required env vars: ${missing.join(', ')}`);
  process.exit(1);
}

app.use(express.json());
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,ngrok-skip-browser-warning');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.static(path.join(__dirname, 'public')));

const apiRoutes = require('./routes/apiRoutes');
const twilioRoutes = require('./routes/twilioRoutes');

app.use('/api', apiRoutes);
app.use('/webhooks/twilio', twilioRoutes);
app.use('/webhook', twilioRoutes); // Conversations webhook at /webhook/whatsapp

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    service: 'twilio-servicenow-demo',
    timestamp: new Date().toISOString(),
    features: {
      openai: !!process.env.OPENAI_API_KEY,
      verify: !!process.env.TWILIO_VERIFY_SERVICE_SID,
      flex: !!(process.env.TWILIO_FLEX_WORKSPACE_SID && process.env.TWILIO_FLEX_WORKFLOW_SID),
      conversations: !!process.env.TWILIO_CONVERSATIONS_SERVICE_SID,
    },
    servicenow_instance: process.env.SERVICENOW_INSTANCE_URL,
  });
});

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((req, res) => res.status(404).json({ error: 'Route not found' }));

app.use((err, req, res, next) => {
  addLog(LOG_TYPES.ERROR, `Unhandled server error: ${err.message}`);
  res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
  addLog(LOG_TYPES.INFO, `Server running on port ${PORT}`);
  const f = process.env;
  console.log(`\n🚀 Twilio + ServiceNow + Flex Demo`);
  console.log(`   Dashboard:  http://localhost:${PORT}`);
  console.log(`   Health:     http://localhost:${PORT}/health`);
  console.log(`   WA webhook: http://localhost:${PORT}/webhook/whatsapp`);
  console.log(`   SMS webhook: http://localhost:${PORT}/webhooks/twilio/message`);
  console.log(`\n   OpenAI:   ${f.OPENAI_API_KEY ? '✅' : '❌ not set'}`);
  console.log(`   Verify:   ${f.TWILIO_VERIFY_SERVICE_SID ? '✅' : '❌ demo mode'}`);
  console.log(`   Flex:     ${f.TWILIO_FLEX_WORKSPACE_SID ? '✅' : '❌ not configured'}`);
  console.log(`   ServiceNow: ${f.SERVICENOW_INSTANCE_URL}\n`);
});
