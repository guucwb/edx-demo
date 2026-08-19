const axios = require('axios');
const { addLog, updateStats, LOG_TYPES } = require('./logger');

const TIMEOUT_MS = 15000;
const INCIDENT_FIELDS =
  'number,sys_id,state,incident_state,priority,impact,urgency,short_description,description,sys_updated_on,sys_created_on';

const STATE_LABELS = { 1: 'New', 2: 'In Progress', 3: 'On Hold', 6: 'Resolved', 7: 'Closed', 8: 'Canceled' };
const PRIORITY_LABELS = { 1: '1 - Critical', 2: '2 - High', 3: '3 - Moderate', 4: '4 - Low', 5: '5 - Planning' };

function baseUrl() {
  return (process.env.SERVICENOW_INSTANCE_URL || '').replace(/\/$/, '');
}

function axisAuth() {
  return {
    username: process.env.SERVICENOW_USERNAME,
    password: process.env.SERVICENOW_PASSWORD,
  };
}

function formatIncident(raw) {
  return {
    number: raw.number,
    sys_id: raw.sys_id,
    state: STATE_LABELS[raw.state] || raw.state,
    state_code: raw.state,
    priority: PRIORITY_LABELS[raw.priority] || raw.priority,
    priority_code: raw.priority,
    impact: raw.impact,
    urgency: raw.urgency,
    short_description: raw.short_description,
    description: raw.description,
    created_on: raw.sys_created_on,
    updated_on: raw.sys_updated_on,
  };
}

function buildIncidentUrl(sysId) {
  if (!sysId) return null;
  return `${baseUrl()}/nav_to.do?uri=incident.do?sys_id=${sysId}`;
}

async function createIncident(data) {
  const payload = {
    short_description: data.short_description || 'Suporte solicitado via WhatsApp',
    description: data.description || '',
    urgency: String(data.urgency || '2'),
    impact: String(data.impact || '2'),
    category: data.category || 'software',
    contact_type: data.contact_type || 'self-service',
  };

  addLog(LOG_TYPES.CREATE_INCIDENT, `Creating: "${payload.short_description.slice(0, 60)}"`, { payload });

  const res = await axios.post(
    `${baseUrl()}/api/now/table/incident`,
    payload,
    { auth: axisAuth(), headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, timeout: TIMEOUT_MS }
  );

  const formatted = formatIncident(res.data.result);
  formatted.servicenow_url = buildIncidentUrl(formatted.sys_id);

  addLog(LOG_TYPES.INCIDENT_CREATED, `Created: ${formatted.number} | ${formatted.state}`, {
    number: formatted.number,
    sys_id: formatted.sys_id,
    priority: formatted.priority,
  });

  updateStats('lastIncidentCreated', {
    number: formatted.number,
    short_description: formatted.short_description,
    state: formatted.state,
    created_at: new Date().toISOString(),
  });

  return formatted;
}

async function getIncidentByNumber(number) {
  const clean = number.toUpperCase().trim();

  addLog(LOG_TYPES.GET_INCIDENT, `Querying: ${clean}`);

  const res = await axios.get(
    `${baseUrl()}/api/now/table/incident`,
    {
      auth: axisAuth(),
      headers: { Accept: 'application/json' },
      timeout: TIMEOUT_MS,
      params: { sysparm_query: `number=${clean}`, sysparm_fields: INCIDENT_FIELDS, sysparm_limit: 1 },
    }
  );

  const results = res.data.result;
  if (!results || results.length === 0) throw new Error(`Incidente ${clean} não encontrado.`);

  const formatted = formatIncident(results[0]);
  formatted.servicenow_url = buildIncidentUrl(formatted.sys_id);

  addLog(LOG_TYPES.STATUS_QUERIED, `Found: ${formatted.number} — ${formatted.state}`, {
    number: formatted.number,
    state: formatted.state,
    priority: formatted.priority,
  });

  updateStats('lastIncidentQueried', { number: formatted.number, state: formatted.state, queried_at: new Date().toISOString() });

  return formatted;
}

async function updateIncidentComment(number, comment) {
  const incident = await getIncidentByNumber(number);

  addLog(LOG_TYPES.UPDATE_INCIDENT, `Updating ${incident.number} with comment`, {
    number: incident.number,
    sys_id: incident.sys_id,
  });

  await axios.patch(
    `${baseUrl()}/api/now/table/incident/${incident.sys_id}`,
    { comments: `WhatsApp update via Twilio: ${comment}` },
    { auth: axisAuth(), headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, timeout: TIMEOUT_MS }
  );

  addLog(LOG_TYPES.INCIDENT_UPDATED, `${incident.number} updated`);
  updateStats('lastIncidentUpdated', { number: incident.number, updated_at: new Date().toISOString() });

  return { number: incident.number, sys_id: incident.sys_id, updated: true, comment };
}

async function resolveIncident(number, resolutionNote) {
  const incident = await getIncidentByNumber(number);

  await axios.patch(
    `${baseUrl()}/api/now/table/incident/${incident.sys_id}`,
    {
      state: '6',
      close_code: 'Solution provided',
      close_notes: resolutionNote || 'Resolvido pelo agente via Twilio Flex.',
    },
    { auth: axisAuth(), headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, timeout: TIMEOUT_MS }
  );

  addLog(LOG_TYPES.INCIDENT_UPDATED, `${incident.number} resolved`);
  return { number: incident.number, resolved: true };
}

module.exports = { createIncident, getIncidentByNumber, updateIncidentComment, resolveIncident, buildIncidentUrl };
