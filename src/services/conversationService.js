const twilio = require('twilio');
const { addLog, LOG_TYPES } = require('./logger');

function getClient() {
  return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

function convServiceSid() {
  return process.env.TWILIO_CONVERSATIONS_SERVICE_SID;
}

async function getConversationSidForSession(session) {
  // First: use what was captured from the webhook payload
  if (session.flex.conversationSid) return session.flex.conversationSid;

  // Second: search by customer address
  const customerAddress = session.from.startsWith('whatsapp:')
    ? session.from
    : `whatsapp:${session.from}`;

  const client = getClient();
  const svcSid = convServiceSid();

  try {
    const list = svcSid
      ? await client.conversations.v1.services(svcSid).participantConversations.list({ address: customerAddress, limit: 5 })
      : await client.conversations.v1.participantConversations.list({ address: customerAddress, limit: 5 });

    const active = list.find((c) => c.conversationState === 'active') || list[0];
    if (active) {
      addLog(LOG_TYPES.FLEX_CONVERSATION_CREATED, `Found existing conversation: ${active.conversationSid}`, {
        conversationSid: active.conversationSid,
        state: active.conversationState,
      });
      return active.conversationSid;
    }
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `Could not find conversation for ${customerAddress}: ${err.message}`);
  }

  return null;
}

async function addMessageToConversation(conversationSid, body, author) {
  if (!conversationSid) return;
  const client = getClient();
  const svcSid = convServiceSid();

  try {
    const conv = svcSid
      ? client.conversations.v1.services(svcSid).conversations(conversationSid)
      : client.conversations.v1.conversations(conversationSid);

    await conv.messages.create({ author: author || 'system', body });
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `Could not add message to conversation ${conversationSid}: ${err.message}`);
  }
}

module.exports = { getConversationSidForSession, addMessageToConversation };
