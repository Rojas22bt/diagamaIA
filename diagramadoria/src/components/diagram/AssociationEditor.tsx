import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { validCardinality, withAssociationClass, type AssociationRelation } from '../../utils/association';

export function AssociationEditor<T extends AssociationRelation>({ relation, source, target, save, close }: {
  relation: T; source: string; target: string; save: (value: T) => void; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [origin, setOrigin] = useState(relation.originCard || '');
  const [dest, setDest] = useState(relation.destCard || '');
  const [verb, setVerb] = useState(relation.verb || '');
  const [name] = useState(relation.associationClass?.name ?? (source + target).slice(0, 200));
  const [attributes, setAttributes] = useState(relation.associationClass?.attributes ?? []);
  const draft = withAssociationClass({ ...relation, originCard: origin.trim(), destCard: dest.trim(), verb: verb.trim() }, source, target);
  const valid = validCardinality(origin) && validCardinality(dest);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const isAssociationClass = !!draft.associationClass;
  return <dialog ref={dialog} onCancel={close} className={`association-editor${isAssociationClass ? ' association-attributes-editor' : ''}`}>
    <form onSubmit={event => {
      event.preventDefault();
      if (!valid) return;
      save(draft.associationClass
        ? { ...draft, associationClass: { name: name.trim(), attributes: attributes.map(a => ({name:a.name.trim(), type:a.type.trim()})) } }
        : { ...draft, verb: verb.trim() });
    }}>
      {isAssociationClass ? (
        <>
          <header className="association-attributes-header">
            <div>
              <span className="association-eyebrow">CLASE MUCHOS A MUCHOS</span>
              <h2>{name || 'Clase de asociación'}</h2>
            </div>
            <span className="association-count">{attributes.length} {attributes.length === 1 ? 'atributo' : 'atributos'}</span>
          </header>
          <fieldset className="association-attributes">
            <legend>Atributos</legend>
            {attributes.length === 0 && <div className="association-empty">Esta clase aún no tiene atributos.</div>}
            {attributes.map((attribute, index) => (
              <div className="association-field" key={index}>
                {(['name', 'type'] as const).map(key => (
                  <input
                    key={key}
                    required={key === 'name'}
                    maxLength={200}
                    aria-label={key === 'name' ? 'Nombre del atributo' : 'Tipo del atributo'}
                    placeholder={key === 'name' ? 'Nombre del atributo' : 'Tipo'}
                    value={attribute[key]}
                    onChange={event => setAttributes(attributes.map((old, position) =>
                      position === index ? { ...old, [key]: event.target.value } : old))}
                  />
                ))}
                <button type="button" className="association-remove" aria-label="Eliminar atributo" title="Eliminar atributo"
                  onClick={() => setAttributes(attributes.filter((_, position) => position !== index))}>
                  <Trash2 size={15} />
                </button>
              </div>
            ))}
            <button type="button" className="association-add" disabled={attributes.length >= 100}
              onClick={() => setAttributes([...attributes, { name: '', type: '' }])}>
              <Plus size={15} /> Agregar atributo
            </button>
          </fieldset>
        </>
      ) : (
        <>
          <h2>Editar asociación</h2>
          <label>Nombre de la relación<input maxLength={200} value={verb} onChange={e => setVerb(e.target.value)} /></label>
          <label>{source} por cada {target}<input value={origin} onChange={e => setOrigin(e.target.value)} /></label>
          <label>{target} por cada {source}<input value={dest} onChange={e => setDest(e.target.value)} /></label>
          <button type="button" onClick={() => { setOrigin(dest); setDest(origin); }}>Intercambiar multiplicidades</button>
          {!valid && <p role="alert">Usa un entero, * o un intervalo válido como 0..*.</p>}
        </>
      )}
      <footer>
        <button type="button" className="association-cancel" onClick={close}>Cancelar</button>
        <button type="submit" className="association-save" disabled={!valid || attributes.some(attribute => !attribute.name.trim())}>
          Guardar cambios
        </button>
      </footer>
    </form></dialog>;
}
