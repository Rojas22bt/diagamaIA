import { normalizeName } from './diagram.js';
import type { Diagram, Finding, Reference } from './types.js';

const token = (name: string) => normalizeName(name).replace(/[\s_-]+/g, '');

/** Database design hints. Keys and functional dependencies require domain evidence. */
export function reviewNormalization(diagram: Diagram): Finding[] {
  const findings: Finding[] = [];
  const byId = new Map(diagram.classes.map(c => [c.displayId, c]));
  const attributeIndex = (attrs: {name: string; type: string}[]) => new Map(attrs.map(a => [token(a.name), a]));
  const indexed = new Map(diagram.classes.map(c => [c.displayId, attributeIndex(c.attributes)]));
  const add = (ruleCode: string, explanation: string, recommendation: string, affected: Reference[]) =>
    findings.push({ ruleCode, title: 'Revisar ' + ruleCode + ' en el modelo relacional', explanation,
      recommendation, affected, severity: 'recommendation', origin: 'rules' });
  function firstForm(name: string, attributes: Diagram['classes'][number]['attributes'], ref: (name: string) => Reference) {
    const repeated = new Map<string, string[]>();
    for (const attr of attributes) {
      const match = /^(.+?)[_ ]?\d+$/.exec(normalizeName(attr.name));
      if (match) {
        const group = repeated.get(match[1]!) ?? [];
        group.push(attr.name);
        repeated.set(match[1]!, group);
      }
      if (/\[\s*\]$|^(?:list|lista|set|array|collection)(?:\s*<|$)/i.test(attr.type))
        add('1FN', name + '.' + attr.name + ' admite varios valores (' + attr.type + ').',
          'Si se persiste en una tabla con valores atómicos, revisa si corresponde una fila relacionada por valor.', [ref(attr.name)]);
    }
    for (const group of repeated.values()) if (new Set(group).size > 1)
      add('1FN', name + ' contiene atributos numerados: ' + group.join(', ') + '.',
        'Confirma si representan repeticiones de un mismo dato. En ese caso, usa filas relacionadas.', group.map(ref));
  }
  for (const c of diagram.classes) firstForm(c.name, c.attributes, name => ({kind:'attribute',displayId:c.displayId,name}));
  for (const r of diagram.relations) {
    if (r.type !== 'asociacion') continue;
    const a = byId.get(r.fromDisplayId), b = byId.get(r.toDisplayId);
    if (!a || !b) continue;
    const ref: Reference = {kind:'relation',id:r.id};
    if (r.associationClass) firstForm(r.associationClass.name, r.associationClass.attributes, () => ref);
    const associationFields = attributeIndex(r.associationClass?.attributes ?? []);
    for (const [owner, other] of [[a,b],[b,a]] as const) {
      if (owner === other) continue;
      for (const attr of other.attributes) {
        if (!attr.name || token(attr.name) === 'id') continue;
        const prefix = token(other.name + attr.name), suffix = token(attr.name + other.name);
        const partial = associationFields.get(prefix) ?? associationFields.get(suffix);
        if (partial) add('2FN', r.associationClass!.name + '.' + partial.name + ' parece describir solo a ' + other.name + '.',
          'Si la clave candidata combina ambos extremos, comprueba si este valor depende de uno solo. Si es así, guárdalo en ' + other.name + '.', [ref]);
        const copied = indexed.get(owner.displayId)?.get(prefix) ?? indexed.get(owner.displayId)?.get(suffix);
        if (copied) add('3FN', owner.name + '.' + copied.name + ' coincide con un dato de la clase relacionada ' + other.name + '.' + attr.name + '.',
          'Comprueba si la clave de la clase relacionada determina ese valor. Si existe dependencia transitiva y el dato no es histórico, consúltalo mediante la relación.',
          [{kind:'attribute',displayId:owner.displayId,name:copied.name}, ref]);
      }
    }
  }
  return findings;
}
