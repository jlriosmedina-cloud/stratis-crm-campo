// Prueba de la ruta sugerida del día (04/12/2026): zonas de hasta 3 km, revisitas de seguimiento y «Usar y ajustar».
// Se arma en el celular con lo que le queda al ejecutivo. Datos inventados.
// Uso: node v2/qa/celular-sugerida.mjs   (antes: python v2/build.py)
import { navegador, urlDist, EJECUTIVO, comercio, hoyLima, mananaLima } from './comun.mjs';
import assert from 'node:assert/strict';

const haceDias = n => new Date(Date.now() - n * 86400000).toISOString();
const id = n => String(n).padStart(8, '0');
// Zona A (San Isidro): 10 por visitar con potencial creciente + 2 revisitas que sí valen + casos que NO deben sugerirse
const A = [];
for (let i = 1; i <= 10; i++) A.push(comercio(i, { ruta: 'Cluster A-01', orden: i, potencial: i * 100 }));
A.push(comercio(11, { ruta: 'Cluster A-01', orden: 11, estado: 'rag', visitas: 1, visitas_validas: 1, ultima_visita: haceDias(5), ultima_que: 'Reagendada' }));
A.push(comercio(12, { ruta: 'Cluster A-01', orden: 12, estado: 'sin', visitas: 1, visitas_validas: 1, ultima_visita: haceDias(3), ultima_que: 'Nadie', ultima_motivo: 'Cerrado' }));
const NO = [
  comercio(13, { estado: 'sin', visitas: 1, visitas_validas: 1, ultima_visita: haceDias(4), ultima_que: 'Nadie', ultima_motivo: 'Cerró definitivamente' }),
  comercio(14, { estado: 'seg', visitas: 1, visitas_validas: 1, ultima_visita: haceDias(4), ultima_que: 'Reunión concretada', ultima_decision: 'Aún no decide' }),
  comercio(15, { estado: 'rag', visitas: 1, visitas_validas: 1, ultima_visita: new Date().toISOString(), ultima_que: 'Reagendada' }),
  comercio(16, { estado: 'rag', visitas: 1, visitas_validas: 1, ultima_visita: haceDias(2), ultima_que: 'Reagendada', volver_el: mananaLima() }),
  comercio(17, { geo_lat: null, geo_lng: null, geo_calidad: null }),
  comercio(18, { correo: 'otro.prueba@ejemplo.com' })
];
// Zona B (a unos 14 km): 5 por visitar
const B = [];
for (let i = 21; i <= 25; i++) B.push(comercio(i, { ruta: 'Cluster B-01', orden: i, distrito: 'VILLA EL SALVADOR', geo_lat: -12.2 + i * 0.0001, geo_lng: -76.95 }));
const BASE = [...A, ...NO, ...B];
const FX = (base) => ({
  sesion: { user: { email: EJECUTIVO.correo }, access_token: 'prueba' },
  tablas: { usuarios: EJECUTIVO, v2_periodos: { id: 'PRUEBA', ini: '2026-01-01', fin: '2099-12-31' } },
  rpc: { v2_mi_base: base, v2_mis_revisiones: [], v2_actividad: [], v2_avance: [], v2_visitas_de: [], v2_mis_seguimientos: [], v2_mis_reactivados_bbva: [], v2_mis_recuperos: [], v2_armar_ruta: 1 }
});

let fallas = 0;
const prueba = async (nombre, f) => { try { await f(); console.log(`ok  ${nombre}`); } catch (e) { fallas++; console.log(`MAL ${nombre}: ${e.message}`); } };
for (const tema of ['light', 'dark']) {
  const { b, ctx } = await navegador({ tema });
  const p = await ctx.newPage(); const errs = [];
  p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (m.type() === 'error' && !/net::|fonts|Failed to load resource|URL scheme "file" is not supported/.test(m.text())) errs.push(m.text()); });
  await p.addInitScript(fx => { window.__FX = fx; }, FX(BASE));
  await p.goto(urlDist('celular')); await p.waitForTimeout(1200);
  const texto = () => p.evaluate(() => document.querySelector('#pantalla').textContent);
  const ids = l => l.map(x => x.c.customer_id);

  await prueba(`${tema} · la zona sugerida es la más cargada, con 8 del día y 4 opcionales`, async () => {
    const z = await p.evaluate(() => zonasSugeridas(3).map(z => ({ n: z.nombre, dia: z.dia.map(x => x.c.customer_id), opc: z.opc.map(x => x.c.customer_id), pv: z.porVisitar, rv: z.revisitas })));
    assert.equal(z.length, 2, 'dos zonas: San Isidro y Villa El Salvador');
    assert.equal(z[0].n, 'SAN ISIDRO'); assert.equal(z[0].dia.length, 8); assert.equal(z[0].opc.length, 4);
    assert.equal(z[0].pv, 10); assert.equal(z[0].rv, 2);
    assert.equal(z[1].n, 'VILLA EL SALVADOR'); assert.equal(z[1].dia.length, 5); assert.equal(z[1].opc.length, 0);
  });

  await prueba(`${tema} · las revisitas que valen entran; las que no, no`, async () => {
    const z = await p.evaluate(() => zonasSugeridas(3)[0]).then(() => p.evaluate(() => { const z = zonasSugeridas(3)[0]; return z.dia.concat(z.opc).map(x => x.c.customer_id); }));
    for (const v of [11, 12]) assert.ok(z.includes(id(v)), `falta la revisita ${v}`);
    for (const v of [13, 14, 15, 16, 17, 18]) assert.ok(!z.includes(id(v)), `no debía sugerirse ${v}`);
    // de las 8 del día, 7 y 8 van antes por potencial: 10, 9, 8, 7, 6, 5 + las 2 revisitas
    const dia = await p.evaluate(() => zonasSugeridas(3)[0].dia.map(x => x.c.customer_id));
    assert.deepEqual([...dia].sort(), ['00000005', '00000006', '00000007', '00000008', '00000009', '00000010', '00000011', '00000012']);
  });

  await prueba(`${tema} · se actualiza solo: lo visitado sale y la zona se rehace`, async () => {
    const dia = await p.evaluate(() => {
      const c = S.base.find(x => x.customer_id === '00000010'); Object.assign(c, { visitas: 1, visitas_validas: 1, estado: 'vis', ultima_visita: new Date().toISOString(), ultima_que: 'Reunión concretada' });
      const z = zonasSugeridas(3)[0]; return z.dia.concat(z.opc).map(x => x.c.customer_id);
    });
    assert.ok(!dia.includes('00000010'), 'el visitado hoy no debe volver a salir');
    assert.equal(dia.length, 11);
  });

  await prueba(`${tema} · Rutas muestra la tarjeta, las revisitas y «Ver otra zona»`, async () => {
    await p.evaluate(() => { S.vista = 'rutas'; S.sugZona = 0; pintar(); }); await p.waitForTimeout(250);
    let t = await texto();
    assert.match(t, /Ruta sugerida de hoy/); assert.match(t, /SAN ISIDRO/); assert.match(t, /8 paradas/); assert.match(t, /Opcionales/);
    assert.match(t, /Revisita · no estaba quien decide · hace 5 d/); assert.match(t, /Revisita · estaba cerrado · hace 3 d/);
    const href = await p.locator('.sug-card a.btn').first().getAttribute('href');
    assert.match(href, /google\.com\/maps\/dir/); assert.equal(decodeURIComponent(href).split('waypoints=')[1].split('|').length, 7, 'destino + 7 puntos de paso');
    await p.click('[data-sug-otra]'); await p.waitForTimeout(250);
    t = await texto(); assert.match(t, /VILLA EL SALVADOR/); assert.match(t, /5 paradas/); assert.match(t, /otra zona \(2 de 2\)/);
  });

  await prueba(`${tema} · Inicio avisa la zona sugerida`, async () => {
    await p.evaluate(() => { S.vista = 'inicio'; S.sugZona = 0; pintar(); }); await p.waitForTimeout(250);
    const t = await texto(); assert.match(t, /Ruta sugerida de hoy · SAN ISIDRO/); assert.match(t, /8 paradas · 2 revisitas/);
  });

  await prueba(`${tema} · «Usar y ajustar» abre el armado y guarda con v2_armar_ruta`, async () => {
    await p.evaluate(() => { S.vista = 'rutas'; S.sugZona = 0; pintar(); }); await p.waitForTimeout(250);
    const esperado = await p.evaluate(() => zonasSugeridas(3)[0].dia.map(x => x.c.customer_id));
    await p.click('[data-sug-usar]'); await p.waitForTimeout(300);
    const t = await texto(); assert.match(t, /Armar mi ruta de hoy/);
    assert.equal(await p.locator('.armar-card .parada').count(), 8);
    assert.ok(!(await p.locator('[data-sug-usar]').count()), 'la sugerencia se esconde mientras se arma');
    // el ejecutivo la cambia: sube la última parada
    await p.click('[data-armar-subir="7"]'); await p.waitForTimeout(200);
    await p.click('[data-armar-guardar]'); await p.waitForTimeout(500);
    const ll = await p.evaluate(() => window.__llamadas.filter(x => x[0] === 'v2_armar_ruta').map(x => x[1]));
    const ult = ll.at(-1), hoy = hoyLima().split('-'); const fecha = `${hoy[2]}/${hoy[1]}`;
    assert.equal(ult.p_ruta, `Sugerida ${fecha} · SAN ISIDRO`);
    const cambiado = [...esperado]; [cambiado[6], cambiado[7]] = [cambiado[7], cambiado[6]];
    assert.deepEqual(ult.p_customer_ids, cambiado);
    assert.match(await texto(), /Tu ruta quedó guardada\./);
  });

  await prueba(`${tema} · sin errores de consola`, async () => { assert.deepEqual(errs, []); });
  await b.close();
}
console.log(fallas ? `\n${fallas} falla(s)` : '\nTodo bien');
process.exit(fallas ? 1 : 0);
