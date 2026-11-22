import { normalizeName } from './diagram.js';
import type { Diagram, DiagramClass, Finding } from './types.js';

type Attribute = DiagramClass['attributes'][number];
type Family = 'date' | 'datetime' | 'decimal' | 'float' | 'integer' | 'text' | 'boolean' | 'identifier';

const aliases: Record<Family, RegExp> = {
  date: /^(date|localdate)$/,
  datetime: /^(datetime|localdatetime|offsetdatetime|instant|timestamptz|timestamp(?: (?:with|without) time zone)?)$/,
  decimal: /^(decimal|numeric|bigdecimal|money)$/,
  float: /^(float(?:4|8|32|64)?|real|double(?: precision)?)$/,
  integer: /^(byte|short|int(?:2|4|8|16|32|64)?|integer|long|smallint|bigint|serial|smallserial|bigserial)$/,
  text: /^(string|text|char|varchar|nvarchar|character varying|character|email|phone|url)$/,
  boolean: /^(bool|boolean)$/,
  identifier: /^(uuid|guid|ulid)$/,
};

const words = (name: string) => normalizeName(name.replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2').replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2'))
  .replace(/[_\s-]+/g, ' ').trim();

export function typeFamily(value: string): Family | undefined {
  const name = normalizeName(value).replace(/\s*\(\s*\d+(?:\s*,\s*[+-]?\d+)?\s*\)/, '').replace(/\s+/g, ' ');
  return (Object.keys(aliases) as Family[]).find(family => aliases[family].test(name));
}

interface TypeRule {
  suggestedType: 'Date' | 'DateTime' | 'Decimal' | 'Double';
  fits: readonly Family[];
  reason: string;
}

const calendarDate: TypeRule = {
  suggestedType: 'Date', fits: ['date', 'datetime'],
  reason: 'Date representa una fecha de calendario y permite validar, ordenar y comparar fechas sin convertirlas desde texto o enteros.',
};
const dateTime: TypeRule = {
  suggestedType: 'DateTime', fits: ['datetime'],
  reason: 'DateTime conserva la fecha y la hora. Si el valor debe representar un instante entre zonas horarias, confirma también cómo registrar la zona.',
};
const money: TypeRule = {
  suggestedType: 'Decimal', fits: ['decimal'],
  reason: 'Decimal (DECIMAL/NUMERIC en SQL) conserva la precisión decimal de los importes. Float, Real y Double son aproximados. Define los dígitos y decimales según la moneda y el rango del negocio.',
};
const measurement: TypeRule = {
  suggestedType: 'Double', fits: ['float','decimal','integer'],
  reason: 'Double admite fracciones en mediciones que toleran aproximación. Si el dominio exige redondeo decimal exacto, usa Decimal.',
};

function typeRule(cls: DiagramClass, attribute: Attribute): TypeRule | undefined {
  const name = words(attribute.name);
  if (/\b(id|uuid|codigo|code|formato|format|texto|text|cadena|epoch|unix|centavos?|centimos?|cents?|percent|porcentaje|cantidad|count)\b/.test(name)) return;
  if (/^(fecha hora|date time)( |$)|^(timestamp|created at|updated at|deleted at|occurred at)$/.test(name)) return dateTime;
  if (/^(fecha|date)( |$)| (fecha|date)$/.test(name)) return calendarDate;
  if (/^(precio|monto|importe|saldo|subtotal|costo|coste|price|amount|balance)( |$)/.test(name)) return money;
  if (/^(total|total neto|total bruto|total net|grand total)$/.test(name) &&
      (/\b(facturas?|ventas?|pagos?|invoices?|payments?)\b/.test(words(cls.name)) ||
        cls.attributes.some(a => /^(precio|monto|importe|subtotal|price|amount)( |$)/.test(words(a.name))))) return money;
  if (/^(temperatura|latitud|altitud|velocidad|temperature|latitude|altitude|speed)( |$)/.test(name)) return measurement;
}

const validIdTypes: readonly Family[] = ['integer','identifier','text'];

/** Single-field semantic findings on these attributes are covered by rules or require ID context. */
export function handlesAttributeType(cls: DiagramClass, attribute: Attribute): boolean {
  const family = typeFamily(attribute.type);
  return !!typeRule(cls, attribute) ||
    (family !== undefined && validIdTypes.includes(family) && /\b(id|uuid|guid|ulid|identificador|identifier)\b/.test(words(attribute.name)));
}

export function reviewAttributeTypes(diagram: Diagram): Finding[] {
  const findings: Finding[] = [];
  for (const cls of diagram.classes) {
    const names = new Set<string>();
    const duplicates = new Set<string>();
    for (const attribute of cls.attributes) {
      const name = normalizeName(attribute.name);
      if (names.has(name)) duplicates.add(name);
      names.add(name);
    }
    for (const attribute of cls.attributes) {
      if (duplicates.has(normalizeName(attribute.name))) continue;
      const rule = typeRule(cls, attribute);
      const family = typeFamily(attribute.type);
      // A custom type may already encapsulate dates, measurements or money.
      if (!rule || (!family && attribute.type) || (family && rule.fits.includes(family))) continue;
      const target = cls.name + '.' + attribute.name;
      findings.push({
        ruleCode: 'R08', origin: 'rules', severity: 'recommendation',
        title: 'Revisar el tipo de ' + target,
        explanation: target + ' tiene el tipo ' + (attribute.type || 'sin definir') + '. ' + rule.reason,
        recommendation: 'Cambiar el tipo a ' + rule.suggestedType + '.',
        affected: [{kind:'attribute', displayId:cls.displayId, name:attribute.name}],
        proposal: {kind:'attribute-review', displayId:cls.displayId, name:attribute.name, currentType:attribute.type, suggestedType:rule.suggestedType},
      });
    }
  }
  return findings;
}
