import { normalizeName } from './diagram.js';
import { typeFamily } from './attribute-types.js';
import type { Diagram, DiagramClass, Finding } from './types.js';

type Attribute = DiagramClass['attributes'][number];
type Declaration = { owner: number; attribute: Attribute };
const sharedKeyAdvice = 'Si usas una tabla por clase, reutiliza el valor de la clave padre como clave primaria y foránea de la tabla hija.';

function identityAttributes(cls: DiagramClass): Attribute[] {
  const classKey = normalizeName(cls.name).replace(/[\s_-]+/g, '');
  return cls.attributes.filter(attribute => {
    const name = normalizeName(attribute.name
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2'));
    const words = name.split(/[\s_-]+/);
    if (name === 'id') return true;
    if (!classKey) return false;
    return (words[0] === 'id' && words.slice(1).join('') === classKey) ||
      (words.at(-1) === 'id' && words.slice(0, -1).join('') === classKey);
  });
}

function identityFinding(child: DiagramClass, attribute: Attribute, inherited: Declaration[],
  classes: Map<number, DiagramClass>, unambiguous: boolean): Finding {
  const id = child.displayId;
  const first = inherited[0]!;
  const label = `${child.name}.${attribute.name}`;
  const base = `${classes.get(first.owner)!.name}.${first.attribute.name}`;
  const sameType = Boolean(attribute.type) && normalizeName(attribute.type) === normalizeName(first.attribute.type);
  const family = typeFamily(attribute.type);
  const removable = unambiguous && inherited.length === 1 && sameType &&
    (family === 'integer' || family === 'identifier' || family === 'text');
  return {
    ruleCode: 'R12', origin: 'rules', severity: 'recommendation',
    title: `Posible identificador redundante en ${label}`,
    explanation: `${label} parece un identificador propio por su nombre. La jerarquía ya declara ${base}.` +
      (inherited.length > 1 ? ' Hay varias claves candidatas en la jerarquía.' : ''),
    recommendation: (removable
      ? `Si ${label} es una segunda clave técnica para el mismo objeto, quítalo de la subclase y usa la identidad heredada de ${base}. `
      : 'Confirma la clave de la jerarquía y el significado del identificador antes de editarlo. ') +
      sharedKeyAdvice + ' Conserva los identificadores propios del negocio.',
    affected: [{ kind: 'attribute', displayId: id, name: attribute.name },
      ...inherited.slice(0, 3).map(item => ({ kind: 'attribute' as const, displayId: item.owner, name: item.attribute.name }))],
    ...(removable ? { proposal: { kind: 'attribute-review' as const, displayId: id, name: attribute.name, currentType: attribute.type } } : {}),
  };
}

function indexAttributes(attributes: Attribute[]) {
  const byName = new Map<string, Attribute[]>();
  for (const attribute of attributes) {
    const name = normalizeName(attribute.name);
    if (!name) continue;
    const group = byName.get(name) ?? [];
    group.push(attribute);
    byName.set(name, group);
  }
  return byName;
}

export function reviewInheritedAttributes(diagram: Diagram): Finding[] {
  const classes = new Map(diagram.classes.map(cls => [cls.displayId, cls]));
  const parents = new Map<number, Set<number>>();
  const children = new Map<number, number[]>();
  for (const link of diagram.relations) {
    if (link.type !== 'herencia' || !classes.has(link.fromDisplayId) || !classes.has(link.toDisplayId)) continue;
    const { fromDisplayId: child, toDisplayId: parent } = link;
    const supers = parents.get(child) ?? new Set<number>();
    if (supers.has(parent)) continue;
    supers.add(parent);
    parents.set(child, supers);
    const subclasses = children.get(parent) ?? [];
    subclasses.push(child);
    children.set(parent, subclasses);
  }
  if (parents.size === 0) return [];

  // Process parents first. Circular hierarchies and their descendants are left to G01.
  const remaining = new Map([...parents].map(([id, supers]) => [id, supers.size]));
  const hierarchy = [...classes.keys()].filter(id => !parents.has(id));
  for (let i = 0; i < hierarchy.length; i++) {
    for (const child of children.get(hierarchy[i]!) ?? []) {
      const count = remaining.get(child)! - 1;
      remaining.set(child, count);
      if (count === 0) hierarchy.push(child);
    }
  }

  const indexes = new Map(diagram.classes.map(cls => [cls.displayId, indexAttributes(cls.attributes)]));
  const identityOwners = new Map<number, Set<number>>();
  const localIdentities = new Map(diagram.classes.map(cls => [cls.displayId, identityAttributes(cls)]));
  const findings: Finding[] = [];
  for (const id of hierarchy) {
    const own = indexes.get(id)!;
    const declarations = localIdentities.get(id)!;
    const directParents = parents.get(id);
    const inheritedOwners = new Set<number>();
    for (const parent of directParents ?? []) {
      for (const owner of identityOwners.get(parent) ?? []) inheritedOwners.add(owner);
    }
    identityOwners.set(id, inheritedOwners.size > 0 || declarations.length === 0 ? inheritedOwners : new Set([id]));
    if (!directParents || own.size === 0) continue;
    const inheritedIdentities = [...inheritedOwners].flatMap(owner =>
      localIdentities.get(owner)!.map(attribute => ({ owner, attribute })));
    const ancestors = new Set(directParents);
    for (const ancestor of ancestors) {
      for (const parent of parents.get(ancestor) ?? []) ancestors.add(parent);
    }
    const child = classes.get(id)!;
    for (const [name, attributes] of own) {
      if (attributes.length !== 1) continue; // R05 already covers duplicates inside this class.
      const attribute = attributes[0]!;
      const matches = [];
      for (const owner of ancestors) {
        for (const inherited of indexes.get(owner)!.get(name) ?? []) matches.push({ owner, inherited });
      }
      const first = matches[0];
      if (!first) {
        if (inheritedIdentities.length && declarations.includes(attribute)) {
          findings.push(identityFinding(child, attribute, inheritedIdentities, classes, declarations.length === 1));
        }
        continue;
      }
      const qualified = (owner: number, field: Attribute) =>
        classes.get(owner)!.name + '.' + field.name + (field.type ? `: ${field.type}` : '');
      const duplicate = matches.length === 1 && first.inherited.name === attribute.name &&
        Boolean(attribute.type) && first.inherited.type === attribute.type;
      const sharedKey = inheritedIdentities.some(item => normalizeName(item.attribute.name) === name);
      const ancestorsList = matches.slice(0, 3).map(match => qualified(match.owner, match.inherited)).join(', ');
      const ancestorSummary = matches.length > 3 ? `${ancestorsList} y ${matches.length - 3} declaraciones más` : ancestorsList;
      findings.push({
        ruleCode: 'R11', origin: 'rules', severity: 'recommendation',
        title: `Posible duplicado por herencia en ${child.name}.${attribute.name}`,
        explanation: `${qualified(id, attribute)} coincide por nombre con ${ancestorSummary} en su jerarquía de herencia.`,
        recommendation: sharedKey
          ? 'En un diagrama de clases, la identidad se declara en la clase que la define. ' + sharedKeyAdvice
          : duplicate
            ? `Si representan el mismo dato y el atributo del padre es heredable, conserva ${qualified(first.owner, first.inherited)} y quita la declaración de ${child.name}. Si es una redefinición intencional, consérvala.`
            : 'Revisa qué representa cada declaración y si hay una redefinición intencional antes de editar el atributo de la subclase.',
        affected: [
          { kind: 'attribute', displayId: id, name: attribute.name },
          ...matches.slice(0, 3).map(({ owner, inherited }) =>
            ({ kind: 'attribute' as const, displayId: owner, name: inherited.name })),
        ],
        ...(duplicate && !sharedKey ? { proposal: { kind: 'attribute-review' as const, displayId: id, name: attribute.name, currentType: attribute.type } } : {}),
      });
    }
  }
  return findings;
}
