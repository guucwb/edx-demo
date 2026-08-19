const twilio = require('twilio');
const { addLog, LOG_TYPES } = require('./logger');

function getClient() {
  return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

async function sendContentMessage(to, contentSid, contentVariables = {}, conversationSid = null) {
  if (!contentSid) {
    addLog(LOG_TYPES.CONTENT_FALLBACK_USED, 'No contentSid — using text fallback');
    return false;
  }

  try {
    const client = getClient();

    if (conversationSid) {
      await client.conversations.v1
        .conversations(conversationSid)
        .messages.create({
          author: 'bot',
          contentSid,
          contentVariables: JSON.stringify(contentVariables),
        });
      return true;
    }

    // Fallback: Messages API (non-Conversations channel)
    const params = { to, contentSid, contentVariables: JSON.stringify(contentVariables) };
    if (process.env.TWILIO_MESSAGING_SERVICE_SID) {
      params.messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
    } else {
      params.from = `whatsapp:${process.env.TWILIO_FROM_NUMBER}`;
    }
    await client.messages.create(params);
    return true;
  } catch (err) {
    addLog(LOG_TYPES.CONTENT_FALLBACK_USED, `Content API failed: ${err.message} — using text fallback`);
    return false;
  }
}

async function sendOutboundMessage(to, body, conversationSid = null) {
  const client = getClient();

  if (conversationSid) {
    // Reply within the existing Conversations conversation — proper channel for Flex/WA numbers
    return client.conversations.v1
      .conversations(conversationSid)
      .messages.create({ author: 'bot', body });
  }

  // Fallback: Messages API direct (non-Conversations channels)
  const params = { to, body };
  if (process.env.TWILIO_MESSAGING_SERVICE_SID) {
    params.messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID;
  } else {
    params.from = to.startsWith('whatsapp:')
      ? `whatsapp:${process.env.TWILIO_FROM_NUMBER}`
      : process.env.TWILIO_FROM_NUMBER;
  }
  return client.messages.create(params);
}

module.exports = { sendContentMessage, sendOutboundMessage };
