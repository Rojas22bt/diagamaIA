import * as joint from 'jointjs';
import { umlRelationLine } from './umlRelationLine';
import type { AssociationRelation } from './association';

export function relationLabels(rel: AssociationRelation, editable: boolean, side = 1): joint.dia.Link.Label[] {
  const labels: joint.dia.Link.Label[] = [];
  function label(text: string | undefined, distance: number) {
    if (text) labels.push({ position: distance, attrs: {
      text: { text, fill: '#334155', fontSize: 11, fontWeight: 600 },
      rect: { fill: '#ffffff', stroke: '#dbe4f0', strokeWidth: 1, rx: 5, ry: 5, refWidth: '150%', refHeight: '170%', refX: '-25%', refY: '-35%' }
    } });
  }
  if (rel.type === 'asociacion') {
    label(rel.originCard, 0.14);
    label(rel.destCard, 0.86);
    if (!rel.associationClass) label(rel.verb, 0.5);
  }
  if (editable) labels.push({ position: 0.32, markup: [{ tagName: 'text', selector: 'remove', attributes: { class: 'delete-relation-btn' } }],
    attrs: { remove: { text: '×', fontSize: 17, fill: '#dc2626', cursor: 'pointer', textAnchor: 'middle', stroke: 'white', strokeWidth: 3.5, paintOrder: 'stroke' } } });
  const box = rel.associationClass;
  if (box) {
    const rows = box.attributes.map(a => a.name + (a.type ? ': ' + a.type : ''));
    const width = Math.max(144, ...[box.name, ...rows].map(line => line.length * 8 + 22));
    const height = 40 + Math.max(1, rows.length) * 16;
    const top = side > 0 ? 42 : -42 - height;
    labels.push({ position: 0.5, markup: [
      { tagName: 'path', selector: 'stem' }, { tagName: 'rect', selector: 'box' },
      { tagName: 'text', selector: 'name' }, { tagName: 'path', selector: 'rule' }, { tagName: 'text', selector: 'fields' }
    ], attrs: {
      stem: { d: 'M 0 0 V ' + (side * 42), stroke: '#94a3b8', strokeDasharray: '5 4' },
      box: { x: -width / 2, y: top, width, height, rx: 8, ry: 8, fill: '#ffffff', stroke: '#cbd5e1', strokeWidth: 1.5, cursor: editable ? 'pointer' : 'default' },
      name: { text: box.name, x: 0, y: top + 18, textAnchor: 'middle', fontSize: 12, fontWeight: 'bold', fill: '#1e293b' },
      rule: { d: 'M ' + (-width / 2) + ' ' + (top + 25) + ' h ' + width, stroke: '#e2e8f0' },
      fields: { text: rows.join('\n'), x: 9 - width / 2, y: top + 39, fontSize: 11, lineHeight: 16, fill: '#475569' }
    } });
  }
  return labels;
}

export function drawRelation(rel: AssociationRelation, graph: joint.dia.Graph, from: joint.dia.Element, to: joint.dia.Element, editable: boolean) {
  const link = new joint.shapes.standard.Link({ id: rel.id });
  link.source(from);
  link.target(to);
  link.attr({ line: umlRelationLine(rel.type) });
  link.connector('smooth');
  link.labels(relationLabels(rel, editable));
  link.addTo(graph);
  return link;
}

export function layoutRelations(graph: joint.dia.Graph, relations: AssociationRelation[], editable: boolean, updateLabels = true) {
  const groups = new Map<string, AssociationRelation[]>();
  for (const rel of relations) {
    const pair = [rel.fromDisplayId, rel.toDisplayId].sort((a, b) => a - b).join('/');
    const group = groups.get(pair) || [];
    group.push(rel);
    groups.set(pair, group);
  }
  for (const group of groups.values()) {
    group.sort((a,b) => a.id.localeCompare(b.id));
    group.forEach((rel, index) => {
      const link = graph.getCell(rel.id);
      if (!link?.isLink()) return;
      const from = link.getSourceElement()?.getBBox(), to = link.getTargetElement()?.getBBox();
      if (!from || !to) return;
      const a = from.center(), b = to.center();
      const offset = (index - (group.length - 1) / 2) * 84;
      const direction = rel.fromDisplayId <= rel.toDisplayId ? 1 : -1;
      const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const vertices = rel.fromDisplayId === rel.toDisplayId
        ? [{ x: from.x + from.width + 55 + index * 30, y: a.y }, { x: a.x, y: from.y - 55 - index * 30 }]
        : offset ? [{ x: (a.x+b.x)/2 - direction*(b.y-a.y)*offset/length, y: (a.y+b.y)/2 + direction*(b.x-a.x)*offset/length }] : [];
      link.vertices(vertices, { layoutOnly: true });
      if (updateLabels) {
        link.attr({ line: umlRelationLine(rel.type) });
        link.labels(relationLabels(rel, editable, offset < 0 ? -1 : 1));
      }
    });
  }
}
