import type { ValidationNotice } from '../types';
import { ORIGIN_LABELS, SEVERITY_LABELS } from '../types';
import { referenceLabel } from '../contracts';
import type { LiveClass } from '../live';

interface NoticeDetailProps {
  notice: ValidationNotice;
  missingReferences: string[];
  classes?: readonly LiveClass[];
}

export function NoticeDetail({ notice, missingReferences, classes = [] }: NoticeDetailProps) {
  const classNames = new Map(classes.map(item => [item.displayId, item.name]));
  const describeReference = (reference: (typeof notice.affected)[number]) => {
    if (reference.kind === 'attribute') {
      return `${classNames.get(reference.displayId) || `Clase #${reference.displayId}`} · ${reference.name}`;
    }
    if (reference.kind === 'class') {
      return classNames.get(reference.displayId) || `Clase #${reference.displayId}`;
    }
    return referenceLabel(reference);
  };
  return (
    <section className="validation-detail" aria-label="Detalle del aviso">
      <div className="validation-detail-meta">
        <span className={`validation-badge validation-badge-${notice.severity}`}>
          {SEVERITY_LABELS[notice.severity]}
        </span>
        <span className="validation-detail-rule">{notice.ruleCode}</span>
        <span className="validation-meta">{ORIGIN_LABELS[notice.origin]}</span>
      </div>
      <h3>{notice.title}</h3>
      <p className="validation-detail-submeta">
        {notice.ruleCode} · {SEVERITY_LABELS[notice.severity]} · {ORIGIN_LABELS[notice.origin]}
      </p>
      <div className="validation-detail-grid">
        <section className="validation-detail-card">
          <h4>Explicación</h4>
          <p>{notice.explanation}</p>
        </section>
        <section className="validation-detail-card validation-detail-recommendation">
          <h4>Recomendación</h4>
          <p>{notice.recommendation}</p>
        </section>
      </div>
      <section className="validation-detail-card validation-detail-affected">
        <h4>Elementos afectados</h4>
        {notice.affected.length > 0 ? (
          <div className="validation-reference-list">
            {notice.affected.map((reference, index) =>
              <span className="validation-reference" key={index}>{describeReference(reference)}</span>)}
          </div>
        ) : <p>No se identificaron elementos específicos.</p>}
      </section>
      {missingReferences.length > 0 && (
        <p role="status" className="validation-missing">
          No localizable en el lienzo: {missingReferences.join('; ')}. No se crean elementos.
        </p>
      )}
      <p className="validation-meta">
        Captura: {notice.snapshotId} · {notice.ruleVersion}<br />
        Fecha de revisión: {notice.createdAt}
      </p>
    </section>
  );
}
