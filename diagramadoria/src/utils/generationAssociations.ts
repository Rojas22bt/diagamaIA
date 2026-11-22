import { withAssociationClass, type AssociationRelation } from './association';

interface GeneratorDiagram {
  version: 1;
  nextDisplayId: number;
  classes: {
    id: string; displayId: number; name: string; position: {x:number;y:number};
    attributes: {name:string;type:string}[]; methods: {name:string;returns:string}[];
  }[];
  relations: (AssociationRelation & {type:'asociacion'|'herencia'|'agregacion'|'composicion'})[];
}

/** Project a UML association class into an entity with one reference to each participant. */
export function expandAssociations(model: GeneratorDiagram): GeneratorDiagram {
  const classes = [...model.classes];
  const nodes = new Map(classes.map(c => [c.displayId, c]));
  const names = new Set(classes.map(c => c.name.toLowerCase()));
  const relations: GeneratorDiagram['relations'] = [];
  let next = Math.max(model.nextDisplayId || 1, ...classes.map(c => c.displayId + 1));
  for (const rel of model.relations) {
    const from = nodes.get(rel.fromDisplayId), to = nodes.get(rel.toDisplayId);
    const box = from && to && withAssociationClass(rel, from.name, to.name).associationClass;
    if (!box || !from || !to) { relations.push(rel); continue; }
    const id = next++;
    let name = box.name;
    let suffix = 2;
    while (names.has(name.toLowerCase())) name = box.name + suffix++;
    names.add(name.toLowerCase());
    classes.push({ id:'association-' + rel.id, displayId:id, name, position:from.position, attributes:box.attributes, methods:[] });
    for (const [side, participant, count] of [['source',from,rel.destCard],['target',to,rel.originCard]] as const) {
      relations.push({ id:rel.id + '/' + side, type:'asociacion', fromDisplayId:id, toDisplayId:participant.displayId, originCard:count, destCard:'1' });
    }
  }
  return {...model, nextDisplayId:next, classes, relations};
}

interface GeneratedField {ownerId:number; fieldName:string; inverse?:string}

/** Keep mappedBy in sync when parallel associations need distinct field names. */
export function nameRelationFields(fields: GeneratedField[], used: Map<number, Set<string>>) {
  for (const field of fields) {
    const names = used.get(field.ownerId) ?? new Set<string>();
    const base = field.fieldName;
    let i = 2;
    while (names.has(field.fieldName)) field.fieldName = base + i++;
    names.add(field.fieldName);
    used.set(field.ownerId, names);
  }
  if (fields.length === 2) {
    if (fields[0].inverse) fields[0].inverse = fields[1].fieldName;
    if (fields[1].inverse) fields[1].inverse = fields[0].fieldName;
  }
}
