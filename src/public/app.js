/* ══════════════════════════════════════════════════════════════════
   Twilio + ServiceNow + Flex Demo Dashboard — app.js
   Vanilla JS · No frameworks · All functions named for onclick use
   ══════════════════════════════════════════════════════════════════ */

/* ─── State ──────────────────────────────────────────────────────── */
var paused = false;
var knownLogIds = new Set();
var lastIncidentNumber = null;
var jsonContextData = null;

/* ─── Helpers ────────────────────────────────────────────────────── */
function setText(id, value) {
  var el = document.getElementById(id);
  if (el) el.textContent = (value !== null && value !== undefined) ? value : '—';
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showResult(elId, message, type) {
  var el = document.getElementById(elId);
  if (!el) return;
  el.className = 'action-result' + (type ? ' ' + type : '');
  el.textContent = message;
  el.style.display = message ? '' : 'none';
}

function formatTime(isoString) {
  if (!isoString) return '—';
  try {
    return new Date(isoString).toLocaleTimeString('pt-BR');
  } catch (_) {
    return isoString;
  }
}

function safeText(val) {
  if (val === null || val === undefined || val === '') return '—';
  return String(val);
}

/* ─── Health Check ───────────────────────────────────────────────── */
function checkHealth() {
  fetch('/health')
    .then(function(res) {
      var dot   = document.getElementById('statusDot');
      var label = document.getElementById('statusLabel');
      if (res.ok) {
        dot.className   = 'status-dot ok';
        label.textContent = 'Online';
      } else {
        dot.className   = 'status-dot error';
        label.textContent = 'Erro';
      }
    })
    .catch(function() {
      var dot   = document.getElementById('statusDot');
      var label = document.getElementById('statusLabel');
      if (dot)   dot.className   = 'status-dot error';
      if (label) label.textContent = 'Offline';
    });
}

/* ─── Stats Polling ──────────────────────────────────────────────── */
function fetchStats() {
  fetch('/api/stats')
    .then(function(res) { return res.ok ? res.json() : Promise.reject(res.status); })
    .then(function(stats) { renderStats(stats); })
    .catch(function() {});
}

function renderStats(stats) {
  /* ── Stat Cards ── */
  setText('statMessages',  stats.totalMessages ?? 0);
  setText('statChannel',   safeText(stats.lastChannel));
  setText('statFlexStatus', safeText(stats.flexHandover && stats.flexHandover.status));

  if (stats.lastIncidentCreated) {
    setText('statLastCreated', safeText(stats.lastIncidentCreated.number));
    lastIncidentNumber = stats.lastIncidentCreated.number;
    prefillInputs(lastIncidentNumber);
  }

  /* ── AI Triage ── */
  if (stats.lastAiTriage) {
    var ai = stats.lastAiTriage;
    setText('statAiIntent',      safeText(ai.intent));
    setText('statAiConfidence',  ai.confidence !== undefined ? Math.round(ai.confidence * 100) + '%' : '—');

    setText('aiIntent',           safeText(ai.intent));
    setText('aiCategory',         safeText(ai.category));
    setText('aiUrgency',          safeText(ai.urgency));
    setText('aiImpact',           safeText(ai.impact));
    setText('aiSummary',          safeText(ai.summary));
    setText('aiRecommendedAction', safeText(ai.recommended_action || ai.recommendedAction));

    var pct = ai.confidence !== undefined ? Math.round(ai.confidence * 100) : 0;
    var bar = document.getElementById('aiConfidenceBar');
    if (bar) bar.style.width = pct + '%';

    var needsHumanBadge = document.getElementById('aiNeedsHuman');
    if (needsHumanBadge) {
      var nh = ai.needsHuman || ai.needs_human;
      needsHumanBadge.textContent  = nh ? 'SIM' : 'NÃO';
      needsHumanBadge.className    = 'badge ' + (nh ? 'badge--true' : 'badge--false');
    }
  }

  /* ── Verify ── */
  if (stats.lastVerifyAction) {
    var v = stats.lastVerifyAction;
    setText('verifyAction',    safeText(v.action || v.type));
    setText('verifyTimestamp', formatTime(v.timestamp || v.ts));

    var verifyBadge = document.getElementById('verifyStatus');
    if (verifyBadge) {
      var verified = v.verified || v.status === 'approved';
      verifyBadge.textContent = verified ? 'VERIFICADO' : 'PENDENTE';
      verifyBadge.className   = 'badge ' + (verified ? 'badge--verified' : 'badge--unverified');
    }
  }

  /* ── ServiceNow ── */
  if (stats.lastIncidentCreated) {
    var inc = stats.lastIncidentCreated;
    setText('snowNumber',      safeText(inc.number));
    setText('snowState',       safeText(inc.state));
    setText('snowPriority',    safeText(inc.priority));
    setText('snowDescription', safeText(inc.short_description || inc.description));

    var snowLink = document.getElementById('snowLink');
    if (snowLink) {
      if (inc.url || inc.link) {
        snowLink.href        = inc.url || inc.link;
        snowLink.textContent = 'Abrir no ServiceNow ↗';
      } else {
        snowLink.href        = '#';
        snowLink.textContent = '—';
      }
    }
  }

  /* ── ServiceNow — última consulta ── */
  if (stats.lastIncidentQueried) {
    var q = stats.lastIncidentQueried;
    var rowQ = document.getElementById('rowSnowQueried');
    if (rowQ) rowQ.style.display = '';
    setText('snowQueriedNumber', safeText(q.number));
    setText('snowQueriedState',  safeText(q.state));
  }

  /* ── Flex Handover ── */
  if (stats.lastFlexHandoff) {
    renderFlexPanel(stats.lastFlexHandoff);
  }
}

function renderFlexPanel(flex) {
  var status = flex.status || 'NOT_REQUESTED';

  var badge = document.getElementById('flexStatus');
  if (badge) {
    badge.textContent     = status;
    badge.dataset.status  = status;
    badge.className       = 'badge badge--flex';
    badge.dataset.status  = status;
  }

  /* Panel border state */
  var panel = document.getElementById('panelFlex');
  if (panel) {
    panel.classList.remove('flex-active-success', 'flex-active-fallback', 'flex-active-failed');
    if (status === 'SENT_TO_FLEX') panel.classList.add('flex-active-success');
    else if (status === 'FALLBACK')  panel.classList.add('flex-active-fallback');
    else if (status === 'FAILED')    panel.classList.add('flex-active-failed');
  }

  /* Fallback warning */
  var warn = document.getElementById('flexFallbackWarning');
  if (warn) {
    warn.hidden = !flex.isFallback;
  }

  /* IDs */
  setText('flexInteractionSid',  safeText(flex.interactionSid));
  setText('flexConversationSid', safeText(flex.conversationSid));
  setText('flexTaskSid',         safeText(flex.taskSid));

  /* Customer info */
  setText('flexCustomer', safeText(flex.customerNumber || flex.customer_number));

  var flexVerifiedEl = document.getElementById('flexVerified');
  if (flexVerifiedEl) {
    flexVerifiedEl.textContent = flex.verified ? 'SIM' : 'NÃO';
  }

  /* Context data */
  setText('flexAiSummary',          safeText(flex.ai_summary));
  setText('flexRecommendedAction',  safeText(flex.recommended_action));

  var flexSnowUrl = document.getElementById('flexSnowUrl');
  if (flexSnowUrl) {
    if (flex.servicenow_url) {
      flexSnowUrl.href        = flex.servicenow_url;
      flexSnowUrl.textContent = 'Abrir incidente ↗';
    } else {
      flexSnowUrl.href        = '#';
      flexSnowUrl.textContent = '—';
    }
  }

  /* JSON context package */
  jsonContextData = flex.contextPackage || flex.context || flex || null;
  var jsonPre = document.getElementById('jsonContext');
  if (jsonPre && !jsonPre.hidden) {
    jsonPre.textContent = JSON.stringify(jsonContextData, null, 2);
  }
}

/* ─── JSON Context Toggle ─────────────────────────────────────────── */
function toggleJsonContext() {
  var pre = document.getElementById('jsonContext');
  var btn = document.getElementById('btnToggleJson');
  if (!pre) return;

  var isHidden = pre.hidden;
  pre.hidden = !isHidden;

  if (!isHidden) {
    btn.textContent = '▶ Ver pacote de contexto JSON';
  } else {
    btn.textContent = '▼ Ocultar pacote de contexto JSON';
    if (jsonContextData !== null) {
      pre.textContent = JSON.stringify(jsonContextData, null, 2);
    } else {
      pre.textContent = '(sem dados de contexto ainda)';
    }
  }
}

/* ─── Logs Polling ───────────────────────────────────────────────── */
function fetchLogs() {
  if (paused) return;
  fetch('/api/logs?limit=50')
    .then(function(res) { return res.ok ? res.json() : Promise.reject(res.status); })
    .then(function(data) { renderLogs(data.logs || []); })
    .catch(function() {});
}

function renderLogs(logs) {
  var panel = document.getElementById('logsPanel');
  if (!panel) return;

  var newLogs = logs.filter(function(l) { return !knownLogIds.has(l.id); });
  if (newLogs.length === 0) return;

  newLogs.forEach(function(l) { knownLogIds.add(l.id); });

  var empty = panel.querySelector('.log-empty');
  if (empty) empty.remove();

  newLogs.forEach(function(log) {
    var entry = document.createElement('div');
    entry.className = 'log-entry';
    entry.dataset.type = log.type || 'INFO';

    var ts = formatTime(log.timestamp);

    entry.innerHTML =
      '<span class="log-ts">' + escapeHtml(ts) + '</span>' +
      '<span class="log-type">' + escapeHtml(log.type || 'INFO') + '</span>' +
      '<span class="log-summary">' + escapeHtml(log.summary || '') + '</span>';

    panel.insertBefore(entry, panel.firstChild);
  });

  var countEl = document.getElementById('logCount');
  if (countEl) countEl.textContent = knownLogIds.size + ' logs';
}

/* ─── Demo Actions ───────────────────────────────────────────────── */
function demoCreate() {
  var btn = document.getElementById('btnCreate');
  if (btn) { btn.disabled = true; btn.textContent = 'Criando...'; }
  showResult('resultCreate', '', null);

  fetch('/api/demo/create', { method: 'POST' })
    .then(function(res) { return res.json().then(function(d) { return { ok: res.ok, data: d }; }); })
    .then(function(r) {
      if (!r.ok) throw new Error(r.data.error || 'Erro desconhecido');
      var d = r.data;
      lastIncidentNumber = d.number;
      prefillInputs(d.number);
      showResult('resultCreate', '✅ ' + d.number + ' criado | Estado: ' + (d.state || '—') + ' | Prioridade: ' + (d.priority || '—'), 'success');
      fetchLogs();
      fetchStats();
    })
    .catch(function(err) {
      showResult('resultCreate', '❌ ' + err.message, 'error');
    })
    .finally(function() {
      if (btn) { btn.disabled = false; btn.textContent = '🎫 Criar incidente demo'; }
    });
}

function demoQuery() {
  var inputEl = document.getElementById('inputQuery');
  var number = (inputEl ? inputEl.value.trim().toUpperCase() : '');

  if (!number || !/^INC\d+$/.test(number)) {
    showResult('resultQuery', '❌ Informe um número válido no formato INCxxxxxxx', 'error');
    return;
  }

  showResult('resultQuery', 'Consultando...', 'info');

  fetch('/api/incidents/' + number)
    .then(function(res) { return res.json().then(function(d) { return { ok: res.ok, data: d }; }); })
    .then(function(r) {
      if (!r.ok) throw new Error(r.data.error || 'Erro desconhecido');
      var d = r.data;
      showResult('resultQuery',
        '✅ ' + d.number + ' | ' + (d.state || '—') +
        ' | Prioridade: ' + (d.priority || '—') +
        ' | Atualizado: ' + (d.updated_on || 'N/A'),
        'success'
      );
      fetchLogs();
      fetchStats();
    })
    .catch(function(err) {
      showResult('resultQuery', '❌ ' + err.message, 'error');
    });
}

function demoUpdate() {
  var numEl  = document.getElementById('inputUpdateNum');
  var msgEl  = document.getElementById('inputUpdateMsg');
  var number  = (numEl  ? numEl.value.trim().toUpperCase() : '');
  var comment = (msgEl  ? msgEl.value.trim() : '');

  if (!number || !/^INC\d+$/.test(number)) {
    showResult('resultUpdate', '❌ Informe um número válido no formato INCxxxxxxx', 'error');
    return;
  }
  if (!comment) {
    showResult('resultUpdate', '❌ Informe a mensagem de atualização', 'error');
    return;
  }

  showResult('resultUpdate', 'Atualizando...', 'info');

  fetch('/api/incidents/' + number + '/comments', {
    method:  'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ comment: comment })
  })
    .then(function(res) { return res.json().then(function(d) { return { ok: res.ok, data: d }; }); })
    .then(function(r) {
      if (!r.ok) throw new Error(r.data.error || 'Erro desconhecido');
      showResult('resultUpdate', '✅ ' + r.data.number + ' atualizado com sucesso', 'success');
      if (msgEl) msgEl.value = '';
      fetchLogs();
      fetchStats();
    })
    .catch(function(err) {
      showResult('resultUpdate', '❌ ' + err.message, 'error');
    });
}

function demoHandoff() {
  var btn = document.getElementById('btnHandoff');
  if (btn) { btn.disabled = true; btn.textContent = 'Enviando para Flex...'; }
  showResult('resultHandoff', '', null);

  fetch('/api/demo/handoff', { method: 'POST' })
    .then(function(res) { return res.json().then(function(d) { return { ok: res.ok, data: d }; }); })
    .then(function(r) {
      if (!r.ok) throw new Error(r.data.error || 'Erro desconhecido');
      var d = r.data;
      var msg = '✅ Handover ' + (d.status || 'enviado');
      if (d.interactionSid) msg += ' | Interaction: ' + d.interactionSid;
      if (d.taskSid)        msg += ' | Task: ' + d.taskSid;
      showResult('resultHandoff', msg, 'success');
      fetchStats();
      fetchLogs();
    })
    .catch(function(err) {
      showResult('resultHandoff', '❌ ' + err.message, 'error');
    })
    .finally(function() {
      if (btn) { btn.disabled = false; btn.textContent = '🤝 Simular handover para Flex'; }
    });
}

function demoResetSessions() {
  var btn = document.getElementById('btnReset');
  if (btn) { btn.disabled = true; btn.textContent = 'Resetando...'; }
  showResult('resultReset', '', null);

  fetch('/api/sessions/reset', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
    .then(function(res) { return res.json().then(function(d) { return { ok: res.ok, data: d }; }); })
    .then(function(r) {
      if (!r.ok) throw new Error(r.data.error || 'Erro desconhecido');
      showResult('resultReset', '✅ Todas as sessões foram resetadas', 'success');
      fetchLogs();
    })
    .catch(function(err) {
      showResult('resultReset', '❌ ' + err.message, 'error');
    })
    .finally(function() {
      if (btn) { btn.disabled = false; btn.textContent = '🔄 Resetar todas as sessões'; }
    });
}

/* ─── Controls ───────────────────────────────────────────────────── */
function togglePause() {
  paused = !paused;
  var btn = document.getElementById('btnPause');
  if (btn) btn.textContent = paused ? '▶ Retomar' : '⏸ Pausar';
}

function clearLogs() {
  var panel = document.getElementById('logsPanel');
  if (panel) panel.innerHTML = '<div class="log-empty">Logs limpos — aguardando novas operações...</div>';
  knownLogIds.clear();
  var countEl = document.getElementById('logCount');
  if (countEl) countEl.textContent = '0 logs';
}

/* ─── Internal Utils ─────────────────────────────────────────────── */
function prefillInputs(number) {
  if (!number) return;
  var inputQuery     = document.getElementById('inputQuery');
  var inputUpdateNum = document.getElementById('inputUpdateNum');
  if (inputQuery     && !inputQuery.value)     inputQuery.value     = number;
  if (inputUpdateNum && !inputUpdateNum.value) inputUpdateNum.value = number;
}

/* ─── Init ───────────────────────────────────────────────────────── */
checkHealth();
fetchStats();
fetchLogs();

setInterval(fetchStats, 3000);
setInterval(fetchLogs,  2500);
setInterval(checkHealth, 30000);
