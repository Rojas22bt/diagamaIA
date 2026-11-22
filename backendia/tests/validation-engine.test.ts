import { applyReview, buildReviewProposal } from '../src/validation/review-options.js';
import {applyIsolation, isolationFindings} from '../src/validation/isolation.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { parseDiagram, diagramKey, hash } from '../src/validation/diagram.js';
import { checkRules, multiplicity } from '../src/validation/rules.js';
import { checkGraph } from '../src/validation/graph.js';
import { parseSemanticResponse, selectSemanticContext } from '../src/validation/semantic.js';
import { previousCatalogVersion, ValidationCoordinator } from '../src/validation/coordinator.js';
import { applyAssociation } from '../src/validation/missing-associations.js';
import type { Diagram, ValidationResult } from '../src/validation/types.js';
import { currentDiagramKey, parseLiveResult } from '../../diagramadoria/src/features/validation/live.js';

const node = (displayId: number, name = `Clase${displayId}`, attributes = [{ name: 'id', type: 'Int' }]) => ({ displayId, name, attributes });
const relation = (id: string, fromDisplayId: number, toDisplayId: number, type = 'asociacion', originCard = '1', destCard = '*') => ({ id, fromDisplayId, toDisplayId, type, originCard, destCard, verb: '' });
const tick = () => new Promise(resolve => setTimeout(resolve, 15));

test('R10 makes both retail associations actionable after earlier notices were closed', async () => {
  let stored = {
    classes: [node(4, 'cliente'), node(5, 'notaVenta', [{ name: 'monto', type: 'Float' }]),
      node(6, 'producto'), node(7, 'categoría')],
    relations: [relation('v', 4, 5, 'asociacion', '0..1', '0..*')],
    showGrid: true,
  };
  const diagram = parseDiagram(stored);
  const reviewed = checkRules(diagram).find(item => item.ruleCode === 'R08')!;
  const closedId = hash('13:' + hash(diagramKey(diagram)) + ':' + previousCatalogVersion() + ':' + hash(JSON.stringify(reviewed)));
  const repo = {
    readDiagram: async () => stored, readCached: async () => null, save: async () => {},
    readClosed: async () => ({ ids: [closedId], isolated: [4, 6, 7] }),
  };
  const coordinator = new ValidationCoordinator(repo, async () => {}, async () => { throw new Error('AI offline'); });
  try {
    await coordinator.current(13, 1);
    await tick();
    const result = await coordinator.current(13, 1);
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.notices.map(notice => notice.ruleCode), ['R10', 'R10']);
    const [category, sale] = result.notices;
    assert.match(category!.recommendation, /1:N.*categoría \[1\.\.1\].*\[0\.\.\*\] producto/);
    assert.match(sale!.recommendation, /N:M.*notaVenta \[0\.\.\*\].*\[1\.\.\*\] producto/);
    const apply = (finding: typeof category, id: string) => {
      const proposal = finding?.proposal;
      assert.equal(proposal?.kind, 'create-association');
      return applyAssociation(stored, proposal!, id);
    };
    const first = apply(category, 'category-product');
    assert.equal(first.updated.showGrid, true);
    assert.equal(first.change.diagramData.relation.fromDisplayId, 7);
    stored = { ...stored, relations: first.updated.relations as typeof stored.relations };
    const remaining = checkRules(parseDiagram(stored)).filter(item => item.ruleCode === 'R10');
    assert.deepEqual(remaining.map(item => item.proposal), [sale!.proposal]);
    const second = apply(sale, 'note-product');
    assert.deepEqual(second.change.diagramData.relation.associationClass, {
      name: 'DetalleVenta', attributes: [{ name: 'cantidad', type: 'Int' }, { name: 'precioUnitario', type: 'Decimal' }],
    });
    assert.equal(checkRules(parseDiagram(second.updated)).filter(item => item.ruleCode === 'R10').length, 0);
    assert.throws(() => applyAssociation(second.updated, sale!.proposal!, 'duplicate'));
  } finally { coordinator.dispose(); }
});

test('an existing sales detail covers the relationship and the AI can still suggest other missing links', () => {
  const diagram = parseDiagram({
    classes: [node(1, 'Nota de Venta'), node(2, 'Producto'), node(3, 'DetalleVenta'), node(4, 'Categoria')],
    relations: [relation('a', 1, 3, 'composicion'), relation('b', 3, 2), relation('c', 4, 1)],
  });
  const context = selectSemanticContext(diagram);
  assert.equal(context.components?.length, 0);
  const option = { kind: 'associate', type: 'asociacion', verb: 'clasifica', from: 4, to: 2,
    fromPerTo: '1', toPerFrom: '0..*', reason: 'Cada producto tiene una categoría, que puede existir sin productos.' };
  const findings = parseSemanticResponse({ suggestions: [], connectivityOptions: [
    option, { ...option, from: 1, to: 2 }, { ...option, from: 4, to: 1 },
    { ...option, from: 999 }, { ...option, fromPerTo: '3..1' },
  ] }, context);
  assert.deepEqual(findings.map(finding => finding.ruleCode), ['S07']);
  assert.deepEqual(findings[0]?.proposal, {
    kind: 'create-association', from: 4, to: 2, originCard: '1', destCard: '0..*', verb: 'clasifica',
  });
  assert.deepEqual(checkRules(context).filter(f => f.ruleCode === 'R10').map(f => f.affected),
    [[{ kind: 'class', displayId: 4 }, { kind: 'class', displayId: 2 }]]);
});

test('R07: category/product multiplicities are reviewed in either drawing order', () => {
  const classes = [node(1, 'Categoría'), node(2, 'Producto')];
  for (const link of [relation('r', 1, 2, 'asociacion', '1..*', '1..1'), relation('r', 2, 1, 'asociacion', '1..1', '1..*')]) {
    const result = checkRules({ classes, relations: [link] });
    assert.equal(result[0]?.ruleCode, 'R07');
    assert.equal(result[0]?.severity, 'recommendation');
    assert.deepEqual(result[0]?.affected, [{ kind: 'relation', id: 'r' }]);
  }
  for (const products of ['1..*', '0..*', '1..5']) {
    assert.deepEqual(checkRules({ classes, relations: [relation('r', 1, 2, 'asociacion', '1..1', products)] }), []);
  }
});

test('R07: one-to-one, optional and many-to-many category/product associations get one contextual recommendation', () => {
  const classes = [node(1, 'Categoría'), node(2, 'Producto')];
  for (const [category, product] of [['1', '1..1'], ['1..1', '1'], ['0..1', '1..*'], ['0..*', '1..*'], ['1', '0..1']] as const) {
    const result = checkRules({ classes, relations: [relation('r', 1, 2, 'asociacion', category, product)] });
    assert.deepEqual(result.map(item => [item.ruleCode, item.severity]), [['R07', 'recommendation']]);
    assert.deepEqual(result[0]?.affected, [{ kind: 'relation', id: 'r' }]);
  }
  const oneToOne = checkRules({ classes, relations: [relation('r', 2, 1, 'asociacion', '1..1', '1')] });
  assert.match(oneToOne[0]!.explanation, /1\.\.1 categorías por producto y 1\.\.1 productos por categoría/);
  assert.deepEqual(checkRules({ classes, relations: [relation('r', 1, 2, 'asociacion', '3..1', '1')] }).map(item => item.ruleCode), ['R01']);
  assert.deepEqual(checkRules({ classes: [node(1, 'Persona'), node(2, 'Pasaporte')], relations: [relation('r', 1, 2, 'asociacion', '1', '1')] }), []);
});

test('R01: multiplicities, defaults and large integers', () => {
  for (const value of ['', '1', '*', '0..*', '1..5', '999999999999999999999']) assert.ok(multiplicity(value), value);
  for (const value of ['3..1', '-1..*', '1.5', 'uno', '1..', '*..*']) assert.equal(multiplicity(value), null, value);
  assert.equal(checkRules({ classes: [node(1), node(2)], relations: [relation('r', 1, 2, 'herencia', 'invalid')] }).length, 0);
});
test('R02/R03/R04: invalid type, dangling endpoints and contextual many-to-many', () => {
  const findings = checkRules({ classes: [node(1), node(2)], relations: [relation('bad', 1, 99, 'xyz'), relation('many', 1, 2, 'asociacion', '*', '2..*')] });
  assert.deepEqual(findings.map(item => item.ruleCode), ['R02', 'R03', 'R04']);
  assert.equal(findings[2]?.severity, 'recommendation');
  assert.ok(findings.every(item => item.explanation && item.recommendation));
});
test('R05: grouped duplicates, accents, per-class attribute scope and distinct names', () => {
  const findings = checkRules({ classes: [node(1, 'Dirección', [{ name: 'Nombre', type: 'String' }, { name: 'nombre', type: 'String' }]), node(2, 'direccion'), node(3, 'DIRECCION'), node(4)], relations: [] });
  assert.equal(findings.length, 2);
  assert.equal(findings[0]?.affected.length, 3);
  assert.equal(checkRules({ classes: [node(1), node(2)], relations: [] }).length, 0);
});
test('G01: full directed cycle path, separate types, self cycle, composition warning', () => {
  const classes = [node(1), node(2), node(3)];
  const cycle = checkGraph({ classes, relations: [relation('a', 1, 2, 'herencia'), relation('b', 2, 3, 'herencia'), relation('c', 3, 1, 'herencia')] });
  assert.equal(cycle.length, 1); assert.match(cycle[0]!.explanation, /1 → 2 → 3 → 1/);
  assert.equal(cycle[0]!.affected.length, 6);
  assert.equal(checkGraph({ classes, relations: [relation('a', 1, 2, 'herencia'), relation('b', 2, 1, 'asociacion')] }).filter(item => item.ruleCode === 'G01').length, 0);
  assert.equal(checkGraph({ classes: [node(1)], relations: [relation('self', 1, 1, 'composicion')] })[0]?.severity, 'warning');
});
test('G04/G05: explicit navigability is validated without changing legacy undirected diagrams', () => {
  const classes = [node(1, 'Cliente'), node(2, 'Pedido'), node(3, 'Producto')];
  const none = { ...relation('r', 1, 2), originNavigable: false, destNavigable: false };
  assert.deepEqual(checkGraph({ classes, relations: [none] }).map(item => item.ruleCode), ['G04', 'G05', 'G05', 'G05', 'G03', 'G02']);
  const oneWay = { ...relation('r', 1, 2), originNavigable: true, destNavigable: false };
  const isolatedReach = checkGraph({ classes, relations: [oneWay] }).filter(item => item.ruleCode === 'G05');
  assert.equal(isolatedReach.length, 3);
  assert.deepEqual(checkGraph({ classes, relations: [relation('r', 1, 2)] }).filter(item => item.ruleCode === 'G04'), []);
});
test('G02/G03: undirected connectivity, small-diagram exception, no duplicate isolation', () => {
  for (const classes of [[], [node(1)]]) assert.deepEqual(checkGraph({ classes, relations: [] }), []);
  const findings = checkGraph({ classes: [node(1), node(2), node(3), node(4), node(5)], relations: [relation('a', 2, 1), relation('b', 4, 3)] });
  assert.deepEqual(findings.map(item => item.ruleCode), ['G03', 'G03', 'G02']);
  assert.ok(findings.every(item => item.severity === 'warning'));
});
test('a single class still reports duplicate attributes and incorrect types across different projects with no AI', async () => {
  const first = { classes: [node(1, 'Cliente', [
    { name: 'Nombre', type: 'String' }, { name: 'nombre', type: 'Int' }, { name: 'fecha', type: 'Int' },
  ])], relations: [] };
  const second = { classes: [node(1, 'Producto', [
    { name: 'codigo', type: 'String' }, { name: 'codigo', type: 'String' },
  ])], relations: [] };
  const diagrams = new Map([[1, first], [2, second]]);
  const coordinator = new ValidationCoordinator({
    readDiagram: async id => diagrams.get(id),
    readCached: async () => null,
    save: async () => {},
  }, async () => {}, async () => { throw new Error('IA no disponible'); });
  try {
    const [a, b] = await Promise.all([coordinator.current(1, 1), coordinator.current(2, 1)]);
    assert.deepEqual(a.notices.map(n => n.ruleCode), ['R05', 'R08']);
    assert.deepEqual(b.notices.map(n => n.ruleCode), ['R05']);
    assert.match(a.notices[0]!.title, /nombre/);
    assert.match(b.notices[0]!.title, /codigo/);
    assert.equal(a.notices[0]?.projectId, '1');
    assert.equal(b.notices[0]?.projectId, '2');
    await tick();
    assert.equal((await coordinator.current(1, 1)).status, 'partial');
    assert.deepEqual((await coordinator.current(1, 1)).notices.map(n => n.ruleCode), ['R05', 'R08']);
  } finally { coordinator.dispose(); }
});

test('parsing and shared UI projection ignore layout and preserve meaning', () => {
  const diagram = { classes: [node(2), node(1)], relations: [relation('z', 1, 2)], position: { x: 20 } };
  const parsed = parseDiagram(JSON.stringify(diagram));
  const key = currentDiagramKey(diagram.classes.map(item => ({ ...item, attributes: item.attributes.map(attribute => `${attribute.name}: ${attribute.type}`) })), diagram.relations);
  assert.equal(key, diagramKey(parsed));
  assert.equal(hash(key), hash(diagramKey(parseDiagram({ ...diagram, position: { x: 999 } }))));
  assert.throws(() => parseDiagram({ classes: [node(1), node(1)], relations: [] }));
  assert.throws(() => parseDiagram({ classes: Array.from({ length: 501 }, (_, i) => node(i + 1)), relations: [] }));
});
test('the editor accepts results for saved diagrams with UML metadata and association classes', () => {
  const classes = [
    { ...node(1, ' Cliente '), methods: [{ name: 'guardar', returns: 'Boolean' }, { name: 'borrar', returns: '' }], stereotype: ' entidad ', abstract: false },
    { ...node(2, 'Pedido'), stereotype: ' ' },
  ];
  const link = {
    ...relation('r1', 1, 2, 'asociacion', '0..*', '1..*'),
    originRole: ' cliente ', destRole: ' ', originNavigable: false, destNavigable: true,
    associationClass: { name: ' Compra ', attributes: [{ name: ' fecha ', type: ' Date ' }] },
  };
  const editorClasses = classes.map(item => ({
    ...item, attributes: item.attributes.map(a => a.name + ': ' + a.type),
    methods: item.methods?.map(m => m.name + '(): ' + m.returns),
  }));
  for (const rel of [link, { ...link, type: ' asociacion ', associationClass: undefined }]) {
    assert.equal(currentDiagramKey(editorClasses, [rel]), diagramKey(parseDiagram({ classes, relations: [rel] })));
  }
});

test('S01-S05: bounded candidates and rejection of invented references', () => {
  const diagram: Diagram = { classes: [node(1, 'Cliente', [{ name: 'domicilio', type: 'String' }, { name: 'direccion_envio', type: 'String' }])], relations: [] };
  const context = selectSemanticContext(diagram);
  assert.equal(context.classes.length, 1);
  assert.equal(selectSemanticContext({ classes: [node(1)], relations: [] }).classes.length, 0);
  const suggestion = { ruleCode: 'S02', title: 'Revisar direcciones', explanation: 'Pueden tener usos distintos.', recommendation: 'Confirma el significado.', certainty: 'low', references: [{ kind: 'attribute', displayId: 1, name: 'domicilio', id: null }] };
  assert.equal(parseSemanticResponse({ suggestions: [suggestion] }, context)[0]?.severity, 'recommendation');
  assert.throws(() => parseSemanticResponse({ suggestions: [{ ...suggestion, references: [{ kind: 'class', displayId: 999 }] }] }, context));
  assert.throws(() => parseSemanticResponse({ suggestions: [{ ...suggestion, ruleCode: 'R05' }] }, context));
  const large = selectSemanticContext({ classes: Array.from({ length: 40 }, (_, i) => node(i + 1, 'Cliente', Array.from({ length: 30 }, (_, j) => ({ name: `${j}${'x'.repeat(180)}`, type: 'String' })))), relations: [] });
  assert.ok(large.truncated); assert.ok(JSON.stringify(large.classes).length < 25000);
});
test('orchestration: coalescing, layout cache, partial failure and UI contract', async () => {
  let diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }]), node(2)], relations: [] };
  let calls = 0;
  const saves: ValidationResult[] = [];
  const coordinator = new ValidationCoordinator({ readDiagram: async () => diagram, readCached: async () => null, save: async result => { saves.push(result); } }, async () => {}, async () => { calls++; throw new Error('unavailable'); });
  await Promise.all([coordinator.current(1, 1), coordinator.current(1, 2), coordinator.current(1, 3)]);
  await tick();
  const result = await coordinator.current(1, 1);
  assert.equal(calls, 1); assert.equal(result.status, 'partial'); assert.equal(result.notices.length, 2);
  assert.equal(parseLiveResult(result, '1').notices.length, 2);
  assert.throws(() => parseLiveResult(result, '2'));
  coordinator.schedule(1, 1, { ...diagram, layout: 'changed' });
  await coordinator.current(1, 1); assert.equal(calls, 1);
  diagram = { classes: [node(1)], relations: [] };
  coordinator.schedule(1, 1, diagram); await coordinator.current(1, 1); await tick();
  assert.equal((await coordinator.current(1, 1)).status, 'ready');
  assert.ok(saves.length >= 2);
  coordinator.dispose();
});
test('orchestration: a late semantic response cannot replace a newer snapshot', async () => {
  let diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }])], relations: [] };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const published: ValidationResult[] = [];
  const coordinator = new ValidationCoordinator({ readDiagram: async () => diagram, readCached: async () => null, save: async () => {} }, async result => { published.push(result); }, async () => { await pending; return []; });
  const first = await coordinator.current(1, 1); await tick();
  diagram = { classes: [node(1)], relations: [] };
  coordinator.schedule(1, 1, diagram);
  const second = await coordinator.current(1, 1); release(); await tick();
  assert.notEqual(first.snapshotId, second.snapshotId);
  assert.equal(published.filter(item => item.snapshotId === first.snapshotId && item.status !== 'loading').length, 0);
  coordinator.dispose();
});
test('500 classes / 2000 edges run without recursion overflow', () => {
  const classes = Array.from({ length: 500 }, (_, i) => node(i + 1));
  const relations = Array.from({ length: 2000 }, (_, i) => relation(String(i), i % 499 + 1, i % 499 + 2, i < 499 ? 'herencia' : 'asociacion'));
  const start = performance.now();
  checkRules({ classes, relations }); checkGraph({ classes, relations });
  const elapsed = performance.now() - start;
  console.log(`Deterministic engine benchmark: ${elapsed.toFixed(1)} ms (500 classes, 2000 relations)`);
  assert.ok(elapsed < 1500);
});

test('persistent complete results avoid another semantic request after restart', async () => {
  const diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }])], relations: [] };
  let saved: ValidationResult | null = null;
  const repository = { readDiagram: async () => diagram, readCached: async () => saved, save: async (result: ValidationResult) => { saved = result; } };
  let calls = 0;
  const analyzer = async () => { calls++; return []; };
  const first = new ValidationCoordinator(repository, async () => {}, analyzer);
  await first.current(1, 1); await tick(); first.dispose();
  const second = new ValidationCoordinator(repository, async () => {}, analyzer);
  assert.equal((await second.current(1, 1)).status, 'ready');
  assert.equal(calls, 1);
  second.dispose();
});

test('semantic concurrency is bounded and excess work preserves deterministic findings', async () => {
  const diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }]), node(2)], relations: [] };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const coordinator = new ValidationCoordinator({ readDiagram: async () => diagram, readCached: async () => null, save: async () => {} }, async () => {}, async () => { calls++; await pending; return []; });
  try {
    for (let id = 1; id <= 5; id++) await coordinator.current(id, 1);
    await tick();
    assert.equal(calls, 4);
    const excess = await coordinator.current(5, 1);
    assert.equal(excess.status, 'partial'); assert.equal(excess.notices.length, 2);
    release(); await tick();
    assert.equal((await coordinator.current(1, 1)).status, 'ready');
  } finally { release(); coordinator.dispose(); }
});

test('storage failure is reported as partial without losing rule findings', async () => {
  const coordinator = new ValidationCoordinator({ readDiagram: async () => ({ classes: [node(1), node(2)], relations: [] }), readCached: async () => null,
    save: async () => { throw new Error('database unavailable'); } }, async () => {}, async () => []);
  await coordinator.current(1, 1);
  await tick();
  const result = await coordinator.current(1, 1);
  assert.equal(result.status, 'partial'); assert.equal(result.notices.length, 2);
  assert.match(result.message, /guardar/);
  coordinator.dispose();
});

test('association class persists in the review key and normal forms produce conditional recommendations', () => {
  const classes = [node(1, 'Producto', [{name:'categoriaNombre',type:'String'},{name:'tags',type:'String[]'}]),
    node(2, 'Categoria', [{name:'nombre',type:'String'}])];
  const link = { ...relation('r',1,2,'asociacion','*','2..4'), associationClass: {
    name:'Clasificación', attributes:[{name:'nombreCategoria',type:'String'}] } };
  const diagram = parseDiagram({classes, relations:[link]});
  const codes = checkRules(diagram).map(f => f.ruleCode);
  for (const code of ['1FN','2FN','3FN']) assert.ok(codes.includes(code));
  assert.ok(!codes.includes('R04'));
  assert.equal(diagramKey(diagram), currentDiagramKey(classes.map(c => ({...c,attributes:c.attributes.map(a=>a.name+': '+a.type)})),[link]));
  const legacy = parseDiagram({classes,relations:[relation('legacy',1,2,'asociacion','*','2..4')]});
  assert.equal(legacy.relations[0]?.associationClass?.name,'ProductoCategoria');
  const clean = { ...link, associationClass:{ name:'Clasificación',attributes:[{name:'fecha',type:'Date'}] } };
  assert.ok(!checkRules({classes,relations:[clean]}).some(f=>f.ruleCode==='2FN'));
});

test('G02 triggers a bounded AI review; options target real classes and protect existing relationships', () => {
  const raw = {classes:[node(1,'Cliente'),node(2,'Pedido'),node(3,'Borrador')],relations:[],nextDisplayId:4};
  const context = selectSemanticContext(raw);
  assert.deepEqual(context.isolated,[1,2,3]);
  const option = {kind:'connect',isolatedId:2,from:2,to:1,type:'asociacion',originCard:'*',destCard:'1',verb:'pertenece',reason:'Un pedido pertenece a un cliente.'};
  const options = isolationFindings([option, {...option,to:999}, {...option,to:2}, {...option,originCard:'5..1'}, {kind:'delete',isolatedId:3,reason:'Borrador redundante.'}],context);
  assert.deepEqual(options.map(o=>o.proposal?.kind),['connect','delete']);
  const [keep] = isolationFindings([{kind:'keep',isolatedId:3,reason:'Falta contexto para establecer su función.'}],context);
  assert.equal(keep?.ruleCode,'S05'); assert.equal(keep?.proposal,undefined);
  const linked = applyIsolation(raw, options[0]!.proposal, 'link1');
  assert.equal(parseDiagram(linked.updated).relations[0]?.toDisplayId,1);
  assert.throws(()=>applyIsolation(linked.updated,options[0]!.proposal,'link2'));
  const removed = applyIsolation(linked.updated,options[1]!.proposal,'unused');
  assert.deepEqual(parseDiagram(removed.updated).classes.map(c=>c.displayId),[1,2]);
  const self = {...raw,relations:[relation('self',3,3)]};
  assert.ok(selectSemanticContext(self).isolated?.includes(3));
  assert.throws(()=>applyIsolation(self,options[1]!.proposal,'unused'));
});

test('a semantic attribute correction targets the exact saved field and preserves editor data', () => {
  const raw = { classes: [{...node(1, 'Cliente', [{ name:'nombre', type:'Int' }, { name:'id', type:'Int' }]),
    position: { x:50, y:20 }, methods: [{ name:'buscar', returns:'Int' }] }], relations: [] };
  const context = selectSemanticContext(parseDiagram(raw));
  const [notice] = parseSemanticResponse({ suggestions: [{
    ruleCode:'S02', title:'Revisar tipo', explanation:'El nombre suele ser texto.', recommendation:'Usa String.',
    certainty:'high', references:[{ kind:'attribute', displayId:1, name:'nombre' }], suggestedType:'String', relationChange:null,
  }] }, context);
  const proposal = notice?.proposal;
  assert.equal(proposal?.kind, 'attribute-review');
  if (!proposal || proposal.kind !== 'attribute-review') throw new Error('Propuesta ausente');
  const changed = applyReview(JSON.stringify(raw), proposal, 'change-type').updated;
  assert.deepEqual(changed.classes, [{ ...raw.classes[0], attributes:[{name:'nombre',type:'String'},{name:'id',type:'Int'}] }]);
  assert.throws(() => applyReview(changed, proposal, 'remove-attribute'));
  const removed = applyReview(raw, proposal, 'remove-attribute').updated;
  assert.deepEqual(removed.classes, [{...raw.classes[0], attributes:[{name:'id',type:'Int'}]}]);
});

test('relation suggestions validate the references and reject cycles or loss of association data', () => {
  const raw = {classes:[node(1),node(2)], relations:[relation('r',1,2), relation('back',2,1,'herencia','','')]};
  const refs = [{kind:'relation',id:'r'}] as const;
  const proposal = buildReviewProposal(raw,'S03',[...refs],null,{id:'r',type:'herencia'});
  if (!proposal || proposal.kind !== 'relation-review') throw new Error('Propuesta ausente');
  assert.throws(() => applyReview(raw,proposal,'edit-relation'), /ciclo/);
  assert.equal(buildReviewProposal(raw,'S03',[...refs],null,{id:'back',type:'agregacion'}),undefined);
  const association = buildReviewProposal(raw,'S03',[...refs],null,{id:'r',type:'asociacion',originCard:'*',destCard:'1..*'});
  if (!association || association.kind !== 'relation-review') throw new Error('Propuesta ausente');
  const changed = applyReview(raw,association,'edit-relation').updated;
  assert.ok(parseDiagram(changed).relations.find(r => r.id === 'r')?.associationClass);
  assert.equal(buildReviewProposal(parseDiagram(changed),'S03',[...refs],null,{id:'r',type:'herencia'}),undefined);
});

test('a decided G02 and its alternatives stay hidden during a retry and after restart', async () => {
  const diagram = { classes:[node(1),node(2)], relations:[] };
  const closed = { ids: [] as string[], isolated: [] as number[] };
  const repository = { readDiagram: async () => diagram, readCached: async () => null,
    readClosed: async () => closed, save: async () => {} };
  const published: ValidationResult[] = [];
  const analyzer = async () => isolationFindings([{kind:'delete',isolatedId:2,reason:'Borrador redundante.'}], selectSemanticContext(diagram));
  const makeCoordinator = () => new ValidationCoordinator(repository, async result => { published.push(result); }, analyzer);
  const coordinator = makeCoordinator();
  await coordinator.current(1, 1);
  await tick();
  const initial = await coordinator.current(1, 1);
  const warning = initial.notices.find(n => n.ruleCode === 'G02' && n.affected.some(ref=>ref.kind==='class' && ref.displayId===2));
  assert.ok(warning);
  assert.ok(initial.notices.some(n => n.ruleCode === 'S04'));
  coordinator.resolveNotices(1, [warning.id], 2);
  assert.equal(published.at(-1)?.notices.length, 1);
  coordinator.dispose();

  closed.ids.push(warning.id);
  closed.isolated.push(2);
  const restarted = makeCoordinator();
  try {
    const loading = await restarted.current(1, 1);
    assert.equal(loading.notices.length, 1);
    await tick();
    const complete = await restarted.current(1, 1);
    assert.deepEqual(complete.notices.map(n=>n.affected), [[{kind:'class',displayId:1}]]);
  } finally { restarted.dispose(); }
});

test('R08 recommends exact types for dates and money, and floating point for approximate measurements', () => {
  const attributes = [
    {name:'fecha', type:'Int'}, {name:'fechaHoraRegistro', type:'String'},
    {name:'precio_unitario', type:'Float'}, {name:'monto', type:'String'}, {name:'total', type:'Double'},
    {name:'temperatura', type:'String'}, {name:'id_cliente', type:'Int'},
    {name:'monto_centavos', type:'Long'}, {name:'fecha_epoch', type:'Long'},
    {name:'fechaEmision', type:'DATE'}, {name:'precioOferta', type:'NUMERIC(12,2)'},
    {name:'latitud', type:'REAL'}, {name:'importeBruto', type:'BigDecimal'},
    {name:'costo', type:'Dinero'}, {name:'cantidad_productos', type:'Int'},
  ];
  const diagram = {classes:[node(1,'NotaVenta',attributes)],relations:[]};
  const findings = checkRules(diagram).filter(f => f.ruleCode === 'R08');
  assert.deepEqual(findings.map(f => f.proposal?.kind === 'attribute-review' && [f.proposal.name, f.proposal.suggestedType]), [
    ['fecha','Date'], ['fechaHoraRegistro','DateTime'], ['precio_unitario','Decimal'],
    ['monto','Decimal'], ['total','Decimal'], ['temperatura','Double'],
  ]);
  const proposal = findings[0]?.proposal;
  if (proposal?.kind !== 'attribute-review') throw new Error('Falta la propuesta para fecha');
  assert.match(findings[0]!.recommendation, /Date/);
  const changed = parseDiagram(applyReview(diagram, proposal, 'change-type').updated);
  assert.equal(changed.classes[0]?.attributes[0]?.type,'Date');
  assert.equal(checkRules(changed).some(f => f.ruleCode === 'R08' && f.affected.some(ref=>ref.kind==='attribute' && ref.name==='fecha')), false);
  assert.deepEqual(checkRules({classes:[node(1,'Inventario',[{name:'total',type:'Int'}])],relations:[]}), []);
});

test('AI cannot replace deterministic type advice or valid IDs with a conflicting String action', () => {
  const context = selectSemanticContext({classes:[node(1,'NotaVenta',[
    {name:'fecha',type:'Int'}, {name:'precio',type:'Double'}, {name:'id_venta',type:'Long'},
    {name:'nombre',type:'Int'}, {name:'campo',type:'Int'},
  ])],relations:[]});
  const suggest = (name: string, suggestedType='String') => ({
    ruleCode:'S02',title:'Revisar campo',explanation:'Tipo inusual.',recommendation:'Revisa el campo.',
    certainty:'medium',references:[{kind:'attribute',displayId:1,name}],suggestedType,
  });
  const findings = parseSemanticResponse({suggestions:[
    suggest('fecha'), suggest('precio'), suggest('id_venta'), suggest('nombre'), suggest('campo','Date o String'),
  ]},context);
  assert.deepEqual(findings.map(f => f.proposal?.kind === 'attribute-review' && [f.proposal.name,f.proposal.suggestedType]),[
    ['nombre','String'], ['campo',undefined],
  ]);
});

test('G03 supplies unlabeled groups for semantic review and only applies links across components', () => {
  const diagram = { classes: [node(1,'Cliente'),node(2,'Dirección'),node(3,'NotaVenta'),node(4,'Pago')],
    relations: [relation('r1',1,2),relation('r2',3,4)] };
  const context = selectSemanticContext(diagram);
  assert.deepEqual(context.components, [{id:1,members:[1,2],size:2},{id:3,members:[3,4],size:2}]);
  assert.deepEqual(context.relations.map(r=>r.id), ['r1','r2']);
  assert.deepEqual(context.isolated, []);
  const link = {kind:'bridge',componentId:1,from:1,to:3,type:'asociacion',fromPerTo:'1',toPerFrom:'0..*',
    verb:'realiza',reason:'Si cada venta corresponde a un cliente, el cliente puede tener varias ventas.'};
  const options = isolationFindings([
    {...link,to:2}, {...link,componentId:8}, {...link,to:999}, link,
    {...link,componentId:3,from:3,to:1,fromPerTo:'0..*',toPerFrom:'1'},
  ],context);
  assert.equal(options.length,1);
  const [corrected] = isolationFindings([{...link,fromPerTo:'0..*',toPerFrom:'1'}],context);
  assert.equal(corrected?.proposal?.kind === 'bridge' && corrected.proposal.originCard,'1');
  assert.equal(corrected?.proposal?.kind === 'bridge' && corrected.proposal.destCard,'0..*');
  const result = applyIsolation(diagram,options[0]?.proposal,'r3');
  const updated = parseDiagram(result.updated);
  assert.equal(updated.relations.length,3);
  assert.equal(updated.relations.find(r=>r.id==='r3')?.originCard,'1');
  assert.equal(updated.relations.find(r=>r.id==='r3')?.destCard,'0..*');
  assert.equal(checkGraph(updated).some(n=>n.ruleCode==='G03'),false);
  assert.throws(()=>applyIsolation(result.updated,options[0]?.proposal,'r4'));
});

test('R09 identifies and repairs saved sales multiplicities without changing relation orientation or verb', () => {
  const classes = [node(1,'Cliente'),node(2,'NotaVenta')];
  for (const original of [
    {...relation('r',1,2,'asociacion','0..*','1'),verb:'realiza'},
    {...relation('r',2,1,'asociacion','1','0..*'),verb:'pertenece a'},
  ]) {
    const diagram = {classes,relations:[original]};
    const notice = checkRules(diagram).find(n=>n.ruleCode==='R09');
    assert.equal(notice?.proposal?.kind,'relation-review');
    if (notice?.proposal?.kind !== 'relation-review') throw new Error('Falta la corrección');
    const updated = parseDiagram(applyReview(diagram,notice.proposal,'edit-relation').updated);
    assert.deepEqual(updated.relations[0], {...original,originCard:original.destCard,destCard:original.originCard});
    assert.equal(checkRules(updated).some(n=>n.ruleCode==='R09'), false);
  }

  const valid = {classes,relations:[{...relation('r',1,2,'asociacion','0..1','0..*'),verb:'realiza'}]};
  const context = selectSemanticContext(valid);
  const suggestions = [{ruleCode:'S03',title:'Cambiar multiplicidades',explanation:'Prueba de una respuesta invertida',
    recommendation:'Intercambia los límites.',certainty:'high',references:[{kind:'relation',id:'r'}],
    relationChange:{id:'r',type:'asociacion',originCard:'0..*',destCard:'0..1'}}];
  assert.deepEqual(parseSemanticResponse({suggestions},context),[]);
  assert.throws(() => applyReview(valid,{kind:'relation-review',currentType:'asociacion',...suggestions[0]!.relationChange},'edit-relation'), /invertidas/);

  const isolated = {classes,relations:[]};
  const link = {kind:'connect',isolatedId:1,from:1,to:2,type:'asociacion',originCard:'*',destCard:'1',verb:'realiza'};
  assert.deepEqual(parseDiagram(applyIsolation(isolated,link,'new').updated).relations[0],
    {...relation('new',1,2,'asociacion','1','*'),verb:'realiza'});
});
