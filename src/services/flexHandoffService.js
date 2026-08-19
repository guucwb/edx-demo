const axios = require('axios');
const twilio = require('twilio');
const { getConversationSidForSession } = require('./conversationService');
const { addLog, updateStats, LOG_TYPES } = require('./logger');

function getClient() {
  return twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
}

function isFlexConfigured() {
  return !!(process.env.TWILIO_FLEX_WORKSPACE_SID && process.env.TWILIO_FLEX_WORKFLOW_SID);
}

function buildContextPackage({ session, incident, aiTriage }) {
  const historyArray = session.conversationHistory
    .slice(-8)
    .map((m) => ({ role: m.role, body: m.body }));

  return {
    handoff_type: 'service_now_contextual_handoff',
    source_channel: session.channel,
    customer_number: session.from,
    verified: session.verified,
    incident_number: incident?.number || session.lastIncidentNumber || null,
    incident_sys_id: incident?.sys_id || session.lastIncidentSysId || null,
    servicenow_url: incident?.servicenow_url || session.lastServiceNowUrl || null,
    intent: aiTriage?.intent || session.lastAiTriage?.intent || null,
    ai_summary: aiTriage?.summary || session.lastAiTriage?.summary || null,
    recommended_action: aiTriage?.recommendedAction || session.lastAiTriage?.recommendedAction || null,
    conversation_history: historyArray,
    demo_source: 'Twilio Day EDX',
  };
}

async function addRelayWebhook(agentConversationSid) {
  const publicUrl = process.env.PUBLIC_URL;
  if (!publicUrl) return;

  const client = getClient();
  try {
    await client.conversations.v1
      .conversations(agentConversationSid)
      .webhooks.create({
        target: 'webhook',
        'configuration.url': `${publicUrl}/webhook/flex-relay`,
        'configuration.filters': ['onMessageAdded'],
        'configuration.method': 'POST',
      });
    addLog(LOG_TYPES.INFO, `Relay webhook added to agent conv ${agentConversationSid}`);
  } catch (err) {
    addLog(LOG_TYPES.ERROR, `Failed to add relay webhook: ${err.message}`);
  }
}

async function createFlexInteraction(contextPackage) {
  const auth = Buffer.from(
    `${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`
  ).toString('base64');

  const channel = { type: 'web', initiated_by: 'api' };

  const routing = {
    properties: {
      workspace_sid: process.env.TWILIO_FLEX_WORKSPACE_SID,
      workflow_sid: process.env.TWILIO_FLEX_WORKFLOW_SID,
      task_channel_unique_name: process.env.TWILIO_FLEX_TASK_CHANNEL || 'chat',
      attributes: {
        from: contextPackage.customer_number,
        name: contextPackage.customer_number,
        // Core context for Flex agent panel
        incident_number: contextPackage.incident_number || '',
        servicenow_url: contextPackage.servicenow_url || '',
        ai_summary: contextPackage.ai_summary || '',
        recommended_action: contextPackage.recommended_action || '',
        verified: contextPackage.verified,
        source_channel: contextPackage.source_channel,
        conversation_history: contextPackage.conversation_history || '',
      },
    },
  };

  const params = new URLSearchParams();
  params.append('Channel', JSON.stringify(channel));
  params.append('Routing', JSON.stringify(routing));

  const res = await axios.post(
    'https://flex-api.twilio.com/v1/Interactions',
    params.toString(),
    {
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      timeout: 15000,
    }
  );

  return res.data;
}

async function createFallbackTaskRouterTask(contextPackage) {
  const client = getClient();
  const ws = process.env.TWILIO_FLEX_WORKSPACE_SID;
  const wf = process.env.TWILIO_FLEX_WORKFLOW_SID;
  const taskChannel = process.env.TWILIO_FLEX_TASK_CHANNEL || 'chat';
  const timeout = parseInt(process.env.FLEX_TASK_TIMEOUT || '3600', 10);

  const task = await client.taskrouter.v1
    .workspaces(ws)
    .tasks.create({
      workflowSid: wf,
      taskChannel,
      timeout,
      attributes: JSON.stringify({
        ...contextPackage,
        from: contextPackage.customer_number,
        name: contextPackage.customer_number,
        type: 'chat',
      }),
    });

  return task;
}

async function handleHandoff({ session, incident, aiTriage }) {
  if (!isFlexConfigured()) {
    addLog(LOG_TYPES.FLEX_NOT_CONFIGURED, 'Flex not configured — handoff skipped');
    session.flex.handoffStatus = 'FAILED';
    return { success: false, reason: 'not_configured' };
  }

  addLog(LOG_TYPES.HANDOFF_REQUESTED, `Handoff requested from ${session.from}`);

  const contextPackage = buildContextPackage({ session, incident, aiTriage });
  addLog(LOG_TYPES.HANDOFF_CONTEXT_PREPARED, 'Context package built', { contextPackage });

  const conversationSid = await getConversationSidForSession(session);
  session.flex.conversationSid = conversationSid;

  // Primary: Flex Interactions API
  try {
    const interaction = await createFlexInteraction(contextPackage);

    // Extract the Flex-created conversation SID so we can relay messages
    let agentConversationSid = null;
    try {
      const attrs = JSON.parse(interaction.routing?.properties?.attributes || '{}');
      agentConversationSid = attrs.conversationSid || null;
    } catch (_) {}

    session.flex.interactionSid = interaction.sid;
    session.flex.agentConversationSid = agentConversationSid;
    session.flex.handoffStatus = 'SENT_TO_FLEX';
    session.flex.isFallback = false;

    addLog(LOG_TYPES.FLEX_INTERACTION_CREATED, `Interaction: ${interaction.sid} | AgentConv: ${agentConversationSid}`);

    // Wire relay webhook on the agent-side conversation
    if (agentConversationSid) {
      await addRelayWebhook(agentConversationSid);
    }

    updateStats('lastFlexHandoff', {
      status: 'SENT_TO_FLEX',
      interactionSid: interaction.sid,
      agentConversationSid,
      conversationSid,
      isFallback: false,
      timestamp: new Date().toISOString(),
      // Context for dashboard
      customerNumber: contextPackage.customer_number,
      verified: contextPackage.verified,
      ai_summary: contextPackage.ai_summary,
      recommended_action: contextPackage.recommended_action,
      servicenow_url: contextPackage.servicenow_url,
      incident_number: contextPackage.incident_number,
    });

    return { success: true, isFallback: false, interactionSid: interaction.sid };
  } catch (err) {
    addLog(LOG_TYPES.FLEX_ERROR, `Interactions API failed (${err.response?.status}): ${JSON.stringify(err.response?.data || err.message)}`);
  }

  // Fallback: TaskRouter Task
  try {
    const task = await createFallbackTaskRouterTask(contextPackage);

    session.flex.taskSid = task.sid;
    session.flex.handoffStatus = 'FALLBACK';
    session.flex.isFallback = true;

    addLog(LOG_TYPES.FLEX_FALLBACK_TASK_CREATED, `Fallback task: ${task.sid}`);

    updateStats('lastFlexHandoff', {
      status: 'FALLBACK',
      taskSid: task.sid,
      isFallback: true,
      timestamp: new Date().toISOString(),
    });

    return { success: true, isFallback: true, taskSid: task.sid };
  } catch (err) {
    addLog(LOG_TYPES.FLEX_ERROR, `TaskRouter fallback failed: ${err.message}`);
    session.flex.handoffStatus = 'FAILED';
    return { success: false, reason: err.message };
  }
}

module.exports = { handleHandoff, buildContextPackage, isFlexConfigured };
