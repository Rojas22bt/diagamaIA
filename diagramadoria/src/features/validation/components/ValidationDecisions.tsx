import { useEffect, useState } from 'react';
import type { ReviewChoice } from '../types';
import axios from 'axios';
import axiosInstance from '../../../api/axiosInstance';
import socketService from '../../../services/socketService';

type DecisionType = 'ACCEPTED' | 'REJECTED';
interface Decision {
  id: string;
  type: DecisionType;
  createdAt: string;
  snapshotHash: string;
  update?: unknown;
  auditAction?: { accion: string } | null;
  actor: { nombre: string | null } | null;
  notice: { title: string; ruleCode: string };
}
interface DecisionPage { entries: Decision[]; hasMore: boolean }

const label: Record<DecisionType, string> = { ACCEPTED: 'Aceptada', REJECTED: 'Rechazada' };

const reviewLabels: Record<string,string> = {
  'uml_change-type': 'Tipo de atributo cambiado',
  'uml_remove-attribute': 'Atributo eliminado',
  'uml_edit-relation': 'Relación editada',
  'uml_delete-isolated-class': 'Clase eliminada',
  'uml_keep': 'Modelo conservado',
};

function decisionLabel(decision: Decision) {
  return reviewLabels[decision.auditAction?.accion ?? ''] ?? label[decision.type];
}

function errorText(error: unknown, fallback: string) {
  const message = axios.isAxiosError<{ error?: string }>(error) ? error.response?.data?.error : undefined;
  return typeof message === 'string' ? message : fallback;
}

function useDecisions(projectId: string, page: number, noticeId?: string) {
  const [data, setData] = useState<DecisionPage | null>(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision(value => value + 1);
  useEffect(() => {
    let request: AbortController | undefined;
    const load = () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void axiosInstance.get<DecisionPage>(`/projects/${projectId}/validation/decisions`, {
        signal: controller.signal, params: { page, noticeId },
      }).then(({ data }) => {
        if (controller.signal.aborted) return;
        setData(data);
        setError('');
      }).catch(error => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(errorText(error, 'No se pudo consultar el historial.'));
      });
    };
    const onChanged = (id: string | number) => { if (String(id) === projectId) load(); };
    load();
    socketService.on('validation-decisions-changed', onChanged);
    socketService.on('joined-project', onChanged);
    return () => {
      request?.abort();
      socketService.off('validation-decisions-changed', onChanged);
      socketService.off('joined-project', onChanged);
    };
  }, [projectId, noticeId, page, revision]);
  return { data, error, refresh, setData };
}

export function NoticeDecision({ projectId, noticeId, canDecide, onSaved, acceptLabel, choices }: {
  projectId: string; noticeId: string; canDecide: boolean; onSaved: (update?: unknown) => void; acceptLabel?: string;
  choices?: readonly { choice?: ReviewChoice; type?: DecisionType; label: string }[];
}) {
  const { data, error, refresh, setData } = useDecisions(projectId, 0, noticeId);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const latest = data?.entries[0];

  async function submit(type: DecisionType, choice?: ReviewChoice) {
    if (!data || busy || !canDecide) return;
    setBusy(true);
    setFeedback('');
    try {
      const { data: decision } = await axiosInstance.post<Decision>(
        `/projects/${projectId}/validation/notices/${noticeId}/decisions`, { type, previousId: latest?.id ?? null, choice },
      );
      setData({ entries: [decision], hasMore: false });
      setFeedback('Decisión registrada.');
      onSaved(decision.update);
    } catch (failure) {
      setFeedback(errorText(failure, 'No se pudo registrar la decisión.'));
    } finally {
      refresh();
      setBusy(false);
    }
  }

  return <section className="validation-decisions" aria-label="Decisión sobre la recomendación">
    <h3>Decisión del equipo</h3>
    <p role="status">{error || (latest ? `${decisionLabel(latest)} por ${latest.actor?.nombre || 'un colaborador'}` : data ? 'Pendiente de decisión.' : 'Consultando la decisión…')}</p>
    {error && <button type="button" onClick={refresh}>Volver a consultar</button>}
    {canDecide && <div className="validation-decision-buttons">
      {choices ? choices.map(option => (
        <button key={option.label} type="button" disabled={!data || busy || Boolean(latest)}
          onClick={() => void submit(option.type ?? (option.choice === 'keep' ? 'REJECTED' : 'ACCEPTED'), option.choice)}>{option.label}</button>
      )) : <>
      <button type="button" disabled={!data || busy || latest?.type === 'ACCEPTED'} onClick={() => void submit('ACCEPTED')}>{acceptLabel ?? 'Aceptar recomendación'}</button>
      <button type="button" disabled={!data || busy || latest?.type === 'REJECTED'} onClick={() => void submit('REJECTED')}>Rechazar recomendación</button>
      </>}
    </div>}
    {feedback && <p role="status">{feedback}</p>}
  </section>;
}

export function DecisionHistory({ projectId }: { projectId: string }) {
  const [page, setPage] = useState(0);
  const { data, error, refresh, setData } = useDecisions(projectId, page);
  const go = (next: number) => { setData(null); setPage(next); };
  return <section className="validation-decisions" aria-label="Historial de decisiones">
    {error ? <><p role="alert">{error}</p><button type="button" onClick={refresh}>Volver a consultar</button></> :
      !data ? <p role="status">Cargando historial…</p> :
      !data.entries.length ? <p>No hay decisiones en esta página.</p> :
      <ul>{data.entries.map(entry => <li key={entry.id}>
        <strong>{entry.notice.ruleCode} · {entry.notice.title}</strong>
        <span>{decisionLabel(entry)} por {entry.actor?.nombre || 'un colaborador'} · {new Date(entry.createdAt).toLocaleString('es-BO')}</span>
        <span title={entry.snapshotHash}>Versión {entry.snapshotHash.slice(0, 10)}</span>
      </li>)}</ul>}
    <div className="validation-decision-buttons">
      {page > 0 && <button type="button" onClick={() => go(page - 1)}>Más recientes</button>}
      {data?.hasMore && <button type="button" onClick={() => go(page + 1)}>Más antiguas</button>}
    </div>
  </section>;
}
