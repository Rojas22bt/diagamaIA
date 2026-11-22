import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { checkRules } from '../../backendia/dist/validation/rules.js';
import { checkGraph } from '../../backendia/dist/validation/graph.js';
import { diagramKey, hash, parseDiagram } from '../../backendia/dist/validation/diagram.js';

const modulePath = process.env.PLAYWRIGHT_MODULE;
const { chromium } = await import(modulePath ? pathToFileURL(modulePath).href : 'playwright');
const base = process.env.VALIDATION_UI_BASE_URL ?? 'http://127.0.0.1:5174';
const server = process.env.VALIDATION_UI_BASE_URL ? null : spawn(process.execPath,
  ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5174', '--strictPort'],
  { cwd: new URL('../', import.meta.url), stdio: ['ignore','pipe','pipe'] });

try {
  if (server) await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Vite startup timeout')), 15000);
    server.once('error', reject);
    server.once('exit', code => { clearTimeout(timer); reject(new Error('Vite exited ' + code)); });
    server.stdout.on('data', data => { if (String(data).includes('Local:')) { clearTimeout(timer); resolve(); } });
  });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const projects = new Map([1,2].map(id => [id, {id,name:'Proyecto ' + id,rol:'creador',creator_id:1,diagrama_json:null}]));
    const saves = [];
    await page.addInitScript(() => {
      localStorage.setItem('token','single-class-test-token');
      localStorage.setItem('user',JSON.stringify({id:1,nombre:'Prueba'}));
      localStorage.setItem('userId','1');
    });
    await page.routeWebSocket('**/socket.io/**', socket => socket.close());
    await page.route('**/socket.io/**', route => route.abort());
    await page.route('http://localhost:3000/api/**', async route => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const match = /^\/api\/projects\/([12])(?:\/(diagram|validation))?$/.exec(path);
      if (!match) { await route.fulfill({json:{invitaciones:[]}}); return; }
      const project = projects.get(Number(match[1]));
      if (match[2] === 'diagram' && request.method() === 'PUT') {
        project.diagrama_json = request.postDataJSON().diagrama_json;
        saves.push({projectId:project.id,diagram:project.diagrama_json});
      }
      if (match[2] === 'validation') {
        const diagram = parseDiagram(project.diagrama_json);
        const key = diagramKey(diagram), snapshotId = hash(key), projectId = String(project.id);
        const notices = [...checkRules(diagram), ...checkGraph(diagram)].map((item,index) => ({
          ...item, id: projectId + '-' + snapshotId + '-' + index, projectId, snapshotId,
          ruleVersion:'test', status:'active', createdAt:new Date().toISOString(),
        }));
        await route.fulfill({json:{projectId,snapshotId,diagramKey:key,status:diagram.classes.length ? 'partial' : 'ready',message:'Revisión con reglas',notices}});
        return;
      }
      await route.fulfill({json:{proyecto:project}});
    });

    const saveClass = async (name, attributes) => {
      await page.locator('.paper-host [joint-selector="editBg"]').click({position:{x:3,y:3},timeout:5000});
      const modal = page.getByRole('dialog', {name:'Editar clase UML'});
      await modal.getByPlaceholder('NombreDeLaClase').fill(name);
      while (await modal.getByLabel('Nombre del atributo').count() < attributes.length) {
        await modal.getByRole('button', {name:'Agregar',exact:true}).first().click();
      }
      for (let i = 0; i < attributes.length; i++) {
        await modal.getByLabel('Nombre del atributo').nth(i).fill(attributes[i][0]);
        await modal.getByLabel('Tipo del atributo').nth(i).fill(attributes[i][1]);
      }
      await modal.getByRole('button', {name:'Guardar cambios'}).click();
    };
    const openProject = async (id, navigate) => {
      await navigate();
      await page.getByTitle('Proyecto ' + id, {exact:true}).waitFor({timeout:5000});
      assert.equal(await page.locator('.paper-host [model-id]').count(), 0);
      await page.getByTitle('Crear una clase').click();
    };

    await openProject(1, () => page.goto(base + '/diagram/1'));
    await saveClass('Cliente', [['nombre','String'],['nombre','Int'],['fecha','String']]);
    await page.getByTitle('Avisos y validación UML').click();
    await page.getByRole('heading', {name:'Nombre repetido: nombre',exact:true}).waitFor({timeout:6500});
    await page.getByRole('heading', {name:'Revisar el tipo de Cliente.fecha',exact:true}).waitFor({timeout:5000});
    assert.equal(projects.get(1).diagrama_json.classes.length, 1);
    assert.equal(await page.getByText('Clase aislada',{exact:true}).count(), 0);

    await page.getByRole('button',{name:'Cerrar panel de avisos'}).click();
    const corrected = page.waitForResponse(response => response.url().endsWith('/projects/1/diagram') && response.request().method() === 'PUT');
    await saveClass('Cliente', [['nombre','String'],['apellido','String'],['fecha','Date']]);
    await page.getByTitle('Avisos y validación UML').click();
    await corrected;
    await page.getByText('Revisión con reglas', {exact:true}).waitFor({timeout:6500});
    assert.equal(await page.locator('.validation-notice').count(), 0);
    assert.equal(projects.get(1).diagrama_json.classes[0].attributes[1].name, 'apellido');

    await page.getByRole('button',{name:'Cerrar panel de avisos'}).click();
    const pending = page.waitForResponse(response => response.url().endsWith('/projects/1/diagram') && response.request().method() === 'PUT');
    await saveClass('Cliente', [['nombreCompleto','String'],['apellido','String'],['fecha','Date']]);
    await openProject(2, () => page.evaluate(() => {
      window.history.pushState({}, '', '/diagram/2');
      window.dispatchEvent(new PopStateEvent('popstate'));
    }));
    await pending;
    await saveClass('Producto', [['codigo','String'],['codigo','String']]);
    await page.getByTitle('Avisos y validación UML').click();
    await page.getByRole('heading', {name:'Nombre repetido: codigo',exact:true}).waitFor({timeout:6500});
    assert.equal(await page.getByText('Nombre repetido: nombre',{exact:true}).count(),0);
    assert.equal(projects.get(2).diagrama_json.classes.length,1);
    assert.equal(projects.get(2).diagrama_json.classes[0].displayId,1);
    assert.equal(projects.get(1).diagrama_json.classes[0].name,'Cliente');
    assert.equal(projects.get(1).diagrama_json.classes[0].attributes[0].name,'nombreCompleto');
    assert.ok(saves.every(({diagram}) => diagram.classes.length === 1));
    console.log('Chrome: R05 y R08 con una sola clase, se retiran al corregirlos y se aíslan por proyecto, con WebSocket desconectado.');
  } finally { await browser.close(); }
} finally { server?.kill(); }
