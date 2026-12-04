import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE
  ? pathToFileURL(process.env.PLAYWRIGHT_MODULE).href : 'playwright');
const port = '5176';
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', port, '--strictPort'], {
  cwd: new URL('../', import.meta.url),
  env: { ...process.env, VITE_OPENAI_API_KEY: 'voice-actions-test-key' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Vite startup timeout')), 15000);
    server.once('error', reject);
    server.once('exit', code => { clearTimeout(timer); reject(new Error('Vite exited ' + code)); });
    server.stdout.on('data', data => { if (String(data).includes('Local:')) { clearTimeout(timer); resolve(); } });
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const project = { id: 1, name: 'Prueba de voz', rol: 'creador', creator_id: 1, diagrama_json: {
      version: 1, nextDisplayId: 6, relations: [],
      classes: [{ id: 'c-1', displayId: 1, name: 'Proveedor', position: { x: 350, y: 400 }, attributes: [], methods: [] }],
    } };
    const instructions = {
      'crear clase categoria, con atributos: id_categoria, descripcion': [
        { type: 'create_class', name: 'categoria' },
        { type: 'add_attribute', targetNumber: 1, attribute: { name: 'id_categoria', type: 'Int' } },
        { type: 'add_attribute', targetNumber: 1, attribute: { name: 'descripcion', type: 'String' } },
      ],
      'crear clase Sucursal y agregar atributo direccion a la clase 1': [
        { type: 'create_class', name: 'Sucursal', attributes: [{ name: 'id_sucursal' }] },
        { type: 'add_attribute', targetNumber: 1, attribute: { name: 'direccion', type: 'String' } },
      ],
      'crear clase categoria con atributos: id_categoria, nombre': [
        { type: 'create_class', name: 'categoria', attributes: [{ name: 'id_categoria', type: 'String' }, { name: 'nombre', type: 'String' }] },
      ],
    };
    await page.addInitScript(() => {
      localStorage.setItem('token', 'voice-test-token');
      localStorage.setItem('user', JSON.stringify({ id: 1, nombre: 'Prueba' }));
      localStorage.setItem('userId', '1');
    });
    await page.routeWebSocket('**/socket.io/**', socket => socket.close());
    await page.route('**/socket.io/**', route => route.abort());
    await page.route('http://localhost:3000/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      if (path === '/api/projects/1/diagram' && request.method() === 'PUT') {
        project.diagrama_json = request.postDataJSON().diagrama_json;
      }
      await route.fulfill({ json: { proyecto: project, invitaciones: [] } });
    });
    await page.route('https://api.openai.com/v1/chat/completions', async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type' };
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 204, headers });
        return;
      }
      const input = route.request().postDataJSON().messages.at(-1).content;
      const suggestion = instructions[input];
      assert.ok(suggestion);
      await route.fulfill({ headers, json: { choices: [{ message: { content: JSON.stringify(suggestion) } }] } });
    });

    await page.goto('http://127.0.0.1:' + port + '/diagram/1');
    await page.getByTitle('Prueba de voz', { exact: true }).waitFor({ timeout: 5000 });
    await page.getByTitle('Asistente de voz', { exact: true }).click();
    await page.getByRole('tab', { name: 'Texto' }).click();
    const canvas = page.locator('.paper-host');
    const generate = async (instruction, className) => {
      await page.getByRole('textbox', { name: 'Consulta para el asistente' }).fill(instruction);
      await page.getByRole('button', { name: 'Generar sugerencia' }).click();
      const preview = page.locator('.voice-results pre').filter({ hasText: '"' + className + '"' });
      await preview.waitFor({ timeout: 5000 });
      return JSON.parse(await preview.innerText());
    };
    const applyAll = async () => {
      const saved = page.waitForResponse(response =>
        response.url().endsWith('/api/projects/1/diagram') && response.request().method() === 'PUT');
      await page.getByRole('button', { name: 'Aplicar todos', exact: true }).click();
      assert.ok((await saved).ok());
    };
    const [createWithAttributes, editOtherClass, retryExisting] = Object.keys(instructions);
    const actions = await generate(createWithAttributes, 'categoria');
    assert.deepEqual(actions.slice(1).map(action => action.targetName), ['categoria', 'categoria']);
    await applyAll();
    await canvas.getByText('id_categoria: Int', { exact: true }).waitFor();
    await canvas.getByText('descripcion: String', { exact: true }).waitFor();
    assert.deepEqual(project.diagrama_json.classes.map(({ displayId, name, attributes }) => ({ displayId, name, attributes })), [
      { displayId: 1, name: 'Proveedor', attributes: [] },
      { displayId: 6, name: 'categoria', attributes: [{ name: 'id_categoria', type: 'Int' }, { name: 'descripcion', type: 'String' }] },
    ]);

    await generate(editOtherClass, 'Sucursal');
    await applyAll();
    assert.deepEqual(project.diagrama_json.classes[0].attributes, [{ name: 'direccion', type: 'String' }]);
    assert.deepEqual(project.diagrama_json.classes[2].attributes, [{ name: 'id_sucursal', type: 'Int' }]);
    await generate(retryExisting, 'nombre');
    await applyAll();
    assert.equal(project.diagrama_json.classes.filter(cls => cls.name === 'categoria').length, 1);
    assert.deepEqual(project.diagrama_json.classes[1].attributes, [
      { name: 'id_categoria', type: 'Int' }, { name: 'descripcion', type: 'String' }, { name: 'nombre', type: 'String' },
    ]);
    await page.reload();
    await canvas.getByText('id_categoria: Int', { exact: true }).waitFor();
    await canvas.getByText('descripcion: String', { exact: true }).waitFor();
    console.log('Chrome: los atributos llegan a su clase, se conservan al recargar y los números explícitos se respetan.');
  } finally { await browser.close(); }
} finally { server.kill(); }
