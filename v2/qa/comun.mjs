// Utilidades compartidas: navegador, cliente de Supabase simulado y datos inventados.
// Los Customer ID empiezan con 000000 para que nunca se confundan con datos reales.
import { chromium } from 'playwright';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const urlDist = app => pathToFileURL(path.join(RAIZ, 'dist', app, 'index.html')).href;
export const hoyLima = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
export const mananaLima = () => { const d = new Date(Date.now() + 86400000); return d.toLocaleDateString('en-CA', { timeZone: 'America/Lima' }); };

export async function navegador(opts = {}) {
  const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  const ctx = await b.newContext({ viewport: opts.viewport || { width: 390, height: 860 }, timezoneId: 'America/Lima', locale: 'es-PE',
    geolocation: { latitude: -12.0931, longitude: -77.0465, accuracy: 12 }, permissions: ['geolocation'], colorScheme: opts.tema || 'light' });
  await ctx.route(/fonts\.(googleapis|gstatic)\.com/, r => r.abort());
  await ctx.route(/tile\.openstreetmap\.org/, r => r.abort());
  // supabase-js se reemplaza por un cliente simulado que responde con window.__FX y anota cada llamada en window.__llamadas
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/@supabase/, r => r.fulfill({ contentType: 'application/javascript', body: STUB }));
  return { b, ctx };
}

export const STUB = `
(() => {
  const ok = data => Promise.resolve({ data, error: null });
  const mal = message => Promise.resolve({ data: null, error: { message } });
  window.__llamadas = [];
  const cliente = () => ({
    auth: {
      getSession: () => ok({ session: window.__FX.sesion }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe(){} } } }),
      signOut: () => ok(null),
      resetPasswordForEmail: (c, o) => { window.__llamadas.push(['auth.resetPasswordForEmail', { correo: c, redirectTo: o && o.redirectTo }]); return ok({}); },
      signInWithPassword: () => ok({ session: window.__FX.sesion }),
      // cambiar la clave: se anota solo el largo, nunca la clave
      updateUser: a => { window.__llamadas.push(['auth.updateUser', { largo: (a && a.password || '').length }]); return window.__FX.claveError ? mal(window.__FX.claveError) : ok({ user: {} }); }
    },
    channel: () => ({ on(){ return this; }, subscribe(){ return this; } }),
    removeChannel: () => {},
    rpc: (fn, args) => {
      window.__llamadas.push([fn, JSON.parse(JSON.stringify(args || {}))]);
      const r = window.__FX.rpc[fn];
      let pr;
      if (typeof r === 'function') { const x = r(args); pr = x && x.__error ? mal(x.__error) : ok(x); }
      else pr = ok(r === undefined ? [] : r);
      // como PostgREST: rpc(...).range(a, b) devuelve ese tramo (la base pasó de 1.000 filas el 10/11)
      // y, como la API de Supabase, sin range corta en 1.000 filas (con range entrega a lo más 1.000 de ese tramo)
      let rango = null;
      const sal = { range(a, b){ rango = [a, Math.min(b, a + 999)]; return sal; },
        then(res, rej){ return pr.then(x => x && Array.isArray(x.data) ? { ...x, data: rango ? x.data.slice(rango[0], rango[1] + 1) : x.data.slice(0, 1000) } : x).then(res, rej); },
        catch(rej){ return sal.then(undefined, rej); } };
      return sal;
    },
    from: t => { const q = { select(){ return q; }, eq(){ return q; }, lte(){ return q; }, gte(){ return q; }, in(){ return q; }, is(){ return q; }, like(){ return q; }, order(){ return q; }, limit(){ return q; }, range(a, b){ q.tramo = [a, b + 1]; return q; },
      maybeSingle(){ const d = window.__FX.tablas[t]; return ok(Array.isArray(d) ? d[0] || null : d || null); },
      single(){ return q.maybeSingle(); },
      then(res, rej){ const d = window.__FX.tablas[t], l = Array.isArray(d) ? d : d ? [d] : []; return ok(q.tramo ? l.slice(...q.tramo) : l).then(res, rej); } };
      return q; },
    storage: { from: () => ({ upload: () => ok({}), getPublicUrl: () => ({ data: { publicUrl: '' } }) }) }
  });
  window.supabase = { createClient: () => cliente() };
})();`;

// Datos inventados
export const EJECUTIVO = { correo: 'ejecutivo.prueba@ejemplo.com', nombre: 'Ejecutivo Prueba', nombre_corto: 'Prueba', rol: 'Ejecutivo', activo: true };
export function comercio(i, extra = {}) {
  return Object.assign({
    customer_id: String(i).padStart(8, '0'), razon_social: `COMERCIO DE PRUEBA ${i} SAC`, nombre_comercial: `Comercio Prueba ${i}`,
    rubro: 'Bodega', departamento: 'LIMA', provincia: 'LIMA', distrito: 'SAN ISIDRO', direccion: `AV. INVENTADA ${100 + i}`, zona: 'ZONA 1',
    correo: EJECUTIVO.correo,
    ruta: 'Ruta 01', orden: i, estado_comercio: 'Activado', visitas: 0, visitas_validas: 0, ultima_visita: null, estado: 'por',
    geo_lat: -12.0931 + i * 0.0001, geo_lng: -77.0465, geo_calidad: 'numero'
  }, extra);
}
