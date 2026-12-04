import { applyReview, buildReviewProposal } from '../src/validation/review-options.js';
import {applyIsolation, isolationFindings} from '../src/validation/isolation.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { parseDiagram, diagramKey, hash } from '../src/validation/diagram.js';
import { checkRules, multiplicity } from '../src/validation/rules.js';
import { checkGraph } from '../src/validation/graph.js';
import { parseSemanticResponse, selectSemanticContext } from '../src/validation/semantic.js';
import { previousCatalogVersions, ValidationCoordinator } from '../src/validation/coordinator.js';
import { applyNewRelation } from '../src/validation/missing-associations.js';
import type { Diagram, ValidationResult } from '../src/validation/types.js';
import { currentDiagramKey, parseLiveResult } from '../../diagramadoria/src/features/validation/live.js';

const node = (displayId: number, name = `Clase${displayId}`, attributes = [{ name: 'id', type: 'Int' }]) => ({ displayId, name, attributes });
const relation = (id: string, fromDisplayId: number, toDisplayId: number, type = 'asociacion', originCard = '1', destCard = '*') => ({ id, fromDisplayId, toDisplayId, type, originCard, destCard, verb: '' });
const tick = () => new Promise(resolve => setTimeout(resolve, 15));

test('La descripción guardada se usa en la revisión semántica y conserva la clave del editor', async () => {
  const diagram = { classes: [node(1, 'Prestamo')], relations: [] };
  let description = 'Cada préstamo incluye al menos un ejemplar.';
  const saved: ValidationResult[] = [];
  const described: string[] = [];
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const coordinator = new ValidationCoordinator({
    readProject: async () => ({ diagram, description }),
    readCached: async () => null,
    save: async result => { saved.push(result); },
  }, async () => {}, async context => {
    described.push(context.projectDescription!);
    if (described.length === 1) await pending;
    return [];
  });
  try {
    const first = await coordinator.current(1, 1);
    await tick();
    description = 'Se permite crear un borrador sin ejemplares.';
    coordinator.schedule(1, 1, { diagram, description });
    const second = await coordinator.current(1, 1);
    await tick();
    release();
    await tick();
    assert.equal(first.diagramKey, second.diagramKey);
    assert.notEqual(first.snapshotId, second.snapshotId);
    assert.equal(parseLiveResult(saved[0], '1').diagramKey, first.diagramKey);
    assert.deepEqual(saved.map(result => result.snapshotId), [second.snapshotId]);
    assert.deepEqual(described, ['Cada préstamo incluye al menos un ejemplar.', description]);
  } finally {
    release();
    coordinator.dispose();
  }
});

test('R10 permite aplicar ambas asociaciones de venta tras cerrar los avisos anteriores', async () => {
  let stored = {
    classes: [node(4, 'cliente'), node(5, 'notaVenta', [{ name: 'monto', type: 'Float' }]),
      node(6, 'producto'), node(7, 'categoría')],
    relations: [relation('v', 4, 5, 'asociacion', '0..1', '0..*')],
    showGrid: true,
  };
  const diagram = parseDiagram(stored);
  const reviewed = checkRules(diagram).find(item => item.ruleCode === 'R08')!;
  const closedId = hash('13:' + hash(diagramKey(diagram)) + ':' + previousCatalogVersions()[0] + ':' + hash(JSON.stringify(reviewed)));
  const repo = {
    readProject: async () => ({ diagram: stored }), readCached: async () => null, save: async () => {},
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
      return applyNewRelation(stored, proposal!, id);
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
    assert.throws(() => applyNewRelation(second.updated, sale!.proposal!, 'duplicate'));
  } finally { coordinator.dispose(); }
});

test('Un detalle de venta existente cubre la relación y la IA puede sugerir otros vínculos faltantes', () => {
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

test('R07: revisa las multiplicidades de Categoría y Producto en ambos sentidos de dibujo', () => {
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

test('R07: propone una recomendación contextual para asociaciones uno a uno, opcionales y muchos a muchos', () => {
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

test('R01: valida multiplicidades, valores predeterminados y enteros grandes', () => {
  for (const value of ['', '1', '*', '0..*', '1..5', '999999999999999999999']) assert.ok(multiplicity(value), value);
  for (const value of ['3..1', '-1..*', '1.5', 'uno', '1..', '*..*']) assert.equal(multiplicity(value), null, value);
  assert.equal(checkRules({ classes: [node(1), node(2, 'Otra Clase', [])], relations: [relation('r', 1, 2, 'herencia', 'invalid')] }).length, 0);
});
test('R02/R03/R04: detecta tipos inválidos y extremos ausentes y revisa relaciones muchos a muchos', () => {
  const findings = checkRules({ classes: [node(1), node(2)], relations: [relation('bad', 1, 99, 'xyz'), relation('many', 1, 2, 'asociacion', '*', '2..*')] });
  assert.deepEqual(findings.map(item => item.ruleCode), ['R02', 'R03', 'R04']);
  assert.equal(findings[2]?.severity, 'recommendation');
  assert.ok(findings.every(item => item.explanation && item.recommendation));
});
test('R05: agrupa duplicados, ignora acentos y compara atributos dentro de cada clase', () => {
  // Esperamos un aviso por las tres clases con el mismo nombre y otro por Nombre y nombre en una clase.
  const findings = checkRules({ classes: [node(1, 'Dirección', [{ name: 'Nombre', type: 'String' }, { name: 'nombre', type: 'String' }]), node(2, 'direccion'), node(3, 'DIRECCION'), node(4)], relations: [] });
  assert.equal(findings.length, 2);
  assert.equal(findings[0]?.affected.length, 3);
  // Dos clases distintas pueden tener un atributo id cada una.
  assert.equal(checkRules({ classes: [node(1), node(2)], relations: [] }).length, 0);
});

test('R11 sugiere quitar solo el atributo repetido de la subclase', () => {
  const nombre = { name: 'nombre', type: 'String' };
  const idCliente = { name: 'id_cliente', type: 'Int' };
  const stored = {
    classes: [node(5, 'usuario', [{ name: 'id_usuario', type: 'Int' }, nombre]),
      { ...node(6, 'cliente', [idCliente, nombre]), position: { x: 20, y: 30 } }],
    relations: [relation('herencia', 6, 5, 'herencia')],
  };
  const findings = checkRules(parseDiagram(stored));
  assert.deepEqual(findings.map(finding => finding.ruleCode).sort(), ['R11', 'R12']);
  const notice = findings.find(finding => finding.ruleCode === 'R11');
  assert.equal(notice!.severity, 'recommendation');
  assert.match(notice!.explanation, /cliente\.nombre: String.*usuario\.nombre: String/);
  assert.deepEqual(notice!.affected, [
    { kind: 'attribute', displayId: 6, name: 'nombre' },
    { kind: 'attribute', displayId: 5, name: 'nombre' },
  ]);
  const proposal = notice!.proposal;
  assert.ok(proposal?.kind === 'attribute-review');
  const { updated, change } = applyReview(JSON.stringify(stored), proposal, 'remove-attribute');
  assert.deepEqual(updated.classes, [stored.classes[0], { ...stored.classes[1], attributes: [idCliente] }]);
  assert.deepEqual(updated.relations, stored.relations);
  assert.deepEqual(change, { changeType: 'edit_element', diagramData: { displayId: 6, attributes: [idCliente] } });
  assert.deepEqual(checkRules(parseDiagram(updated)).map(finding => finding.ruleCode), ['R12']);
});

test('R11 reconoce la herencia indirecta y deja las coincidencias ambiguas para revisión manual', () => {
  const name = { name: 'nombre', type: 'String' };
  const classes = [node(1, 'Persona', [name]), node(2, 'Usuario', []), node(3, 'Afiliado', []),
    node(4, 'Cliente', [name]), node(5, 'Proveedor', [{ ...name, type: 'Int' }])];
  const relations = [relation('a', 2, 1, 'herencia'), relation('b', 3, 1, 'herencia'),
    relation('c', 4, 2, 'herencia'), relation('d', 4, 3, 'herencia'), relation('e', 5, 1, 'asociacion')];
  const notices = checkRules({ classes, relations }).filter(f => f.ruleCode === 'R11');
  assert.equal(notices.length, 1);
  assert.equal(notices[0]!.affected.length, 2);
  assert.ok(notices[0]!.proposal);
  relations[4] = relation('e', 5, 1, 'herencia');
  const mismatch = checkRules({ classes, relations }).find(f => f.title.includes('Proveedor.nombre'));
  assert.match(mismatch!.explanation, /Proveedor\.nombre: Int.*Persona\.nombre: String/);
  assert.equal(mismatch!.proposal, undefined);
  relations.push(relation('cycle', 1, 2, 'herencia'));
  assert.ok(checkGraph({ classes, relations }).some(f => f.ruleCode === 'G01'));
  assert.ok(!checkRules({ classes, relations }).some(f => f.ruleCode === 'R11'));
});
test('R12 detecta identificadores técnicos propios en la subclase y conserva los de negocio', () => {
  const matricula = { name: 'matricula', type: 'String' };
  const department = { name: 'id_departamento', type: 'Int' };
  const raw = {
    classes: [node(3, 'usuario', [{ name: 'id_usuario', type: 'Int' }]),
      node(4, 'estudiante', [{ name: 'id_estudiante', type: 'Int' }, matricula, department])],
    relations: [relation('r', 4, 3, 'herencia')],
  };
  const [notice] = checkRules(parseDiagram(raw));
  assert.equal(notice?.ruleCode, 'R12');
  assert.match(notice!.explanation, /estudiante\.id_estudiante.*usuario\.id_usuario/);
  assert.match(notice!.recommendation, /clave primaria y foránea/);
  assert.deepEqual(notice!.affected, [
    { kind: 'attribute', displayId: 4, name: 'id_estudiante' },
    { kind: 'attribute', displayId: 3, name: 'id_usuario' },
  ]);
  assert.ok(notice?.proposal?.kind === 'attribute-review');
  const { updated } = applyReview(raw, notice.proposal, 'remove-attribute');
  assert.deepEqual(updated.classes, [raw.classes[0], { ...raw.classes[1], attributes: [matricula, department] }]);
  assert.deepEqual(checkRules(parseDiagram(updated)), []);

  const [shared] = checkRules({ ...raw, classes: [raw.classes[0]!, node(4, 'estudiante', raw.classes[0]!.attributes)] });
  assert.equal(shared?.ruleCode, 'R11');
  assert.match(shared!.recommendation, /clave primaria y foránea/);
  assert.equal(shared?.proposal, undefined);
  assert.deepEqual(checkRules({ ...raw, relations: [relation('r', 4, 3, 'asociacion')] }), []);
});

test('R12 rastrea el identificador heredado hasta la clase base y deja las claves dudosas para revisión', () => {
  const classes = [node(1, 'Persona', [{ name: 'personaId', type: 'Int' }]),
    node(2, 'Usuario', [{ name: 'idUsuario', type: 'Int' }]),
    node(3, 'Estudiante', [{ name: 'estudianteId', type: 'UUID' }]),
    node(4, 'Miembro', [{ name: 'id_miembro', type: 'Int' }])];
  const relations = [relation('r1', 2, 1, 'herencia'), relation('r2', 3, 2, 'herencia')];
  const findings = checkRules({ classes, relations }).filter(f => f.ruleCode === 'R12');
  assert.equal(findings.length, 2);
  assert.match(findings[1]!.explanation, /Estudiante\.estudianteId.*Persona\.personaId/);
  assert.equal(findings[1]!.proposal, undefined);
  relations.push(relation('r3', 3, 4, 'herencia'));
  const ambiguous = checkRules({ classes, relations }).find(f => f.title.endsWith('estudianteId'));
  assert.equal(ambiguous?.affected.length, 3);
  assert.equal(ambiguous?.proposal, undefined);
});

test('G01: muestra la ruta del ciclo, separa tipos de relación y advierte sobre ciclos de composición', () => {
  const classes = [node(1), node(2), node(3)];
  const cycle = checkGraph({ classes, relations: [relation('a', 1, 2, 'herencia'), relation('b', 2, 3, 'herencia'), relation('c', 3, 1, 'herencia')] });
  assert.equal(cycle.length, 1); assert.match(cycle[0]!.explanation, /1 → 2 → 3 → 1/);
  assert.equal(cycle[0]!.affected.length, 6);
  assert.equal(checkGraph({ classes, relations: [relation('a', 1, 2, 'herencia'), relation('b', 2, 1, 'asociacion')] }).filter(item => item.ruleCode === 'G01').length, 0);
  assert.equal(checkGraph({ classes: [node(1)], relations: [relation('self', 1, 1, 'composicion')] })[0]?.severity, 'warning');
});
test('G04/G05: revisa la navegabilidad explícita y conserva los diagramas anteriores sin dirección', () => {
  const classes = [node(1, 'Cliente'), node(2, 'Pedido'), node(3, 'Producto')];
  const none = { ...relation('r', 1, 2), originNavigable: false, destNavigable: false };
  assert.deepEqual(checkGraph({ classes, relations: [none] }).map(item => item.ruleCode), ['G04', 'G05', 'G05', 'G05', 'G03', 'G02']);
  const oneWay = { ...relation('r', 1, 2), originNavigable: true, destNavigable: false };
  const isolatedReach = checkGraph({ classes, relations: [oneWay] }).filter(item => item.ruleCode === 'G05');
  assert.equal(isolatedReach.length, 3);
  assert.deepEqual(checkGraph({ classes, relations: [relation('r', 1, 2)] }).filter(item => item.ruleCode === 'G04'), []);
});
test('G02/G03: revisa la conectividad sin dirección, contempla diagramas pequeños y evita avisos repetidos', () => {
  for (const classes of [[], [node(1)]]) assert.deepEqual(checkGraph({ classes, relations: [] }), []);
  const findings = checkGraph({ classes: [node(1), node(2), node(3), node(4), node(5)], relations: [relation('a', 2, 1), relation('b', 4, 3)] });
  assert.deepEqual(findings.map(item => item.ruleCode), ['G03', 'G03', 'G02']);
  assert.ok(findings.every(item => item.severity === 'warning'));
});
test('Una sola clase genera avisos por atributos repetidos y tipos incorrectos en proyectos distintos sin IA', async () => {
  // La prueba prepara dos diagramas de ejemplo y los guarda en memoria.
  const first = { classes: [node(1, 'Cliente', [
    { name: 'Nombre', type: 'String' }, { name: 'nombre', type: 'Int' }, { name: 'fecha', type: 'Int' },
  ])], relations: [] };
  const second = { classes: [node(1, 'Producto', [
    { name: 'codigo', type: 'String' }, { name: 'codigo', type: 'String' },
  ])], relations: [] };
  const diagrams = new Map([[1, first], [2, second]]);
  // El coordinador lee los ejemplos del mapa y recibe un fallo simulado de la IA.
  const coordinator = new ValidationCoordinator({
    readProject: async id => ({ diagram: diagrams.get(id) }),
    readCached: async () => null,
    save: async () => {},
  }, async () => {}, async () => { throw new Error('IA no disponible'); });
  try {
    const [resultadoCliente, resultadoProducto] = await Promise.all([
      coordinator.current(1, 1),
      coordinator.current(2, 1),
    ]);
    // Comprobamos los códigos esperados, el atributo señalado y el proyecto de cada aviso.
    assert.deepEqual(resultadoCliente.notices.map(n => n.ruleCode), ['R05', 'R08'],
      'Cliente debe tener R05 por el nombre repetido y R08 por el tipo de fecha');
    assert.deepEqual(resultadoProducto.notices.map(n => n.ruleCode), ['R05'],
      'Producto debe tener R05 por el código repetido');
    assert.match(resultadoCliente.notices[0]!.title, /nombre/);
    assert.match(resultadoProducto.notices[0]!.title, /codigo/);
    assert.equal(resultadoCliente.notices[0]?.projectId, '1');
    assert.equal(resultadoProducto.notices[0]?.projectId, '2');
    // Cuando falla la IA, la revisión queda parcial y conserva los avisos locales.
    await tick();
    assert.equal((await coordinator.current(1, 1)).status, 'partial');
    assert.deepEqual((await coordinator.current(1, 1)).notices.map(n => n.ruleCode), ['R05', 'R08']);
  } finally { coordinator.dispose(); }
});

test('El motor y el editor comparan el contenido del diagrama sin tomar en cuenta la posición de las figuras', () => {
  const diagram = { classes: [node(2), node(1)], relations: [relation('z', 1, 2)], position: { x: 20 } };
  const parsed = parseDiagram(JSON.stringify(diagram));
  const key = currentDiagramKey(diagram.classes.map(item => ({ ...item, attributes: item.attributes.map(attribute => `${attribute.name}: ${attribute.type}`) })), diagram.relations);
  assert.equal(key, diagramKey(parsed));
  assert.equal(hash(key), hash(diagramKey(parseDiagram({ ...diagram, position: { x: 999 } }))));
  assert.throws(() => parseDiagram({ classes: [node(1), node(1)], relations: [] }));
  assert.throws(() => parseDiagram({ classes: Array.from({ length: 501 }, (_, i) => node(i + 1)), relations: [] }));
});
test('El editor acepta resultados de diagramas guardados con datos UML y clases de asociación', () => {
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

test('S01 a S05: limita los elementos que se consultan y rechaza referencias inexistentes', () => {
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
test('El coordinador agrupa consultas, reutiliza revisiones al mover figuras y conserva resultados parciales', async () => {
  let diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }]), node(2)], relations: [] };
  let calls = 0;
  const saves: ValidationResult[] = [];
  const coordinator = new ValidationCoordinator({ readProject: async () => ({ diagram }), readCached: async () => null, save: async result => { saves.push(result); } }, async () => {}, async () => { calls++; throw new Error('unavailable'); });
  await Promise.all([coordinator.current(1, 1), coordinator.current(1, 2), coordinator.current(1, 3)]);
  await tick();
  const result = await coordinator.current(1, 1);
  assert.equal(calls, 1); assert.equal(result.status, 'partial'); assert.equal(result.notices.length, 2);
  assert.equal(parseLiveResult(result, '1').notices.length, 2);
  assert.throws(() => parseLiveResult(result, '2'));
  coordinator.schedule(1, 1, { diagram: { ...diagram, layout: 'changed' } });
  await coordinator.current(1, 1); assert.equal(calls, 1);
  diagram = { classes: [node(1)], relations: [] };
  coordinator.schedule(1, 1, { diagram }); await coordinator.current(1, 1); await tick();
  assert.equal((await coordinator.current(1, 1)).status, 'ready');
  assert.ok(saves.length >= 2);
  coordinator.dispose();
});
test('El coordinador descarta respuestas semánticas tardías y conserva la versión vigente', async () => {
  let diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }])], relations: [] };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  const published: ValidationResult[] = [];
  const coordinator = new ValidationCoordinator({ readProject: async () => ({ diagram }), readCached: async () => null, save: async () => {} }, async result => { published.push(result); }, async () => { await pending; return []; });
  const first = await coordinator.current(1, 1); await tick();
  diagram = { classes: [node(1)], relations: [] };
  coordinator.schedule(1, 1, { diagram });
  const second = await coordinator.current(1, 1); release(); await tick();
  assert.notEqual(first.snapshotId, second.snapshotId);
  assert.equal(published.filter(item => item.snapshotId === first.snapshotId && item.status !== 'loading').length, 0);
  coordinator.dispose();
});
test('El motor revisa 500 clases y 2000 relaciones sin desbordar la pila', () => {
  const classes = Array.from({ length: 500 }, (_, i) => node(i + 1));
  const relations = Array.from({ length: 2000 }, (_, i) => relation(String(i), i % 499 + 1, i % 499 + 2, i < 499 ? 'herencia' : 'asociacion'));
  const start = performance.now();
  checkRules({ classes, relations }); checkGraph({ classes, relations });
  const elapsed = performance.now() - start;
  console.log(`Medición del motor local: ${elapsed.toFixed(1)} ms (500 clases, 2000 relaciones)`);
  assert.ok(elapsed < 1500);
});

test('El coordinador reutiliza una revisión completa guardada después de reiniciar', async () => {
  const diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }])], relations: [] };
  let saved: ValidationResult | null = null;
  const repository = { readProject: async () => ({ diagram }), readCached: async () => saved, save: async (result: ValidationResult) => { saved = result; } };
  let calls = 0;
  const analyzer = async () => { calls++; return []; };
  const first = new ValidationCoordinator(repository, async () => {}, analyzer);
  await first.current(1, 1); await tick(); first.dispose();
  const second = new ValidationCoordinator(repository, async () => {}, analyzer);
  assert.equal((await second.current(1, 1)).status, 'ready');
  assert.equal(calls, 1);
  second.dispose();
});

test('El coordinador limita las consultas semánticas simultáneas y conserva los avisos locales', async () => {
  const diagram = { classes: [node(1, 'Cliente', [{ name: 'a', type: 'String' }, { name: 'b', type: 'String' }]), node(2)], relations: [] };
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const coordinator = new ValidationCoordinator({ readProject: async () => ({ diagram }), readCached: async () => null, save: async () => {} }, async () => {}, async () => { calls++; await pending; return []; });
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

test('Un fallo al guardar produce un resultado parcial y conserva los avisos de las reglas', async () => {
  const coordinator = new ValidationCoordinator({ readProject: async () => ({ diagram: { classes: [node(1), node(2)], relations: [] } }), readCached: async () => null,
    save: async () => { throw new Error('database unavailable'); } }, async () => {}, async () => []);
  await coordinator.current(1, 1);
  await tick();
  const result = await coordinator.current(1, 1);
  assert.equal(result.status, 'partial'); assert.equal(result.notices.length, 2);
  assert.match(result.message, /guardar/);
  coordinator.dispose();
});

test('La clase de asociación forma parte de la clave de revisión y las formas normales generan recomendaciones condicionadas', () => {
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

test('G02 limita la consulta a la IA y solo ofrece opciones sobre clases existentes y relaciones válidas', () => {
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

test('Una corrección semántica apunta al atributo guardado y conserva los datos del editor', () => {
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

test('Las sugerencias de relaciones comprueban sus referencias y rechazan ciclos o pérdida de datos de asociación', () => {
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

test('La revisión de relaciones estructurales permite invertirlas con justificación y deja los casos dudosos para revisión manual', () => {
  const diagram = parseDiagram({
    classes: [node(1, 'Usuario'), node(2, 'Cliente'), node(3, 'Empleado'), node(4, 'Proyecto')],
    relations: [relation('general', 1, 2, 'herencia'), relation('equipo', 4, 3, 'composicion')],
  });
  const context = selectSemanticContext(diagram);
  const make = (id: string, type: string, evidence: string, question: string | null = null) => ({
    ruleCode: 'S03', title: 'Revisar relación', explanation: 'El tipo influye en el modelo.',
    recommendation: 'Revisa los extremos.', certainty: 'high', references: [{ kind: 'relation', id }],
    relationChange: { id, type, reverse: true, originCard: null, destCard: null },
    analysis: { supportedType: type, evidence, question },
  });
  const reverse = make('general', 'herencia', 'Cliente especializa a Usuario.');
  const composition = make('equipo', 'agregacion', 'El diagrama enlaza Empleado con Proyecto.',
    '¿Conserva Empleado su identidad al terminar Proyecto?');
  const [edit, manual, noEvidence] = parseSemanticResponse({ suggestions: [reverse, composition, { ...reverse, analysis: null }] }, context);
  assert.ok(edit?.proposal?.kind === 'relation-review' && edit.proposal.reverse);
  const result = applyReview(diagram, edit.proposal, 'edit-relation');
  assert.deepEqual([result.updated.relations[1]?.fromDisplayId, result.updated.relations[1]?.toDisplayId], [2, 1]);
  assert.equal(manual?.proposal, undefined);
  assert.match(manual!.explanation, /Evidencia del diagrama.*Empleado.*Proyecto/);
  assert.match(manual!.recommendation, /¿Conserva Empleado su identidad al terminar Proyecto\?/);
  assert.equal(noEvidence?.proposal, undefined);
});

test('La revisión sugiere relaciones dentro del mismo grupo y evita duplicar una herencia implícita', () => {
  const classes = [node(1, 'Usuario'), node(2, 'Cliente'), node(3, 'Documento'),
    node(4, 'Carpeta'), node(5, 'Línea'), node(6, 'Factura')];
  const diagram = parseDiagram({ classes, relations: [
    relation('a', 1, 3), relation('b', 2, 3), relation('c', 3, 6), relation('d', 4, 6), relation('e', 5, 3),
  ] });
  const context = selectSemanticContext(diagram);
  const option = (type: string, from: number, to: number) => ({ kind: 'relate', type, from, to, reason: 'El modelo necesita este vínculo.',
    analysis: { supportedType: type, evidence: 'Las responsabilidades de las clases sustentan el vínculo.', question: null } });
  const candidates = [option('herencia', 2, 1), option('agregacion', 3, 4), option('composicion', 5, 6)];
  const uncertain = { ...candidates[2], analysis: { ...candidates[2]!.analysis, question: '¿Puede pertenecer a dos facturas?' } };
  const notices = parseSemanticResponse({ suggestions: [], connectivityOptions: [...candidates, uncertain] }, context);
  assert.equal(context.components?.length, 0);
  assert.deepEqual(notices.map(item => item.proposal), candidates.map(({ type, from, to }) => ({
    kind: 'create-structural-relation', type, from, to,
  })));
  let model: unknown = diagram;
  for (const [index, notice] of notices.entries()) {
    model = applyNewRelation(model, notice.proposal!, 'new-' + index).updated;
  }
  assert.equal(parseDiagram(model).relations.length, 8);
  const hierarchy = { classes, relations: [relation('f', 2, 3, 'herencia'), relation('g', 3, 1, 'herencia')] };
  assert.throws(() => applyNewRelation(hierarchy, notices[0]!.proposal!, 'duplicate'));
  assert.throws(() => applyNewRelation(hierarchy, { ...notices[0]!.proposal, from: 1, to: 2 }, 'cycle'));
});

test('Un aviso G02 ya decidido y sus alternativas quedan ocultos tras reintentar y reiniciar', async () => {
  const diagram = { classes:[node(1),node(2)], relations:[] };
  const closed = { ids: [] as string[], isolated: [] as number[] };
  const repository = { readProject: async () => ({ diagram }), readCached: async () => null,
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

test('R08 recomienda tipos específicos para fechas y dinero y coma flotante para medidas aproximadas', () => {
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

test('Las reglas locales conservan su recomendación de tipo y protegen los identificadores válidos ante sugerencias de cambiar a String', () => {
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

test('G03 envía grupos sin etiquetas a la revisión semántica y aplica vínculos solo entre grupos distintos', () => {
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

test('R09 corrige multiplicidades de venta y conserva la dirección y el verbo de la relación', () => {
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
