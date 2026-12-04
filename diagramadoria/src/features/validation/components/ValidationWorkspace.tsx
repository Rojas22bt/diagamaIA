import { useEffect, useMemo, useState } from 'react';
import type * as joint from 'jointjs';
import { Link2, ShieldAlert, X } from 'lucide-react';
import type { PanelScenario, ReviewChoice, ValidationNotice } from '../types';
import type { LiveClass, LiveRelation } from '../live';
import { currentDiagramKey } from '../live';
import { sortNotices } from '../contracts';
import { useLiveValidation } from '../hooks/useLiveValidation';
import { useNoticeHighlight } from '../hooks/useNoticeHighlight';
import { NoticeDetail } from './NoticeDetail';
import { NoticeList } from './NoticeList';
import { PanelStatus } from './PanelStatus';
import { DecisionHistory, NoticeDecision } from './ValidationDecisions';
import '../validation.css';

function componentScope(notice: ValidationNotice): number | undefined {
  const proposal = notice.proposal;
  if (proposal?.kind === 'bridge') return proposal.componentId;
  if (proposal?.kind === 'connect' || proposal?.kind === 'delete') return proposal.isolatedId;
  if (!['G02','G03','S05'].includes(notice.ruleCode)) return undefined;
  const affected = notice.affected.filter(ref => ref.kind === 'class');
  return affected.length ? Math.min(...affected.map(ref => ref.displayId)) : undefined;
}

interface ClassBinding extends LiveClass { element?: joint.dia.Element }
export interface ValidationSummary { total: number; errors: number; warnings: number }
interface ValidationWorkspaceProps {
  projectId: string;
  savedRevision?: number;
  role: string;
  onDiagramChange?: (update: unknown) => void;
  onEditRelation?: (id: string) => void;
  classes: readonly ClassBinding[];
  relations: readonly LiveRelation[];
  graph: joint.dia.Graph | null;
  paper: joint.dia.Paper | null;
  /** Estado controlado del panel (opcional). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Permite integrar el botón de apertura en una barra externa. */
  showToggle?: boolean;
  /** Resume los avisos para mostrarlos en un badge externo. */
  onSummary?: (summary: ValidationSummary) => void;
}

export function ValidationWorkspace({
  projectId, savedRevision, role, classes, relations, graph, paper, onEditRelation, onDiagramChange,
  open: controlledOpen, onOpenChange, showToggle = true, onSummary
}: ValidationWorkspaceProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [resolvedIds, setResolvedIds] = useState<Set<string>>(() => new Set());
  const [highlightRequest, setHighlightRequest] = useState(0);
  const [highlightNoticeId, setHighlightNoticeId] = useState<string | null>(null);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (value: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(value);
    onOpenChange?.(value);
  };
  const authorized = ['creador', 'editor', 'vista'].includes(role);
  const key = useMemo(() => currentDiagramKey(classes, relations), [classes, relations]);
  const { result, error } = useLiveValidation(projectId, open && authorized, key, savedRevision);
  const scenario: PanelScenario = !authorized ? 'forbidden' : error?.status ?? result?.status ?? 'loading';
  const notices = useMemo(() => authorized && !error && result
    ? sortNotices(result.notices.filter(notice => notice.status === 'active' && !resolvedIds.has(notice.id)))
    : [], [authorized, error, result, resolvedIds]);
  const primary = notices.filter(n => !['S04','S05'].includes(n.ruleCode));
  const selected = notices.find(notice => notice.id === selectedId);
  const highlightedNotice = notices.find(notice => notice.id === highlightNoticeId);
  const disconnectScope = selected && ['G02','G03'].includes(selected.ruleCode) ? componentScope(selected) : undefined;
  const isolatedClass = selected?.ruleCode === 'G02' ? disconnectScope : undefined;
  const members = new Set(selected?.affected.filter(ref => ref.kind === 'class').map(ref => ref.displayId));
  const alternatives = disconnectScope === undefined ? [] : notices.filter(n => {
    const link = n.proposal;
    if (link?.kind === 'create-association' || link?.kind === 'create-structural-relation') return members.has(link.from) || members.has(link.to);
    if (!['S04','S05'].includes(n.ruleCode)) return false;
    if (componentScope(n) === disconnectScope) return true;
    return (link?.kind === 'connect' || link?.kind === 'bridge') && (members.has(link.from) || members.has(link.to));
  });
  const proposal = selected?.proposal;
  const association = proposal?.kind === 'create-association' ? proposal : undefined;
  const review = proposal?.kind === 'attribute-review' || proposal?.kind === 'relation-review' ? proposal : undefined;
  const inheritedIdentity = selected?.ruleCode === 'R12';
  const inheritedAttribute = inheritedIdentity || selected?.ruleCode === 'R11';
  const choices: { choice: ReviewChoice; label: string }[] = [];
  if (review?.kind === 'attribute-review') {
    if (review.suggestedType) choices.push({ choice: 'change-type', label: 'Cambiar tipo a ' + review.suggestedType });
    const label = inheritedIdentity ? 'Quitar ID propio de la subclase'
      : inheritedAttribute ? 'Quitar atributo de la subclase' : 'Eliminar atributo';
    choices.push({ choice: 'remove-attribute', label });
  }
  if (review?.kind === 'relation-review') choices.push({ choice: 'edit-relation', label: 'Aplicar cambio de relación' });
  if (review) choices.push({ choice: 'keep', label: inheritedAttribute ? 'Conservar atributo' : 'Conservar todo' });
  const relation = review?.kind === 'relation-review' ? relations.find(r => r.id === review.id) : undefined;
  const className = (id: number) => classes.find(c => c.displayId === id)?.name ?? ('Clase #' + id);
  const proposedFrom = relation && className(review?.kind === 'relation-review' && review.reverse ? relation.toDisplayId : relation.fromDisplayId);
  const proposedTo = relation && className(review?.kind === 'relation-review' && review.reverse ? relation.fromDisplayId : relation.toDisplayId);
  const canDeleteIsolated = isolatedClass !== undefined &&
    !relations.some(r => r.fromDisplayId === isolatedClass || r.toDisplayId === isolatedClass);
  const canDecide = role === 'creador' || role === 'editor';
  const reviewFinished = result?.status === 'ready' || result?.status === 'partial';
  const closeDecidedNotice = (update?: unknown, decided = selected) => {
    if (!decided) return;
    if (update) onDiagramChange?.(update);
    const scope = componentScope(decided);
    const closed = scope === undefined ? [decided.id] : notices.filter(n => componentScope(n) === scope).map(n => n.id);
    setResolvedIds(current => new Set([...current, ...closed]));
    setSelectedId(null);
    setHistoryRevision(value => value + 1);
  };
  const counts = useMemo(() => ({
    errors: notices.filter(n => n.severity === 'error').length,
    warnings: notices.filter(n => n.severity === 'warning').length
  }), [notices]);
  const bindings = useMemo(() => {
    const map = new Map<string, joint.dia.Cell>();
    if (!result || !graph) return map;
    classes.forEach(item => { if (item.element) map.set(`class:${item.displayId}`, item.element); });
    const links = graph.getLinks();
    for (const relation of relations) {
      const exact = graph.getCell(relation.id);
      if (exact?.isLink()) { map.set(`relation:${relation.id}`, exact); continue; }
      const from = classes.find(item => item.displayId === relation.fromDisplayId)?.element;
      const to = classes.find(item => item.displayId === relation.toDisplayId)?.element;
      // Bind legacy generated link IDs only when the endpoint pair is unambiguous.
      const matches = links.filter(link => link.source().id === from?.id && link.target().id === to?.id);
      if (from && to && matches.length === 1 && relations.filter(item => item.fromDisplayId === relation.fromDisplayId && item.toDisplayId === relation.toDisplayId).length === 1) map.set(`relation:${relation.id}`, matches[0]);
    }
    return map;
  }, [result, graph, classes, relations]);
  const missingReferences = useNoticeHighlight({ notice: selected ?? highlightedNotice, bindings, graph, paper, highlightRequest });
  const closePanel = () => { setOpen(false); setSelectedId(null); };
  useEffect(() => {
    onSummary?.({ total: notices.length, errors: counts.errors, warnings: counts.warnings });
  }, [notices.length, counts.errors, counts.warnings, onSummary]);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (selectedId) setSelectedId(null);
        else setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, selectedId]);

  return (
    <>
      {showToggle && (
        <button type="button" className={`validation-toggle${open ? ' is-open' : ''}`} disabled={!authorized || !paper}
          aria-expanded={open} aria-controls="validation-panel" onClick={open ? closePanel : () => setOpen(true)}>
          <ShieldAlert size={16} /> Avisos UML
        </button>
      )}
      {open && (
        <aside id="validation-panel" className="validation-panel" aria-labelledby="validation-title">
          <header className="validation-header">
            <div className="validation-heading">
              <span className="validation-eyebrow">AGENTE DE VALIDACIÓN</span>
              <h2 id="validation-title">Avisos del diagrama</h2>
            </div>
            <button type="button" className="validation-close" aria-label="Cerrar panel de avisos" onClick={closePanel}><X size={16} /></button>
          </header>
          <div className="validation-summary" aria-label="Resumen de avisos">
            <span className="validation-chip validation-chip-error">{counts.errors} errores</span>
            <span className="validation-chip validation-chip-warning">{counts.warnings} advertencias</span>
            <span className="validation-chip validation-chip-neutral">{primary.length} reglas</span>
          </div>
          <p className="validation-demo-banner">La revisión se actualiza automáticamente al guardar los cambios del diagrama.</p>
          {authorized && <div className="validation-decisions">
            <button type="button" aria-expanded={showHistory} onClick={() => setShowHistory(value => !value)}>Historial de decisiones</button>
            {showHistory && <DecisionHistory key={historyRevision} projectId={projectId} />}
          </div>}
          <PanelStatus scenario={scenario === 'ready' && notices.length === 0 ? 'empty' : scenario} />
          {(error?.message || result?.message) && <p className="validation-hint" role="status">{error?.message ?? result?.message}</p>}
          <div className="validation-body">
            <NoticeList
              notices={primary}
              selectedId={selectedId}
              onSelect={setSelectedId}
              classes={classes}
              onHighlight={id => {
                setHighlightNoticeId(id);
                setHighlightRequest(value => value + 1);
              }}
            />
            {notices.length > 0 && !selected && <p className="validation-hint">Usa "Ver detalles" en una recomendación para revisar toda la información y sus alternativas.</p>}
          </div>
          <footer className="validation-footer">Las opciones de edición se aplican al modelo al aceptarlas.</footer>
        </aside>
      )}
      {selected && (
        <div className="validation-modal-overlay" role="presentation" onMouseDown={event => {
          if (event.target === event.currentTarget) setSelectedId(null);
        }}>
          <section className="validation-modal" role="dialog" aria-modal="true" aria-labelledby="validation-modal-title">
            <header className="validation-modal-header">
              <div>
                <span className="validation-eyebrow">DETALLE DE RECOMENDACIÓN</span>
                <h2 id="validation-modal-title">Análisis del aviso</h2>
              </div>
              <button type="button" className="validation-modal-close" aria-label="Cerrar detalle" onClick={() => setSelectedId(null)}>
                <X size={17} />
              </button>
            </header>
            <div className="validation-modal-body">
              <NoticeDetail notice={selected} missingReferences={missingReferences} classes={classes} />

              {onEditRelation && role !== 'vista' && selected.affected.filter(ref => ref.kind === 'relation').map(ref =>
                relations.some(r => r.id === ref.id && r.type === 'asociacion') &&
                <button key={ref.id} className="validation-link-btn" onClick={() => { setSelectedId(null); onEditRelation(ref.id); }}>
                  <Link2 size={15} /> Revisar asociación
                </button>)}

              {disconnectScope !== undefined && (
                <section className="validation-alternatives" aria-label={isolatedClass === undefined ? "Alternativas para el grupo desconectado" : "Alternativas para la clase aislada"}>
                  <h3>{isolatedClass === undefined ? "Alternativas para conectar el grupo" : "Alternativas para " + className(isolatedClass)}</h3>
                  {alternatives.map(option => (
                    <article key={option.id}>
                      <h4>{option.title}</h4>
                      <p>{option.explanation}</p>
                      <p className="validation-alternative-recommendation">{option.recommendation}</p>
                      {option.proposal && <NoticeDecision projectId={projectId} noticeId={option.id}
                        canDecide={canDecide && reviewFinished}
                        acceptLabel={option.proposal.kind === 'delete' ? 'Aceptar y eliminar la clase' : 'Aceptar y crear la relación'}
                        onSaved={update => closeDecidedNotice(update, option)} />}
                    </article>
                  ))}
                  {!alternatives.length && <p>{result?.status === 'loading' ? 'La IA está revisando posibles cambios.'
                    : result?.status === 'partial' ? 'La revisión semántica está incompleta. Las decisiones manuales siguen disponibles.'
                    : 'La IA no propuso un cambio con fundamento suficiente.'}</p>}
                  {reviewFinished && (
                    <>
                      {canDecide && <p>Aceptar mantiene la separación. Rechazar cierra el aviso.
                        {canDeleteIsolated && ' Eliminar quita la clase, sus atributos y sus métodos.'}</p>}
                      <NoticeDecision key={selected.id} projectId={projectId} noticeId={selected.id} canDecide={canDecide}
                        choices={[
                          { label: 'Aceptar recomendación' },
                          { label: 'Rechazar recomendación', type: 'REJECTED' },
                          ...(canDeleteIsolated ? [{ label: 'Eliminar clase', choice: 'delete-isolated-class' as const }] : []),
                        ]}
                        onSaved={closeDecidedNotice} />
                    </>
                  )}
                </section>
              )}

              {review?.kind === 'attribute-review' && !inheritedAttribute && (
                <section className="validation-alternatives" aria-label="Opciones para el atributo">
                  <h3>{className(review.displayId)}.{review.name}</h3>
                  <p>Tipo actual <code>{review.currentType || 'sin tipo'}</code>
                    {review.suggestedType && <> → <code>{review.suggestedType}</code></>}</p>
                  <p>Eliminar quita este atributo de la clase. Conservar cierra el aviso y deja el modelo como está.</p>
                </section>
              )}
              {review?.kind === 'relation-review' && relation && (
                <section className="validation-alternatives" aria-label="Opciones para la relación">
                  <h3>{proposedFrom} → {proposedTo}</h3>
                  {review.currentType !== review.type && <p>Tipo de relación {review.currentType} → {review.type}</p>}
                  {review.reverse && <p>{review.type === 'herencia' ? 'El triángulo quedará junto a ' : 'El rombo quedará junto a '}{proposedTo}.</p>}
                  {review.type === 'asociacion' && <p>
                    {className(relation.fromDisplayId)} <strong>[{review.originCard}]</strong>
                    {' — '}<strong>[{review.destCard}]</strong> {className(relation.toDisplayId)}
                  </p>}
                </section>
              )}
              {association?.associationClass && (
                <section className="validation-alternatives" aria-label="Clase de asociación propuesta">
                  <h3>{association.associationClass.name}</h3>
                  <p>Atributos editables al crear la asociación.</p>
                  <ul>{association.associationClass.attributes.map(attribute =>
                    <li key={attribute.name}><code>{attribute.name}: {attribute.type}</code></li>)}</ul>
                </section>
              )}
              {disconnectScope === undefined && reviewFinished && (
                <NoticeDecision key={selected.id} projectId={projectId} noticeId={selected.id}
                  choices={review ? choices : inheritedAttribute ? [{ label: 'Conservar atributo', type: 'REJECTED' }]
                    : selected.ruleCode === 'S03' ? [{ label: 'Conservar relación', type: 'REJECTED' }] : undefined}
                  acceptLabel={association ? 'Aceptar y crear la asociación'
                    : proposal?.kind === 'create-structural-relation' ? 'Aceptar y crear la relación' : undefined}
                  canDecide={canDecide} onSaved={closeDecidedNotice} />
              )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
