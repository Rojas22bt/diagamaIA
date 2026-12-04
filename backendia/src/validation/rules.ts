import { canonicalName, invertedSalesMultiplicities, salesEndpoints } from './sales-multiplicities.js';
import { reviewMissingAssociations } from './missing-associations.js';
import { reviewNormalization } from './normalization.js';
import { reviewAttributeTypes } from './attribute-types.js';
import { reviewInheritedAttributes } from './inherited-attributes.js';
import { normalizeName } from './diagram.js';
import type { Diagram, Finding, Reference } from './types.js';

import { multiplicity, allowsMany, type Multiplicity } from './multiplicity.js';
export { multiplicity };

const exactlyOne = ({ lower, upper }: Multiplicity) => lower === 1n && upper === 1n;
const formatRange = ({ lower, upper }: Multiplicity) => `${lower}..${upper ?? '*'}`;

export function checkRules(diagram: Diagram): Finding[] {
  const findings: Finding[] = [];
  const classesById = new Map(diagram.classes.map(item => [item.displayId, canonicalName(item.name)]));
  const add = (ruleCode: string, title: string, explanation: string, recommendation: string, affected: Reference[], severity: Finding['severity'] = 'error') => {
    findings.push({ ruleCode, severity, origin: 'rules', title, explanation, recommendation, affected });
  };
  const duplicates = (items: { name: string; reference: Reference }[], scope: string) => {
    const groups = new Map<string, Reference[]>();
    for (const item of items) {
      const key = normalizeName(item.name);
      if (!key) continue;
      const group = groups.get(key) ?? [];
      group.push(item.reference);
      groups.set(key, group);
    }
    for (const [name, references] of groups) if (references.length > 1) {
      add('R05', `Nombre repetido: ${name}`, `El nombre «${name}» se repite ${scope}, comparando sin mayúsculas ni acentos.`,
        'Revisa si son elementos distintos y asigna nombres que permitan diferenciarlos.', [...new Set(references)]);
    }
  };
  const namedClasses = diagram.classes.map(item => ({name:item.name, reference:{kind:'class',displayId:item.displayId} as Reference}));
  for (const r of diagram.relations) {
    if (!r.associationClass) continue;
    const reference: Reference = {kind:'relation', id:r.id};
    namedClasses.push({name:r.associationClass.name, reference});
    duplicates(r.associationClass.attributes.map(a => ({name:a.name,reference})), 'en la clase de asociación ' + r.associationClass.name);
  }
  duplicates(namedClasses, 'entre las clases');
  for (const item of diagram.classes) duplicates(item.attributes.map(attribute => ({ name: attribute.name,
    reference: { kind: 'attribute', displayId: item.displayId, name: attribute.name } })), `en la clase ${item.name}`);
  for (const relation of diagram.relations) {
    const affected: Reference[] = [{ kind: 'relation', id: relation.id }];
    if (!['asociacion', 'agregacion', 'composicion', 'herencia'].includes(relation.type)) {
      add('R02', 'Tipo de relación desconocido', `La relación usa el tipo «${relation.type}».`, 'Selecciona asociación, agregación, composición o herencia.', affected);
    }
    if (!classesById.has(relation.fromDisplayId) || !classesById.has(relation.toDisplayId)) {
      add('R03', 'Relación con una clase ausente', `La relación ${relation.fromDisplayId} → ${relation.toDisplayId} menciona una clase que no existe en esta revisión.`, 'Revisa los extremos o elimina la relación incompleta.', affected);
    }
    if (relation.type === 'herencia') continue;
    const from = multiplicity(relation.originCard);
    const to = multiplicity(relation.destCard);
    if (relation.type === 'asociacion' && from && to) {
      const source = classesById.get(relation.fromDisplayId);
      const target = classesById.get(relation.toDisplayId);
      const reversed = invertedSalesMultiplicities(source ?? '', target ?? '', relation.originCard, relation.destCard);
      if (reversed) {
        const customerIsSource = salesEndpoints(source ?? '', target ?? '') === 'origin';
        const customers = customerIsSource ? from : to;
        const notes = customerIsSource ? to : from;
        findings.push({
          ruleCode: 'R09', origin: 'rules', severity: 'warning',
          title: 'Multiplicidades invertidas entre Cliente y NotaVenta',
          explanation: 'La asociación indica ' + formatRange(customers) + ' clientes por nota y ' + formatRange(notes) + ' notas por cliente.',
          recommendation: 'Si cada nota corresponde a un cliente y un cliente puede tener varias notas, coloca '
            + (customerIsSource ? reversed.originCard : reversed.destCard) + ' junto a Cliente y '
            + (customerIsSource ? reversed.destCard : reversed.originCard) + ' junto a NotaVenta.',
          affected,
          proposal: { kind:'relation-review', id:relation.id, currentType:relation.type, type:relation.type, ...reversed },
        });
        continue;
      }
      const categoryIsSource = source === 'categoria' && target === 'producto';
      const categoryIsTarget = source === 'producto' && target === 'categoria';
      if (categoryIsSource || categoryIsTarget) {
        const categories = categoryIsSource ? from : to;
        const products = categoryIsSource ? to : from;
        if (!exactlyOne(categories) || !allowsMany(products)) {
          const title = exactlyOne(categories) && exactlyOne(products)
            ? 'Asociación uno a uno entre Categoría y Producto para revisar'
            : 'Multiplicidades entre Categoría y Producto para revisar';
          add('R07', title,
            `El diagrama indica ${formatRange(categories)} categorías por producto y ${formatRange(products)} productos por categoría.`,
            'Si cada producto pertenece a una sola categoría y una categoría puede agrupar varios productos, coloca 1..1 junto a Categoría. Junto a Producto, usa 0..* si permites categorías vacías o 1..* si exiges al menos un producto.',
            affected, 'recommendation');
          continue;
        }
      }
    }
    if (!from || !to) add('R01', 'Cantidad de participantes inválida', `La relación contiene «${relation.originCard || '1'}» y «${relation.destCard || '1'}». Los límites deben ser enteros no negativos y estar en orden.`, 'Usa valores como 1, *, 0..* o 1..5.', affected);
    if (!relation.associationClass && relation.type === 'asociacion' && from && to && allowsMany(from) && allowsMany(to)) {
      add('R04', 'Relación muchos a muchos para revisar', 'Ambos extremos admiten varios participantes. Esta asociación guardada no incluye una clase de asociación.',
        'Considera una clase intermedia si necesitas describir datos de la relación. Una relación muchos a muchos puede ser intencional.', affected, 'recommendation');
    }
  }
  return findings.concat(reviewNormalization(diagram), reviewAttributeTypes(diagram), reviewMissingAssociations(diagram),
    reviewInheritedAttributes(diagram));
}
