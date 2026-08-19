const sessions = new Map();
const MAX_HISTORY = 10;

function createSession(from) {
  return {
    from,
    channel: from.startsWith('whatsapp:') ? 'whatsapp' : 'sms',
    step: 'MENU',
    selectedCategory: null,
    lastIncidentNumber: null,
    lastIncidentSysId: null,
    lastServiceNowUrl: null,
    verified: false,
    pendingAction: null,
    lastAiTriage: null,
    lastUserMessage: null,
    conversationHistory: [],
    flex: {
      handoffStatus: 'NOT_REQUESTED',
      interactionSid: null,
      conversationSid: null,
      agentConversationSid: null,
      taskSid: null,
      isFallback: false,
    },
  };
}

function getSession(from) {
  if (!sessions.has(from)) {
    sessions.set(from, createSession(from));
  }
  return sessions.get(from);
}

function addToHistory(session, role, body) {
  session.conversationHistory.push({
    role,
    body: body.slice(0, 500),
    timestamp: new Date().toISOString(),
  });
  if (session.conversationHistory.length > MAX_HISTORY) {
    session.conversationHistory.shift();
  }
}

function resetSession(from) {
  sessions.set(from, createSession(from));
  return sessions.get(from);
}

function resetAllSessions() {
  sessions.clear();
}

function findSessionByAgentConversationSid(agentConversationSid) {
  for (const session of sessions.values()) {
    if (session.flex?.agentConversationSid === agentConversationSid) return session;
  }
  return null;
}

function getAllSessions() {
  const result = [];
  for (const [from, session] of sessions.entries()) {
    result.push({
      from,
      channel: session.channel,
      step: session.step,
      verified: session.verified,
      lastIncidentNumber: session.lastIncidentNumber,
      hasPendingAction: !!session.pendingAction,
      flexStatus: session.flex.handoffStatus,
      flexFallback: session.flex.isFallback,
      historyLength: session.conversationHistory.length,
      lastAiIntent: session.lastAiTriage?.intent || null,
    });
  }
  return result;
}

module.exports = { getSession, addToHistory, resetSession, resetAllSessions, getAllSessions, findSessionByAgentConversationSid };
