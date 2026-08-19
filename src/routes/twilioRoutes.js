const express = require('express');
const twilio = require('twilio');
const { handleInboundMessage } = require('../services/messageHandler');
const { sendOutboundMessage, sendContentMessage } = require('../services/twilioContentService');
const { findSessionByAgentConversationSid, getSession } = require('../services/sessionStore');
const { addLog, LOG_TYPES } = require('../services/logger');

const router = express.Router();
const parseUrlencoded = express.urlencoded({ extended: false });

const OUR_WA = `whatsapp:${process.env.TWILIO_FROM_NUMBER}`;

function getClient() {
  return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

async function sendToConversation(conversationSid, author, body) {
  return getClient()
    .conversations.v1.conversations(conversationSid)
    .messages.create({ author, body });
}

// ─── Standard Twilio Messaging webhook (TwiML) ──────────────────────────────
router.post('/message', parseUrlencoded, async (req, res) => {
  const { From, To, Body, MessageSid } = req.body;

  if (!Body || !From) {
    const twiml = new twilio.twiml.MessagingResponse();
    twiml.message('Mensagem inválida recebida.');
    res.type('text/xml');
    return res.send(twiml.toString());
  }

  try {
    const replyText = await handleInboundMessage({ from: From, to: To, body: Body, messageSid: MessageSid });
    const twiml = new twilio.twiml.MessagingResponse();
    const text = typeof replyText === 'object' ? replyText?._fallback : replyText;
    if (text) twiml.message(text);
    res.type('text/xml');
    res.send(twiml.toString());
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `Twilio /message error: ${err.message}`);
    const twiml = new twilio.twiml.MessagingResponse();
    twiml.message('Erro inesperado. Tente novamente.');
    res.type('text/xml');
    res.send(twiml.toString());
  }
});

// ─── WhatsApp / Conversations webhook (onMessageAdded) ─────────────────────
router.post('/whatsapp', parseUrlencoded, async (req, res) => {
  const { Author, Body, EventType, ConversationSid } = req.body;

  if (EventType !== 'onMessageAdded' || !Author || !Body) return res.sendStatus(200);

  // Filter our own bot messages and relay authors to avoid loops
  const RELAY_AUTHORS = new Set(['bot', 'Agente', 'system']);
  if (Author === OUR_WA || Author === process.env.TWILIO_FROM_NUMBER) return res.sendStatus(200);
  if (RELAY_AUTHORS.has(Author)) return res.sendStatus(200);

  res.sendStatus(200);

  try {
    const replyText = await handleInboundMessage({
      from: Author,
      to: `whatsapp:${process.env.TWILIO_FROM_NUMBER}`,
      body: Body,
      messageSid: ConversationSid,
      conversationSid: ConversationSid,
    });

    // HANDED_TO_FLEX: relay customer message to agent conversation
    if (replyText === null) {
      const session = getSession(Author);
      const agentConvSid = session?.flex?.agentConversationSid;
      if (agentConvSid) {
        addLog(LOG_TYPES.RELAY_TO_AGENT, `${Author} → agent conv ${agentConvSid}: "${Body.slice(0, 60)}"`);
        await sendToConversation(agentConvSid, 'Cliente', `💬 ${Body}`);
      }
      return;
    }

    if (!replyText) return;

    // Send bot reply (template or text)
    const isContent = typeof replyText === 'object' && replyText._contentSid;
    const preview = isContent ? `[template:${replyText._contentSid}]` : String(replyText).slice(0, 60).replace(/\n/g, ' ');
    addLog(LOG_TYPES.OUTBOUND_MESSAGE, `Sending via conv ${ConversationSid}: "${preview}"`);

    try {
      if (isContent) {
        const sent = await sendContentMessage(Author, replyText._contentSid, {}, ConversationSid);
        if (!sent) {
          const msg = await sendOutboundMessage(Author, replyText._fallback, ConversationSid);
          addLog(LOG_TYPES.CONTENT_FALLBACK_USED, `Template fallback sent — sid: ${msg.sid}`);
        } else {
          addLog(LOG_TYPES.OUTBOUND_MESSAGE, `Template sent OK to ${Author}`);
        }
      } else {
        const msg = await sendOutboundMessage(Author, replyText, ConversationSid);
        addLog(LOG_TYPES.OUTBOUND_MESSAGE, `Sent OK — sid: ${msg.sid}`);
      }
    } catch (sendErr) {
      addLog(LOG_TYPES.ERROR, `Send failed: ${sendErr.message} (code: ${sendErr.code})`);
    }
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `Conversations webhook error: ${err.message}`);
  }
});

// ─── Flex agent → customer relay ────────────────────────────────────────────
router.post('/flex-relay', parseUrlencoded, async (req, res) => {
  const { Author, Body, EventType, ConversationSid } = req.body;

  if (EventType !== 'onMessageAdded' || !Body) return res.sendStatus(200);

  // Only relay real agent messages — skip bot, system, relay echoes
  const SKIP_AUTHORS = new Set(['bot', 'system', 'Cliente', '']);
  if (!Author || SKIP_AUTHORS.has(Author)) return res.sendStatus(200);

  res.sendStatus(200);

  // Find the customer session that owns this agent conversation
  const session = findSessionByAgentConversationSid(ConversationSid);
  if (!session) {
    addLog(LOG_TYPES.INFO, `flex-relay: no session for agent conv ${ConversationSid}`);
    return;
  }

  const customerConvSid = session.flex.conversationSid;
  if (!customerConvSid) {
    addLog(LOG_TYPES.INFO, `flex-relay: no customer conversationSid in session`);
    return;
  }

  try {
    addLog(LOG_TYPES.RELAY_TO_CUSTOMER, `Agent → ${session.from}: "${Body.slice(0, 60)}"`);
    await sendToConversation(customerConvSid, 'Agente', `👤 *Agente:* ${Body}`);
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `flex-relay send failed: ${err.message}`);
  }
});

// ─── Conversations event log ────────────────────────────────────────────────
router.post('/conversations', parseUrlencoded, (req, res) => {
  const { EventType, ConversationSid, ParticipantSid } = req.body;
  if (EventType && EventType !== 'onMessageAdded') {
    addLog(LOG_TYPES.INFO, `Conversations event: ${EventType}`, { conversationSid: ConversationSid, participantSid: ParticipantSid });
  }
  res.sendStatus(200);
});

module.exports = router;
