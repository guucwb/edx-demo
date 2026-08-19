import React, { useState, useEffect } from 'react';
import './EDXContextPanel.css';

const BACKEND = process.env.REACT_APP_BACKEND_URL || '';

function Badge({ label, ok }) {
  return <span className={`edx-badge ${ok ? 'edx-badge--ok' : 'edx-badge--warn'}`}>{label}</span>;
}

function Section({ title, children }) {
  return (
    <div className="edx-section">
      <div className="edx-section-title">{title}</div>
      {children}
    </div>
  );
}

function Row({ label, value }) {
  if (!value) return null;
  return (
    <div className="edx-row">
      <span className="edx-label">{label}</span>
      <span className="edx-value">{value}</span>
    </div>
  );
}

function getActiveTask(store) {
  try {
    const tasks = store.getState().flex.worker?.tasks;
    if (!tasks) return null;
    for (const [, t] of tasks) {
      if (['reserved', 'accepted', 'wrapping'].includes(t.status)) return t;
    }
  } catch (_) {}
  return null;
}

export default function EDXContextPanel({ manager, task: taskFromProps }) {
  const [task, setTask] = useState(() => taskFromProps || getActiveTask(manager.store));

  useEffect(() => {
    if (taskFromProps) {
      setTask(taskFromProps);
      return;
    }
    setTask(getActiveTask(manager.store));
    const unsubscribe = manager.store.subscribe(() => {
      setTask(getActiveTask(manager.store));
    });
    return () => unsubscribe();
  }, [manager, taskFromProps]);

  const attrs = task?.attributes || {};
  const incidentNumber = attrs.incident_number || null;
  const servicenowUrl = attrs.servicenow_url || null;
  const aiSummary = attrs.ai_summary || null;
  const recommendedAction = attrs.recommended_action || null;
  const verified = attrs.verified === true || attrs.verified === 'true';
  const sourceChannel = attrs.source_channel || attrs.channel || null;
  const customerNumber = attrs.from || attrs.customer_number || null;
  const history = (() => {
    try {
      const raw = attrs.conversation_history;
      if (Array.isArray(raw)) return raw;
      if (typeof raw === 'string') return JSON.parse(raw);
    } catch (_) {}
    return [];
  })();

  const [comment, setComment] = useState('');
  const [resolveNote, setResolveNote] = useState('');
  const [showResolve, setShowResolve] = useState(false);
  const [loading, setLoading] = useState('');
  const [toast, setToast] = useState(null);

  function notify(msg, type = 'success') {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  }

  const apiHeaders = {
    'Content-Type': 'application/json',
    'ngrok-skip-browser-warning': '1',
  };

  async function handleComment() {
    if (!incidentNumber || !comment.trim()) return;
    setLoading('comment');
    try {
      const res = await fetch(`${BACKEND}/api/incidents/${incidentNumber}/comments`, {
        method: 'PATCH',
        headers: apiHeaders,
        body: JSON.stringify({ comment: comment.trim() }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Erro ao comentar');
      setComment('');
      notify(`Comentario adicionado ao ${incidentNumber}`);
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setLoading('');
    }
  }

  async function handleResolve() {
    if (!incidentNumber) return;
    setLoading('resolve');
    try {
      const res = await fetch(`${BACKEND}/api/incidents/${incidentNumber}/resolve`, {
        method: 'PATCH',
        headers: apiHeaders,
        body: JSON.stringify({ resolution_note: resolveNote.trim() || undefined }),
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Erro ao resolver');
      setShowResolve(false);
      setResolveNote('');
      notify(`Chamado ${incidentNumber} marcado como Resolvido!`);
    } catch (e) {
      notify(e.message, 'error');
    } finally {
      setLoading('');
    }
  }

  if (!task) {
    return (
      <div className="edx-panel edx-empty">
        <div className="edx-empty-icon">📋</div>
        <p>Nenhuma tarefa ativa no momento.</p>
        <p className="edx-empty-sub">Aceite uma tarefa para ver o contexto do cliente aqui.</p>
      </div>
    );
  }

  return (
    <div className="edx-panel">
      {toast && <div className={`edx-toast edx-toast--${toast.type}`}>{toast.msg}</div>}

      <div className="edx-header">
        <div className="edx-header-title">Contexto do Cliente</div>
        <div className="edx-header-badges">
          <Badge label={verified ? 'Verificado' : 'Nao verificado'} ok={verified} />
          {sourceChannel && <Badge label={sourceChannel === 'whatsapp' ? 'WhatsApp' : sourceChannel} ok={true} />}
        </div>
      </div>

      <Section title="Cliente">
        <Row label="Numero" value={customerNumber} />
      </Section>

      {aiSummary && (
        <Section title="Triagem por IA">
          <div className="edx-ai-summary">{aiSummary}</div>
          {recommendedAction && (
            <div className="edx-ai-action">
              <span className="edx-label">Acao recomendada</span>
              <span className="edx-ai-action-text">{recommendedAction}</span>
            </div>
          )}
        </Section>
      )}

      {incidentNumber && (
        <Section title="Chamado ServiceNow">
          <div className="edx-incident-row">
            <span className="edx-incident-number">{incidentNumber}</span>
            {servicenowUrl && (
              <a className="edx-btn edx-btn--sm edx-btn--link" href={servicenowUrl} target="_blank" rel="noreferrer">
                Abrir no ServiceNow
              </a>
            )}
          </div>

          <div className="edx-action-block">
            <textarea
              className="edx-textarea"
              placeholder="Adicionar comentario ao chamado..."
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              rows={3}
              disabled={loading === 'comment'}
            />
            <button
              className="edx-btn edx-btn--primary"
              onClick={handleComment}
              disabled={!comment.trim() || loading === 'comment'}
            >
              {loading === 'comment' ? 'Enviando...' : 'Adicionar comentario'}
            </button>
          </div>

          {!showResolve ? (
            <button className="edx-btn edx-btn--success" onClick={() => setShowResolve(true)}>
              Resolver chamado
            </button>
          ) : (
            <div className="edx-action-block edx-action-block--resolve">
              <textarea
                className="edx-textarea"
                placeholder="Nota de resolucao (opcional)..."
                value={resolveNote}
                onChange={(e) => setResolveNote(e.target.value)}
                rows={2}
                disabled={loading === 'resolve'}
              />
              <div className="edx-btn-row">
                <button
                  className="edx-btn edx-btn--success"
                  onClick={handleResolve}
                  disabled={loading === 'resolve'}
                >
                  {loading === 'resolve' ? 'Resolvendo...' : 'Confirmar resolucao'}
                </button>
                <button className="edx-btn edx-btn--ghost" onClick={() => setShowResolve(false)}>
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </Section>
      )}

{!incidentNumber && !aiSummary && (
        <Section title="Informacoes">
          <p className="edx-empty-sub">Nenhum chamado vinculado a esta tarefa.</p>
        </Section>
      )}
    </div>
  );
}
