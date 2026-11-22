import type { ValidationNotice } from '../types';
import { ORIGIN_LABELS, SEVERITY_LABELS } from '../types';
import { ArrowRight, Eye, LocateFixed } from 'lucide-react';
import type { LiveClass } from '../live';

interface NoticeListProps {
  notices: readonly ValidationNotice[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  classes: readonly LiveClass[];
  onHighlight: (id: string) => void;
}

export function NoticeList({ notices, selectedId, onSelect, classes, onHighlight }: NoticeListProps) {
  const classNames = new Map(classes.map(item => [item.displayId, item.name]));
  return (
    <ul className="validation-list" aria-label="Avisos del diagrama">
      {notices.map(notice => (
        <li key={notice.id}>
          <article className={`validation-notice notice-${notice.severity}${selectedId === notice.id ? ' is-selected' : ''}`}>
            <header className="validation-notice-header">
              <span className={`validation-badge validation-badge-${notice.severity}`}>
                {SEVERITY_LABELS[notice.severity]}
              </span>
              <span className="validation-notice-rule">{notice.ruleCode}</span>
            </header>

            <div className="validation-notice-content">
              <h3 className="validation-notice-title">{notice.title}</h3>
              <p className="validation-notice-recommendation">{notice.recommendation}</p>
              {notice.affected.length > 0 && (
                <div className="validation-notice-affected" aria-label="Elementos afectados">
                  <span>Afecta a</span>
                  {notice.affected.slice(0, 3).map((reference, index) => (
                    <b key={index}>
                      {reference.kind === 'class'
                        ? (classNames.get(reference.displayId) || `Clase #${reference.displayId}`)
                        : reference.kind === 'attribute'
                          ? (classNames.get(reference.displayId) || `Clase #${reference.displayId}`)
                          : 'Relación'}
                    </b>
                  ))}
                  {notice.affected.length > 3 && <b>+{notice.affected.length - 3}</b>}
                </div>
              )}
            </div>

            <footer className="validation-notice-footer">
              <span className="validation-notice-origin">{ORIGIN_LABELS[notice.origin]}</span>
              <div className="validation-notice-actions">
                <button
                  type="button"
                  className="validation-highlight-button"
                  aria-label={`Resaltar clases afectadas por ${notice.title}`}
                  onClick={() => onHighlight(notice.id)}
                >
                  <LocateFixed size={14} />
                  Resaltar clases afectadas
                </button>
                <button
                  type="button"
                  className="validation-details-button"
                  aria-label={`Ver detalles de ${notice.title}`}
                  aria-pressed={selectedId === notice.id}
                  onClick={() => onSelect(notice.id)}
                >
                  <Eye size={14} />
                  Ver detalles
                  <ArrowRight size={13} />
                </button>
              </div>
            </footer>
          </article>
        </li>
      ))}
    </ul>
  );
}
