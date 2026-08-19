const MAX_LOGS = 200;
const logs = [];

const stats = {
  totalMessages: 0,
  lastUser: null,
  lastChannel: null,
  lastIncidentCreated: null,
  lastIncidentQueried: null,
  lastIncidentUpdated: null,
  lastAiTriage: null,
  lastAiIntent: null,
  lastAiConfidence: null,
  lastAiSummary: null,
  lastVerifyAction: null,
  lastFlexHandoff: null,
};

const LOG_TYPES = {
  INBOUND_MESSAGE: 'INBOUND_MESSAGE',
  MENU_SENT: 'MENU_SENT',
  CATEGORY_SELECTED: 'CATEGORY_SELECTED',
  AI_TRIAGE: 'AI_TRIAGE',
  AI_FALLBACK_USED: 'AI_FALLBACK_USED',
  CREATE_INCIDENT: 'CREATE_INCIDENT',
  INCIDENT_CREATED: 'INCIDENT_CREATED',
  STATUS_QUERIED: 'STATUS_QUERIED',
  GET_INCIDENT: 'GET_INCIDENT',
  INCIDENT_UPDATED: 'INCIDENT_UPDATED',
  UPDATE_INCIDENT: 'UPDATE_INCIDENT',
  HANDOFF_REQUESTED: 'HANDOFF_REQUESTED',
  HANDOFF_CONTEXT_PREPARED: 'HANDOFF_CONTEXT_PREPARED',
  FLEX_INTERACTION_CREATED: 'FLEX_INTERACTION_CREATED',
  FLEX_CONVERSATION_CREATED: 'FLEX_CONVERSATION_CREATED',
  FLEX_TASK_CREATED: 'FLEX_TASK_CREATED',
  FLEX_FALLBACK_TASK_CREATED: 'FLEX_FALLBACK_TASK_CREATED',
  FLEX_NOT_CONFIGURED: 'FLEX_NOT_CONFIGURED',
  FLEX_ERROR: 'FLEX_ERROR',
  FLEX_HANDOFF_SENT: 'FLEX_HANDOFF_SENT',
  VERIFY_STARTED: 'VERIFY_STARTED',
  VERIFY_APPROVED: 'VERIFY_APPROVED',
  VERIFY_FAILED: 'VERIFY_FAILED',
  VERIFY_DISABLED: 'VERIFY_DISABLED',
  PROTECTED_ACTION_PENDING: 'PROTECTED_ACTION_PENDING',
  PROTECTED_ACTION_EXECUTED: 'PROTECTED_ACTION_EXECUTED',
  MEDIA_SENT: 'MEDIA_SENT',
  CONTENT_FALLBACK_USED: 'CONTENT_FALLBACK_USED',
  OUTBOUND_MESSAGE: 'OUTBOUND_MESSAGE',
  SESSION_RESET: 'SESSION_RESET',
  RELAY_TO_AGENT: 'RELAY_TO_AGENT',
  RELAY_TO_CUSTOMER: 'RELAY_TO_CUSTOMER',
  ERROR: 'ERROR',
  INFO: 'INFO',
};

const ICONS = {
  INBOUND_MESSAGE: '📨',
  MENU_SENT: '📋',
  CATEGORY_SELECTED: '🏷️',
  AI_TRIAGE: '🤖',
  AI_FALLBACK_USED: '⚙️',
  CREATE_INCIDENT: '🎫',
  INCIDENT_CREATED: '✅',
  STATUS_QUERIED: '🔍',
  GET_INCIDENT: '🔍',
  INCIDENT_UPDATED: '✏️',
  UPDATE_INCIDENT: '✏️',
  HANDOFF_REQUESTED: '🤝',
  HANDOFF_CONTEXT_PREPARED: '📦',
  FLEX_INTERACTION_CREATED: '💼',
  FLEX_CONVERSATION_CREATED: '💬',
  FLEX_TASK_CREATED: '📌',
  FLEX_FALLBACK_TASK_CREATED: '⚠️',
  FLEX_NOT_CONFIGURED: '⚠️',
  FLEX_ERROR: '❌',
  FLEX_HANDOFF_SENT: '🚀',
  VERIFY_STARTED: '🔐',
  VERIFY_APPROVED: '✅',
  VERIFY_FAILED: '❌',
  VERIFY_DISABLED: '🔓',
  PROTECTED_ACTION_PENDING: '⏳',
  PROTECTED_ACTION_EXECUTED: '✅',
  MEDIA_SENT: '🖼️',
  CONTENT_FALLBACK_USED: '📝',
  OUTBOUND_MESSAGE: '📤',
  SESSION_RESET: '🔄',
  RELAY_TO_AGENT: '➡️',
  RELAY_TO_CUSTOMER: '⬅️',
  ERROR: '❌',
  INFO: 'ℹ️',
};

function addLog(type, summary, payload = {}) {
  const entry = {
    id: Date.now() + Math.random(),
    timestamp: new Date().toISOString(),
    type,
    summary,
    payload,
  };

  logs.unshift(entry);
  if (logs.length > MAX_LOGS) logs.pop();

  const icon = ICONS[type] || '▸';
  console.log(`[${entry.timestamp}] ${icon} ${type} — ${summary}`);

  return entry;
}

function getLogs(limit = 50) {
  return logs.slice(0, Math.min(limit, MAX_LOGS));
}

function updateStats(field, value) {
  if (field === 'totalMessages') {
    stats.totalMessages += 1;
  } else {
    stats[field] = value;
  }
}

function getStats() {
  return { ...stats };
}

module.exports = { addLog, getLogs, updateStats, getStats, LOG_TYPES };
