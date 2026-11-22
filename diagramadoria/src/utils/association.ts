export interface AssociationClass {
  name: string;
  attributes: { name: string; type: string }[];
}

export interface AssociationRelation {
  id: string;
  fromDisplayId: number;
  toDisplayId: number;
  type: string;
  originCard?: string;
  destCard?: string;
  verb?: string;
  originRole?: string;
  destRole?: string;
  originNavigable?: boolean;
  destNavigable?: boolean;
  associationClass?: AssociationClass;
}

export function validCardinality(value = '') {
  const match = /^(\d+)(?:\.\.(\d+|\*))?$/.exec(value.trim());
  return !value.trim() || value.trim() === '*' || !!(match && (!match[2] || match[2] === '*' || BigInt(match[1]) <= BigInt(match[2])));
}

export function hasMany(value = '') {
  const upper = value.trim().split('..').pop() || '';
  return validCardinality(value) && (upper === '*' || Number(upper) > 1);
}

export function withAssociationClass<T extends AssociationRelation>(relation: T, source: string, target: string): T {
  if (relation.associationClass || relation.type !== 'asociacion' || !hasMany(relation.originCard) || !hasMany(relation.destCard)) return relation;
  return { ...relation, associationClass: { name: (source.trim() + target.trim()).slice(0, 200) || 'Asociación', attributes: [] } };
}
