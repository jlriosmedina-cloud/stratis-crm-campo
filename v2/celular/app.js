
/* =========================================================================
   Stratis · CRM de campo v2 — Campaña BBVA Adquirencia (reactivación de POS)
   Una sola página para el celular. Las reglas viven en la base (v2_*):
   el CRM solo lee v2_mi_base() y escribe con v2_registrar_visita().
   ========================================================================= */
"use strict";
const SUPABASE_URL = "https://xwvpnagvdrjffayzsnke.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_-WtGPS_yJYllxVMR0RCDQg_kQHLHSPq";   // publicable por diseño
const BUILD = "{{BUILD}}";
var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth:{ persistSession:true, autoRefreshToken:true, storageKey:"stratis-v2-sesion" } });
// Vista previa (carpeta /prueba/): la misma app con los datos reales, pero sin escribir nada.
// Solo deja pasar las lecturas; cualquier guardado responde con un aviso.
const PREVIA = /\/prueba\//.test(location.pathname);
// «Ver su celular» (21/10): el escritorio abre ?como=<correo>. Solo vale para Jose (analista o manager) y es de solo lectura.
const COMO = (new URLSearchParams(location.search).get("como") || "").trim().toLowerCase();
if (PREVIA){ const LECTURAS = new Set(["v2_mi_base","v2_mis_revisiones","v2_actividad","v2_visitas_de","v2_avance","v2_mis_seguimientos"]);
  const rpcReal = sb.rpc.bind(sb);
  sb.rpc = (fn, args) => LECTURAS.has(fn) ? rpcReal(fn, args) : Promise.resolve({ data:null, error:{ message:"Vista previa: aquí no se guardan cambios." } });
  document.addEventListener("DOMContentLoaded", () => document.body.insertAdjacentHTML("beforeend", '<div class="previa-marca" aria-live="polite">Vista previa · no guarda</div>')); }

const ESTADOS = {
  por:{ t:"Por visitar", c:"e-por" },
  vis:{ t:"Visitado", c:"e-seg" },
  esp:{ t:"Esperando 2 días", c:"e-esp", ayuda:"Dijo que volverá a usar el POS. Falta que la data de BBVA muestre dos días distintos con transacciones después de tu visita." },
  uno:{ t:"1 día · volver", c:"e-uno", ayuda:"BBVA registró un día con transacciones después de tu visita. Falta un segundo día distinto antes del cierre: vale la pena volver." },
  rea:{ t:"Reactivado", c:"e-rea", ayuda:"Dos días distintos con transacciones después de tu visita, según la data de BBVA." },
  seg:{ t:"Aún no decide", c:"e-seg", ayuda:"Hubo reunión pero el comercio no decidió. Queda en seguimiento." },
  des:{ t:"Desistió", c:"e-can", ayuda:"El comercio desistió del producto en la visita." },
  can:{ t:"Cancelado", c:"e-can", ayuda:"El producto figura cancelado. No cuenta como reactivado." },
  rag:{ t:"Reagendado", c:"e-seg" },
  sin:{ t:"Visitado · sin éxito", c:"e-seg" }
};
// «Cerró definitivamente» (29/09): no pasa a Cancelado porque la visita se dio y cuenta; el estado lo detalla.
const CERRO = { t:"Cerró definitivamente", c:"e-can", ayuda:"En tu última visita el local había cerrado definitivamente. La visita cuenta." };
const estadoCom = c => c.estado === "sin" && c.ultima_motivo === "Cerró definitivamente" ? CERRO : ESTADOS[c.estado] || ESTADOS.por;
const S = { sesion:null, yo:null, admin:false, periodo:null, base:[], cargando:true, error:"", vista:"inicio", ficha:null,
  filtroVisita:"todos", masFiltros:false, corr:null, filtroEstado:"todos", filtroDistrito:"", filtroRuta:"", filtroEjecutivo:"", q:"", ver:false, como:null, reg:null, toast:null, editando:null, hist:{}, avance:null, avanceErr:"", avanceEn:null, act:null, actErr:"", actEn:null, actDia:"hoy", accion:null, cola:leerCola() };

/* ---------------- utilidades ---------------- */
const $ = s => document.querySelector(s);
const esc = s => String(s == null ? "" : s).replace(/[&<>"]/g, m => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[m]));
const pct = v => (Math.round(v*10)/10).toFixed(1).replace(".", ",") + "%";
const num1 = v => { if (v == null) return "—"; const x = Math.round(Number(v)*10)/10; return (x % 1 === 0 ? String(x) : x.toFixed(1).replace(".", ",")); };
const lima = d => new Date(new Date(d).toLocaleString("en-US",{ timeZone:"America/Lima" }));
const fechaCorta = d => lima(d).toLocaleDateString("es-PE",{ day:"2-digit", month:"2-digit" });
const horaCorta = d => lima(d).toLocaleTimeString("es-PE",{ hour:"2-digit", minute:"2-digit" });
const diaLargo = d => lima(d).toLocaleDateString("es-PE",{ weekday:"long", day:"numeric", month:"long" });
const fISO = s => { const [a,m,d] = String(s).split("-"); return `${d}/${m}`; };
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now() + "-" + Math.random().toString(16).slice(2));
function leerCola(){ try { return JSON.parse(localStorage.getItem("stratis-v2-cola") || "[]"); } catch(e){ return []; } }
function guardarCola(){ if (S.como) return; try { localStorage.setItem("stratis-v2-cola", JSON.stringify(S.cola)); } catch(e){} }
// Tipos de feedback del comercio definidos por BBVA (textos exactos), agrupados para el ejecutivo
// Árbol de feedback (26/09/2026): rama → detalle → qué ofreciste. Igual que v2_feedback_tipos y v2_feedback_acciones.
const FEEDBACK = [
  ["Competencia y otros medios de cobro", ["Usa POS de otra marca", "Cobra con Yape o Plin para no pagar comisión", "Solo acepta efectivo"]],
  ["Tasa y abonos", ["Pide una tasa más baja", "POS no cuenta con la tarifa acordada", "POS problema con abonos", "Los abonos le llegan con demora"]],
  ["Equipo y contómetros", ["POS no enciende", "Mala Señal en el POS", "POS no tiene señal y no puedo cobrar", "POS queda procesando el pago , se demora", "El cobro a través del POS tarda demasiado cuando existe alta demanda", "POS rechaza los pagos con tarjeta", "No tiene contómetros o le quedan pocos", "Solicitó cambio de equipo"]],
  ["Uso del POS", ["Le parece complicado usar el POS", "No sabe revisar sus ventas o abonos", "Le falta una función"]],
  ["Atención y soporte", ["Soporte no ayudó al comercio", "Su funcionario de BBVA no responde", "Teléfono del comercio que se comunicó a soporte"]],
  ["Decisión y necesidad", ["No se encontraba la persona que tomaba decisiones", "No necesitaba los POS", "Desconfía de la visita (duda que representemos a BBVA)", "No pidió el POS"]],
];
/* Tipificaciones oficiales de BBVA (01/11/2026, definitivas): cada frase de arriba (texto exacto, el que se guarda) con su
   motivo, submotivo y lo que pide BBVA. Igual que v2_feedback_tipos (migración 20261101100000). Las ramas de arriba se
   quedan para «Qué ofreciste» (el servidor valida las acciones por rama); el ejecutivo elige la frase por el motivo de BBVA. */
const TIPI_BBVA = {
  "Usa POS de otra marca":["Preferencia por competencia", "Utiliza POS de otro adquirente (marca adquirente)", "Identificar el adquirente utilizado y consultar los motivos de preferencia por la competencia."],
  "Cobra con Yape o Plin para no pagar comisión":["Mala venta - falta de necesidad", "Prefiere exclusivamente otros medios de pago", "Antes realizar una útlima recuperación y en todo caso de no ser efectiva generar la baja por teléfono"],
  "Solo acepta efectivo":["Mala venta - falta de necesidad", "No acepta pagos con tarjeta (solo efectivo / transferencia)", "Realizar intentos comerciales y campañas para comprometer al uso , en todo caso de no ser posible realicemos la baja por teléfono"],
  "No necesitaba los POS":["Mala venta - falta de necesidad", "Negocio / rubro no requiere POS", "Realizar intentos comerciales y campañas para comprometer al uso , en todo caso de no ser posible realicemos la baja por teléfono"],
  "No pidió el POS":["Mala venta - falta de necesidad", "Negocio / rubro no requiere POS", "¿ Cuál fue la necesidad de adquirir el POS ? Protocolo de baja por teléfono"],
  "Pide una tasa más baja":["Condiciones comerciales", "Condiciones comerciales poco atractivas", "Brindar información de campañas actuales ( si aplica ) y confirmar uso"],
  "POS no cuenta con la tarifa acordada":["Mala venta - expectativa comercial incorrecta", "Condiciones comerciales informadas incorrectamente", "Informar sobre la nueva campaña y en todo caso derivar con su ejecutivo de BBVA"],
  "POS problema con abonos":["Liquidaciones / abonos", "Problemas con liquidación de pagos", "Si tiene problemas, derivar a la mesa para su atención."],
  "Los abonos le llegan con demora":["Liquidaciones / abonos", "Problemas con liquidación de pagos", "Si tiene problemas, derivar a la mesa para su atención."],
  "POS no enciende":["Problema técnico", "POS no enciende", "Validar alimentación eléctrica, batería y funcionamiento del equipo. Gestionar soporte técnico o reemplazo si corresponde."],
  "Mala Señal en el POS":["Problema técnico", "POS lento o falla de conexión", "Generar avería para solución"],
  "POS no tiene señal y no puedo cobrar":["Problema técnico", "POS lento o falla de conexión", "Generar avería para solución"],
  "POS queda procesando el pago , se demora":["Problema técnico", "POS lento o falla de conexión", "Generar avería para solución"],
  "El cobro a través del POS tarda demasiado cuando existe alta demanda":["Problema técnico", "POS lento o falla de conexión", "Generar avería para solución"],
  "POS rechaza los pagos con tarjeta":["Problema técnico", "POS rechaza pagos con tarjeta", "Realizar diagnóstico técnico del POS, validar conectividad . Escalar a soporte técnico si corresponde."],
  "Solicitó cambio de equipo":["Problema técnico", "Problemas técnicos previos", "Confirmar solución. Si tiene problemas, derivar a la mesa para su atención."],
  "No tiene contómetros o le quedan pocos":["Barrera operativa del comercio", "No tiene contómetro", "Realizar solicitud de envío de contómetros"],
  "Le parece complicado usar el POS":["Adopción / conocimiento", "No sabe usar el POS", "Programar capacitación, agendar sesión y enviar mail confirmando sesión"],
  "No sabe revisar sus ventas o abonos":["Adopción / conocimiento", "No sabe usar el POS", "Programar capacitación, agendar sesión y enviar mail confirmando sesión"],
  "Le falta una función":["Producto / funcionalidad", "Identificar la funcionalidad faltante", "Identificar la funcionalidad requerida, validar su disponibilidad y comunicar alternativas o gestionar el requerimiento."],
  "Soporte no ayudó al comercio":["Disconformidad con el servicio", "Atención al cliente insatisfactoria", "Confirmar solución. Si tiene problemas, derivar a la mesa para su atención."],
  "Su funcionario de BBVA no responde":["Disconformidad con el servicio", "Atención al cliente insatisfactoria", "Confirmar solución. Si tiene problemas, derivar a la mesa para su atención."],
  "Teléfono del comercio que se comunicó a soporte":["Problema técnico", "Comercio se comunicó a soporte", "Registrar el teléfono con el que el comercio se comunicó a soporte y confirmar con Soporte que el caso fue atendido."],
  "Desconfía de la visita (duda que representemos a BBVA)":["Validación de identidad", "Desconfianza de representante en visita", "Soporte ya cuenta con las credenciales de los ejecutivos en campo"]
};
// Motivos en el orden en que se muestran, con el nombre corto que lee el ejecutivo
const TEMAS_BBVA = [["Preferencia por competencia","Usa la competencia"],["Mala venta - falta de necesidad","No lo necesita"],["Condiciones comerciales","Tasa y condiciones"],
  ["Mala venta - expectativa comercial incorrecta","Le ofrecieron otra cosa"],["Liquidaciones / abonos","Abonos"],["Problema técnico","Falla del POS"],["Barrera operativa del comercio","Contómetros"],
  ["Adopción / conocimiento","No sabe usarlo"],["Producto / funcionalidad","Le falta una función"],["Disconformidad con el servicio","Mala atención"],["Validación de identidad","Desconfía de la visita"]];
// 01/11 (pedido de Jose: que el feedback no se sienta pesado): las 6 frases que más marcan los ejecutivos, medido en v2_visitas
// ese día (cubren 7 de cada 10 feedback sin contar «No se encontraba…» ni «Sin observaciones»). Van como botones grandes arriba.
const FB_FRECUENTES = ["Usa POS de otra marca","Cobra con Yape o Plin para no pagar comisión","Soporte no ayudó al comercio",
  "El cobro a través del POS tarda demasiado cuando existe alta demanda","POS queda procesando el pago , se demora","Pide una tasa más baja"];
// Lo que se lee en pantalla; lo que se guarda es siempre el texto oficial
const FB_CORTO = { "Cobra con Yape o Plin para no pagar comisión":"Cobra con Yape o Plin", "Soporte no ayudó al comercio":"Soporte no lo ayudó",
  "El cobro a través del POS tarda demasiado cuando existe alta demanda":"El POS tarda cuando hay mucha gente", "POS queda procesando el pago , se demora":"El POS se queda procesando",
  "No necesitaba los POS":"No necesita el POS", "POS no tiene señal y no puedo cobrar":"Sin señal, no puede cobrar", "Mala Señal en el POS":"Mala señal en el POS",
  "Desconfía de la visita (duda que representemos a BBVA)":"Desconfía de la visita", "POS no cuenta con la tarifa acordada":"No tiene la tarifa que le ofrecieron",
  "No tiene contómetros o le quedan pocos":"Sin contómetros o le quedan pocos", "Su funcionario de BBVA no responde":"Su funcionario BBVA no responde" };
const fbCorto = t => FB_CORTO[t] || t;
const RAMAS_CORTAS = { "Competencia y otros medios de cobro":"Competencia", "Tasa y abonos":"Tasa y abonos", "Equipo y contómetros":"Equipo y contómetros", "Uso del POS":"Uso del POS", "Atención y soporte":"Atención y soporte", "Decisión y necesidad":"Decisión y necesidad" };
const ACCIONES = [
  ["Evaluar mejora de tasa", ["Competencia y otros medios de cobro","Tasa y abonos"]],
  ["Expliqué cómo y cuándo abona Openpay", ["Competencia y otros medios de cobro","Tasa y abonos","Uso del POS"]],
  ["Ofrecí evaluación de préstamo BBVA", ["Competencia y otros medios de cobro","Tasa y abonos","Decisión y necesidad"]],
  ["Mostré los beneficios de cobrar con tarjeta", ["Competencia y otros medios de cobro","Decisión y necesidad"]],
  ["Revisar la tarifa acordada con BBVA", ["Tasa y abonos"]],
  ["Validé el estado del equipo", ["Equipo y contómetros"]],
  ["Descarté errores en sitio (reinicio, chip, batería)", ["Equipo y contómetros"]],
  ["Solicité reposición de contómetros", ["Equipo y contómetros"]],
  ["Solicité cambio de equipo (sin costo)", ["Equipo y contómetros"]],
  ["Solicité cambio de equipo (con costo)", ["Equipo y contómetros"]],
  ["Capacitación en el momento", ["Equipo y contómetros","Uso del POS"]],
  ["Capacitación programada", ["Uso del POS"]],
  ["Llamé a soporte", ["Equipo y contómetros","Atención y soporte"]],
  ["Generé ticket de atención", ["Equipo y contómetros","Atención y soporte","Tasa y abonos"]],
  ["Seguimiento del caso", ["Tasa y abonos","Equipo y contómetros","Atención y soporte"]],
  ["Derivé a postventa", ["Tasa y abonos","Equipo y contómetros","Atención y soporte"]],
  ["Derivé a BBVA con urgencia", ["Tasa y abonos","Equipo y contómetros","Atención y soporte"]],
  ["Reagendé con quien decide", ["Decisión y necesidad"]],
  ["Otra acción", FEEDBACK.map(g => g[0])],
];
const COMPETIDORES = ["Niubiz", "Izipay", "Culqi", "Mercado Pago", "Otro"];
const PREFIERE_POR = ["Tasa", "Abono más rápido", "Equipo o señal", "Costumbre o atención"];
const NO_NECESITA_POR = ["Pocas ventas con tarjeta", "Negocio cerrado o por cerrar", "Otro motivo"];
const FB_OTRA_MARCA = "Usa POS de otra marca", FB_NO_NECESITA = "No necesitaba los POS", FB_CONTOMETROS = "No tiene contómetros o le quedan pocos";
const FB_DEMORA = "Los abonos le llegan con demora", BANCOS_ABONO = ["BBVA", "Otro banco"];
const ramaDe = t => (FEEDBACK.find(g => g[1].includes(t)) || [])[0];
// ramas marcadas, en el orden del árbol
const ramasDe = fb => FEEDBACK.map(g => g[0]).filter(g => (fb || []).some(t => ramaDe(t) === g));
const extVacio = () => ({ competidores:[], competidor_otro:"", tasa_competidor:"", prefiere_por:[], no_necesita_por:null, dias_demora_abono:"", banco_abono:null,
  fb_principal:null, accion_estado:null, numero_ticket:"" });
const FB_NINGUNO = "Sin observaciones del comercio";
/* «¿Cómo fue la visita?» (26/09, simplificación pedida por Jose). Una sola primera pregunta que llena sola
   con quién, qué pasó, motivo y dirección, para que no haya combinaciones ambiguas. */
const FB_DEC = "No se encontraba la persona que tomaba decisiones", ACC_REAG = "Reagendé con quien decide";
const MODOS = [
  ["hable", "Hablé con el dueño o el encargado", "Te dio su posición sobre el POS"],
  ["volver", "No estaba quien decide · quedamos en volver", "Anotas la fecha en que vuelves"],
  ["sin", "No estaba quien decide · sin compromiso", "No te dieron información ni una fecha"],
  ["nadie", "No se pudo hacer la visita", "Cerrado, nadie atendió, zona insegura u otro motivo"],
  ["noesta", "El comercio no está en esta dirección", "Otro negocio, una vivienda o nadie lo conoce"]];
// «No se pudo hacer la visita» (29/09, propuesta aprobada por Gabriel): todas cuentan como visita.
// «Cerrado» se guarda igual que antes y se lee «Cerrado hoy».
const MOTIVOS_NADIE = [["Cerrado", "Cerrado hoy"], ["Cerró definitivamente", "Cerró definitivamente"], ["No atendió", "Nadie atendió"],
  ["Zona insegura", "Zona insegura"], ["Otro motivo", "Otro motivo"]];
// Con zona insegura u otro motivo no se sabe si el local está en la dirección
const MOTIVOS_SIN_DIRECCION = ["Zona insegura", "Otro motivo"];
// el modo que cuenta: si el comercio no estaba en la dirección pero lo encontró, vale lo que pasó en el nuevo lugar
function modoEfectivo(r){
  if (!r) return null;
  if (r.modo === "noesta") return r.ubicado === "si" ? (r.modo2 || null) : r.ubicado === "no" ? "noesta" : null;
  return r.modo || null;
}
// modo a partir de lo guardado (corrección, IA)
function modoDesde(v){
  const out = { modo:null, modo2:null, conQuien:null, ubicado:null };
  if (v.con === "Nadie"){
    if (v.motivo === "Dirección errada"){ out.modo = "noesta"; out.ubicado = "no"; }
    else { out.modo = "nadie"; out.motivo = v.motivo === "No estaba" ? "No atendió" : v.motivo; }
    return out;
  }
  const base = v.que === "Reunión concretada" ? "hable" : v.que === "Reagendada" ? "volver" : v.que === "Sin éxito" ? "sin" : null;
  if (base === "hable") out.conQuien = v.con || null;
  out.modo = base;
  return out;
}
// Llena con, qué pasó, motivo y dirección según el modo, y deja el feedback coherente:
// si no estaba quien decide, «No se encontraba la persona que tomaba decisiones» queda marcado (y, si quedó volver,
// «Reagendé con quien decide»); si habló con el dueño o encargado, esa opción no aplica.
function aplicarModo(r, corr){
  const m = modoEfectivo(r);
  if (!corr){ r.dirOk = r.modo === "noesta" ? "no" : r.modo ? "si" : null; if (r.modo !== "noesta"){ r.ubicado = null; r.modo2 = null; } }
  if (m === "hable"){ r.con = r.conQuien || null; r.que = "Reunión concretada"; r.motivo = null; }
  else if (m === "volver"){ r.con = "Tercero"; r.que = "Reagendada"; r.motivo = null; }
  else if (m === "sin"){ r.con = "Tercero"; r.que = "Sin éxito"; r.motivo = null; }
  else if (m === "nadie"){ r.con = "Nadie"; r.que = null; if (!MOTIVOS_NADIE.some(([v]) => v === r.motivo)) r.motivo = null;
    if (!corr && MOTIVOS_SIN_DIRECCION.includes(r.motivo)) r.dirOk = null; }
  else if (m === "noesta"){ r.con = "Nadie"; r.que = null; r.motivo = "Dirección errada"; }
  else { r.con = null; r.que = null; r.motivo = null; }
  if (m !== "hable"){ r.decision = null; r.equipo = null; r.motivosSi = []; }
  if (m !== "volver" && m !== "hable") r.fechaNueva = "";
  if (!["hable","volver","sin"].includes(m)){ r.feedback = []; r.fbAcc = []; r.fbExt = extVacio(); r.feedbackNota = ""; r.fbAbierto = false; return; }
  let fb = (r.feedback || []).filter(t => m === "hable" ? t !== FB_DEC : t !== FB_NINGUNO);
  if (m !== "hable" && !fb.includes(FB_DEC)) fb = fb.concat(FB_DEC);
  r.feedback = [FB_NINGUNO].concat(...FEEDBACK.map(g => g[1])).filter(x => fb.includes(x));
  r.fbAcc = (r.fbAcc || []).filter(a => a !== ACC_REAG || m === "volver");
  if (m === "volver" && !r.fbAcc.includes(ACC_REAG)) r.fbAcc = r.fbAcc.concat(ACC_REAG);
  podarArbol(r);
}
function pasoModo(r, attr, corr, c){
  const op = (campo, val, t, sub, tono) => `<button class="op ${r[campo]===val?"on "+(tono||""):""}" data-${attr}="${campo}" data-val="${esc(val)}">${t}${sub?`<small>${sub}</small>`:""}</button>`;
  const tonoDe = k => k === "hable" ? "verde" : k === "nadie" || k === "noesta" ? "rojo" : "";
  const quien = `<div class="sub-paso"><span class="eyebrow">¿Con quién hablaste?</span><div class="opciones c2">${op("conQuien","Dueño","Dueño")}${op("conQuien","Tercero","Encargado o administrador")}</div></div>`;
  let h = `<div class="paso" data-paso="modo"><span class="eyebrow">¿Cómo fue la visita?</span>
    ${c ? `<div class="dir-base">${esc(dirDe(c) || "Sin dirección en la base")}${c.distrito ? `<small>${esc(c.distrito)} · dirección de la base</small>` : ""}</div>` : ""}
    <div class="opciones c1 modos">${MODOS.map(([k, t, sub]) => op("modo", k, t, sub, tonoDe(k))).join("")}</div>`;
  if (r.modo === "hable") h += quien;
  if (r.modo === "nadie") h += `<div class="sub-paso"><span class="eyebrow">¿Qué pasó?</span><div class="opciones c2">${MOTIVOS_NADIE.map(([v, t]) => op("motivo", v, t, "", "rojo")).join("")}</div>
    <div class="explica" style="margin-top:8px">${r.motivo === "Otro motivo" ? "Cuenta en el comentario qué impidió la visita. " : ""}Cuenta como visita, porque fuiste al comercio.</div></div>`;
  if (r.modo === "noesta" && corr) h += `<div class="explica" style="margin-top:8px">Queda como dirección errada: no encontraste el comercio.</div>`;
  if (r.modo === "noesta" && !corr){
    h += `<div class="sub-paso"><span class="eyebrow">¿Lo encontraste en otro lugar?</span><div class="opciones c2">${op("ubicado","si","Sí, lo encontré","cerca o en otro local","verde")}${op("ubicado","no","No lo encontré","","rojo")}</div>
      <div class="explica" style="margin-top:8px">${r.ubicado === "si" ? "Registra la visita estando en el comercio: tu ubicación de ahora queda como la suya. No hace falta escribir la dirección." : r.ubicado === "no" ? "La visita cuenta igual. Cuenta en el comentario qué hay en la dirección." : "Solo márcalo; no hace falta escribir la nueva dirección."}</div></div>`;
    if (r.ubicado === "si"){
      h += `<div class="sub-paso"><span class="eyebrow">¿Cómo fue la visita ahí?</span><div class="opciones c1 modos">${MODOS.slice(0, 3).map(([k, t, sub]) => op("modo2", k, t, sub, tonoDe(k))).join("")}</div></div>`;
      if (r.modo2 === "hable") h += quien;
    }
  }
  return h + `</div>`;
}
// Fecha para volver: obligatoria si no estaba quien decide y quedaron en volver; opcional si habló con el dueño
// o el encargado (29/09). attr = "op" (registro) o "cop" (corrección); idCampo = el input de fecha.
const conFechaVolver = r => r.que === "Reagendada" || r.que === "Reunión concretada";
function pasoFechaVolver(r, attr, idCampo){
  const hoy = new Date().toLocaleDateString("en-CA",{ timeZone:"America/Lima" });
  const campo = `<input class="campo" id="${idCampo}" type="date" min="${hoy}" value="${esc(r.fechaNueva || "")}">`;
  if (r.que === "Reagendada") return `<div class="paso" data-paso="fecha"><span class="eyebrow">¿Cuándo vuelves?</span>${campo}</div>`;
  if (r.que !== "Reunión concretada" || !r.decision) return "";
  return `<div class="paso" data-paso="fecha"><span class="eyebrow">¿Quedaron en volver? <em class="fb-oblig">(opcional)</em></span>${campo}
    ${r.fechaNueva ? `<button class="btn btn-lin mini" style="margin-top:8px" data-${attr}="fechaNueva" data-val="">No quedamos en volver</button>` : ""}
    <div class="explica" style="margin-top:8px">Si no quedaron en volver, déjalo vacío.</div></div>`;
}

// «Por qué sí»: se pregunta cuando el comercio realizará consumos (validado por Jose, 25/09/2026)
const MOTIVOS_SI = ["Ya lo usaba y seguirá usándolo", "Se resolvió su problema con el POS", "Beneficios o promociones de BBVA",
  "Sus clientes le piden pagar con tarjeta", "La tasa y las condiciones le convienen", "La asesoría del ejecutivo (aprendió a usarlo o lo configuró)"];
const diaLima = t => new Date(t).toLocaleDateString("en-CA", { timeZone:"America/Lima" });
// plazo para que la visita cuente: siguiente día hábil (lun–vie), sin pasar del fin del periodo.
// Es un aviso: el servidor decide con su calendario de feriados.
function plazoDe(visitadoEn){
  const d = new Date(diaLima(visitadoEn) + "T12:00:00Z");
  do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  const p = d.toISOString().slice(0, 10), fin = S && S.periodo && S.periodo.fin;
  return fin && diaLima(visitadoEn) <= fin && p > fin ? fin : p;
}
const nombreDe = c => c.nombre_comercial || c.razon_social;
// Identificador visible (Jose, 22/10): el documento de BBVA (RUC de 11 o DNI de 8); el customer ID solo si no hay documento.
// customer_id sigue siendo la llave interna (RPC, fichas y cola).
const idVisible = c => c && c.documento ? (String(c.documento).length === 8 ? "DNI " : "RUC ") + c.documento : "Customer ID " + (c ? c.customer_id : "");
const dirDe = c => c.direccion_corregida || c.direccion || "";
const refDe = c => c.referencia || c.referencia_base || "";
// quedó en volver (reagendada o con el dueño) y la fecha es de hoy en adelante
const volverPendiente = c => !!c.volver_el && c.volver_el >= new Date().toLocaleDateString("en-CA",{ timeZone:"America/Lima" });
// para la ruta sugerida: solo los regresos de hoy o vencidos (decisión de Jose, 29/09)
const volverHoy = c => !!c.volver_el && c.volver_el <= new Date().toLocaleDateString("en-CA",{ timeZone:"America/Lima" });
const tieneGeo = c => c.geo_lat != null && c.geo_lng != null && c.geo_calidad !== "distrito";
const destinoTxt = c => [dirDe(c), c.distrito, "Lima"].filter(Boolean).join(", ");
const urlGoogle = c => "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(tieneGeo(c) ? c.geo_lat + "," + c.geo_lng : destinoTxt(c));
const urlWaze = c => tieneGeo(c) ? `https://waze.com/ul?ll=${c.geo_lat},${c.geo_lng}&navigate=yes` : "https://waze.com/ul?navigate=yes&q=" + encodeURIComponent(destinoTxt(c));
function urlRuta(cs){
  const ps = cs.filter(c => c.estado === "por" || c.estado === "uno" || c.estado === "rag" || volverHoy(c)).slice(0, 10);
  const lista = (ps.length ? ps : cs.slice(0, 10)).map(c => tieneGeo(c) ? c.geo_lat + "," + c.geo_lng : destinoTxt(c));
  if (!lista.length) return "#";
  const dest = lista[lista.length-1], way = lista.slice(0, -1);
  return "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(dest) + (way.length ? "&waypoints=" + encodeURIComponent(way.join("|")) : "");
}
const CALIDAD = { comercio:"ubicado por el nombre del comercio", numero:"ubicado por calle y número", calle:"ubicación aproximada: la calle", lugar:"ubicación aproximada: la zona", distrito:"solo el distrito: confirma la dirección en campo", sin_ubicar:"sin punto en el mapa" };
/* Base 2026-11 en bloques (ESPEC_nueva_estructura_2026-11, sección 2, aprobada por Jose el 20/10).
   225 comercios por ejecutivo y periodo, en dos bloques quincenales. «origen» separa la base nueva de la base anterior
   (visitados antes de la base nueva: no son pendientes, pero cuentan si BBVA los reactiva). Con la base vieja,
   que no trae «origen», el celular se ve como antes. */
const META_PERIODO = 225;
const DEL_DIA = 8, RUTA_ESPECIAL = /^Ruta 9[89]\b|Base anterior|Por ubicar/i;
const GRUPO = { 1:{ t:"Ubicado al 100 %", c:"g1", chip:"Al 100 %" }, 2:{ t:"Rango cercano", c:"g2", chip:"Cercanos" }, 3:{ t:"Llama antes de ir", c:"g3", chip:"Llamar antes" } };
const hayBloques = () => S.base.some(c => c.origen);
const esNueva = c => c.origen === "base_nueva";
const esAnterior = c => c.origen === "base_anterior";
const potDe = c => Number(c.potencial) || 0;
const porPotencial = (a, b) => potDe(b) - potDe(a);
function bloqueInfo(){
  const hoy = diaLima(Date.now()), mios = S.base.filter(c => esMio(c) && esNueva(c)), fechas = {};
  mios.forEach(c => { if (c.bloque && c.bloque_ini && c.bloque_fin) fechas[c.bloque] = { ini:c.bloque_ini, fin:c.bloque_fin }; });
  const hay = [...new Set(mios.map(c => c.bloque).filter(Boolean))].sort();
  const n = hay.find(b => fechas[b] && fechas[b].ini <= hoy && hoy <= fechas[b].fin) || hay[hay.length - 1] || null;
  const f = fechas[n] || null;
  const quedan = f ? Math.max(0, Math.ceil((new Date(f.fin + "T23:59:59-05:00") - new Date()) / 86400000)) : null;
  return { n, f, quedan, del: mios.filter(c => c.bloque === n), mios };
}
/* Ojo de privacidad (20/10): cerrado al entrar y sin recordar el estado. Oculta montos, potenciales y volúmenes;
   de los celulares deja ver los 3 últimos dígitos y de los correos la primera letra y el dominio. */
const OCULTO = '<span class="oculto">••••</span>';
const sol = n => n == null || n === "" ? "Sin dato" : S.ver ? "S/ " + Math.round(Number(n)).toLocaleString("es-PE") : "S/ " + OCULTO;
const tapar = t => String(t).replace(/[^\s@,;]+@([^\s@,;]+)/g, (m, d) => m[0] + "•••@" + d).replace(/\d(?=(?:\D*\d){3})/g, "•");
const privado = t => !t ? "" : S.ver ? esc(t) : esc(tapar(t));
function botonOjo(){
  return `<button type="button" class="ojo${S.ver ? " on" : ""}" data-ojo aria-pressed="${S.ver}">${S.ver ? ICON.ojo : ICON.ojoNo}<span>${S.ver ? "Datos visibles" : "Datos ocultos"}</span></button>`;
}
// Vista «como» (solo lectura): se quita todo lo que escribe
const SOLO_ESCRITURA = "[data-registrar],[data-mover],[data-armar],[data-sug-usar],[data-dictar-visita],[data-editar],[data-guardar-datos],[data-corr],[data-acc],[data-seg],[data-recup-accion],[data-enviar-cola],[data-corregir-cola],[data-corregir-hoy]";
const baseVisible = l => S.como ? l.filter(c => c.correo === S.como.correo && (c.origen !== "salida" || (c.visitas || 0) > 0)) : l;
// Ruta propia (21/10): el ejecutivo mueve comercios entre rutas y cambia el orden (v2_armar_ruta). La recomendada queda en
// ruta_rec y orden_rec; ruta y orden pasan a ser la que manda en el celular. Sin ruta_propia (o con la base de antes), todo igual.
const prepararBase = l => baseVisible(l).map(c => Object.assign(c, { ruta_rec:c.ruta, orden_rec:c.orden }, c.ruta_propia ? { ruta:c.ruta_propia, orden:c.orden_propio } : {}));
function avisar(msg, ms){ S.toast = msg; pintar(); clearTimeout(avisar._t); avisar._t = setTimeout(() => { S.toast = null; pintar(); }, ms || 3600); }

const ICON = {
  mic:'<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  chispa:'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 17l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z"/></svg>',
  casa:'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/></svg>',
  lista:'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/></svg>',
  mas:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  filtro:'<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-2px"><path d="M3 5h18l-7 8v6l-4 2v-8z"/></svg>',
  ruta:'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7"/></svg>',
  avance:'<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  pin:'<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  reloj:'<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  act:'<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  atras:'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  ojo:'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  ojoNo:'<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.9 17.9A10.8 10.8 0 0 1 12 19C5 19 1 12 1 12a19.6 19.6 0 0 1 5.1-5.9M9.9 5.2A9.9 9.9 0 0 1 12 5c7 0 11 7 11 7a19.7 19.7 0 0 1-2.2 3.2M14.1 14.1a3 3 0 1 1-4.2-4.2"/><path d="M1 1l22 22"/></svg>'
};

/* ---------------- datos ---------------- */
async function cargar(){
  S.cargando = true; S.error = ""; pintar();
  try {
    const hoy = new Date().toLocaleDateString("en-CA",{ timeZone:"America/Lima" });
    const [u, p, b, r] = await Promise.all([
      sb.from("usuarios").select("correo,nombre,nombre_corto,rol,activo").eq("correo", S.sesion.user.email.toLowerCase()).maybeSingle(),
      sb.from("v2_periodos").select("*").lte("ini", hoy).gte("fin", hoy).maybeSingle(),
      sb.rpc("v2_mi_base"),
      sb.rpc("v2_mis_revisiones")
    ]);
    if (u.error) throw u.error; if (b.error) throw b.error;
    S.rev = (r && r.data && r.data[0]) || null;
    if (!u.data || !u.data.activo) throw new Error("Tu usuario no está activo en el CRM. Escríbele a Jose.");
    S.yo = u.data; S.admin = ["Analista","Manager"].includes(u.data.rol);
    if (COMO && S.admin && !S.como){
      const q = await sb.from("usuarios").select("correo,nombre,nombre_corto").eq("correo", COMO).maybeSingle();
      S.como = { correo: COMO, nombre: (q.data && (q.data.nombre_corto || q.data.nombre)) || COMO.split("@")[0] };
      S.yo = Object.assign({}, S.yo, { correo: COMO, nombre_corto: S.como.nombre, nombre: S.como.nombre }); S.admin = false; S.cola = [];
      // solo lectura de verdad: además de quitar los botones, solo pasan las lecturas
      const LECTURAS = new Set(["v2_mi_base","v2_mis_revisiones","v2_actividad","v2_visitas_de","v2_avance","v2_mis_seguimientos","v2_mis_reactivados_bbva","v2_mis_recuperos","v2_mis_cierres"]);
      const rpcReal = sb.rpc.bind(sb);
      sb.rpc = (fn, args) => LECTURAS.has(fn) ? rpcReal(fn, args) : Promise.resolve({ data:null, error:{ message:"Vista de Jose: aquí no se guardan cambios." } });
    }
    S.periodo = p.data || null; S.base = prepararBase(b.data || []);
  } catch(e){ S.error = e.message || String(e); }
  S.cargando = false; pintar(); vaciarCola(); cargarRevisiones(); cargarSeguimientos().then(() => { S._mantenerScroll = true; pintar(); });
}
async function cargarRevisiones(){
  if (S.admin || !S.periodo || !S.rev || !S.rev.en_revision){ S.revVisitas = []; return; }
  const hoy = new Date().toLocaleDateString("en-CA",{ timeZone:"America/Lima" });
  const { data } = await sb.rpc("v2_actividad", { p_desde:S.periodo.ini, p_hasta:hoy });
  S.revVisitas = (data || []).filter(v => v.validacion === "observada" && v.estado_anul !== "anulada");
  S._mantenerScroll = true; pintar();
}
async function historial(cid){
  const { data } = await sb.rpc("v2_visitas_de", { p_customer_id: cid });
  S.hist[cid] = data || []; S._mantenerScroll = true; pintar();
}
// Solo los argumentos de la función: la cola guarda además la marca del rechazo
const soloArgs = v => Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith("p_")));
async function enviar(v){
  const { error } = await sb.rpc("v2_registrar_visita", soloArgs(v));
  if (error) throw error;
}
// Regla n.º 1: una visita que el servidor rechaza no se borra del celular. Queda «pendiente de revisar»
// con el mensaje del servidor, hasta que el ejecutivo la corrija y la reenvíe.
// Si llega «nueva» (lo que el ejecutivo corrigió), reemplaza a lo que estaba en la cola.
function marcarRechazo(uidV, msg, nueva){
  const i = S.cola.findIndex(x => x.p_cliente_uid === uidV); if (i < 0) return;
  if (nueva) S.cola[i] = Object.assign({}, nueva);
  S.cola[i]._rechazo = { msg: msg || "error desconocido", en: new Date().toISOString() }; guardarCola();
  reportarRetenida(S.cola[i]);
}
// El analista se entera de cada visita retenida y decide; si la descarta, el celular la quita al sincronizar.
async function reportarRetenida(v){
  try {
    const { data, error } = await sb.rpc("v2_reportar_retenida", { p_cliente_uid:v.p_cliente_uid, p_payload:soloArgs(v), p_mensaje:v._rechazo.msg });
    if (error) return;
    const x = S.cola.find(y => y.p_cliente_uid === v.p_cliente_uid);
    if (x && x._rechazo){ x._rechazo.avisada = true; guardarCola(); }
    if (data === "registrada" || data === "descartada") sincronizarRetenidas();
  } catch(e){}
}
async function sincronizarRetenidas(){
  const rech = S.cola.filter(v => v._rechazo);
  if (!rech.length || !navigator.onLine) return;
  for (const v of rech.filter(v => !v._rechazo.avisada)) await reportarRetenida(v);
  try {
    const { data, error } = await sb.rpc("v2_mis_retenidas");
    if (error || !data) return;
    const fin = new Map(data.filter(r => r.estado === "descartada" || r.estado === "registrada").map(r => [r.cliente_uid, r.estado]));
    const desc = S.cola.filter(v => v._rechazo && fin.get(v.p_cliente_uid) === "descartada").length;
    const antes = S.cola.length;
    S.cola = S.cola.filter(v => !(v._rechazo && fin.has(v.p_cliente_uid)));
    if (S.cola.length !== antes){ guardarCola(); S._mantenerScroll = true; pintar(); }
    if (desc) avisar(`El analista descartó ${desc === 1 ? "una visita que no se podía registrar" : desc + " visitas que no se podían registrar"}. Ya no ${desc === 1 ? "está" : "están"} en tu celular.`, 7000);
  } catch(e){}
}
async function vaciarCola(){
  if (S.como || (COMO && !S.yo) || !S.cola.length || !navigator.onLine) return;
  await sincronizarRetenidas();
  const pend = S.cola.filter(v => !v._rechazo); let ok = 0, tarde = 0, rech = 0; const hoy = diaLima(Date.now());
  for (const v of pend){
    try { await enviar(v); S.cola = S.cola.filter(x => x.p_cliente_uid !== v.p_cliente_uid); ok++; if (plazoDe(v.p_visitado_en) < hoy) tarde++; }
    catch(e){ if (!/fetch|network|Failed/i.test(e.message || "")){ marcarRechazo(v.p_cliente_uid, e.message); rech++; } }
  }
  if (rech) avisar(`${rech === 1 ? "Una visita guardada sin señal no se pudo registrar" : rech + " visitas guardadas sin señal no se pudieron registrar"}. Siguen en el celular como «pendiente de revisar»: corrígela${rech === 1 ? "" : "s"} y reenvíala${rech === 1 ? "" : "s"} desde el inicio.`, 8000);
  guardarCola();
  if (ok){ avisar(`Se enviaron ${ok} visita(s) que estaban guardadas en el celular.${tarde ? ` ${tarde === 1 ? "Una llegó" : tarde + " llegaron"} fuera de plazo: ${tarde === 1 ? "queda" : "quedan"} en tu historial, pero no ${tarde === 1 ? "cuenta" : "cuentan"} para el bono.` : ""}`, tarde ? 8000 : undefined); recargarBase(); }
}
async function recargarBase(){ const [b, r] = await Promise.all([sb.rpc("v2_mi_base"), sb.rpc("v2_mis_revisiones"), cargarSeguimientos()]); if (!b.error){ S.base = prepararBase(b.data || []); S.rev = (r && r.data && r.data[0]) || S.rev; S._mantenerScroll = true; pintar(); } S.avance = null; S.act = null; cargarRevisiones(); }
async function cargarActividad(){
  if (S._actCargando) return;
  S._actCargando = true; S.actErr = "";
  const hoy = new Date().toLocaleDateString("en-CA", { timeZone:"America/Lima" });
  const menos = n => { const d = new Date(new Date(hoy + "T12:00:00Z").getTime() - n*86400000); return d.toISOString().slice(0,10); };
  const arg = S.actDia === "hoy" ? { p_desde: hoy } : S.actDia === "ayer" ? { p_desde: menos(1), p_hasta: menos(1) }
            : { p_desde: (S.periodo && S.periodo.ini) || menos(30), p_hasta: hoy };
  const { data, error } = await sb.rpc("v2_actividad", arg);
  S._actCargando = false;
  if (error){ S.actErr = error.message || String(error); } else { S.act = (data || []).filter(v => !S.como || v.correo === S.como.correo); S.actEn = new Date(); }
  S._mantenerScroll = true; pintar();
}
/* ---------- Mis cierres (24/10) ----------
   Los periodos cerrados del ejecutivo, como se firmaron en su acta: alcances, incentivo (pagado / retenido) y su bolsa
   retenida. Todo en % del sueldo base: los sueldos no viven en el CRM. Solo ve lo suyo (v2_mis_cierres); Jose lo ve en
   «Ver su celular». Los porcentajes se tapan con el ojo de privacidad. */
const pestanasAvance = () => `<div class="chips" role="tablist"><button class="chip ${S.avTab === "cierres" ? "" : "on"}" data-av-tab="periodo" role="tab" aria-selected="${S.avTab !== "cierres"}">Este periodo</button><button class="chip ${S.avTab === "cierres" ? "on" : ""}" data-av-tab="cierres" role="tab" aria-selected="${S.avTab === "cierres"}">Mis cierres</button></div>`;
async function cargarMisCierres(){
  if (S._cierresCargando) return;
  S._cierresCargando = true; S.cierresErr = "";
  const { data, error } = await sb.rpc("v2_mis_cierres", S.como ? { p_correo:S.como.correo } : {});
  S._cierresCargando = false;
  if (error) S.cierresErr = error.message || String(error); else S.misCierres = data || [];
  S._mantenerScroll = true; pintar();
}
const pctCi = v => v == null ? "—" : S.ver ? (Math.round(Number(v) * 100) / 100).toFixed(2).replace(".", ",").replace(/,?0+$/, "") + " %" : OCULTO + " %";
function vistaMisCierres(){
  if (S.misCierres === undefined && !S.cierresErr) cargarMisCierres();
  const cab = `<div class="barra"><div class="fila-ent"><h1>Mi avance</h1>${botonOjo()}</div><div style="color:var(--cabecera-sub);font-size:13px">Mis periodos cerrados · en % del sueldo base</div></div>${pestanasAvance()}`;
  const envolver = c => `<div class="vista">${cab}<div class="cuerpo" style="margin-top:14px">${c}</div></div>`;
  if (S.cierresErr) return envolver(`<div class="card"><h2>No se pudieron leer tus cierres</h2><div class="nota">${esc(S.cierresErr)}</div>
    <button class="btn btn-sec btn-full" style="margin-top:10px" data-reintentar-cierres>Reintentar</button></div>`);
  if (!S.misCierres) return envolver(`<div class="card"><div class="nota">Leyendo tus cierres…</div></div>`);
  if (!S.misCierres.length) return envolver(`<div class="card"><h2>Todavía no tienes periodos cerrados</h2><div class="nota">Cuando se cierre un periodo, aquí vas a ver lo que lograste y tu incentivo.</div></div>`);
  const l = S.misCierres, mx = Math.max(30, ...l.map(r => Number(r.incentivo_pct)));
  const bolsa = l.reduce((n, r) => n + Number(r.retenido_pct || 0), 0);
  const corto = r => String(r.nombre).split("·").pop().trim();
  const barras = `<div class="card"><h2>Mi incentivo por periodo</h2><div class="ci-mini">${l.map(r => `<div class="c"><span class="v">${pctCi(r.incentivo_pct)}</span><i style="height:${S.ver ? Math.max(4, Number(r.incentivo_pct) / mx * 90) : 4}px"></i><span class="e">${esc(corto(r))}</span></div>`).join("")}${S.periodo && !l.some(r => r.periodo === S.periodo.id) ? `<div class="c curso"><span class="v">—</span><i style="height:4px"></i><span class="e">en curso</span></div>` : ""}</div></div>`;
  const tarjetas = [...l].reverse().map(r => `<div class="card"><div class="fila-ent"><h2 style="margin:0">${esc(r.nombre)}</h2><span class="ci-cerrado">cerrado</span></div>
    <div class="nota" style="margin:2px 0 8px">${fISO(r.ini)} al ${fISO(r.fin)}</div>
    ${(r.alcances || []).map(a => `<div class="ci-fila"><span>${esc(a.k)}</span><b>${esc(a.v)}</b></div>`).join("")}
    <div class="ci-fila"><span>Incentivo</span><b>${pctCi(r.incentivo_pct)}</b></div>
    <div class="ci-fila"><span>Pagado / retenido</span><b>${pctCi(r.pagado_pct)} / ${pctCi(r.retenido_pct)}</b></div></div>`).join("");
  const bolsaCard = `<div class="card ci-bolsa"><div class="eyebrow">Mi bolsa retenida</div><b>${pctCi(bolsa)}</b><span>del sueldo base · es lo retenido de cada cierre, que se guarda para el cierre del proyecto</span></div>`;
  return envolver(barras + bolsaCard + tarjetas);
}
async function cargarAvance(){
  if (S._avanceCargando) return;
  S._avanceCargando = true; S.avanceErr = "";
  const { data, error } = await sb.rpc("v2_avance");
  S._avanceCargando = false;
  if (error){ S.avanceErr = error.message || String(error); } else { S.avance = data || []; S.avanceEn = new Date(); }
  S._mantenerScroll = true; pintar();
}

const miCorreo = () => (S.yo && S.yo.correo || "").toLowerCase();
const esMio = c => S.admin ? !!c.correo : c.correo === miCorreo();
function metricas(){
  const mios = S.base.filter(esMio);
  const bl = hayBloques();
  const visitados = mios.filter(c => c.visitas_validas > 0 && (!bl || esNueva(c))).length;
  // «Reactivados que cuentan» (Jose, 21/10): en la lista de BBVA del último corte y con 2 días de transacciones después de la
  // visita con contacto (v2_mis_reactivados_bbva). Incluye la base anterior. Si esa lectura falla, se usa el estado del comercio.
  const reactivados = S.rbbva ? mios.filter(c => { const f = rbbvaDe(c); return !!f && f.dias_trx >= 2; }).length : mios.filter(c => c.estado === "rea").length;
  const conv = visitados ? reactivados / visitados * 100 : 0;
  const ejecutivos = new Set(mios.map(c => c.correo)).size || 1;
  return { visitados, reactivados, conv, total: mios.filter(c => !bl || esNueva(c)).length, meta: S.admin ? META_PERIODO * ejecutivos : META_PERIODO };
}
function rutas(){
  const m = new Map();
  S.base.forEach(c => { const k = c.ruta || ("Distrito · " + (c.distrito || "sin distrito")); if (!m.has(k)) m.set(k, []); m.get(k).push(c); });
  return [...m.entries()].map(([nombre, cs]) => ({ nombre, cs: cs.sort((a,b) => (a.orden||999) - (b.orden||999)) }))
    .sort((a,b) => a.nombre.localeCompare(b.nombre, "es", { numeric:true }));
}
// Rutas del bloque (20/10): en la ruta recomendada, el orden 1 a 8 es «del día» y del 9 en adelante son opcionales que
// no traban la ruta. Si el ejecutivo armó la ruta (ruta_propia), todas sus paradas son del día.
// «Ruta 98 · Base anterior» y «Ruta 99 · Por ubicar» nunca son la ruta de hoy.
// la regla va por ruta: v2_armar_ruta solo marca los comercios que se movieron, no los que quedaron en su lugar
const rutaArmada = n => !!n && S.base.some(x => x.ruta === n && x.ruta_propia);
const esOpcional = c => hayBloques() && c.orden > DEL_DIA && !rutaArmada(c.ruta);
const rutaEspecial = r => hayBloques() && RUTA_ESPECIAL.test(r.nombre);
// La ruta de hoy: la de la última visita si le quedan comercios del día por visitar; si no, la primera con pendientes del día
function rutaHoyDe(rs){
  const pendiente = r => !rutaEspecial(r) && r.cs.some(c => c.estado === "por" && !esOpcional(c) && (!c.correo || esMio(c)));
  const ultima = S.base.filter(c => c.ultima_visita && esMio(c)).sort((a,b) => String(b.ultima_visita).localeCompare(String(a.ultima_visita)))[0];
  const rutaUltima = ultima ? rs.find(r => r.cs.includes(ultima)) : null;
  return (rutaUltima && pendiente(rutaUltima) ? rutaUltima : null) || rs.find(pendiente) || rs.find(r => !rutaEspecial(r)) || null;
}
// Rutas que puede armar el ejecutivo: las que tienen comercios suyos. Los de «salida» (se ven solo si tienen visita) no se mueven.
const movible = c => esMio(c) && c.origen !== "salida";
const misRutas = () => [...new Set(S.base.filter(c => movible(c) && c.ruta).map(c => c.ruta))].sort((a,b) => a.localeCompare(b, "es", { numeric:true }));
const deRuta = nombre => S.base.filter(c => movible(c) && c.ruta === nombre).sort((a,b) => (a.orden||999) - (b.orden||999));
async function armarRuta(ruta, ids){
  const { error } = await sb.rpc("v2_armar_ruta", { p_ruta:ruta, p_customer_ids:ids });
  if (error) return /fetch|network|conex/i.test(error.message) ? "Sin señal. Inténtalo cuando vuelva la conexión." : error.message;
  await recargarBase(); return "";
}
/* Ruta sugerida del día (Jose, 04/12/2026). Las rutas «Cluster» salen de la carga de la base y no cambian. Esta se arma aquí, cada
   día, con lo que le queda al ejecutivo: comercios por visitar y revisitas de seguimiento (no estaba quien decide, cerrado hoy,
   nadie atendió), todos con punto en el mapa. Cercanía primero (zona de hasta 3 km); dentro de la zona van antes los de mayor
   potencial y las revisitas. No guarda nada: «Usar y ajustar» la abre en el armado de ruta (v2_armar_ruta) para que el ejecutivo
   la cambie. No toca visitas ni el medidor (Regla n.º 1). */
const RADIO_ZONA = 3000, SUG_OPCIONALES = 4;
const hoyLima = () => new Date().toLocaleDateString("en-CA", { timeZone:"America/Lima" });
const fechaLima = ts => ts ? new Date(ts).toLocaleDateString("en-CA", { timeZone:"America/Lima" }) : "";
const diasEntre = (a, b) => Math.round((new Date(b + "T12:00:00Z") - new Date(a + "T12:00:00Z")) / 86400000);
// Por qué se sugiere volver: "decide" (no estaba quien decide: Reagendada o Sin éxito) o "nadie" (cerrado hoy / nadie atendió)
function tipoRevisita(c){
  if (!fueVisitado(c)) return "";
  if (c.ultima_que === "Reagendada" || c.ultima_que === "Sin éxito") return "decide";
  if (c.ultima_que === "Nadie" && (c.ultima_motivo === "Cerrado" || c.ultima_motivo === "No atendió")) return "nadie";
  return "";
}
function candidatosSug(){
  const hoy = hoyLima();
  return S.base.filter(c => {
    if (!movible(c) || !tieneGeo(c) || c.geo_calidad === "sin_ubicar") return false;
    if (hayBloques() && !esNueva(c)) return false;
    if (!fueVisitado(c)) return c.estado === "por";
    const t = tipoRevisita(c);
    if (!t || c.estado === "rea" || c.estado === "des" || c.estado === "can") return false;
    if (fechaLima(c.ultima_visita) >= hoy) return false;            // ya se visitó hoy
    return !c.volver_el || c.volver_el <= hoy;                       // si quedó fecha para volver, solo desde ese día
  });
}
// El cálculo pesa (distancias entre comercios) y pintar() se llama muchas veces: se guarda por día y por estado de la base
let _cacheSug = { k:"", z:null };
function zonasSugeridas(n){
  const k = hoyLima() + "|" + S.base.length + "|" + S.base.reduce((a, c) => a + (c.visitas || 0) + (c.volver_el ? 1 : 0) + (c.ruta_propia ? 1 : 0), 0) + "|" + (S.sugBase || 0);
  if (_cacheSug.k !== k) _cacheSug = { k, z:calcularZonasSug() };
  return _cacheSug.z.slice(0, n || 3);
}
function calcularZonasSug(){
  const n = 3, hoy = hoyLima(), cs = candidatosSug();
  if (!cs.length) return [];
  const pots = cs.map(c => Number(c.potencial) || 0).filter(x => x > 0).sort((a, b) => a - b);
  const tope = pots.length ? pots[Math.min(pots.length - 1, Math.floor(pots.length * 0.9))] : 1;
  const item = c => { const rev = tipoRevisita(c), p = Math.min(1, (Number(c.potencial) || 0) / tope);
    return { c, rev, p, w: 1 + 1.5 * p + (rev === "decide" ? 1.2 : rev === "nadie" ? 0.8 : 0) + (c.volver_el && c.volver_el <= hoy ? 0.8 : 0) }; };
  let resto = cs.map(item);
  const zonas = [];
  while (zonas.length < (n || 3) && resto.length){
    let mejor = null;
    for (const s of resto){
      const miembros = resto.filter(x => x === s || metrosEntre(s.c.geo_lat, s.c.geo_lng, x.c.geo_lat, x.c.geo_lng) <= RADIO_ZONA);
      const pts = miembros.reduce((a, x) => a + x.w, 0);
      if (!mejor || pts > mejor.pts) mejor = { miembros, pts };
    }
    const m = mejor.miembros, lat = m.reduce((a, x) => a + x.c.geo_lat, 0) / m.length, lng = m.reduce((a, x) => a + x.c.geo_lng, 0) / m.length;
    // en la zona: mayor peso y menor distancia al centro; los 8 primeros son del día y los 4 siguientes, opcionales
    const punt = m.map(x => ({ ...x, s: x.w - 0.5 * metrosEntre(lat, lng, x.c.geo_lat, x.c.geo_lng) / RADIO_ZONA })).sort((a, b) => b.s - a.s);
    const dia = ordenarCamino(punt.slice(0, DEL_DIA)), opc = ordenarCamino(punt.slice(DEL_DIA, DEL_DIA + SUG_OPCIONALES), dia[dia.length - 1]);
    const cuenta = {}; dia.forEach(x => { const d = x.c.distrito || "Sin distrito"; cuenta[d] = (cuenta[d] || 0) + 1; });
    const nombre = Object.entries(cuenta).sort((a, b) => b[1] - a[1])[0][0];
    zonas.push({ nombre, dia, opc, total: m.length, porVisitar: m.filter(x => !x.rev).length, revisitas: m.filter(x => x.rev).length });
    const usados = new Set(m.map(x => x.c.customer_id)); resto = resto.filter(x => !usados.has(x.c.customer_id));
  }
  return zonas;
}
// Empieza por el de mayor peso (o el más cercano al último punto) y sigue por el más cercano
function ordenarCamino(l, desde){
  const q = l.slice(), out = [];
  if (!q.length) return out;
  let i0 = 0;
  if (desde) q.forEach((x, i) => { if (metrosEntre(desde.c.geo_lat, desde.c.geo_lng, x.c.geo_lat, x.c.geo_lng) < metrosEntre(desde.c.geo_lat, desde.c.geo_lng, q[i0].c.geo_lat, q[i0].c.geo_lng)) i0 = i; });
  else q.forEach((x, i) => { if (x.w > q[i0].w) i0 = i; });
  let a = q.splice(i0, 1)[0]; out.push(a);
  while (q.length){
    let j = 0; q.forEach((x, i) => { if (metrosEntre(a.c.geo_lat, a.c.geo_lng, x.c.geo_lat, x.c.geo_lng) < metrosEntre(a.c.geo_lat, a.c.geo_lng, q[j].c.geo_lat, q[j].c.geo_lng)) j = i; });
    a = q.splice(j, 1)[0]; out.push(a);
  }
  return out;
}
// Google Maps no filtra por estado: va exactamente la lista sugerida (hasta 10 puntos)
function urlParadas(l){
  const pts = l.slice(0, 10).map(x => x.c.geo_lat + "," + x.c.geo_lng);
  if (!pts.length) return "#";
  const way = pts.slice(0, -1);
  return "https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=" + encodeURIComponent(pts[pts.length - 1]) + (way.length ? "&waypoints=" + encodeURIComponent(way.join("|")) : "");
}
const nombreRutaSug = Z => ("Sugerida " + fISO(hoyLima()) + " · " + Z.nombre).slice(0, 80);
function etiquetaSug(x){
  const c = x.c, t = [];
  if (x.rev === "decide") t.push("Revisita · no estaba quien decide" + (c.ultima_visita ? " · hace " + diasEntre(fechaLima(c.ultima_visita), hoyLima()) + " d" : ""));
  else if (x.rev === "nadie") t.push("Revisita · " + (c.ultima_motivo === "Cerrado" ? "estaba cerrado" : "nadie atendió") + (c.ultima_visita ? " · hace " + diasEntre(fechaLima(c.ultima_visita), hoyLima()) + " d" : ""));
  else t.push(dirDe(c) || c.distrito || "");
  if (x.p >= 0.66) t.push("potencial alto");
  return t.filter(Boolean).join(" · ");
}
function filasSug(l, desde){
  return l.map((x, i) => `<button class="parada" data-ficha="${esc(x.c.customer_id)}"><span class="n"${x.rev ? ` style="background:var(--ambar-t);color:var(--ambar)"` : ""}>${desde + i + 1}</span><span class="t"><b>${esc(nombreDe(x.c))}</b><small>${esc(etiquetaSug(x))}</small></span>${x.rev ? `<span class="pill e-seg">Volver</span>` : `<span class="pill ${estadoCom(x.c).c}">${estadoCom(x.c).t}</span>`}</button>`).join("");
}
function tarjetaSugerida(){
  if (S.admin) return "";
  const zs = zonasSugeridas(3);
  if (!zs.length) return "";
  const i = Math.min(S.sugZona || 0, zs.length - 1), Z = zs[i];
  return `<div class="lista" style="padding-bottom:0"><div class="card sug-card">
    <div class="fila-ent"><div><div class="eyebrow">Ruta sugerida de hoy</div><h2>${esc(Z.nombre)}</h2></div><span class="pill e-por">${Z.dia.length} paradas</span></div>
    <div class="nota">Se arma cada día con lo que te queda: ${Z.porVisitar} por visitar${Z.revisitas ? ` y ${Z.revisitas} para volver a ver` : ""} en esta zona (hasta 3 km). Va primero lo de mayor potencial y las revisitas, por si te quedan de camino.</div>
    <div class="paradas">${filasSug(Z.dia, 0)}</div>
    ${Z.opc.length ? `<div class="nota" style="margin-top:8px"><b>Opcionales</b> · si te queda tiempo</div><div class="paradas">${filasSug(Z.opc, Z.dia.length)}</div>` : ""}
    <div class="nav2"><a class="btn btn-sec" href="${urlParadas(Z.dia)}" target="_blank" rel="noopener">${ICON.ruta} Google Maps</a><button class="btn btn-pri" data-sug-usar>Usar y ajustar</button></div>
    ${zs.length > 1 ? `<button class="btn btn-lin btn-full" data-sug-otra>Ver otra zona (${i + 1} de ${zs.length})</button>` : ""}
  </div></div>`;
}
function usarSugerida(){
  const zs = zonasSugeridas(3); if (!zs.length) return;
  const Z = zs[Math.min(S.sugZona || 0, zs.length - 1)], ids = Z.dia.map(x => x.c.customer_id);
  S.armar = { ruta:nombreRutaSug(Z), ids, nuevos:ids.slice(), cambiado:true, enviando:false, error:"" };
  S._mantenerScroll = true; pintar();
}
const diasQuedan = () => S.periodo ? Math.max(0, Math.ceil((new Date(S.periodo.fin + "T23:59:59-05:00") - new Date())/86400000)) : 0;

/* ---------------- vistas ---------------- */
function pintar(){
  const p = $("#pantalla");
  if (!S.sesion){ p.innerHTML = vistaIngreso(); return enlazar(); }
  if (S.cargando && !S.yo){ p.innerHTML = `<div class="ingreso"><h1>Cargando tu base…</h1></div>`; return; }
  if (S.error && !S.yo){ p.innerHTML = `<div class="ingreso"><h1>No se pudo cargar</h1><p>${esc(S.error)}</p><button class="btn btn-pri" data-reintentar>Reintentar</button><button class="btn btn-lin" style="color:#fff" data-salir>Cerrar sesión</button></div>`; return enlazar(); }
  let h = "";
  if (S.ficha) h = vistaFicha(S.base.find(c => c.customer_id === S.ficha));
  else if (S.vista === "inicio") h = vistaInicio();
  else if (S.vista === "base") h = vistaBase();
  else if (S.vista === "rutas") h = vistaRutas();
  else if (S.vista === "avance") h = vistaAvance();
  else if (S.vista === "actividad") h = vistaActividad();
  h += nav();
  if (S.como) h = `<div class="aviso-proto franja-como">Vista de Jose · celular de ${esc(S.como.nombre)} · no registra visitas</div>` + h;
  if (S.reg && !S.como) h += hojaRegistro();
  if (S.toast) h += `<div class="toast" role="status"><div>${S.toast}</div></div>`;
  const vs = p.querySelector(".vista"), hs = p.querySelector(".hoja .scroll");
  const s1 = vs ? vs.scrollTop : 0, s2 = hs ? hs.scrollTop : 0;
  p.innerHTML = h;
  if (S.como) p.querySelectorAll(SOLO_ESCRITURA).forEach(e => e.remove());
  if (S._mantenerScroll){ const a = p.querySelector(".vista"), b = p.querySelector(".hoja .scroll"); if (a) a.scrollTop = s1; if (b) b.scrollTop = s2; }
  S._mantenerScroll = false;
  enlazar();
}
function vistaIngreso(){
  return `<form class="ingreso" id="fIngreso">
    <div class="eyebrow" style="color:var(--naranja)">STRATIS · BBVA ADQUIRENCIA</div>
    <h1>CRM de campo</h1>
    <p>Entra con tu correo de Stratis. La sesión queda guardada en este celular: no tendrás que volver a escribir tu clave.</p>
    <input class="campo" id="lCorreo" type="email" autocomplete="username" placeholder="nombre@mystratis.com" required style="background:#fff;color:#0C1137">
    <input class="campo" id="lClave" type="password" autocomplete="current-password" placeholder="Tu clave" required style="background:#fff;color:#0C1137">
    ${S.error ? `<div class="falta" style="color:#ffb3a0">${esc(S.error)}</div>` : ""}
    <button class="btn btn-pri btn-full" type="submit">Entrar</button>
  </form>`;
}
function nav(){
  const b = (v, ico, t) => `<button data-vista="${v}" class="${S.vista===v && !S.ficha ? "on":""}" aria-label="${t}">${ico}<span>${t}</span></button>`;
  const fab = S.admin
    ? `<button class="fab${S.vista==="actividad" && !S.ficha ? " on":""}" data-vista="actividad" aria-label="Actividad del equipo">${ICON.act}</button>`
    : `<button class="fab" data-registrar="" aria-label="Registrar visita">${ICON.mas}</button>`;
  return `<nav class="abajo">${b("inicio",ICON.casa,"Inicio")}${b("base",S.admin?ICON.lista:ICON.lista,S.admin?"Base":"Mi base")}${fab}${b("rutas",ICON.ruta,"Rutas")}${b("avance",ICON.avance,S.admin?"Avance":"Mi avance")}</nav>`;
}
function cabeceraMenu(){
  return `<div style="display:flex;gap:12px;align-items:center">${S.admin ? `<a href="./v1/" style="color:var(--cabecera-sub);font-size:12px;font-weight:600">CRM anterior</a>` : ""}<button data-salir style="background:none;border:0;color:var(--cabecera-sub);font-size:12px;font-weight:600">Salir</button></div>`;
}
function vistaInicio(){
  const m = metricas();
  const rs = rutas();
  const hayRutas = S.base.some(c => c.ruta);
  const enBloques = hayBloques(), opcional = esOpcional;
  const rutaHoy = hayRutas ? rutaHoyDe(rs) : null;
  const mios = S.base.filter(esMio).sort((a,b) => String(b.ultima_visita||"").localeCompare(String(a.ultima_visita||"")));
  const volver = S.base.filter(c => c.estado === "uno" && esMio(c));
  const nombre = (S.yo.nombre_corto || S.yo.nombre || "").split(" ")[0];
  const bl = hayBloques(), B = bl ? bloqueInfo() : null;
  const bVis = B ? B.del.filter(c => c.visitas_validas > 0).length : 0;
  const antVis = bl ? S.base.filter(c => esMio(c) && esAnterior(c) && c.visitas_validas > 0).length : 0;
  const subBloque = B && B.n ? `Bloque ${B.n} de 2 · ${B.quedan != null ? `quedan ${B.quedan} días del bloque` : `quedan ${diasQuedan()} días del periodo`}` : "";
  return `<div class="vista">
    <div class="cab">
      <div class="fila"><div><h1>Hola, ${esc(nombre)}</h1><div class="sub">${subBloque || (diaLargo(new Date()) + (S.periodo ? ` · quedan ${diasQuedan()} días del periodo` : ""))}</div></div>${cabeceraMenu()}</div>
      ${B && B.n ? `<div class="kpis">
        <div class="kpi naranja"><b>${bVis}<small> /${B.del.length}</small></b><span>Visitados del<br>bloque ${B.n}</span></div>
        <div class="kpi"><b>${m.visitados}</b><span>Visitados del<br>periodo${S.admin ? " · equipo" : ""}${antVis ? `<br>+${antVis} base anterior` : ""}</span></div>
        <div class="kpi verde"><b>${m.reactivados}</b><span>Reactivados<br>que cuentan</span></div>
      </div>` : `<div class="kpis">
        <div class="kpi naranja"><b>${m.visitados}</b><span>Comercios visitados${S.admin?"<br>equipo":""}</span></div>
        <div class="kpi verde"><b>${m.reactivados}</b><span>Reactivados<br>que cuentan</span></div>
        <div class="kpi"><b>${pct(m.conv).replace("%","")}<small>%</small></b><span>Conversión</span></div>
      </div>`}
    </div>
    <div class="cuerpo">
      ${!S.admin && S.rev && S.rev.en_revision ? `<div class="card" style="border:1.5px solid var(--ambar)"><div class="eyebrow" style="color:var(--ambar)">Revisión del analista</div><h2>${S.rev.en_revision} ${S.rev.en_revision === 1 ? "visita en revisión" : "visitas en revisión"}</h2><div class="nota">Siguen contando. Toca cada una para ver el motivo y corregirla dentro del plazo.</div>
        ${(S.revVisitas || []).length ? `<div class="paradas">${S.revVisitas.map(v => `<button class="parada" data-ficha="${esc(v.customer_id)}"><span class="n" style="background:var(--ambar-t);color:var(--ambar)">!</span><span class="t"><b>${esc(v.comercio)}</b><small>${fechaCorta(v.visitado_en)} · ${esc(v.validacion_motivo || "")}</small></span></button>`).join("")}</div>` : `<button class="btn btn-sec btn-full" style="margin-top:10px" data-vista="base" data-filtro-visita="visitados">Ver mi base</button>`}</div>` : ""}
      ${(() => { const n = S.admin ? 0 : S.base.filter(faltaSeguimiento).length; return n ? `<div class="card seg-card"><div class="eyebrow">Seguimiento remoto</div><h2>${n} ${n === 1 ? "comercio sin contacto espera" : "comercios sin contacto esperan"} tu seguimiento</h2><div class="nota">La visita ya cuenta. Llámalo o escríbele por WhatsApp o correo y registra qué respondió: así ninguna visita queda sin feedback.</div><button class="btn btn-sec" data-ir-sinseg>Ver los comercios</button></div>` : ""; })()}
      ${(() => { if (S.admin || !S.recup) return ""; const ord = { llamar:0, trabado:1, tramite:2 }; const l = recupAbiertos().sort((x, y) => ord[x.paso] - ord[y.paso]); const n = l.length;
        return n ? `<div class="card recup-card"><div class="eyebrow">Recupero del POS</div><h2>${n} ${n === 1 ? "equipo por recuperar" : "equipos por recuperar"}</h2><div class="nota">Comercios que desistieron. Tú no recoges el equipo: llama a Soporte de Openpay y marca cada paso.</div>
        <div class="paradas">${l.map(x => { const c = S.base.find(b => b.customer_id === x.customer_id); return `<button class="parada" data-ficha="${esc(x.customer_id)}"><span class="n">${x.paso === "trabado" ? "!" : RECUP_PASOS.findIndex(p => p[0] === x.paso) + 1}</span><span class="t"><b>${esc(c ? nombreDe(c) : (x.comercio || idVisible(x)))}</b><small>${esc(RECUP[x.paso].frase)}</small></span></button>`; }).join("")}</div>
        <button class="btn btn-sec" data-ir-recup>Ver los comercios</button></div>` : ""; })()}
      ${(() => { if (S.admin || S.seg == null) return ""; const l = S.base.filter(c => porContactar(c) && !contactadoDesde(c)).sort((x, y) => (rbbvaDe(y).dias_trx - rbbvaDe(x).dias_trx) || (rbbvaDe(y).con_contacto - rbbvaDe(x).con_contacto)); const n = l.length;
        return n ? `<div class="card rea-card"><div class="eyebrow">Reactivados BBVA · comisión</div><h2>${n} ${n === 1 ? "reactivado por contactar" : "reactivados por contactar"}</h2><div class="nota">BBVA los reporta reactivados, pero todavía no cuentan para ti: necesitan transacciones en 2 días distintos después de tu visita con contacto. Llámalos o escríbeles y registra el contacto.</div>
        <div class="paradas">${l.slice(0, 8).map(c => `<button class="parada" data-ficha="${esc(c.customer_id)}"><span class="n">${rbbvaDe(c).dias_trx}</span><span class="t"><b>${esc(nombreDe(c))}</b><small>${esc(etiquetaComision(c).t)}</small></span></button>`).join("")}</div>
        <button class="btn btn-sec" data-ir-bbva>Ver los comercios</button></div>` : ""; })()}
      ${colaRechazadas()}
      ${colaEsperando().length ? `<div class="card" style="border:1.5px solid var(--ambar-t)"><h2>${colaEsperando().length} ${colaEsperando().length === 1 ? "visita guardada" : "visitas guardadas"} en el celular</h2><div class="nota">Se envían solas cuando vuelve la señal. ${(() => { const hoy = diaLima(Date.now()), pl = colaEsperando().map(v => plazoDe(v.p_visitado_en)).sort(), venc = pl.filter(p => p < hoy).length;
        const uno = venc === 1; return venc ? `<b style="color:var(--rojo)">${uno ? "Una ya pasó su plazo" : venc + " ya pasaron su plazo"}:</b> ${uno ? "se registra, pero no cuenta" : "se registran, pero no cuentan"} para tu bono.` : colaEsperando().length === 1 ? `Tiene que llegar a más tardar el <b>${fISO(pl[0])}</b>; si llega después, se registra pero no cuenta para tu bono.` : `Tienen que llegar a más tardar el <b>${fISO(pl[0])}</b>; si llegan después, se registran pero no cuentan para tu bono.`; })()}</div><button class="btn btn-sec btn-full" style="margin-top:10px" data-enviar-cola>Enviar ahora</button></div>` : ""}
      ${!S.base.length ? `<div class="card"><h2>Tu base del periodo todavía no está cargada</h2><div class="nota">Apenas el analista la cargue, aquí vas a ver tus comercios y tus rutas. ${S.periodo ? `Periodo ${fISO(S.periodo.ini)} al ${fISO(S.periodo.fin)}.` : ""}</div></div>` : ""}
      ${B ? tarjetasBloque(B) : ""}
      ${!hayRutas && mios.length ? `<div class="card ruta-hoy"><div class="fila-ent"><div><div class="eyebrow">${S.admin ? "Comercios tomados" : "Tus comercios"}</div><h2>Últimos visitados</h2></div><span class="pill e-por">${mios.length}</span></div>
        <div class="paradas">${mios.slice(0,10).map((c,i) => `<button class="parada" data-ficha="${c.customer_id}"><span class="n">${i+1}</span><span class="t"><b>${esc(nombreDe(c))}</b><small>${esc([c.distrito, dirDe(c)].filter(Boolean).join(" · ") || idVisible(c))}</small></span><span class="pill ${estadoCom(c).c}">${estadoCom(c).t}</span></button>`).join("")}</div></div>` : ""}
      ${(() => { if (S.admin) return ""; const z = zonasSugeridas(1)[0]; return z ? `<button class="acceso" data-vista="rutas" style="grid-column:1/-1;min-height:0;flex-direction:row;align-items:center;gap:12px;margin-bottom:12px"><span class="ico" style="background:var(--naranja-t);color:var(--naranja)">${ICON.ruta}</span><b>Ruta sugerida de hoy · ${esc(z.nombre)}</b><small style="margin-left:auto">${z.dia.length} paradas${z.revisitas ? " · " + z.revisitas + " revisitas" : ""}</small></button>` : ""; })()}
      ${rutaHoy ? `<div class="card ruta-hoy">
        <div class="fila-ent"><div><div class="eyebrow">${S.admin ? "Primera ruta pendiente" : "Tu ruta de hoy"}</div><h2>${esc(rutaHoy.nombre)}</h2></div><span class="pill e-por">${rutaHoy.cs.length} comercios</span></div>
        <div class="nav2" style="grid-template-columns:1fr"><a class="btn btn-sec" href="${urlRuta(rutaHoy.cs.some(c => !opcional(c) && c.estado === "por") ? rutaHoy.cs.filter(c => !opcional(c)) : rutaHoy.cs.filter(c => c.estado === "por").length ? rutaHoy.cs.filter(c => c.estado === "por") : rutaHoy.cs)}" target="_blank" rel="noopener">${ICON.ruta} Abrir la ruta en Google Maps</a></div>
        <div class="paradas">${rutaHoy.cs.slice(0, enBloques ? 13 : 12).map((c,i) => `<button class="parada${opcional(c) ? " opcional" : ""}" data-ficha="${c.customer_id}"><span class="n">${i+1}</span><span class="t"><b>${esc(nombreDe(c))}</b><small>${opcional(c) ? "Opcional · " : ""}${esc(dirDe(c))}</small></span><span class="pill ${estadoCom(c).c}">${estadoCom(c).t}</span></button>`).join("")}</div>
      </div>` : ""}
      ${volver.length ? `<div class="card"><div class="eyebrow" style="color:var(--ambar)">Vale la pena volver</div><h2>${volver.length} comercio(s) con un solo día de transacción</h2><div class="nota">Un segundo día distinto antes del cierre los convierte en reactivados.</div>
        <div class="paradas">${volver.map(c => `<button class="parada" data-ficha="${c.customer_id}"><span class="n" style="background:var(--ambar-t);color:var(--ambar)">1</span><span class="t"><b>${esc(nombreDe(c))}</b><small>${esc(c.distrito)} · ${esc(dirDe(c))}</small></span></button>`).join("")}</div></div>` : ""}
      <div class="accesos">
        <button class="acceso" data-vista="base"><span class="ico" style="background:var(--azul-t);color:var(--azul)">${ICON.lista}</span><b>${S.admin?"Base":"Mi base"}</b><small>${m.total} comercios asignados</small></button>
        <button class="acceso" data-vista="rutas"><span class="ico" style="background:var(--naranja-t);color:var(--naranja)">${ICON.ruta}</span><b>Rutas</b><small>${rs.length} grupos de visita</small></button>
        ${S.admin ? "" : `<button class="acceso" data-vista="actividad" style="grid-column:1/-1;min-height:0;flex-direction:row;align-items:center;gap:12px"><span class="ico" style="background:var(--verde-t);color:var(--verde)">${ICON.pin}</span><b>Lo que registré</b><small style="margin-left:auto">hoy y en el periodo</small></button>`}
      </div>
      <div class="nota" style="text-align:center">versión ${BUILD}</div>
    </div></div>`;
}
const fueVisitado = c => (c.visitas || 0) > 0;
// La última visita tuvo contacto: «No se pudo hacer la visita» y «no está en esta dirección» guardan un motivo
const conContacto = c => fueVisitado(c) && !c.ultima_motivo;
function itemPotencial(c){
  const g = GRUPO[c.grupo_ubicacion];
  return `<button class="parada" data-ficha="${esc(c.customer_id)}"><span class="ub-dot ${g ? g.c : ""}" title="${g ? g.t : ""}"></span><span class="t"><b>${esc(nombreDe(c))}</b><small>${esc([c.distrito, dirDe(c)].filter(Boolean).join(" · "))}</small></span>${potDe(c) > 0 ? `<span class="pot">${sol(c.potencial)}</span>` : ""}</button>`;
}
// Tarjetas de Inicio con la base en bloques: tu bloque (con 🟢🟡🔴), los 5 de mayor potencial, base anterior y antes de salir
function tarjetasBloque(B){
  if (!B.n) return "";
  const L = B.del, pend = L.filter(c => !fueVisitado(c)), g = { 1:0, 2:0, 3:0 };
  L.forEach(c => { if (g[c.grupo_ubicacion] != null) g[c.grupo_ubicacion]++; });
  const pot = L.reduce((x, c) => x + potDe(c), 0), conPot = pend.filter(c => potDe(c) > 0).sort(porPotencial);
  const ant = S.base.filter(c => esMio(c) && esAnterior(c)), antCon = ant.filter(conContacto).length;
  const llamar = pend.filter(c => c.grupo_ubicacion === 3).sort(porPotencial);
  return `<div class="card bloque-card"><div class="fila-ent"><div class="eyebrow">${S.admin ? `Bloque ${B.n} · equipo` : "Tu bloque de esta quincena"}</div>${botonOjo()}</div>
      <h2>${L.length} comercios · ${sol(pot)} de potencial</h2>
      <div class="nota">${conPot.length ? `Empieza por ${conPot.length === 1 ? "el que tiene" : `los ${conPot.length} que tienen`} potencial y aún no visitas: son los que más mueven con la competencia.` : pend.length ? "Ya visitaste los que tienen potencial: sigue con el resto del bloque." : "Visitaste todo el bloque."}</div>
      <div class="grp3">${[1, 2, 3].map(k => `<button type="button" class="${GRUPO[k].c}" data-grupo="${k}"><b>${g[k]}</b>${GRUPO[k].t}</button>`).join("")}</div>
      ${B.f ? `<div class="nota" style="margin-top:8px">Bloque ${B.n}: del ${fISO(B.f.ini)} al ${fISO(B.f.fin)}. Lo que no visites se queda contigo.</div>` : ""}</div>
    ${conPot.length && !S.admin ? `<div class="card"><div class="eyebrow">Empieza hoy por aquí</div><h2>Los 5 de mayor potencial</h2><div class="paradas">${conPot.slice(0, 5).map(itemPotencial).join("")}</div></div>` : ""}
    ${ant.length ? `<div class="card ant-card"><div class="eyebrow">Base anterior</div><h2>${ant.length} ${ant.length === 1 ? "comercio que visitaste" : "comercios que visitaste"} antes de la base nueva</h2>
      <div class="nota">Ya no están por visitar. Si BBVA los reporta como reactivados, cuentan para ti igual que los de tu bloque. ${antCon} ${antCon === 1 ? "fue" : "fueron"} con contacto.</div></div>`
      : ""}
    ${llamar.length ? `<div class="card antes-card"><div class="eyebrow">Antes de salir</div><h2>${llamar.length} ${llamar.length === 1 ? "comercio para confirmar" : "comercios para confirmar"} por teléfono</h2>
      <div class="nota">Su punto en el mapa no es seguro: llama y confirma la dirección antes de ir.</div><div class="paradas">${llamar.slice(0, 8).map(itemPotencial).join("")}</div></div>` : ""}`;
}
/* «Falta reactivar» (15/10/2026): visitados que todavía no le cuentan al ejecutivo, del más cercano a lograrse al más lejano.
   No incluye los reactivados, los que desistieron (van a Recupero), los cancelados ni los que cerraron definitivamente. */
const faltaReactivar = c => fueVisitado(c) && (porContactar(c) || !(["rea","des","can"].includes(c.estado) || c.ultima_motivo === "Cerró definitivamente"));
function prioridadFalta(c){
  const f = porContactar(c) ? rbbvaDe(c) : null;
  if (f) return 1 - (f.dias_trx || 0) * 0.1 + (f.con_contacto ? 0 : 0.05);
  if (c.estado === "uno") return 2;
  if (c.estado === "esp") return 3;
  if (c.estado === "seg" || c.estado === "rag" || (c.estado === "sin" && !c.ultima_motivo)) return 4;
  return 5;
}
function accionFalta(c){
  const rb = porContactar(c) ? rbbvaDe(c) : null;
  if (rb && !rb.con_contacto) return "Reactivado BBVA, tu visita fue sin contacto: vuelve y conversa con el dueño";
  if (rb && rb.dias_trx === 1) return "Falta 1 día de transacciones: llámalo";
  if (rb) return "Reactivado BBVA, aún no te cuenta: llámalo";
  if (c.estado === "uno") return "Falta 1 día de transacciones: llámalo";
  if (c.estado === "esp") return "Quedó en usar el POS: confirma que transaccione";
  if (c.estado === "seg") return "Aún no decide: vuelve con el dueño";
  if (c.estado === "rag" || volverPendiente(c)) return "No estaba quien decide: " + (c.volver_el ? "vuelve el " + fISO(c.volver_el) : "vuelve con el dueño");
  if (c.estado === "sin" && !c.ultima_motivo) return "No estaba quien decide: vuelve con el dueño";
  return c.ultima_motivo === "Zona insegura" ? "Zona insegura: llámalo, no vuelvas" : "Sin contacto: vuelve o llama";
}
const FILTRO_INICIO = { bbva:"Reactivados BBVA por contactar", recup:"Recupero del POS", sinseg:"Sin contacto · falta seguimiento" };
function filtrar(omitir){
  const q = S.q.trim().toLowerCase();
  const l = S.base.filter(c => {
    if (omitir !== "visita"){
      if (S.filtroVisita === "por" && fueVisitado(c)) return false;
      if (S.filtroVisita === "falta" && !faltaReactivar(c)) return false;
      if (S.filtroVisita === "rea" && c.estado !== "rea") return false;
      if (/^g[123]$/.test(S.filtroVisita) && (fueVisitado(c) || c.grupo_ubicacion !== +S.filtroVisita[1])) return false;
    }
    if (S.filtroEstado === "bbva" ? !porContactar(c) : S.filtroEstado === "recup" ? !recupDe(c) : S.filtroEstado === "sinseg" ? !faltaSeguimiento(c) : S.filtroEstado !== "todos" && c.estado !== S.filtroEstado) return false;
    if (S.filtroDistrito && c.distrito !== S.filtroDistrito) return false;
    if (S.filtroRuta && (c.ruta || ("Distrito · " + (c.distrito || "sin distrito"))) !== S.filtroRuta) return false;
    if (S.filtroEjecutivo && c.correo !== S.filtroEjecutivo) return false;
    if (q && !(String(c.customer_id).includes(q) || String(c.documento || "").includes(q) || String(c.ruc || "").includes(q) || String(c.razon_social).toLowerCase().includes(q) || String(c.nombre_comercial||"").toLowerCase().includes(q))) return false;
    return true;
  });
  if (omitir !== "visita" && S.filtroVisita === "falta") return l.map((c, i) => [c, i]).sort((a, b) => (prioridadFalta(a[0]) - prioridadFalta(b[0])) || (a[1] - b[1])).map(x => x[0]);
  // con la base en bloques, Mi base va ordenada por potencial (salvo una ruta, que conserva su orden)
  return hayBloques() && !S.filtroRuta ? l.map((c, i) => [c, i]).sort((a, b) => porPotencial(a[0], b[0]) || (a[1] - b[1])).map(x => x[0]) : l;
}
function tarjeta(c){
  const e = estadoCom(c), hacer = (S.filtroVisita === "falta" || S.filtroEstado === "bbva") && faltaReactivar(c) ? accionFalta(c) : "";
  return `<button class="com" data-ficha="${c.customer_id}">
    <div class="l1"><span>${esc(idVisible(c))}${S.admin && c.correo ? " · " + esc(c.correo.split("@")[0]) : ""}</span><span class="l1-der">${potDe(c) > 0 ? `<span class="pot">${sol(c.potencial)}</span>` : ""}<span class="pill ${e.c}">${e.t}</span></span></div>
    <b>${GRUPO[c.grupo_ubicacion] ? `<span class="ub-dot ${GRUPO[c.grupo_ubicacion].c}" title="${GRUPO[c.grupo_ubicacion].t}"></span>` : ""}${esc(nombreDe(c))}</b>
    ${(() => { const k = etiquetaComision(c); return k ? `<div class="bbva-rea ${k.c}">${k.t}</div>` : ""; })()}
    ${hacer ? `<div class="hacer">→ ${esc(hacer)}</div>` : ""}
    <div class="l3"><span>${esc([c.distrito, dirDe(c)].filter(Boolean).join(" · ") || "Sin dirección todavía")}</span><span>${volverPendiente(c) ? "Vuelves el " + fISO(c.volver_el) : c.ultima_visita ? "Visitado " + fechaCorta(c.ultima_visita) : ""}${esAnterior(c) ? " · base anterior" : ""}${S.filtroRuta && esOpcional(c) ? " · opcional" : ""}</span></div>
  </button>`;
}
function vistaBase(){
  const sinVisita = filtrar("visita");
  const nPor = sinVisita.filter(c => !fueVisitado(c)).length, nFalta = sinVisita.filter(faltaReactivar).length, nRea = sinVisita.filter(c => c.estado === "rea").length;
  const bl = hayBloques(), nG = k => sinVisita.filter(c => !fueVisitado(c) && c.grupo_ubicacion === k).length;
  const todo = filtrar();
  const total = todo.length, lista = todo.slice(0, 300);
  const distritos = [...new Set(S.base.map(c => c.distrito).filter(Boolean))].sort();
  const rs = rutas();
  const ejec = [...new Set(S.base.map(c => c.correo).filter(Boolean))].sort();
  const extras = [!!S.filtroDistrito, !!S.filtroRuta, !!S.filtroEjecutivo].filter(Boolean).length;
  const chip = (k, t, n) => `<button class="chip ${S.filtroVisita===k?"on":""}" data-visita="${k}">${t}${n == null ? "" : ` <span class="cuenta">${n}</span>`}</button>`;
  return `<div class="vista">
    <div class="barra"><div class="fila-ent"><h1>${S.admin?"Base del periodo":"Mi base"}</h1>${bl ? botonOjo() : ""}</div>
      ${bl ? `<div style="color:var(--cabecera-sub);font-size:13px">Ordenada por potencial</div>` : ""}
      <label class="buscar">${ICON.lista}<input id="q" type="search" placeholder="Busca por documento BBVA, nombre o customer ID" value="${esc(S.q)}" autocomplete="off"></label></div>
    <div class="barra-filtros">
      <div class="chips">${chip("por","Por visitar",nPor)}${bl ? [1, 2, 3].map(k => chip("g" + k, GRUPO[k].chip, nG(k))).join("") : ""}${!bl || nFalta ? chip("falta","Falta reactivar",nFalta) : ""}${!bl || nRea ? chip("rea","Reactivados",nRea) : ""}${chip("todos","Todos",sinVisita.length)}</div>
      <button class="chip fijo ${S.masFiltros||extras?"on":""}" data-mas aria-label="Más filtros" title="Más filtros">${ICON.filtro}${extras ? ` <span class="cuenta">${extras}</span>` : ""}</button>
    </div>
    ${S.filtroEstado !== "todos" ? `<div class="filtro-inicio"><span>${esc(FILTRO_INICIO[S.filtroEstado] || "Filtro de Inicio")}</span><button data-quitar-estado aria-label="Quitar el filtro">✕</button></div>` : ""}
    ${S.masFiltros ? `<div class="panel-filtros">
      <div class="eyebrow" style="padding:0 0 2px">Filtros</div>
      <div class="filtros">
        <select id="fDistrito" aria-label="Distrito"><option value="">Todos los distritos</option>${distritos.map(d => `<option ${S.filtroDistrito===d?"selected":""}>${esc(d)}</option>`).join("")}</select>
        <select id="fRuta" aria-label="Ruta"><option value="">Todas las rutas</option>${rs.map(r => `<option ${S.filtroRuta===r.nombre?"selected":""}>${esc(r.nombre)}</option>`).join("")}</select>
      </div>
      ${S.admin ? `<div class="filtros"><select id="fEjec" aria-label="Ejecutivo"><option value="">Todos los ejecutivos</option>${ejec.map(e => `<option value="${esc(e)}" ${S.filtroEjecutivo===e?"selected":""}>${esc(e.split("@")[0])}</option>`).join("")}</select></div>` : ""}
      ${extras ? `<div class="filtros"><button class="btn btn-lin btn-full" data-limpiar>${extras === 1 ? "Quitar el filtro" : "Quitar los " + extras + " filtros"}</button></div>` : ""}
    </div>` : ""}
    ${S.filtroRuta ? `<div style="padding:10px 16px 0"><a class="btn btn-sec btn-full" href="${urlRuta(filtrar())}" target="_blank" rel="noopener">${ICON.ruta} Abrir esta ruta en Google Maps</a></div>` : ""}
    <div class="conteo">${total} de ${S.base.length} comercios${total > 300 ? " · se muestran los primeros 300, usa el buscador" : ""}</div>
    <div class="lista">${lista.length ? lista.map(tarjeta).join("") : `<div class="vacio">${!S.base.length ? "Tu base todavía no está cargada." : "No hay comercios con este filtro."}</div>`}</div>
  </div>`;
}
function vistaRutas(){
  const rs = rutas();
  return `<div class="vista">
    <div class="barra"><h1>Rutas</h1><div style="color:var(--cabecera-sub);font-size:13px">Grupos de comercios cercanos: un día de trabajo cada uno.</div></div>
    ${!S.base.some(c => c.ruta) ? `<div class="lista"><div class="vacio">Las rutas se arman cuando llegue la base completa con distritos y direcciones. Mientras tanto, busca el comercio en ${S.admin?"Base":"Mi base"}.</div></div>` : ""}
    ${S.armar ? "" : tarjetaSugerida()}
    ${tarjetaArmar(rs)}
    <div class="lista">${S.base.some(c => c.ruta) && rs.length ? rs.map(r => { const hechos = r.cs.filter(c => c.visitas > 0).length;
      return `<div class="com"><div class="l1"><span>${r.cs.length} comercios${r.cs.some(c => c.ruta_propia) ? " · armada por ti" : ""}</span><span class="pill ${hechos===r.cs.length?"e-rea":"e-por"}">${hechos} de ${r.cs.length} visitados</span></div><b>${esc(r.nombre)}</b>
        <div class="pista"><i style="width:${r.cs.length?hechos/r.cs.length*100:0}%;background:var(--naranja)"></i></div>
        <div class="nav2"><button class="btn btn-lin" data-ruta="${esc(r.nombre)}">Ver comercios</button><a class="btn btn-sec" href="${urlRuta(r.cs)}" target="_blank" rel="noopener">Google Maps</a></div></div>`; }).join("") : ""}</div>
  </div>`;
}
// «Armar mi ruta de hoy» (21/10): elegir la ruta, ordenar con ▲▼, sumar comercios de otras rutas y guardar (v2_armar_ruta)
function tarjetaArmar(rs){
  if (S.admin || (!misRutas().length && !S.armar)) return "";
  const a = S.armar;
  if (!a){ const h = rutaHoyDe(rs.filter(r => misRutas().includes(r.nombre)));
    return `<div class="lista" style="padding-bottom:0"><div class="card armar-card"><div><div class="eyebrow">Tu ruta de hoy</div><h2>${esc(h ? h.nombre : "Elige una ruta")}</h2></div>
      <div class="nota">Cámbiale el orden o súmale comercios de otras rutas. La ruta recomendada no se pierde.</div>
      <button class="btn btn-sec btn-full" data-armar="${esc(h ? h.nombre : "")}">${ICON.ruta} Armar mi ruta de hoy</button></div></div>`; }
  const porId = id => S.base.find(c => c.customer_id === id);
  const fuera = S.base.filter(c => movible(c) && !a.ids.includes(c.customer_id) && !fueVisitado(c)).sort((x, y) => String(x.ruta || "").localeCompare(String(y.ruta || ""), "es", { numeric:true }) || (x.orden||999) - (y.orden||999));
  const propias = deRuta(a.ruta).filter(c => c.ruta_propia);
  return `<div class="lista" style="padding-bottom:0"><div class="card armar-card">
    <div class="eyebrow">Armar mi ruta de hoy</div>
    <select id="armarRuta" class="campo" aria-label="Ruta">${(misRutas().includes(a.ruta) ? misRutas() : [a.ruta, ...misRutas()]).map(r => `<option ${a.ruta===r?"selected":""}>${esc(r)}</option>`).join("")}</select>
    <div class="paradas">${a.ids.map((id, i) => { const c = porId(id) || { customer_id:id }; return `<div class="parada"><span class="n">${i+1}</span><span class="t"><b>${esc(nombreDe(c))}</b><small>${esc(a.nuevos.includes(id) ? "Viene de " + (c.ruta || "sin ruta") : dirDe(c))}</small></span>
      <span class="ordenar"><button data-armar-subir="${i}" aria-label="Subir" ${i ? "" : "disabled"}>▲</button><button data-armar-bajar="${i}" aria-label="Bajar" ${i < a.ids.length - 1 ? "" : "disabled"}>▼</button>${a.nuevos.includes(id) ? `<button data-armar-quitar="${i}" aria-label="Quitar">✕</button>` : ""}</span></div>`; }).join("")}</div>
    ${fuera.length ? `<select id="armarAgregar" class="campo" aria-label="Agregar un comercio"><option value="">Agregar un comercio de otra ruta…</option>${fuera.map(c => `<option value="${esc(c.customer_id)}">${esc(nombreDe(c))} · ${esc(c.ruta || "sin ruta")}</option>`).join("")}</select>` : ""}
    <div class="nota">Ordénala como la vas a caminar. Solo cambia la ruta: tus visitas y tu avance no cambian. La ruta recomendada no se pierde.</div>
    ${a.error ? `<div class="falta">${esc(a.error)}</div>` : ""}
    <div class="btns"><button class="btn btn-lin" data-armar-cancelar>Cancelar</button><button class="btn btn-pri" data-armar-guardar ${a.cambiado && !a.enviando ? "" : "disabled"}>${a.enviando ? "Guardando…" : "Guardar mi ruta"}</button></div>
    ${propias.length && !a.cambiado ? `<button class="btn btn-lin btn-full" data-armar-volver>Deshacer mis cambios en esta ruta</button>` : ""}
  </div></div>`;
}
const abrirArmar = ruta => { S.armar = { ruta, ids:deRuta(ruta).map(c => c.customer_id), nuevos:[], cambiado:false, enviando:false, error:"" }; S._mantenerScroll = true; pintar(); };
async function guardarArmar(volver){
  const a = S.armar; if (!a || a.enviando) return;
  const ids = volver ? deRuta(a.ruta).filter(c => c.ruta_propia).map(c => c.customer_id) : a.ids;
  if (!ids.length) return;
  a.enviando = true; a.error = ""; S._mantenerScroll = true; pintar();
  const err = await armarRuta(volver ? null : a.ruta, ids);
  if (err){ a.enviando = false; a.error = "No se guardó: " + err; S._mantenerScroll = true; return pintar(); }
  S.armar = null; avisar(volver ? "Esta ruta volvió a la recomendada." : "Tu ruta quedó guardada.");
}
// «Mover a otra ruta» en la ficha: el comercio va al final de la ruta elegida (o de una ruta nueva)
function tarjetaRuta(c){
  if (S.admin || !movible(c)) return "";
  const m = S.mover && S.mover.cid === c.customer_id ? S.mover : null;
  const otras = misRutas().filter(r => r !== c.ruta);
  return `<div class="card ruta-card"><div class="fila-ent"><div><div class="eyebrow">Ruta${c.ruta_propia ? " · armada por ti" : ""}</div><h2>${esc(c.ruta || "Sin ruta")}${c.ruta && c.orden ? ` · parada ${c.orden}` : ""}</h2></div>${m ? "" : `<button class="btn mini" data-mover="${esc(c.customer_id)}">Mover a otra ruta</button>`}</div>
    ${c.ruta_propia ? `<div class="nota">Recomendada: ${esc(c.ruta_rec || "sin ruta")}${c.orden_rec ? ` · parada ${c.orden_rec}` : ""}.</div>` : ""}
    ${m ? `<div class="mover">
      <select id="moverA" class="campo" aria-label="Ruta de destino"><option value="">Elige la ruta</option>${otras.map(r => `<option ${m.destino===r?"selected":""}>${esc(r)}</option>`).join("")}<option value="__nueva" ${m.destino==="__nueva"?"selected":""}>Una ruta nueva…</option></select>
      ${m.destino === "__nueva" ? `<input class="campo" id="moverNueva" maxlength="80" placeholder="Nombre de la ruta nueva" value="${esc(m.nueva)}">` : ""}
      <div class="nota">Va al final de esa ruta; el orden lo cambias en Rutas. Tus visitas no cambian.</div>
      ${m.error ? `<div class="falta">${esc(m.error)}</div>` : ""}
      <div class="btns"><button class="btn btn-lin" data-mover-cancelar>Cancelar</button><button class="btn btn-pri" data-mover-guardar ${m.enviando ? "disabled" : ""}>${m.enviando ? "Guardando…" : "Mover aquí"}</button></div>
      ${c.ruta_propia ? `<button class="btn btn-lin btn-full" data-mover-volver>Volver a la ruta recomendada</button>` : ""}
    </div>` : ""}
  </div>`;
}
async function guardarMover(volver){
  const m = S.mover; if (!m || m.enviando) return;
  const c = S.base.find(x => x.customer_id === m.cid); if (!c) return;
  let ruta = null, ids = [c.customer_id];
  if (!volver){
    ruta = m.destino === "__nueva" ? m.nueva.trim() : m.destino;
    m.error = !ruta ? (m.destino === "__nueva" ? "Escribe el nombre de la ruta nueva." : "Elige la ruta.") : ruta.length < 3 ? "El nombre de la ruta va de 3 a 80 caracteres." : "";
    if (m.error){ S._mantenerScroll = true; return pintar(); }
    ids = deRuta(ruta).filter(x => x !== c).map(x => x.customer_id).concat(c.customer_id);
  }
  m.enviando = true; m.error = ""; S._mantenerScroll = true; pintar();
  const err = await armarRuta(ruta, ids);
  if (err){ m.enviando = false; m.error = "No se movió: " + err; S._mantenerScroll = true; return pintar(); }
  S.mover = null; avisar(volver ? "Volvió a su ruta recomendada." : "Movido a " + esc(ruta) + ".");
}
function vistaFicha(c){
  if (!c){ const x = S.recup && S.recup.get(S.ficha); if (x && x.paso !== "cambio") return vistaFichaRecupero(x); S.ficha = null; return vistaInicio(); }
  const e = estadoCom(c);

  const editando = S.editando === c.customer_id;
  const h = S.hist[c.customer_id];
  if (!h) historial(c.customer_id);
  return `<div class="vista">
    <div class="cab" style="padding-bottom:56px">
      <button class="volver" data-cerrar-ficha>${ICON.atras} Volver</button>
      <div class="eyebrow" style="color:var(--cabecera-sub)">${esc(idVisible(c))}</div>
      <h1 style="margin-top:4px">${esc(nombreDe(c))}</h1>
      <div class="sub">${esc(c.rubro || "")}</div>
    </div>
    <div class="cuerpo">
      ${bloqueRecupero(c)}
      <div class="card">
        <div class="fila-ent"><span class="pill ${e.c}">${e.t}</span><span class="nota">${esc(c.ruta || "")}</span></div>
        ${e.ayuda ? `<div class="explica" style="margin-top:10px">${e.ayuda}</div>` : ""}
        ${esAnterior(c) ? `<div class="explica" style="margin-top:10px"><b>Base anterior.</b> Lo visitaste antes de la base nueva: ya no está por visitar, pero cuenta si BBVA lo reporta como reactivado.</div>` : ""}
        ${(() => { const k = etiquetaComision(c); return k ? `<div class="explica bbva-rea-ficha"><b>${k.t}</b> (BBVA, corte del ${fISO(c.bbva_reactivado)}). ${k.ayuda}</div>` : ""; })()}
        <dl class="datos">
          <dt>Razón social</dt><dd>${esc(c.razon_social)}</dd>
          ${c.documento ? `<dt>${c.documento.length === 8 ? "DNI" : "RUC"}</dt><dd>${esc(c.documento)}</dd>` : c.ruc ? `<dt>RUC</dt><dd>${esc(c.ruc)}</dd>` : ""}
          ${c.contacto ? `<dt>Contacto</dt><dd>${privado(c.contacto)}</dd>` : ""}
          <dt>Distrito</dt><dd>${esc(c.distrito)}</dd>
          <dt>Provincia · Depto.</dt><dd>${esc(c.provincia)} · ${esc(c.departamento)}</dd>
          <dt>Zona</dt><dd>${esc(c.zona)}</dd>
          ${c.terminales ? `<dt>Terminales POS</dt><dd>${c.terminales}</dd>` : ""}
          ${S.admin ? `<dt>Ejecutivo</dt><dd>${esc(c.correo)}</dd>` : ""}
        </dl>
      </div>
      ${tarjetaDireccion(c)}
      ${tarjetaRuta(c)}
      ${tarjetaPotencial(c)}
      ${tarjetaContacto(c)}
      ${S.admin ? "" : VOZ_IA ? `<div class="reg-btns"><button class="btn btn-pri btn-full" data-dictar-visita="${esc(c.customer_id)}">${ICON.mic} Dictar la visita</button>
        <button class="btn btn-sec btn-full" data-registrar="${esc(c.customer_id)}">Registrar sin dictar</button></div>` : `<button class="btn btn-pri btn-full" data-registrar="${esc(c.customer_id)}">Registrar visita</button>`}
      <div class="card">
        <div class="fila-ent"><h2>Datos del comercio</h2><button class="btn btn-lin" style="padding:8px 12px;font-size:13px" data-editar="${esc(c.customer_id)}">${editando ? "Cancelar" : "Corregir datos"}</button></div>
        ${editando ? `<div style="display:grid;gap:10px;margin-top:10px">
            <input class="campo" id="eNombre" placeholder="Nombre comercial (el del letrero)" value="${esc(c.nombre_comercial||"")}">
            <input class="campo" id="eDir" placeholder="Dirección correcta" value="${esc(c.direccion_corregida||c.direccion||"")}">
            <input class="campo" id="eRef" placeholder="Referencia (frente a, dentro de…)" value="${esc(c.referencia||"")}">
            ${S.ver || !c.contacto ? `<input class="campo" id="eCont" placeholder="Contacto en el comercio" value="${esc(c.contacto||"")}">` : `<div class="nota">Para ver o corregir el contacto, abre el ojo de los datos.</div>`}
            <div class="nota">El documento y la razón social vienen de BBVA y no se cambian. Tu corrección queda registrada con tu nombre.</div>
            <button class="btn btn-pri btn-full" data-guardar-datos="${esc(c.customer_id)}">Guardar corrección</button></div>`
          : `<div class="nota" style="margin-top:6px">Si la dirección o el nombre no coinciden con lo que ves en la calle, corrígelos aquí.</div>`}
      </div>
      <div class="card"><h2>Visitas de este periodo</h2>
        ${!h ? `<div class="nota">Cargando…</div>` : h.length ? `<div class="hist">${h.map(lineaVisita).join("")}</div>`
          : `<div class="nota">${S.admin ? "Todavía nadie lo visita en este periodo." : "Todavía no lo visitas en este periodo."}</div>`}
      </div>
    </div></div>`;
}
const urlPunto = (lat, lng) => "https://www.google.com/maps/search/?api=1&query=" + lat + "," + lng;
const textoDistancia = d => d == null ? "" : d < 1000 ? d + " m del punto del comercio" : (Math.round(d/100)/10).toFixed(1).replace(".", ",") + " km del punto del comercio";
const ANUL = {
  pendiente:{ t:"Anulación pendiente", c:"e-uno" },
  anulada:  { t:"Anulada", c:"e-can" },
  rechazada:{ t:"Anulación rechazada", c:"e-seg" }
};
/* Seguimiento remoto de las visitas sin contacto (01/10/2026, Jose: que ninguna visita quede sin feedback).
   Se registra después de la visita; no cambia la visita, el estado ni el bono. Iguales a los check de v2_seguimientos. */
const SEG_CANALES = ["Llamada", "WhatsApp", "Correo"];
const SEG_RESULTADOS = ["Respondió: usará el POS", "Respondió: aún no decide", "Respondió: agendamos otra visita", "Respondió: no usará el POS", "No respondió", "El dato de contacto no es válido"];
const segDe = id => (S.seg || []).filter(x => x.visita_id === id);
// Comercio cuya última visita fue sin contacto y todavía no tiene un seguimiento registrado después de esa visita.
// Los reactivados de BBVA que aún no cuentan van en su propia tarjeta («por contactar»), no aquí.
const faltaSeguimiento = c => esMio(c) && !!c.ultima_motivo && !!c.ultima_visita && S.seg != null && !porContactar(c)
  && !S.seg.some(x => x.customer_id === c.customer_id && Date.parse(x.hecho_en) >= Date.parse(c.ultima_visita));
async function cargarSeguimientos(){
  const [s, r, rc] = await Promise.all([sb.rpc("v2_mis_seguimientos"), sb.rpc("v2_mis_reactivados_bbva"), sb.rpc("v2_mis_recuperos")]);
  S.seg = s.error ? null : (s.data || []);   // si falla (o aún no existe la función), no se muestra nada: no bloquea la app
  S.rbbva = r.error ? null : new Map((r.data || []).map(x => [x.customer_id, x]));
  S.recup = rc.error ? null : new Map((rc.data || []).map(x => [x.customer_id, x]));
}
/* Recupero del POS (09/10/2026). El ejecutivo no recupera el equipo (lo hacen Soporte de Openpay y el comercio): registra lo
   que hizo, paso a paso, con un solo botón grande. Jose valida el cierre en el escritorio. No cambia la visita ni el bono. */
const RECUP_PASOS = [["llamar","Llamar a Soporte"],["tramite","En trámite"],["entregado","Entregado"]];
const RECUP = {
  llamar:   { frase:"Llama a Soporte de Openpay para coordinar la devolución del POS.", accion:"llame_soporte", btn:"Ya llamé a Soporte" },
  tramite:  { frase:"Soporte ya tiene el caso. Confirma con el comercio cuando entregue el equipo.", accion:"entregado", btn:"El comercio ya entregó el equipo" },
  entregado:{ frase:"Entregado · falta que Jose lo valide." },
  validado: { frase:"Recupero cerrado." },
  trabado:  { frase:"Avísale a Jose y vuelve a llamar a Soporte cuando el comercio acepte.", accion:"llame_soporte", btn:"Ya llamé a Soporte" },
  sigue:    { frase:"El comercio seguirá usando el POS · falta que Jose lo valide." }
};
const RECUP_DET = { llame_soporte:["Programaron el recojo", "Me dieron un número de caso", "No contestaron, vuelvo a llamar"],
  problema:["No quiere entregar el equipo", "No ubica el equipo", "Cambió de opinión: seguirá usando el POS"] };
const CAMBIO_OPINION = "Cambió de opinión: seguirá usando el POS";
// «cambio»: la visita del desiste cambió (otra reunión, corrección o anulación) y el caso se cerró solo; no se muestra al ejecutivo
const recupDe = c => { const x = S.recup && S.recup.get(c.customer_id); return x && x.paso !== "cambio" ? x : null; };
// Casos abiertos del ejecutivo, también los que pasaron de un periodo anterior aunque el comercio ya no esté en su base
const recupAbiertos = () => S.admin || !S.recup ? [] : [...S.recup.values()].filter(x => x.correo === miCorreo() && ["llamar","tramite","trabado"].includes(x.paso));
// Ficha mínima para un caso cuyo comercio no está en la base actual del ejecutivo
function vistaFichaRecupero(x){
  return `<div class="vista">
    <div class="cab"><button class="volver" data-cerrar-ficha>${ICON.atras} Volver</button><h1>${esc(x.comercio || idVisible(x))}</h1><div class="sub">${esc(idVisible(x))} · recupero de un periodo anterior</div></div>
    <div class="cuerpo">${bloqueRecupero({ customer_id:x.customer_id, correo:x.correo })}</div></div>`;
}
function abrirRecupero(cid, accion){ S.accion = null; S.recupReg = { cid, accion, detalle:null, caso:"", nota:"", enviando:false, error:"" }; S._mantenerScroll = true; pintar(); }
async function enviarRecupero(){
  const r = S.recupReg; if (!r || r.enviando) return;
  if (r.accion !== "entregado" && !r.detalle){ r.error = r.accion === "problema" ? "Elige qué problema hay." : "Elige qué te dijeron en Soporte."; S._mantenerScroll = true; return pintar(); }
  if (r.detalle === CAMBIO_OPINION && r.nota.trim().length < 10){ r.error = "Escribe en la nota por qué seguirá usando el POS (mínimo 10 caracteres)."; S._mantenerScroll = true; return pintar(); }
  r.enviando = true; r.error = ""; S._mantenerScroll = true; pintar();
  const { error } = await sb.rpc("v2_avanzar_recupero", { p_customer_id:r.cid, p_accion:r.accion, p_detalle:r.accion === "entregado" ? null : r.detalle,
    p_caso:r.detalle === "Me dieron un número de caso" ? (r.caso.trim() || null) : null, p_nota:r.nota.trim() || null });
  if (error){ r.enviando = false; r.error = navigator.onLine === false ? "Sin señal: vuelve a intentarlo cuando tengas conexión." : (error.message || String(error)); S._mantenerScroll = true; return pintar(); }
  S.recupReg = null; await cargarSeguimientos(); S._mantenerScroll = true; pintar();
  avisar("Recupero actualizado. La visita no cambia.");
}
const RECUP_ACC = { entregado:"Marcaste que entregó el equipo", validar:"Jose lo validó", observar:"Jose lo observó" };
function bloqueRecupero(c){
  const x = recupDe(c); if (!x) return "";
  const P = RECUP[x.paso] || RECUP.llamar, idx = RECUP_PASOS.findIndex(p => p[0] === (x.paso === "validado" ? "entregado" : x.paso));
  const barra = `<div class="recup-pasos">${RECUP_PASOS.map(([k, t], i) => `<span class="${i === idx && x.paso !== "validado" ? "on" : i < idx || x.paso === "validado" ? "hecho" : ""}">${i + 1} · ${t}</span>`).join("")}</div>`;
  const hist = (x.historial || []).length ? `<div class="fb-hist seg-hist"><b>Lo que se hizo:</b> ${x.historial.map(e => `${fechaCorta(e.en)} · ${esc(e.detalle || RECUP_ACC[e.accion] || e.accion)}${e.nota ? ` · ${esc(e.nota)}` : ""}`).join("<br>")}</div>` : "";
  const r = S.recupReg && S.recupReg.cid === c.customer_id ? S.recupReg : null, puede = !S.admin && x.correo === miCorreo() && !!P.accion;   // el caso es del ejecutivo de la visita
  let acc = "";
  if (puede && !r) acc = `<button class="btn btn-sec btn-full" style="margin-top:10px" data-recup-accion="${P.accion}">${P.btn}</button><button class="btn btn-lin mini" style="margin-top:8px" data-recup-accion="problema">Hay un problema</button>`;
  else if (puede){
    const dets = RECUP_DET[r.accion] || [];
    acc = `<div class="acc-panel seg-panel"><b>${r.accion === "problema" ? "¿Qué problema hay?" : r.accion === "entregado" ? "¿El comercio ya entregó el equipo?" : "¿Qué te dijeron en Soporte?"}</b>
      ${dets.length ? `<div class="ac-chips">${dets.map(d => `<button type="button" class="ac ${r.detalle === d ? "on" : ""}" aria-pressed="${r.detalle === d}" data-recup-det="${esc(d)}">${esc(d)}</button>`).join("")}</div>` : ""}
      ${r.detalle === "Me dieron un número de caso" ? `<input class="campo" id="recupCaso" maxlength="40" placeholder="Número de caso (opcional)" value="${esc(r.caso)}">` : ""}
      <textarea class="campo" id="recupNota" rows="2" maxlength="300" placeholder="${r.detalle === CAMBIO_OPINION ? "¿Por qué seguirá usando el POS? (obligatorio)" : "Nota (opcional)"}">${esc(r.nota)}</textarea>
      ${r.error ? `<div class="falta">${esc(r.error)}</div>` : ""}
      <div class="nav2"><button class="btn btn-lin" data-recup-cancelar>Cancelar</button><button class="btn btn-sec" data-recup-enviar ${r.enviando ? "disabled" : ""}>${r.enviando ? "Guardando…" : "Guardar"}</button></div></div>`;
  }
  return `<div class="card recup-ficha"><div class="eyebrow">Recupero del POS</div>${barra}
    <div class="explica" style="margin-top:8px">${x.paso === "trabado" ? "<b>Trabado.</b> " : ""}${P.frase}${x.caso_soporte ? ` Caso de Soporte: <b>${esc(x.caso_soporte)}</b>.` : ""}${x.intentos ? ` Llamadas sin respuesta: ${x.intentos}.` : ""}</div>
    ${acc}${hist}</div>`;
}
/* Reactivados BBVA vs. comisión (09/10/2026). BBVA reporta el comercio reactivado; al ejecutivo le cuenta solo si,
   después de su primera visita válida con contacto, transacciona en 2 días distintos (v2_dias_trx). */
const MSG_CUENTA = "Este comercio ya usa el POS, pero para que cuente necesita transacciones en 2 días distintos después de tu visita. Llámalo o escríbele.";
const MSG_SIN_CONTACTO = "Este comercio ya usa el POS, pero tu visita fue sin contacto. Para que cuente necesitas volver y conversar con el comercio, y que después transaccione en 2 días distintos. Llámalo o escríbele para coordinar.";
const rbbvaDe = c => (S.rbbva && S.rbbva.get(c.customer_id)) || null;
const porContactar = c => { const f = rbbvaDe(c); return !!f && esMio(c) && f.dias_trx < 2; };
// Sale de «por contactar» solo si el comercio respondió (Jose, 09/10): «No respondió» o un dato no válido lo mantienen en la lista
const contactadoDesde = c => !!c.bbva_reactivado && (S.seg || []).some(x => x.customer_id === c.customer_id && /^Respondió/.test(x.resultado || "") && diaLima(Date.parse(x.hecho_en)) >= c.bbva_reactivado);
function etiquetaComision(c){
  const f = rbbvaDe(c); if (!f) return null;
  if (f.dias_trx >= 2) return { t:"Reactivado · cuenta", c:"ok", ayuda:"BBVA lo reporta reactivado y transaccionó en 2 días distintos después de tu visita: cuenta para ti." };
  if (!f.con_contacto) return { t:"Reactivado BBVA · falta visita con contacto", c:"pend", ayuda:MSG_SIN_CONTACTO };
  if (f.dias_trx === 1) return { t:"Reactivado BBVA · falta 1 día", c:"pend", ayuda:MSG_CUENTA };
  return { t:"Reactivado BBVA · falta transacción después de tu visita", c:"pend", ayuda:MSG_CUENTA };
}
function abrirSeguimiento(id){ S.accion = null; S.segReg = { id, canal:null, resultado:null, nota:"", enviando:false, error:"" }; S._mantenerScroll = true; pintar(); }
async function enviarSeguimiento(){
  const r = S.segReg; if (!r || r.enviando) return;
  if (!r.canal || !r.resultado){ r.error = "Elige el canal y qué respondió el comercio."; S._mantenerScroll = true; return pintar(); }
  if ((r.nota || "").length > 300){ r.error = "La nota puede tener hasta 300 caracteres."; S._mantenerScroll = true; return pintar(); }
  r.enviando = true; r.error = ""; S._mantenerScroll = true; pintar();
  const { error } = await sb.rpc("v2_registrar_seguimiento", { p_visita_id:r.id, p_canal:r.canal, p_resultado:r.resultado, p_nota:(r.nota || "").trim() || null });
  if (error){ r.enviando = false; r.error = navigator.onLine === false ? "Sin señal: vuelve a intentarlo cuando tengas conexión." : (error.message || String(error)); S._mantenerScroll = true; return pintar(); }
  S.segReg = null; await cargarSeguimientos(); S._mantenerScroll = true; pintar();
  avisar("Seguimiento registrado. La visita no cambia.");
}
// Última visita (no anulada) del comercio en el periodo, con lo que el celular ya conoce (historial de la ficha y actividad).
function ultimaDelComercio(v){
  const xs = (S.hist[v.customer_id] || []).concat((S.act || []).filter(x => x.customer_id === v.customer_id))
    .filter(x => x.estado_anul !== "anulada" && (x.periodo == null || x.periodo === v.periodo));
  return !xs.some(x => String(x.visitado_en) > String(v.visitado_en));
}
// Lo ya registrado y el botón o el panel para registrar (visitas propias y del periodo en curso: sin contacto, o con contacto si es la última del comercio)
function bloqueSeguimiento(v){
  const com = S.base.find(c => c.customer_id === v.customer_id), rb = com && porContactar(com) ? rbbvaDe(com) : null;
  const porRea = v.con !== "Nadie" && !!rb && rb.ultima_visita_id === v.id;
  if (v.estado_anul === "anulada") return "";
  // 24/11/2026: el seguimiento remoto también se registra en visitas con contacto (Jose), sobre la última visita del comercio en el periodo.
  const conContacto = v.con !== "Nadie" && !porRea, elegible = !conContacto || ultimaDelComercio(v);
  const l = segDe(v.id), puede = elegible && v.es_mia && S.periodo && v.periodo === S.periodo.id && S.seg != null;
  const hechos = l.length ? `<div class="fb-hist seg-hist"><b>Seguimiento remoto:</b> ${l.map(x => `${esc(x.canal)} · ${esc(x.resultado)} <span class="nota">(${fechaCorta(x.hecho_en)})</span>${x.nota ? ` · ${esc(x.nota)}` : ""}`).join("<br>")}</div>` : "";
  const r = S.segReg && S.segReg.id === v.id ? S.segReg : null;
  if (!puede) return hechos;
  if (!r) return hechos + `<div class="acc-btns"><button class="btn ${l.length ? "btn-lin" : "btn-sec"} mini" data-seg="${v.id}">${porRea ? (l.length ? "Registrar otro contacto" : "Registrar contacto") : conContacto ? (l.length ? "Registrar otro seguimiento" : "Registrar seguimiento") : l.length ? "Registrar otro seguimiento" : "Registrar seguimiento remoto"}</button></div>`;
  const op = (g, val, on) => `<button type="button" class="ac ${on ? "on" : ""}" aria-pressed="${on}" data-seg-${g}="${esc(val)}">${esc(val)}</button>`;
  return hechos + `<div class="acc-panel seg-panel">
    <b>Seguimiento remoto</b>
    <div class="nota">${porRea ? "Ya usa el POS: contáctalo para que vuelva a transaccionar después de tu visita." : "No hubo contacto en la visita. Registra qué hiciste después para saber del comercio."}</div>
    <span class="eyebrow">¿Por dónde lo contactaste?</span>
    <div class="ac-chips">${SEG_CANALES.map(c => op("canal", c, r.canal === c)).join("")}</div>
    <span class="eyebrow">¿Qué respondió?</span>
    <div class="ac-chips">${SEG_RESULTADOS.map(c => op("res", c, r.resultado === c)).join("")}</div>
    <textarea class="campo" id="segNota" rows="2" maxlength="300" placeholder="Nota (opcional): con quién hablaste, qué te dijo">${esc(r.nota)}</textarea>
    ${r.error ? `<div class="falta">${esc(r.error)}</div>` : ""}
    <div class="nav2">
      <button class="btn btn-lin" data-seg-cancelar>Cancelar</button>
      <button class="btn btn-sec" data-seg-enviar ${r.enviando ? "disabled" : ""}>${r.enviando ? "Guardando…" : "Guardar el seguimiento"}</button>
    </div></div>`;
}
const ACCION = {
  comentario:{ t:"Corregir el comentario", ph:"Escribe el comentario corregido", btn:"Guardar la corrección", min:5, rpc:"v2_editar_comentario" },
  pedir:     { t:"Pedir la anulación", ph:"¿Por qué hay que anular esta visita?", btn:"Enviar el pedido", min:10, rpc:"v2_pedir_anulacion" },
  aprobar:   { t:"Aprobar la anulación", ph:"Nota para el expediente (opcional)", btn:"Anular la visita", min:0, rpc:"v2_resolver_anulacion" },
  rechazar:  { t:"Rechazar el pedido", ph:"¿Por qué no se anula? (opcional)", btn:"Rechazar el pedido", min:0, rpc:"v2_resolver_anulacion" }
};
function textoComentarioDe(id){
  const todas = [].concat(S.act || [], ...Object.values(S.hist || {}));
  const v = todas.find(x => x && x.id === id);
  return v ? (v.comentario || "") : "";
}
function abrirAccion(id, tipo, texto){ S.accion = { id, tipo, texto: texto || "", enviando:false, error:"" }; S._mantenerScroll = true; pintar(); }
async function enviarAccion(){
  const a = S.accion; if (!a || a.enviando) return;
  const cfg = ACCION[a.tipo]; const t = (a.texto || "").trim();
  if (t.length < cfg.min){ a.error = `Escribe al menos ${cfg.min} caracteres.`; S._mantenerScroll = true; return pintar(); }
  a.enviando = true; a.error = ""; S._mantenerScroll = true; pintar();
  const args = a.tipo === "comentario" ? { p_visita_id:a.id, p_comentario:t }
             : a.tipo === "pedir"      ? { p_visita_id:a.id, p_motivo:t }
             : { p_visita_id:a.id, p_aprobar: a.tipo === "aprobar", p_nota: t || null };
  const { error } = await sb.rpc(cfg.rpc, args);
  if (error){ a.enviando = false; a.error = error.message || String(error); S._mantenerScroll = true; return pintar(); }
  S.accion = null; S.act = null; S.avance = null;
  if (S.ficha) historial(S.ficha);
  if (S.vista === "actividad") cargarActividad(); else pintar();
  avisar(a.tipo === "comentario" ? "Comentario corregido." : a.tipo === "pedir" ? "Pedido enviado. El analista lo va a revisar."
       : a.tipo === "aprobar" ? "Visita anulada. Ya no cuenta en la medición." : "Pedido rechazado. La visita sigue contando.");
}
function panelAccion(v){
  const a = S.accion; if (!a || a.id !== v.id) return "";
  const cfg = ACCION[a.tipo];
  return `<div class="acc-panel">
    <b>${cfg.t}</b>
    ${a.tipo === "aprobar" || a.tipo === "rechazar" ? `<div class="nota">Motivo del ejecutivo: ${esc(v.anul_motivo || "sin motivo")}</div>` : ""}
    <textarea class="campo" id="accTexto" rows="3" placeholder="${cfg.ph}">${esc(a.texto)}</textarea>
    ${a.error ? `<div class="falta">${esc(a.error)}</div>` : ""}
    <div class="nav2">
      <button class="btn btn-lin" data-acc-cancelar>Cancelar</button>
      <button class="btn ${a.tipo === "aprobar" ? "btn-pri" : "btn-sec"}" data-acc-enviar ${a.enviando ? "disabled" : ""}>${a.enviando ? "Guardando…" : cfg.btn}</button>
    </div></div>`;
}
function botonesVisita(v){
  if (S.accion && S.accion.id === v.id) return "";
  const b = [];
  if (v.puede_editar && !(S.corr && S.corr.id === v.id)) b.push(`<button class="btn btn-lin mini" data-corr="${v.id}">Corregir lo que registré</button>`);
  if (v.estado_anul === "activa" || v.estado_anul === "rechazada"){
    if (S.admin) b.push(`<button class="btn btn-lin mini" data-acc="aprobar" data-id="${v.id}">Anular</button>`);
    else if (v.es_mia) b.push(`<button class="btn btn-lin mini" data-acc="pedir" data-id="${v.id}">Pedir anulación</button>`);
  }
  if (S.admin && v.estado_anul === "pendiente"){
    b.push(`<button class="btn btn-lin mini" data-acc="aprobar" data-id="${v.id}">Aprobar</button>`);
    b.push(`<button class="btn btn-lin mini" data-acc="rechazar" data-id="${v.id}">Rechazar</button>`);
  }
  return b.length ? `<div class="acc-btns">${b.join("")}</div>` : "";
}
function abrirCorreccion(id){
  const todas = [].concat(S.act || [], ...Object.values(S.hist || {}));
  const v = todas.find(x => x && x.id === id); if (!v) return;
  S.accion = null;
  S.corr = { id, con:v.con || null, motivo:v.motivo || null, que:v.que || null, decision:v.decision || null,
             equipo:v.equipo || null, fechaNueva:v.fecha_reagenda || "", comentario:v.comentario || "",
             limite:v.limite_edicion || null, enviando:false, error:"", dia:diaLima(v.visitado_en),
             cid:v.customer_id, feedback:(v.feedback || []).slice(), fbAcc:(v.fb_acciones || []).slice(), fbExt:Object.assign(extVacio(), JSON.parse(JSON.stringify(v.fb_extra || {})), { tasa_competidor: v.fb_extra && v.fb_extra.tasa_competidor != null ? String(v.fb_extra.tasa_competidor).replace(".", ",") : "", dias_demora_abono: v.fb_extra && v.fb_extra.dias_demora_abono != null ? String(v.fb_extra.dias_demora_abono) : "" }), motivosSi:(v.motivos_si || []).slice(), msiAbierto:false, feedbackNota:v.feedback_nota || "", fbAbierto:false, lat0:v.lat, lng0:v.lng, prec0:v.precision_m, dist0:v.distancia_m, gps:null, nueva:null, reemplazar:false, gpsError:"" };
  Object.assign(S.corr, modoDesde(v));
  if (S.corr.modo === "nadie") S.corr.motivo = modoDesde(v).motivo;
  S._mantenerScroll = true; pintar();
}
function pasoUbicacionCorreccion(r){
  const c = S.base.find(x => x.customer_id === r.cid);
  const actual = r.lat0 == null ? `<b style="color:var(--rojo)">Sin ubicación</b>` : `±${Math.round(Number(r.prec0) || 0)} m${r.dist0 == null ? "" : " · a " + textoDistancia(r.dist0)}`;
  let h = `<div class="paso"><span class="eyebrow">Ubicación</span><div class="nota">Registrada: ${actual}</div>`;
  if (r.gps === "buscando") h += `<div class="sello" style="margin-top:8px"><span class="esperando">${ICON.pin} Tomando tu ubicación de ahora…</span></div>`;
  else if (r.gps === "ok" && r.nueva){
    const d = c ? metrosEntre(r.nueva.lat, r.nueva.lng, c.geo_lat, c.geo_lng) : null;
    h += `<div class="ubi-nueva"><b>Nueva: ±${r.nueva.precision} m${d == null ? "" : " · a " + textoDistancia(d)}</b>
      <label class="marca"><input type="checkbox" id="corrReemplazar" ${r.reemplazar ? "checked" : ""}> Usar esta ubicación y borrar la anterior</label>
      <span class="nota">Si no lo marcas, la visita se queda con la ubicación registrada.</span>
      <button class="btn btn-lin mini" data-corr-gps>Volver a tomarla</button></div>`;
  } else {
    if (r.gps === "error") h += `<div class="explica" style="margin-top:8px;color:var(--rojo)">${esc(r.gpsError || "No se pudo obtener la ubicación.")}</div>`;
    h += `<button class="btn btn-sec" style="margin-top:8px;padding:8px 12px;font-size:13px" data-corr-gps>${ICON.pin} Actualizar ubicación</button>
      <div class="nota" style="margin-top:6px">Toma tu ubicación de ahora. Úsala solo si estás en el comercio.</div>`;
  }
  return h + `</div>`;
}
function tomarGPSCorreccion(){
  const r = S.corr; if (!r) return; r.gps = "buscando"; r.gpsError = ""; r.nueva = null; r.reemplazar = false; S._mantenerScroll = true; pintar();
  const id0 = r.id;
  tomarGPS(g => { if (!S.corr || S.corr.id !== id0) return; S.corr.gps = "ok"; S.corr.nueva = g; S._mantenerScroll = true; pintar(); },
           m => { if (!S.corr || S.corr.id !== id0) return; S.corr.gps = "error"; S.corr.gpsError = m; S._mantenerScroll = true; pintar(); });
}
function faltaCorreccion(){
  const r = S.corr, f = [];
  if (!r.modo) f.push("cómo fue la visita");
  if (r.modo === "nadie" && !r.motivo) f.push("qué pasó (por qué no se pudo hacer la visita)");
  if (r.modo === "hable" && !r.conQuien) f.push("con quién hablaste");
  if (r.que === "Reunión concretada" && !r.decision) f.push("qué decidió");
  if (r.decision === "Desiste del producto" && !r.equipo) f.push("si se recuperó el equipo");
  if (r.que === "Reagendada" && !r.fechaNueva) f.push("la fecha en que vuelves");
  if (r.decision === "Realizará consumos" && !(r.motivosSi || []).length) f.push("qué lo convenció");
  if (["hable","volver","sin"].includes(modoEfectivo(r)) && !(r.feedback || []).length) f.push("el feedback de la visita");
  if (["hable","volver","sin"].includes(modoEfectivo(r))) f.push(...faltaArbol(r));
  if ((r.comentario || "").trim().length < 5) f.push("el comentario");
  return f;
}
async function guardarCorreccion(){
  const r = S.corr; if (!r || r.enviando) return;
  const f = faltaCorreccion();
  if (f.length){ r.error = "Falta: " + f.join(", ") + "."; S._mantenerScroll = true; return pintar(); }
  if (r.reemplazar && r.nueva && !confirm(`¿Borrar la ubicación anterior${r.lat0 == null ? "" : " (±" + Math.round(Number(r.prec0) || 0) + " m)"} y quedarte con la de ahora (±${r.nueva.precision} m)?`)) return;
  r.enviando = true; r.error = ""; S._mantenerScroll = true; pintar();
  if (r.reemplazar && r.nueva && !r.ubicacionHecha){
    const u = await sb.rpc("v2_actualizar_ubicacion", { p_visita_id:r.id, p_lat:r.nueva.lat, p_lng:r.nueva.lng, p_precision:r.nueva.precision });
    if (u.error){ r.enviando = false; r.error = "No se actualizó la ubicación: " + (u.error.message || u.error); S._mantenerScroll = true; return pintar(); }
    r.ubicacionHecha = true;
  }
  const { error } = await sb.rpc("v2_editar_resultado", {
    p_visita_id:r.id, p_con:r.con, p_motivo:r.con === "Nadie" ? r.motivo : null,
    p_que:r.con === "Nadie" ? "Sin éxito" : r.que,
    p_decision:r.que === "Reunión concretada" ? r.decision : null,
    p_equipo:r.decision === "Desiste del producto" ? r.equipo : null,
    p_fecha_reagenda:conFechaVolver(r) ? (r.fechaNueva || null) : null,
    p_comentario:(r.comentario || "").trim(),
    p_feedback:r.con !== "Nadie" ? (r.feedback || []) : null,
    p_feedback_nota:r.con !== "Nadie" && (r.feedbackNota || "").trim() ? r.feedbackNota.trim() : null,
    p_motivos_si:r.decision === "Realizará consumos" ? (r.motivosSi || []) : null,
    ...payloadArbol(r) });
  if (error){ r.enviando = false; r.error = error.message || String(error); S._mantenerScroll = true; return pintar(); }
  const ficha = S.ficha;
  S.corr = null; S.avance = null;
  if (ficha) delete S.hist[ficha];
  await recargarBase();
  if (ficha) historial(ficha);
  if (S.vista === "actividad"){ S.act = null; cargarActividad(); } else pintar();
  avisar(r.ubicacionHecha ? "Visita corregida y ubicación actualizada." : "Visita corregida. El estado del comercio se actualizó.");
}
function panelCorreccion(v){
  const r = S.corr; if (!r || r.id !== v.id) return "";
  const op = (campo, val, t, sub, tono) => `<button class="op ${r[campo]===val?"on "+(tono||""):""}" data-cop="${campo}" data-val="${esc(val)}">${t}${sub?`<small>${sub}</small>`:""}</button>`;
  let h = `<div class="acc-panel"><b>Corregir lo que registré</b>
    <div class="nota">La fecha y la hora no se tocan: son el sello de la visita.${r.limite ? " Puedes corregirla hasta el " + fISO(r.limite) + "." : ""}</div>
`;
  h += pasoModo(r, "cop", true, null);
  if (r.que === "Reunión concretada") h += `<div class="paso"><span class="eyebrow">¿Qué decidió el comercio?</span><div class="opciones c3">${op("decision","Realizará consumos","Realizará consumos","","verde")}${op("decision","Aún no decide","Aún no decide")}${op("decision","Desiste del producto","Desiste del producto","","rojo")}</div>
    <div class="explica" style="margin-top:8px">Aquí no se marca “reactivado”: eso lo confirma la data de BBVA cuando el comercio transacciona en dos días distintos después de tu visita. Lo más cerca que llega tu registro es <b>Realizará consumos</b>.</div></div>`;
  if (r.decision === "Desiste del producto") h += `<div class="paso"><span class="eyebrow">¿Se recuperó el equipo?</span><div class="opciones c3">${op("equipo","Sí","Sí","","verde")}${op("equipo","No","No","","rojo")}${op("equipo","Pendiente","Pendiente")}</div></div>`;
  h += pasoFechaVolver(r, "cop", "corrFecha");
  if (r.decision === "Realizará consumos") h += pasoMotivosSi(r, "cmsi");
  if (["hable","volver","sin"].includes(modoEfectivo(r))) h += pasoFeedback(r, "cfb");
  h += pasoUbicacionCorreccion(r);
  h += `<div class="paso"><div class="coment-cab"><span class="eyebrow">Comentario</span>${botonDictarCampo("corrComent")}</div><textarea class="campo" id="corrComent" rows="3" placeholder="Qué dijo el comercio">${esc(r.comentario)}</textarea>${avisoDictado("corrComent")}</div>`;
  if (r.error) h += `<div class="falta">${esc(r.error)}</div>`;
  h += `<div class="nav2"><button class="btn btn-lin" data-corr-cancelar>Cancelar</button>
    <button class="btn btn-pri" data-corr-enviar ${r.enviando?"disabled":""}>${r.enviando?"Guardando…":"Guardar la corrección"}</button></div></div>`;
  return h;
}
function avisoFueraPlazo(v){
  if (!v.fuera_plazo || v.estado_anul === "anulada") return "";
  return `<div class="revision fuera"><b>Llegó fuera de plazo:</b> se recibió el ${fechaCorta(v.recibido_en)} y tenía hasta el ${v.plazo_hasta ? fechaCorta(v.plazo_hasta + "T17:00:00Z") : "siguiente día hábil"}. Queda en ${S.admin ? "el" : "tu"} historial, pero no suma a los comercios visitados ni al bono.</div>`;
}
function lineaVisita(v){
  const enc = [esc(v.que), v.motivo ? "(" + esc(((MOTIVOS_NADIE.find(m => m[0] === v.motivo) || [])[1] || v.motivo).toLowerCase()) + ")" : "", v.decision ? "· " + esc(v.decision) : "",
               v.equipo ? "· equipo: " + esc(v.equipo) : "", v.fecha_reagenda ? "· vuelve el " + fISO(v.fecha_reagenda) : ""].filter(Boolean).join(" ");
  const ubi = v.lat == null
    ? `<span style="color:var(--rojo);font-weight:600">Sin ubicación</span>`
    : `<a href="${urlPunto(v.lat, v.lng)}" target="_blank" rel="noopener" class="ubi">${ICON.pin} Ver dónde se registró</a>
       <span class="nota">±${Math.round(Number(v.precision_m) || 0)} m${v.distancia_m == null ? "" : " · a " + textoDistancia(v.distancia_m)}</span>`;
  const est = ANUL[v.estado_anul] || (v.validacion === "observada" ? { t:"En revisión", c:"e-uno" } : v.validacion === "validada" ? { t:"Validada", c:"e-rea" } : null);
  return `<div class="${v.estado_anul === "anulada" ? "anulada" : ""}">
    <div class="fila-ent"><b>${fechaCorta(v.visitado_en)} · ${horaCorta(v.visitado_en)}</b><span style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">${est ? `<span class="pill ${est.c}">${est.t}</span>` : ""}${v.fuera_plazo && v.estado_anul !== "anulada" ? `<span class="pill e-can">Fuera de plazo</span>` : ""}</span></div>
    ${avisoFueraPlazo(v)}
    ${v.estado_anul !== "anulada" && v.validacion === "observada" ? `<div class="revision"><b>El analista la puso en revisión${v.validacion_en ? " el " + fechaCorta(v.validacion_en) : ""}:</b> ${esc(v.validacion_motivo || "")}${v.validacion_nota ? "<br>" + esc(v.validacion_nota) : ""}<br><span class="nota">${v.puede_editar ? `Sigue contando. Corrígela o confírmala con «Corregir lo que registré» hasta el ${v.limite_edicion ? fISO(v.limite_edicion) : "plazo"}.` : "Sigue contando mientras el analista decide; el plazo para corregirla ya venció."}</span></div>` : ""}
    <span>${enc}</span>
    ${S.admin && v.ejecutivo ? `<br><span class="nota">Registró ${esc(v.ejecutivo)}</span>` : ""}
    <br><span class="nota">${esc(v.con)} · ${esc(v.comentario)}${(v.editado_en || v.comentario_editado_en) ? " <i>(corregido)</i>" : ""}</span>
    ${(v.motivos_si || []).length ? `<div class="fb-hist si"><b>Qué lo convenció:</b> ${v.motivos_si.map(esc).join(" · ")}</div>` : ""}
    ${(v.feedback || []).length ? `<div class="fb-hist"><b>Feedback:</b> ${v.feedback.map(esc).join(" · ")}${textoExtra(v.fb_extra)}${(v.fb_acciones || []).length ? `<br><b>Qué ofreciste:</b> ${v.fb_acciones.map(esc).join(" · ")}` : ""}${v.feedback_nota ? `<br><i>${esc(v.feedback_nota)}</i>` : ""}</div>` : ""}
    ${v.direccion_ok === false ? `<br><span class="nota" style="color:var(--rojo)">Dirección de la base: no es correcta${v.comercio_ubicado === true ? " · comercio ubicado en otra dirección" : v.comercio_ubicado === false ? " · comercio no ubicado" : ""}</span>` : v.direccion_ok === true ? `<br><span class="nota">Dirección de la base: correcta</span>` : ""}
    ${v.anul_motivo ? `<br><span class="nota">Motivo: ${esc(v.anul_motivo)}${v.anul_nota ? " · " + esc(v.anul_nota) : ""}</span>` : ""}
    <div class="ubi-fila">${ubi}</div>
    ${bloqueSeguimiento(v)}
    ${botonesVisita(v)}${panelAccion(v)}${panelCorreccion(v)}
  </div>`;
}
const selloFresco = (cuando, cargando, attr) => `<div class="fresco">
  <span>${cargando ? "Actualizando…" : cuando ? "Actualizado a las " + horaCorta(cuando) : ""}</span>
  <button class="btn btn-lin mini" ${attr} ${cargando ? "disabled" : ""}>Actualizar</button></div>`;

/* Ficha con una sola dirección, la de BBVA (20/10): salen «Segunda dirección · SUNAT» y «Otras direcciones».
   Las otras direcciones del negocio, si las hay, vienen en la nota de ubicación. */
function tarjetaDireccion(c){
  const g = GRUPO[c.grupo_ubicacion];
  return `<div class="card dir-card"><div class="eyebrow">Dirección de BBVA</div>
    <h2 style="margin-top:4px">${esc(c.direccion || "Sin dirección en la base")}</h2>
    <div class="nota">${esc([c.distrito, refDe(c)].filter(Boolean).join(" · "))}</div>
    ${c.direccion_corregida && c.direccion_corregida !== c.direccion ? `<div class="explica" style="margin-top:8px">Corrección registrada en campo: ${esc(c.direccion_corregida)}</div>` : ""}
    ${g || c.geo_calidad ? `<div class="ub-fila">${g ? `<span class="pill ub ${g.c}">${g.t}</span>` : ""}${c.geo_calidad && CALIDAD[c.geo_calidad] ? `<span class="nota">${esc(CALIDAD[c.geo_calidad])}</span>` : ""}</div>` : ""}
    ${c.geo_nota ? `<div class="nota" style="margin-top:6px">${esc(c.geo_nota)}</div>` : ""}
    ${!tieneGeo(c) || c.grupo_ubicacion === 3 ? `<div class="explica aviso-ub">Llama al comercio y confirma la dirección antes de ir.</div>` : ""}
    <div class="btns" style="margin-top:12px">
      <a class="btn btn-sec" href="${urlGoogle(c)}" target="_blank" rel="noopener">${ICON.pin} Google Maps</a>
      <a class="btn btn-waze" href="${urlWaze(c)}" target="_blank" rel="noopener">${ICON.pin} Waze</a>
    </div></div>`;
}
function tarjetaPotencial(c){
  if (c.potencial == null && c.vol_092026 == null && !c.vinculacion && !c.tipo_equipo) return "";
  return `<div class="card"><div class="fila-ent"><div class="eyebrow">Por qué vale la pena</div>${botonOjo()}</div>
    <div class="cifras">
      <div><span>Potencial</span><b>${potDe(c) > 0 ? sol(c.potencial) : "Sin dato"}</b></div>
      <div><span>Vinculación BBVA</span><b>${esc(c.vinculacion || "—")}</b></div>
      <div><span>Vol. BBVA set.</span><b>${c.vol_092026 == null ? "—" : sol(c.vol_092026)}</b></div>
      <div><span>Equipo</span><b>${esc(c.tipo_equipo || "—")}</b></div>
    </div></div>`;
}
// BBVA envía hasta 3 números por comercio (11/11/2026): contacto_celular es el principal y los otros dos van en contacto_celular2 y 3.
// Sin ninguno se avisa, para que el ejecutivo lo pida en la visita.
function tarjetaContacto(c){
  const cels = [c.contacto_celular, c.contacto_celular2, c.contacto_celular3].filter(Boolean), mail = c.contacto_correo;
  if (!cels.length && !mail) return `<div class="card"><div class="eyebrow">Contacto de BBVA</div><div class="nota" style="margin-top:6px">Sin número registrado · pídelo en la visita y anótalo en el comentario.</div></div>`;
  return `<div class="card"><div class="fila-ent"><div class="eyebrow">Contacto de BBVA</div>${botonOjo()}</div>
    <dl class="datos">
      ${cels.map((cel, i) => `<dt>${cels.length > 1 ? "Celular " + (i + 1) : "Celular"}</dt><dd>${S.ver ? `<a href="tel:${esc(String(cel).replace(/[^\d+]/g, ""))}">${esc(cel)}</a>` : privado(cel)}</dd>`).join("")}
      ${mail ? `<dt>Correo</dt><dd>${S.ver ? `<a href="mailto:${esc(mail)}">${esc(mail)}</a>` : privado(mail)}</dd>` : ""}
    </dl>${S.ver ? "" : `<div class="nota" style="margin-top:6px">Datos ocultos · abre el ojo para verlos.</div>`}</div>`;
}
// Avance con la base en bloques: el bloque de hoy, el siguiente, el periodo completo (225) y la base anterior
function tarjetaBloques(){
  if (!hayBloques()) return "";
  const B = bloqueInfo(), m = metricas();
  const fila = (t, v, n) => `<div class="av-fila"><div class="fila-ent"><span>${t}</span><b>${v} / ${n}</b></div><div class="pista"><i style="width:${n ? Math.min(100, v / n * 100) : 0}%;background:var(--naranja)"></i></div></div>`;
  const vis = l => l.filter(c => c.visitas_validas > 0).length, con = l => l.filter(conContacto).length;
  const bloques = [1, 2].map(k => {
    const l = B.mios.filter(c => c.bloque === k), f = (l[0] && l[0].bloque_ini) ? ` · ${fISO(l[0].bloque_ini)} al ${fISO(l[0].bloque_fin)}` : "";
    if (!l.length) return `<div class="card"><div class="eyebrow">Bloque ${k}${k > (B.n || 1) ? " · próximo" : ""}</div><div class="nota">${META_PERIODO - B.mios.length > 0 ? `${META_PERIODO - B.mios.length} comercios nuevos` : "Los comercios nuevos"} llegan cuando empiece el bloque. Lo que no visites del bloque anterior se queda contigo.</div></div>`;
    return `<div class="card"><div class="eyebrow">Bloque ${k}${f}</div>${fila("Comercios visitados", vis(l), l.length)}${fila("Con contacto", con(l), l.length)}</div>`;
  }).join("");
  const ant = S.base.filter(c => esMio(c) && esAnterior(c)), antVis = ant.filter(c => c.visitas_validas > 0).length;
  return `${bloques}
    <div class="card"><div class="eyebrow">Periodo completo</div><div class="av-fila"><div class="fila-ent"><span>Comercios visitados</span><b>${m.visitados}</b></div></div>${antVis ? `<div class="nota" style="margin-top:6px">Además, ${antVis} ${antVis === 1 ? "visita" : "visitas"} de la base anterior, que se cuentan aparte.</div>` : ""}
      <div class="nota" style="margin-top:6px">${m.reactivados} ${m.reactivados === 1 ? "reactivado cuenta" : "reactivados cuentan"} para ti. Cuenta un reactivado cuando BBVA lo reporta y transacciona 2 días distintos después de tu visita con contacto.</div></div>
    ${ant.length ? `<div class="card"><div class="eyebrow">Base anterior</div><h2>${ant.length} visitados · ${ant.filter(conContacto).length} con contacto</h2><div class="nota">Se suman a tu avance si BBVA los reporta como reactivados.</div></div>` : ""}`;
}
function vistaAvance(){
  if (!S.admin && S.avTab === "cierres") return vistaMisCierres();
  if (S.avance === null) cargarAvance();
  const tit = S.admin ? "Avance del equipo" : "Mi avance";
  const sub = S.periodo ? `Periodo ${fISO(S.periodo.ini)} al ${fISO(S.periodo.fin)} · quedan ${diasQuedan()} días` : "";
  const cab = `<div class="barra"><h1>${tit}</h1><div style="color:var(--cabecera-sub);font-size:13px">${sub}</div></div>${S.admin ? "" : pestanasAvance()}`;
  // 03/11 (Jose): cada ejecutivo tiene su Drive individual de BBVA con sus alcances; se sugiere revisarlo junto al avance
  const driveBBVA = `<div class="card drive-bbva"><div class="eyebrow">Revisa también</div>
    <h2>Tu Drive individual de BBVA</h2>
    <div class="nota">Ahí ves tus alcances y lo que BBVA reporta de tus comercios. Aquí cuenta lo que registras en campo; allá, lo que reporta BBVA. Revísalos juntos.</div></div>`;
  const envolver = c => `<div class="vista">${cab}<div class="cuerpo" style="margin-top:14px">${selloFresco(S.avanceEn, S._avanceCargando, "data-refrescar-avance")}${S.admin ? "" : tarjetaBloques()}${c}${S.admin ? "" : driveBBVA}</div></div>`;

  if (S.avanceErr) return envolver(`<div class="card"><h2>No se pudo calcular el avance</h2>
    <div class="nota">${esc(S.avanceErr)}</div>
    <button class="btn btn-sec btn-full" style="margin-top:10px" data-reintentar-avance>Reintentar</button></div>`);
  if (!S.avance) return envolver(`<div class="card"><div class="nota">Calculando el avance…</div></div>`);
  if (!S.avance.length) return envolver(`<div class="card"><h2>Todavía no hay base asignada en este periodo</h2>
    <div class="nota">Apenas se cargue la base del periodo, aquí vas a ver el avance.</div></div>`);

  const a0 = S.avance[0];
  const avisoTrx = a0.hay_transacciones ? "" : `<div class="card" style="border:1.5px solid var(--ambar-t)">
    <div class="eyebrow" style="color:var(--ambar)">Falta la data de BBVA</div>
    <h2>Los reactivados están en cero porque todavía no se carga el detalle de transacciones</h2>
    <div class="nota">Un comercio queda reactivado con dos días distintos de transacción después de la visita. Apenas se cargue la data diaria de BBVA, este número se mueve solo.</div></div>`;

  const reglas = `<div class="card"><h2>Cómo se cuenta</h2><ul class="reglas">
    <li><b>Visita:</b> ir al comercio y registrarlo con la ubicación validada. Cuenta una vez por comercio en el periodo, sea cual sea el resultado.</li>
    <li><b>Plazo:</b> la visita tiene que llegar a más tardar el <b>siguiente día hábil</b> (la del viernes, hasta el lunes; el 18, ese mismo día). Si llega después se guarda, pero <b>no cuenta</b> para tus comercios visitados ni para el bono. Pasado el 18 ya no se reciben visitas del periodo.</li>
    <li><b>Reactivado:</b> el comercio vuelve a transaccionar en <b>dos días distintos</b> posteriores al día de la visita, hasta el 18, según la data de BBVA. Un POS cancelado no cuenta.</li>
    <li><b>Conversión:</b> reactivados entre comercios visitados.</li>
    <li>Cada indicador se lee <b>hasta 100 %</b>: pasarte en uno no cubre lo que falta en otro.</li></ul></div>`;

  if (!S.admin){
    const a = S.avance.find(x => x.correo === miCorreo()) || a0;
    if (a.sin_parametros) return envolver(`${tarjetaIndicadores(a)}
      <div class="card"><h2>El modelo de este periodo todavía no está cargado</h2>
      <div class="nota">Tus números ya se están contando. El puntaje aparece apenas se cargue el modelo del periodo.</div></div>${avisoTrx}${reglas}`);
    return envolver(`${avisoTrx}${tarjetaPuntaje(a)}${tarjetaIndicadores(a)}${reglas}`);
  }

  const f = S.avance;
  const tVis = f.reduce((x,y) => x + y.visitados, 0), tRea = f.reduce((x,y) => x + y.reactivados, 0);
  const mVis = f.reduce((x,y) => x + (y.meta_visitas||0), 0), mRea = f.reduce((x,y) => x + (y.meta_reactivados||0), 0);
  const tConv = tVis ? tRea / tVis * 100 : 0;
  const filas = f.map(x => {
    const pts = x.puntos == null ? null : Number(x.puntos);
    const bono = x.bono_pct == null ? null : Number(x.bono_pct);
    return `<div class="ejec">
      <div class="l1"><b>${esc(x.nombre)}</b><span>${pts == null ? "\u2014" : num1(pts)}<small>pts</small></span></div>
      <div class="mini"><i style="width:${Math.max(0, Math.min(100, pts || 0))}%"></i></div>
      <div class="l2"><span><b>${x.visitados}</b> visitas · <b>${x.reactivados}</b> reactivados</span><span>conv. ${pct(x.conversion)}</span></div>
      <div class="l3">${bono ? `Bono ${num1(bono)}% del sueldo · paga ${num1(x.bono_pagado)} y retiene ${num1(x.bono_retenido)}${x.objetivo_bbva && pts >= Number(x.puntos_tope) ? " · con el objetivo de BBVA" : ""}` : (bono === 0 ? `Sin bono todavía · faltan ${num1(Number(x.puntos_min) - (pts || 0))} puntos para los ${num1(x.puntos_min)}` : "Sin parámetros del periodo")}</div>
    </div>`;
  }).join("");

  return envolver(`
    <div class="card">
      <div class="fila-ent"><h2>Los cuatro ejecutivos</h2><span class="pill e-por">${f.length}</span></div>
      ${filas}
      <div class="nota" style="margin-top:10px">El bono es el % del sueldo de cada uno: se paga el ${a0.pago_pct == null ? 80 : num1(a0.pago_pct)} % y se retiene el resto. El ejecutivo no ve esta columna en su celular.</div>
    </div>
    <div class="card">
      <div class="eyebrow">Equipo · los ${f.reduce((x,y)=>x+y.base,0)} leads</div>
      <h2>${tVis} de ${mVis} comercios visitados · ${tRea} de ${mRea} reactivados</h2>
      <div class="nota">Conversión del equipo ${pct(tConv)}.</div>
    </div>
    ${avisoTrx}
    <div class="card"><h2>La lectura de BBVA (80/20)</h2>
      <div class="nota">BBVA mide a Stratis con 80 % de facturación de POS reactivados y 20 % de recupero, sobre la base completa. Falta cargar la facturación y los recuperos confirmados para calcularla aquí; este periodo el recupero va en marcha blanca.</div></div>
    ${a0.sin_parametros ? `<div class="card"><h2>Este periodo no tiene parámetros cargados</h2><div class="nota">Los indicadores se cuentan igual, pero el ponderado y el bono necesitan los pesos, las metas y la escala del periodo.</div></div>` : tarjetaParametros(a0)}
    ${reglas}`);
}

function vistaActividad(){
  if (S.act === null && !S._actCargando) cargarActividad();
  const tit = S.admin ? "Actividad del equipo" : "Lo que registré";
  const cab = `<div class="barra"><h1>${tit}</h1><div style="color:var(--cabecera-sub);font-size:13px">Fecha y hora del celular al momento de registrar</div></div>`;
  const dias = `<div class="dias">
    ${[["hoy","Hoy"],["ayer","Ayer"],["periodo","El periodo"]].map(([k,t]) =>
      `<button data-dia="${k}" class="${S.actDia===k?"on":""}">${t}</button>`).join("")}</div>`;
  const envolver = c => `<div class="vista">${cab}<div class="cuerpo" style="margin-top:14px">${dias}${selloFresco(S.actEn, S._actCargando, "data-refrescar-act")}${c}</div></div>`;

  if (S.actErr) return envolver(`<div class="card"><h2>No se pudo cargar la actividad</h2>
    <div class="nota">${esc(S.actErr)}</div>
    <button class="btn btn-sec btn-full" style="margin-top:10px" data-reintentar-act>Reintentar</button></div>`);
  if (S.act === null) return envolver(`<div class="card"><div class="nota">Cargando…</div></div>`);
  if (!S.act.length) return envolver(`<div class="card"><h2>Todavía no hay visitas registradas${S.actDia==="hoy"?" hoy":S.actDia==="ayer"?" ayer":" en el periodo"}</h2>
    <div class="nota">Aquí van a aparecer apenas ${S.admin ? "el equipo empiece a registrar" : "registres tu primera visita"}.</div></div>`);

  const activas = S.act.filter(v => v.estado_anul !== "anulada");
  const cuentan = activas.filter(v => !v.fuera_plazo);
  const fuera = activas.length - cuentan.length;
  const porEjec = new Map();
  cuentan.forEach(v => porEjec.set(v.ejecutivo, (porEjec.get(v.ejecutivo)||0) + 1));
  const sinUbi = cuentan.filter(v => v.lat == null).length;
  const lejos = cuentan.filter(v => v.distancia_m != null && v.distancia_m >= 1000).length;
  const anuladas = S.act.length - activas.length;
  const pendientes = S.admin ? S.act.filter(v => v.estado_anul === "pendiente") : [];

  const grupos = [];
  S.act.forEach(v => {
    const d = fechaCorta(v.visitado_en);
    if (!grupos.length || grupos[grupos.length-1].d !== d) grupos.push({ d, vs:[] });
    grupos[grupos.length-1].vs.push(v);
  });

  return envolver(`
    ${pendientes.length ? `<div class="card" style="border:1.5px solid var(--ambar-t)">
      <div class="eyebrow" style="color:var(--ambar)">Esperan tu decisión</div>
      <h2>${pendientes.length} ${pendientes.length === 1 ? "pedido de anulación" : "pedidos de anulación"}</h2>
      <div class="nota">Mientras no resuelvas, esas visitas siguen contando en la medición.</div>
      ${pendientes.map(v => `<div class="act">
        <div class="h"><b>${esc(v.comercio)}</b><span>${fechaCorta(v.visitado_en)}</span></div>
        <div class="q">${esc(v.ejecutivo)} · ${esc(v.que)}</div>
        <div class="c">Motivo: ${esc(v.anul_motivo || "sin motivo")}</div>
        ${bloqueSeguimiento(v)}
    ${botonesVisita(v)}${panelAccion(v)}${panelCorreccion(v)}
      </div>`).join("")}</div>` : ""}
    <div class="card">
      <div class="eyebrow">${cuentan.length} ${cuentan.length === 1 ? "visita que cuenta" : "visitas que cuentan"}</div>
      ${S.admin ? `<h2>${[...porEjec.entries()].map(([n,c]) => esc(n) + " " + c).join(" · ")}</h2>` : ""}
      ${sinUbi || lejos ? `<div class="nota" style="margin-top:6px">${[sinUbi ? sinUbi + " sin ubicación" : "", lejos ? lejos + " a más de 1 km del punto que tenemos del comercio" : "", anuladas ? anuladas + (anuladas === 1 ? " anulada, que ya no cuenta" : " anuladas, que ya no cuentan") : ""].filter(Boolean).join(" · ")}.</div>` : `<div class="nota" style="margin-top:6px">Todas con ubicación${anuladas ? ", " + anuladas + (anuladas === 1 ? " anulada" : " anuladas") : ""}.</div>`}
      ${fuera ? `<div class="nota" style="margin-top:4px;color:var(--rojo)">${fuera === 1 ? "Una llegó" : fuera + " llegaron"} fuera de plazo y no ${fuera === 1 ? "cuenta" : "cuentan"} para el bono.</div>` : ""}
    </div>
    ${grupos.map(g => `<div class="card">
      <div class="eyebrow">${esc(g.d)}</div>
      ${g.vs.map(v => `<div class="act${v.estado_anul === "anulada" ? " anulada" : ""}">
        <div class="h"><b>${esc(v.comercio)}</b><span>${horaCorta(v.visitado_en)}</span></div>
        ${(() => { const e = ANUL[v.estado_anul] || (v.validacion === "observada" ? { t:"En revisión", c:"e-uno" } : v.validacion === "validada" ? { t:"Validada", c:"e-rea" } : null); const f = v.fuera_plazo && v.estado_anul !== "anulada"; return e || f ? `<div style="margin-top:4px;display:flex;gap:6px;flex-wrap:wrap">${e ? `<span class="pill ${e.c}">${e.t}</span>` : ""}${f ? `<span class="pill e-can">Fuera de plazo</span>` : ""}</div>` : ""; })()}
        ${avisoFueraPlazo(v)}
        ${v.estado_anul !== "anulada" && v.validacion === "observada" ? `<div class="revision"><b>En revisión:</b> ${esc(v.validacion_motivo || "")}${v.validacion_nota ? "<br>" + esc(v.validacion_nota) : ""}</div>` : ""}
        <div class="q">${esc(v.que)}${v.motivo ? " (" + esc(v.motivo.toLowerCase()) + ")" : ""}${v.decision ? " · " + esc(v.decision) : ""}${S.admin ? " · " + esc(v.ejecutivo) : ""}</div>
        <div class="c">${esc([v.distrito, v.direccion].filter(Boolean).join(" · "))}</div>
        ${v.comentario ? `<div class="c">${esc(v.comentario)}</div>` : ""}
        <div class="ubi-fila">
          ${v.lat == null ? `<span style="color:var(--rojo);font-weight:600">Sin ubicación</span>`
            : `<a href="${urlPunto(v.lat, v.lng)}" target="_blank" rel="noopener" class="ubi">${ICON.pin} Ver en el mapa</a>
               <span class="nota">±${Math.round(Number(v.precision_m)||0)} m${v.distancia_m == null ? "" : ` · <span class="${v.distancia_m >= 1000 ? "lejos" : ""}">a ${esc(textoDistancia(v.distancia_m))}</span>`}</span>`}
          <button class="btn btn-lin" style="padding:4px 8px;font-size:12px" data-ficha="${esc(v.customer_id)}">Abrir la ficha</button>
        </div>
        ${bloqueSeguimiento(v)}
    ${botonesVisita(v)}${panelAccion(v)}${panelCorreccion(v)}
      </div>`).join("")}
    </div>`).join("")}
    <div class="card"><h2>Cómo leer la distancia</h2>
      <div class="nota">Es cuánto hay entre donde estuvo el ejecutivo y el punto que el CRM tenía del comercio. La mayoría de las direcciones se ubicaron a nivel de calle, así que unos cientos de metros son normales en avenidas largas. Lo que vale mirar son los casos de varios kilómetros: casi siempre es la dirección la que está mal, no la visita.</div></div>`);
}

function tarjetaPuntaje(a){
  const p = Number(a.puntos) || 0, min = Number(a.puntos_min), tope = Number(a.puntos_tope);
  const falta = p < min ? `Te faltan <b>${num1(min - p)}</b> puntos para llegar a ${num1(min)}, que es donde empieza a contar el bono.`
    : p < tope ? `Ya pasaste los ${num1(min)} puntos. Te faltan <b>${num1(tope - p)}</b> para el tope de ${num1(tope)}.`
    : `Llegaste al tope de ${num1(tope)} puntos.`;
  return `<div class="card">
    <div class="eyebrow">Tu puntaje del periodo</div>
    <div class="puntaje"><b>${num1(p)}</b><small>de ${num1(tope)} puntos</small></div>
    <div class="regla"><i style="width:${Math.max(0, Math.min(100, p))}%"></i><u class="${p >= min ? "dentro" : ""}" style="left:${Math.max(0, Math.min(100, min))}%"></u></div>
    <div class="regla-pie"><span>0</span><span>${num1(min)} · entra el bono</span><span>${num1(tope)}</span></div>
    <div class="nota" style="margin-top:10px">${falta}</div>
  </div>`;
}

function tarjetaIndicadores(a){
  const ind = [
    { k:"r", nom:"Reactivados", val:a.reactivados, meta:a.meta_reactivados, u:"",  cumpl:a.cumpl_reactivados, peso:a.peso_reactivados },
    { k:"v", nom:"Visitas",     val:a.visitados,   meta:a.meta_visitas,     u:"",  cumpl:a.cumpl_visitas,     peso:a.peso_visitas },
    { k:"c", nom:"Conversión",  val:a.conversion,  meta:a.meta_conversion,  u:"%", cumpl:a.cumpl_conversion,  peso:a.peso_conversion }
  ];
  return `<div class="card">
    <h2>Cómo se arma tu puntaje</h2>
    ${ind.map(i => {
      const c = i.cumpl == null ? null : Number(i.cumpl);
      const aporta = (c == null || i.peso == null) ? null : c * Number(i.peso) / 100;
      const val = i.u === "%" ? num1(i.val) + "%" : i.val;
      return `<div class="ind ${i.k}">
        <div class="t"><b>${i.nom}</b><span>${val}</span></div>
        <div class="barra-i"><i style="width:${c == null ? 0 : Math.max(0, Math.min(100, c))}%"></i></div>
        <div class="pie"><span>${c == null ? "sin cálculo todavía" : num1(c) + "% de cumplimiento" + (c >= 100 ? " · tope" : "") + (i.peso == null ? "" : " · peso " + num1(i.peso))}</span>
          <span>${aporta == null ? "" : num1(aporta) + " pts"}</span></div>
      </div>`;
    }).join("")}
  </div>`;
}

function tarjetaParametros(a){
  return `<div class="card"><h2>El modelo que está aplicando el CRM</h2>
    <ul class="reglas">
      <li>Pesos: reactivados ${num1(a.peso_reactivados)}, visitas ${num1(a.peso_visitas)}, conversión ${num1(a.peso_conversion)}.</li>
      <li>Escala: ${num1(a.puntos_min)} puntos = ${num1(a.bono_min)}% del sueldo y ${num1(a.puntos_tope)} puntos = ${num1(a.bono_tope)}%, sin sobrecumplimiento. Con ${num1(a.puntos_tope)} puntos más el objetivo de BBVA en la cartera (${a.bbva_meta_reactivados ?? "—"} reactivados), sube a ${num1(a.bono_max)}%.</li>
      <li>Se paga el ${num1(a.pago_pct)}% y se retiene el ${num1(100 - Number(a.pago_pct))}%.</li>
    </ul>
    <div class="nota" style="margin-top:8px">Esto sale de la tabla de parámetros del periodo ${esc(a.periodo)}. Cambiarlo ahí cambia el cálculo en todo el CRM.</div></div>`;
}

/* ---------------- cola: pendientes de revisar ---------------- */
const colaEsperando = () => (S.cola || []).filter(v => !v._rechazo);
function colaRechazadas(){
  const l = (S.cola || []).filter(v => v._rechazo);
  if (!l.length) return "";
  const uno = l.length === 1;
  return `<div class="card" style="border:1.5px solid var(--rojo)"><div class="eyebrow" style="color:var(--rojo)">Pendiente de revisar</div>
    <h2>${uno ? "Una visita no se pudo registrar" : l.length + " visitas no se pudieron registrar"}</h2>
    <div class="nota">${uno ? "Sigue guardada" : "Siguen guardadas"} en este celular con su hora y ubicación. ${uno ? "Corrígela y reenvíala" : "Corrígelas y reenvíalas"}: no se borran solas. Si no se puede corregir, tu analista la ve y decide.</div>
    ${l.map(v => { const c = S.base.find(x => x.customer_id === v.p_customer_id);
      return `<div class="parada" style="display:block"><span class="t"><b>${esc(c ? nombreDe(c) : "Customer ID " + v.p_customer_id)}</b><small>${fechaCorta(v.p_visitado_en)} · ${horaCorta(v.p_visitado_en)}</small></span>
        <div class="revision fuera"><b>El servidor respondió:</b> ${esc(v._rechazo.msg)}${v._rechazo.avisada ? "<br><small>Tu analista ya fue avisado.</small>" : ""}</div>
        <button class="btn btn-pri btn-full" data-corregir-cola="${esc(v.p_cliente_uid)}">Corregir y reenviar</button></div>`; }).join("")}</div>`;
}
// Abre la hoja de registro con lo que quedó en la cola: misma hora, misma ubicación y mismo identificador,
// para que el servidor no la cuente dos veces si ya la había recibido.
function corregirDeCola(uidV){
  const v = (S.cola || []).find(x => x.p_cliente_uid === uidV); if (!v) return;
  const m = modoDesde({ con:v.p_con, motivo:v.p_motivo, que:v.p_que });
  const ext = Object.assign(extVacio(), JSON.parse(JSON.stringify(v.p_fb_extra || {})));
  ["tasa_competidor", "dias_demora_abono"].forEach(k => { ext[k] = ext[k] == null ? "" : String(ext[k]); });
  const r = { id:v.p_customer_id, busca:"", gps:v.p_lat != null ? "ok" : "error", gpsError:v.p_lat != null ? "" : "La visita se guardó sin ubicación.",
    lat:v.p_lat, lng:v.p_lng, precision:v.p_precision, hora:new Date(v.p_visitado_en),
    modo:m.modo, modo2:null, conQuien:m.conQuien, con:null, motivo:m.motivo || v.p_motivo || null, que:null, decision:v.p_decision || null, equipo:v.p_equipo || null,
    fechaNueva:v.p_fecha_reagenda || "", comentario:v.p_comentario || "", dirOk:null, ubicado:m.ubicado,
    feedback:(v.p_feedback || []).slice(), feedbackNota:v.p_feedback_nota || "", fbAbierto:false, fbAcc:(v.p_fb_acciones || []).slice(), fbExt:ext,
    voz:v.p_comentario_voz || "", dictando:false, ia:null, iaCargando:false, iaError:"", motivosSi:(v.p_motivos_si || []).slice(), msiAbierto:false,
    intento:true, enviando:false, uid:v.p_cliente_uid, desdeCola:true, error:v._rechazo ? v._rechazo.msg : "" };
  if (v.p_con !== "Nadie" && v.p_direccion_ok === false && v.p_comercio_ubicado === true){ r.modo2 = r.modo; r.modo = "noesta"; r.ubicado = "si"; }
  aplicarModo(r, false);
  S.reg = r; pintar();
}

/* ---------------- registrar visita ---------------- */
function nuevoRegistro(id, dictar){
  if (S.como) return;
  S.reg = { id: id || null, busca:"", gps:"buscando", lat:null, lng:null, precision:null, hora:new Date(), modo:null, modo2:null, conQuien:null, con:null, motivo:null, que:null, decision:null, equipo:null, fechaNueva:"", comentario:"", dirOk:null, ubicado:null, feedback:[], feedbackNota:"", fbAbierto:false, fbAcc:[], fbExt:extVacio(), voz:"", dictando:false, ia:null, iaCargando:false, iaError:"", motivosSi:[], msiAbierto:false, intento:false, enviando:false, uid:uid() };
  pintar(); pedirGPS();
  if (dictar){
    if (ReconVoz) alternarDictado();   // mismo toque: el navegador permite abrir el micrófono
    else { S.reg.vozTeclado = true; S._mantenerScroll = true; pintar(); const ta = $("#voz"); if (ta){ ta.scrollIntoView({ block:"center" }); ta.focus(); } }
  }
}
// Pide una ubicación nueva (nunca una guardada) y, si el celular no contesta en 20 s —pasa cuando se
// descarta el aviso de permiso o el GPS se queda pensando—, lo da por fallido para poder reintentar.
function tomarGPS(ok, falla){
  if (!navigator.geolocation) return falla("Este celular no entrega ubicación.");
  let listo = false;
  const reloj = setTimeout(() => { if (!listo){ listo = true; falla("El celular no respondió. Revisa que el GPS esté encendido y que el navegador tenga permiso de ubicación."); } }, 20000);
  navigator.geolocation.getCurrentPosition(
    p => { if (listo) return; listo = true; clearTimeout(reloj); ok({ lat:p.coords.latitude, lng:p.coords.longitude, precision:Math.round(p.coords.accuracy) }); },
    e => { if (listo) return; listo = true; clearTimeout(reloj); falla(e && e.code === 1 ? "No se dio permiso de ubicación al navegador." : "No se pudo obtener la ubicación."); },
    { enableHighAccuracy:true, timeout:18000, maximumAge:0 });
}
function pedirGPS(){
  const r = S.reg; if (!r) return; r.gps = "buscando"; r.gpsError = ""; S._mantenerScroll = true; pintar();
  const uid0 = r.uid;
  tomarGPS(g => { if (!S.reg || S.reg.uid !== uid0) return; Object.assign(S.reg, { gps:"ok", lat:g.lat, lng:g.lng, precision:g.precision }); S._mantenerScroll = true; pintar(); },
           m => { if (!S.reg || S.reg.uid !== uid0) return; S.reg.gps = "error"; S.reg.gpsError = m; S._mantenerScroll = true; pintar(); });
}
function hojaRegistro(){
  const r = S.reg, c = r.id ? S.base.find(x => x.customer_id === r.id) : null;
  const op = (campo, val, t, sub, tono) => `<button class="op ${r[campo]===val?"on "+(tono||""):""}" data-op="${campo}" data-val="${val}">${t}${sub?`<small>${sub}</small>`:""}</button>`;
  const q = r.busca.trim().toLowerCase();
  const res = q.length >= 2 ? S.base.filter(x => String(x.customer_id).includes(q) || String(x.documento || "").includes(q) || String(x.ruc || "").includes(q) || String(x.razon_social).toLowerCase().includes(q) || String(x.nombre_comercial||"").toLowerCase().includes(q)).slice(0,8) : [];
  const hoyV = c ? visitaDeHoy(c) : null;
  const yaCuenta = c && c.visitas_validas > 0 && !hoyV, sinContar = c && c.visitas > 0 && !yaCuenta && !hoyV;
  const ultTxt = c && c.ultima_visita ? `${diaLima(c.ultima_visita) === diaLima(Date.now()) ? "hoy" : "el " + fechaCorta(c.ultima_visita)} a las ${horaCorta(c.ultima_visita)}${c.ultima_que ? " (" + esc(c.ultima_que.toLowerCase()) + ")" : ""}` : "";
  let pasos = `<div class="paso" data-paso="comercio"><span class="eyebrow">Comercio</span>${c
    ? `<div class="elegido"><div><b>${esc(nombreDe(c))}</b><small>${esc(idVisible(c))}${c.distrito ? " · " + esc(c.distrito) : ""}</small></div><button data-cambiar-comercio>Cambiar</button></div>
       ${yaCuenta ? `<div class="ya-cuenta"><b>Este comercio ya cuenta en tus visitados del periodo.</b> Lo visitaste ${ultTxt}. Esta visita se guarda como seguimiento y <b>no suma otra</b>.
          <span>¿Estás en otro negocio? Búscalo en tu base para que sí sume.</span><button class="btn btn-sec" data-cambiar-comercio>Es otro comercio: buscarlo</button></div>`
        : sinContar ? `<div class="explica" style="margin-top:8px">Tiene una visita anterior que no contó (sin ubicación o fuera de plazo). Si esta se guarda con ubicación, sí suma a tus visitados.</div>` : ""}`
    : `<input class="campo" id="busca" type="search" placeholder="Documento BBVA, nombre o customer ID" value="${esc(r.busca)}" autocomplete="off">
       <div class="resultados">${res.map(x => `<button data-elegir="${esc(x.customer_id)}"><b>${esc(nombreDe(x))}</b><small>${esc(idVisible(x))}${x.distrito ? " · " + esc(x.distrito) : ""}${x.correo ? "" : " · libre"}</small></button>`).join("")}</div>`}</div>`;
  if (hoyV) return `<div class="velo" data-cerrar-velo><div class="hoja" role="dialog" aria-label="Registrar visita">
    <header><div class="asa"></div><div class="fila-ent"><h2>Registrar visita</h2><button class="btn btn-lin" style="padding:6px 12px;font-size:13px" data-cancelar>Cancelar</button></div></header>
    <div class="scroll">${pasos}<div class="paso"><div class="ya-cuenta"><b>Ya registraste este comercio hoy${hoyV.hora ? " a las " + hoyV.hora : ""}</b><br>
      Un comercio lleva una sola visita por día. Si volviste o quieres cambiar algo, corrige esa visita: puedes cambiar lo que pasó, el comentario y la ubicación.
      ${hoyV.rechazada ? `<span>Esa visita está en el celular como «pendiente de revisar».</span><button class="btn btn-pri" data-corregir-cola="${esc(hoyV.uid)}">Corregir y reenviar</button>` : hoyV.enCola ? "<span>Esa visita está guardada en el celular esperando señal; se envía sola.</span>" : `<button class="btn btn-pri" data-corregir-hoy="${esc(c.customer_id)}">Corregir la visita de hoy</button>`}
      <button class="btn btn-sec" data-cambiar-comercio>Es otro comercio: buscarlo</button></div></div></div>
  </div></div>`;
  const gpsTxt = r.gps === "buscando" ? "Tomando ubicación…" : r.gps === "ok" ? `Ubicación tomada ±${r.precision} m` : "Sin ubicación";
  pasos += `<div class="paso" data-paso="gps"><span class="eyebrow">Se toma solo</span><div class="sello">
      <span class="${r.gps==="ok"?"":"esperando"}">${ICON.pin} ${gpsTxt}</span><span>${ICON.reloj} ${fechaCorta(r.hora)} · ${horaCorta(r.hora)}</span></div>
      ${distanciaRegistro(r, c)}
      ${r.gps === "error" ? `<div class="explica" style="margin-top:8px;color:var(--rojo)">No se pudo tomar la ubicación${r.gpsError ? ": " + esc(r.gpsError) : "."} Sin ubicación la visita no cuenta. <button class="btn btn-sec" style="padding:6px 10px;font-size:12.5px;margin-top:6px" data-gps>Intentar otra vez</button></div>` : ""}</div>`;
  if (r.id && VOZ_IA) pasos += pasoVoz(r);
  pasos += pasoModo(r, "op", false, c);
  if (r.que === "Reunión concretada") pasos += `<div class="paso" data-paso="decision"><span class="eyebrow">¿Qué decidió el comercio?</span><div class="opciones c3">${op("decision","Realizará consumos","Realizará consumos","","verde")}${op("decision","Aún no decide","Aún no decide")}${op("decision","Desiste del producto","Desiste del producto","","rojo")}</div>
      ${r.decision==="Realizará consumos" ? `<div class="explica" style="margin-top:8px">Todavía no es una reactivación: cuenta cuando la data de BBVA muestre transacciones en dos días distintos después de hoy.</div>` : ""}</div>`;
  if (r.decision === "Desiste del producto") pasos += `<div class="paso" data-paso="equipo"><span class="eyebrow">¿Se recuperó el equipo?</span><div class="opciones c3">${op("equipo","Sí","Sí","","verde")}${op("equipo","No","No","","rojo")}${op("equipo","Pendiente","Pendiente")}</div></div>`;
  pasos += pasoFechaVolver(r, "op", "fechaNueva");
  if (r.decision === "Realizará consumos") pasos += pasoMotivosSi(r);
  if (["hable","volver","sin"].includes(modoEfectivo(r))) pasos += pasoFeedback(r);
  const phComent = r.ubicado === "si" ? "Ej.: el local se mudó a otra cuadra; el dueño usa el POS de otro banco." : r.ubicado === "no" ? "Ej.: en la dirección hay otro negocio y los vecinos no lo conocen." : "Ej.: el dueño usa el POS de otro banco; lo va a activar esta semana. Puedes dictarlo con el micrófono del teclado.";
  pasos += `<div class="paso" data-paso="coment"><div class="coment-cab"><span class="eyebrow">Comentario · qué dijo el comercio</span>${botonDictarCampo("coment")}</div><textarea class="campo" id="coment" placeholder="${esc(phComent)}">${esc(r.comentario)}</textarea>${avisoDictado("coment")}</div>`;
  const faltan = faltantes();
  if (r.intento){ const fp = faltantesPasos(); const porPaso = {}; fp.forEach(([k, t]) => { (porPaso[k] ||= []).push(t); });
    pasos = pasos.replace(/<div class="paso" data-paso="(\w+)">/g, (m, k) => porPaso[k] ? `<div class="paso falta-paso" data-paso="${k}"><span class="falta-etq">Falta: ${porPaso[k].join(", ")}</span>` : m); }
  return `<div class="velo" data-cerrar-velo><div class="hoja" role="dialog" aria-label="Registrar visita">
    <header><div class="asa"></div><div class="fila-ent"><h2>Registrar visita</h2><button class="btn btn-lin" style="padding:6px 12px;font-size:13px" data-cancelar>Cancelar</button></div></header>
    <div class="scroll">${pasos}</div>
    <footer>${r.intento && faltan.length ? `<div class="falta-caja" role="alert"><b>No se guardó todavía.</b> ${faltan.length === 1 ? "Te falta 1 dato" : "Te faltan " + faltan.length + " datos"}: ${faltan.join(", ")}. Están marcados en rojo arriba.</div>` : ""}${r.error ? `<div class="falta-caja" role="alert"><b>No se guardó:</b> ${esc(r.error)}<br><span>Revisa y toca «Guardar visita» otra vez. Si sigue fallando, avísale al analista.</span></div>` : ""}${yaCuenta && !(r.intento && faltan.length) ? `<div class="nota-seg">Se guarda como seguimiento: no suma otra visita.</div>` : ""}<button class="btn btn-pri btn-full" data-guardar-visita ${r.enviando?"disabled":""}>${r.enviando ? "Guardando…" : "Guardar visita"}</button></footer>
  </div></div>`;
}
// ¿Ya hay una visita de este comercio hoy (enviada o esperando señal)?
function visitaDeHoy(c){
  const hoy = diaLima(Date.now());
  const q = (S.cola || []).find(v => v.p_customer_id === c.customer_id && diaLima(v.p_visitado_en) === hoy && !(S.reg && S.reg.uid === v.p_cliente_uid));
  if (q) return { enCola:true, rechazada:!!q._rechazo, uid:q.p_cliente_uid, hora:horaCorta(q.p_visitado_en) };
  if (c.ultima_visita && diaLima(c.ultima_visita) === hoy) return { enCola:false, hora:horaCorta(c.ultima_visita) };
  return null;
}
async function corregirVisitaDeHoy(cid){
  const hoy = diaLima(Date.now());
  S.reg = null; S.ficha = cid; S.corr = null; pintar();
  await historial(cid);
  const v = (S.hist[cid] || []).find(x => diaLima(x.visitado_en) === hoy && x.estado_anul !== "anulada" && x.es_mia !== false);
  if (!v) return avisar("No encontré la visita de hoy en tu historial. Revisa el historial del comercio.", 6000);
  if (v.puede_editar === false) return avisar("Esa visita ya no se puede corregir. Pídele al analista que la revise.", 6000);
  abrirCorreccion(v.id);
  setTimeout(() => { const el = document.querySelector(".acc-panel"); if (el) el.scrollIntoView({ block:"start" }); }, 50);
}
function metrosEntre(a1, o1, a2, o2){ if ([a1,o1,a2,o2].some(x => x == null)) return null; const dy = (a1-a2)*111320, dx = (o1-o2)*111320*Math.cos((a1+a2)/2*Math.PI/180); return Math.round(Math.sqrt(dx*dx+dy*dy)); }
function distanciaRegistro(r, c){
  if (r.gps !== "ok") return "";
  if (!c) return `<div class="dist-reg gris">Elige el comercio para ver a qué distancia estás.</div>`;
  if (c.geo_lat == null) return `<div class="dist-reg gris">Todavía no tenemos el punto de este comercio. Si hablas con alguien, tu ubicación quedará como la suya.</div>`;
  const d = metrosEntre(r.lat, r.lng, c.geo_lat, c.geo_lng);
  const tono = d <= 150 ? "cerca" : d <= 500 ? "medio" : "lejos";
  const txt = d < 1000 ? `${d} m` : `${(d/1000).toFixed(1).replace(".", ",")} km`;
  const aprox = c.geo_calidad === "distrito" ? " El punto que tenemos es aproximado (solo el distrito)." : c.geo_calidad === "calle" ? " El punto que tenemos es a nivel de calle." : "";
  const ayuda = tono === "cerca" ? "Estás en el comercio." : tono === "medio" ? "Estás cerca, pero no en la puerta." : "Estás lejos del punto que tenemos. Si el comercio está aquí, elige «El comercio no está en esta dirección» y luego «Sí, lo encontré».";
  return `<div class="dist-reg ${tono}"><b>A ${txt} del comercio</b><span>${ayuda}${aprox}</span></div>`;
}
// cada faltante sabe a qué paso del formulario pertenece, para marcarlo y llevar al ejecutivo hasta ahí
function faltantesPasos(){
  const r = S.reg, f = [];
  if (!r.id) f.push(["comercio","elegir el comercio"]);
  if (r.gps === "buscando") f.push(["gps","esperar la ubicación"]);
  if (r.id && visitaDeHoy(S.base.find(x => x.customer_id === r.id) || {})) f.push(["comercio","corregir la visita de hoy en vez de registrar otra"]);
  if (!r.modo) f.push(["modo","cómo fue la visita"]);
  if (r.modo === "nadie" && !r.motivo) f.push(["modo","qué pasó (por qué no se pudo hacer la visita)"]);
  if (r.modo === "noesta" && !r.ubicado) f.push(["modo","si encontraste el comercio en otro lugar"]);
  if (r.modo === "noesta" && r.ubicado === "si" && !r.modo2) f.push(["modo","cómo fue la visita en el nuevo lugar"]);
  if (modoEfectivo(r) === "hable" && !r.conQuien) f.push(["modo","con quién hablaste"]);
  if (r.que === "Reunión concretada" && !r.decision) f.push(["decision","qué decidió"]);
  if (r.decision === "Desiste del producto" && !r.equipo) f.push(["equipo","si se recuperó el equipo"]);
  if (r.que === "Reagendada" && !r.fechaNueva) f.push(["fecha","la fecha en que vuelves"]);
  if (conFechaVolver(r) && r.fechaNueva && r.fechaNueva < new Date().toLocaleDateString("en-CA",{ timeZone:"America/Lima" })) f.push(["fecha","una fecha de regreso desde hoy"]);
  if (r.decision === "Realizará consumos" && !(r.motivosSi || []).length) f.push(["motivosSi","qué lo convenció"]);
  const conContacto = ["hable","volver","sin"].includes(modoEfectivo(r));
  if (conContacto && !(r.feedback || []).length) f.push(["feedback","el feedback de la visita"]);
  if (conContacto) faltaArbol(r).forEach(t => f.push(["feedback", t]));
  if (r.comentario.trim().length < 5) f.push(["coment","el comentario"]);
  return f;
}
// Feedback, compartido por el registro (px="fb") y la corrección (px="cfb").
// 01/11 (tipificaciones oficiales de BBVA y pedido de Jose de que no se sienta pesado): sin lista desplegable. Arriba, las 6 frases
// más frecuentes en botones grandes; abajo, los temas de BBVA, que abren solo sus frases. Se puede marcar más de una;
// «Sin observaciones del comercio» va sola. Lo que se guarda es el texto oficial, igual que antes.
function pasoFeedback(r, px = "fb"){
  const sel = r.feedback || [], tema = r.fbTema || null;
  const tick = `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const m = modoEfectivo(r), conDec = m === "volver" || m === "sin";
  const boton = (t, cls) => { const on = sel.includes(t);
    return `<button type="button" class="${cls} ${on ? "on" : ""}" aria-pressed="${on}" data-${px}="${esc(t)}">${on ? tick : ""}<span>${esc(fbCorto(t))}</span></button>`; };
  const nTema = g => sel.filter(t => (TIPI_BBVA[t] || [])[0] === g).length;
  const frases = g => Object.keys(TIPI_BBVA).filter(t => TIPI_BBVA[t][0] === g);
  const elegidas = sel.filter(t => t !== FB_DEC);
  return `<div class="paso" data-paso="feedback"><span class="eyebrow">¿Qué te dijo el comercio? <em class="fb-oblig">(obligatorio)</em></span>
    ${conDec ? `<div class="explica" style="margin-bottom:8px">Ya quedó marcado «No se encontraba la persona que tomaba decisiones». Agrega lo demás que dijo el comercio, si dijo algo.</div>` : ""}
    <div class="fb-tit">Lo más frecuente</div>
    <div class="fb-frec">${FB_FRECUENTES.map(t => boton(t, "fb-big")).join("")}</div>
    <div class="fb-tit">¿Otra cosa? Elige el tema</div>
    <div class="fb-temas">${TEMAS_BBVA.map(([g, c]) => `<button type="button" class="fb-tema ${tema === g ? "abierto" : ""} ${nTema(g) ? "con" : ""}" aria-expanded="${tema === g}" data-${px}-tema="${esc(g)}">${esc(c)}${nTema(g) ? ` · ${nTema(g)}` : ""}</button>`).join("")}</div>
    ${tema ? `<div class="fb-abierto"><small>${esc(tema)} · BBVA</small><div class="fb-frases">${frases(tema).map(t => boton(t, "fb-fr")).join("")}</div></div>` : ""}
    ${conDec ? "" : `<div class="fb-temas" style="margin-top:8px">${boton(FB_NINGUNO, "fb-tema fb-ninguno")}</div>`}
    ${elegidas.length ? `<div class="fb-marcaste">Marcaste: <b>${elegidas.map(t => esc(fbCorto(t))).join(" · ")}</b></div>` : ""}
    ${bloqueAccionBBVA(r, px)}
    ${bloqueArbol(r, px)}
    <label class="fb-label" for="${px}Nota">Feedback adicional <span>${(r.fbAcc || []).includes("Otra acción") ? "(escribe qué hiciste tú en «Otra acción»)" : "(opcional)"}</span></label>
    <textarea class="campo" id="${px}Nota" rows="2" maxlength="300" placeholder="${(r.fbAcc || []).includes("Otra acción") ? "Ej.: coordiné el recojo de 2 POS que no usa y pedí el cambio del que falla." : "Ej.: el POS se reinicia solo desde hace una semana; ya llamó a soporte dos veces."}">${esc(r.feedbackNota || "")}</textarea></div>`;
}
/* ---------- Dictado con IA (26/09/2026) ----------
   El ejecutivo cuenta la visita con su voz; la IA (función ia-visita) propone cómo llenar el formulario.
   Nada se guarda solo: el ejecutivo revisa y toca «Guardar visita». Se guarda el texto dictado original
   (comentario_voz) y lo que propuso la IA (ia_propuesta). */
const ReconVoz = window.SpeechRecognition || window.webkitSpeechRecognition;
// Prototipo (26/09): el dictado con IA queda apagado en producción hasta que Jose lo apruebe (cuesta por uso).
// Para mostrarlo, se construye con VOZ_IA en true (build_v2.py --voz).
const VOZ_IA = "{{VOZ}}" === "si";
function pasoVoz(r){
  const ia = r.ia, n = ia ? ia.marcados : 0;
  return `<div class="paso voz" data-paso="voz"><span class="eyebrow">Cuéntalo con tu voz <em class="fb-oblig">(opcional)</em></span>
    <div class="explica" style="margin-bottom:8px">${ReconVoz ? "Toca el micrófono y cuenta la visita: con quién hablaste, qué pasó, qué dijo el comercio y qué le ofreciste." : "Toca el micrófono del teclado y cuenta la visita: con quién hablaste, qué pasó, qué dijo el comercio y qué le ofreciste."} La IA llena el formulario y tú lo revisas.</div>
    <div class="voz-fila">${ReconVoz ? `<button type="button" class="btn ${r.dictando ? "btn-pri grabando" : "btn-sec"}" data-dictar aria-pressed="${r.dictando}">${ICON.mic} ${r.dictando ? "Terminar" : (r.voz || "").trim() ? "Seguir dictando" : "Dictar"}</button>` : ""}
      <button type="button" class="btn btn-sec" data-ia ${r.iaCargando || r.dictando || (r.voz || "").trim().length < 10 ? "disabled" : ""}>${ICON.chispa} ${r.iaCargando ? "Llenando…" : ia ? "Volver a llenar con IA" : "Llenar el formulario con IA"}</button></div>
    ${r.dictando ? `<div class="escuchando" role="status"><i></i>Escuchando… cuenta la visita y toca «Terminar» cuando acabes. La IA llenará el formulario.</div>` : ""}
    <textarea class="campo" id="voz" rows="4" maxlength="4000" placeholder="Ej.: Hablé con el dueño. Usa Izipay porque le cobran 2,8 %. Se le acabaron los contómetros. Le ofrecí evaluar una mejora de tasa y pedí la reposición. Vuelvo el lunes." style="margin-top:8px">${esc(r.voz || "")}</textarea>
    ${r.iaError ? `<div class="falta" style="margin-top:8px">${esc(r.iaError)}</div>` : ""}
    ${ia ? `<div class="ia-aviso"><b>${n ? `La IA marcó ${n} dato${n === 1 ? "" : "s"}.` : "La IA no encontró datos claros."}</b> Revisa cada paso y corrige lo que haga falta antes de guardar. El texto que dictaste queda guardado tal cual.${(ia.propuesta.dudas || []).length ? `<br><span>No quedó claro: ${ia.propuesta.dudas.map(esc).join(" · ")}</span>` : ""}</div>` : ""}</div>`;
}
// Dictado continuo: el reconocimiento del navegador se corta en las pausas; si el ejecutivo no tocó
// «Terminar», se vuelve a abrir solo y sigue sumando texto. Al terminar, la IA llena el formulario.
function alternarDictado(){
  const r = S.reg; if (!r || !ReconVoz) return;
  if (r.dictando){ r.pararDictado = true; if (S._rec) try { S._rec.stop(); } catch(e){} return; }
  r.pararDictado = false; r.iaError = ""; r.reintentos = 0;
  escuchar(r);
  S._mantenerScroll = true; pintar();
}
function escuchar(r){
  const rec = new ReconVoz(); rec.lang = "es-PE"; rec.continuous = true; rec.interimResults = true;
  const base = (r.voz || "").trim(); let final = "", fallo = null;
  rec.onresult = e => { let inter = ""; r.reintentos = 0;
    for (let i = e.resultIndex; i < e.results.length; i++){ const t = e.results[i][0].transcript; if (e.results[i].isFinal) final += t + " "; else inter += t; }
    r.voz = (base ? base + " " : "") + (final + inter).trim(); const ta = $("#voz"); if (ta) ta.value = r.voz; };
  rec.onerror = e => { fallo = e.error;
    if (e.error === "not-allowed" || e.error === "service-not-allowed"){ r.pararDictado = true; r.iaError = "El celular no dio permiso al micrófono. Actívalo para esta página o usa el micrófono del teclado."; }
    else if (e.error === "audio-capture"){ r.pararDictado = true; r.iaError = "No se encontró el micrófono. Usa el micrófono del teclado."; } };
  rec.onend = () => {
    if (S.reg !== r) return;
    r.voz = (r.voz || "").trim();
    // pausa o silencio: seguir escuchando (hasta 3 cortes seguidos sin voz)
    if (!r.pararDictado && (r.reintentos || 0) < 3){ r.reintentos = (r.reintentos || 0) + (fallo === "no-speech" ? 1 : 0); try { escuchar(r); return; } catch(e){} }
    r.dictando = false; S._rec = null;
    if (!r.voz && fallo === "no-speech") r.iaError = "No se escuchó nada. Toca «Dictar» y habla más cerca del celular.";
    S._mantenerScroll = true; pintar();
    if (r.voz.length >= 10 && !r.ia && !r.iaCargando) llenarConIA();   // la primera vez, la IA llena sola
  };
  rec.start(); S._rec = rec; r.dictando = true;
}
async function llenarConIA(){
  const r = S.reg; if (!r || r.iaCargando) return;
  const texto = (r.voz || "").trim(); if (texto.length < 10) return;
  const c = S.base.find(x => x.customer_id === r.id);
  r.iaCargando = true; r.iaError = ""; S._mantenerScroll = true; pintar();
  try {
    const { data, error } = await sb.functions.invoke("ia-visita", { body:{ texto, comercio: c ? nombreDe(c) : "" } });
    let msg = null; if (error && error.context){ try { msg = (await error.context.json()).error; } catch(x){} }
    if (error || !data || !data.ok) throw new Error(msg || (data && data.error) || (error && error.message) || "sin respuesta");
    if (S.reg !== r) return;
    aplicarIA(r, data.propuesta, data.modelo);
  } catch(e){ if (S.reg === r) r.iaError = "La IA no pudo llenar el formulario: " + (e.message || e) + ". Puedes llenarlo a mano."; }
  if (S.reg === r){ r.iaCargando = false; S._mantenerScroll = true; pintar(); }
}
function aplicarIA(r, p, modelo){
  let n = 0; const set = (k, v) => { if (v != null && v !== "" && !(Array.isArray(v) && !v.length)){ r[k] = v; n++; } };
  set("con", p.con); r.motivo = null; r.que = null; r.decision = null; r.equipo = null;
  if (p.con === "Nadie") set("motivo", p.motivo); else { set("que", p.que); set("decision", p.decision); set("equipo", p.equipo); if (p.fecha_reagenda){ r.fechaNueva = p.fecha_reagenda; n++; } }
  if (p.con && p.con !== "Nadie"){
    const orden = [FB_NINGUNO].concat(...FEEDBACK.map(g => g[1]));
    r.feedback = orden.filter(x => (p.feedback || []).includes(x)); if (r.feedback.length) n++;
    r.fbAcc = ACCIONES.map(a => a[0]).filter(a => (p.acciones || []).includes(a)); if (r.fbAcc.length) n++;
    r.fbExt = Object.assign(extVacio(), { competidores:p.competidores || [], competidor_otro:p.competidor_otro || "", tasa_competidor:p.tasa_competidor != null ? String(p.tasa_competidor).replace(".", ",") : "", prefiere_por:p.prefiere_por || [], no_necesita_por:p.no_necesita_por || null });
    if (r.fbExt.competidores.length) n++;
    podarArbol(r);
    r.motivosSi = MOTIVOS_SI.filter(x => (p.motivos_si || []).includes(x)); if (r.motivosSi.length) n++;
    if (p.nota && !(r.feedbackNota || "").trim()) r.feedbackNota = p.nota;
  } else { r.feedback = []; r.fbAcc = []; r.fbExt = extVacio(); r.motivosSi = []; }
  if (!(p.con === "Nadie" && p.motivo === "Dirección errada")){ if (p.direccion_ok === true){ r.dirOk = "si"; n++; } else if (p.direccion_ok === false){ r.dirOk = "no"; n++; } }
  r.ubicado = preguntaUbicado(r) && p.comercio_ubicado != null ? (p.comercio_ubicado ? "si" : "no") : (preguntaUbicado(r) ? r.ubicado : null);
  if (!(r.comentario || "").trim()) r.comentario = (r.voz || "").trim().slice(0, 2000);
  r.ia = { modelo, en:new Date().toISOString(), propuesta:p, marcados:n };
  Object.assign(r, modoDesde({ con:r.con, que:r.que, motivo:r.motivo }));
  if (p.comercio_ubicado === true && p.con && p.con !== "Nadie"){ r.modo2 = r.modo; r.modo = "noesta"; r.ubicado = "si"; }
  aplicarModo(r);
}
/* ---------- Dictar el comentario (26/09, sin costo) ----------
   Usa el reconocimiento de voz del navegador (Chrome/Android, Safari/iPhone): no pasa por la IA ni por
   Supabase, así que no cuesta nada. El texto se suma a lo que ya estaba escrito y se puede corregir a mano.
   Si el navegador no lo tiene, no aparece el botón y queda el micrófono del teclado. */
function botonDictarCampo(id){
  if (!ReconVoz) return "";
  const on = !!(S._dict && S._dict.id === id);
  return `<button type="button" class="btn ${on ? "btn-pri grabando" : "btn-sec"} btn-dictar" data-dictar-campo="${id}" aria-pressed="${on}">${ICON.mic} ${on ? "Terminar" : "Dictar"}</button>`;
}
function avisoDictado(id){
  const d = S._dict;
  if (d && d.id === id) return `<div class="escuchando" role="status"><i></i>Escuchando… habla y toca «Terminar» cuando acabes. Luego puedes corregir el texto.</div>`;
  if (S._dictError && S._dictError.id === id) return `<div class="falta" style="margin-top:6px">${esc(S._dictError.msg)}</div>`;
  return "";
}
function dictarCampo(id){
  if (!ReconVoz) return;
  if (S._dict){ const d = S._dict; d.parar = true; try { d.rec.stop(); } catch(e){} if (d.id === id) return; }
  if (!$("#" + id)) return;
  const d = { id, parar:false, cortes:0 }; S._dict = d; S._dictError = null;
  try { escucharCampo(d); } catch(e){ S._dict = null; S._dictError = { id, msg:"No se pudo abrir el micrófono. Usa el micrófono del teclado." }; }
  S._mantenerScroll = true; pintar();
}
function escucharCampo(d){
  const rec = new ReconVoz(); rec.lang = "es-PE"; rec.continuous = true; rec.interimResults = true;
  const ta0 = $("#" + d.id), base = ta0 ? ta0.value.replace(/\s+$/, "") : ""; let final = "", fallo = null;
  rec.onresult = e => { let inter = ""; d.cortes = 0;
    for (let i = e.resultIndex; i < e.results.length; i++){ const t = e.results[i][0].transcript; if (e.results[i].isFinal) final += t + " "; else inter += t; }
    const ta = $("#" + d.id); if (!ta){ d.parar = true; try { rec.stop(); } catch(x){} return; }
    ta.value = base + (base ? (/[.!?…,;:]$/.test(base) ? " " : ". ") : "") + (final + inter).trim(); ta.dispatchEvent(new Event("input", { bubbles:true })); };
  rec.onerror = e => { fallo = e.error;
    if (e.error === "not-allowed" || e.error === "service-not-allowed"){ d.parar = true; d.msg = "El celular no dio permiso al micrófono. Actívalo para esta página o usa el micrófono del teclado."; }
    else if (e.error === "audio-capture"){ d.parar = true; d.msg = "No se encontró el micrófono. Usa el micrófono del teclado."; }
    else if (e.error === "network"){ d.parar = true; d.msg = "El dictado necesita internet. Escribe el comentario o usa el micrófono del teclado."; } };
  rec.onend = () => {
    if (S._dict !== d) return;
    // pausa o silencio: seguir escuchando (hasta 3 cortes seguidos sin voz)
    if (!d.parar && d.cortes < 3 && $("#" + d.id)){ d.cortes += fallo === "no-speech" ? 1 : 0; try { escucharCampo(d); return; } catch(e){} }
    S._dict = null;
    const ta = $("#" + d.id);
    if (d.msg) S._dictError = { id:d.id, msg:d.msg };
    else if (ta && !ta.value.trim() && fallo === "no-speech") S._dictError = { id:d.id, msg:"No se escuchó nada. Toca «Dictar» y habla más cerca del celular." };
    if (ta){ ta.value = ta.value.trim(); ta.dispatchEvent(new Event("input", { bubbles:true })); }
    S._mantenerScroll = true; pintar();
  };
  rec.start(); d.rec = rec;
}
// Debajo del feedback: competidor, por qué no lo necesita y «Qué ofreciste» por cada rama marcada.
function bloqueArbol(r, px){
  const fb = r.feedback || [], e = r.fbExt || extVacio(), acc = r.fbAcc || [];
  const chip = (grupo, val, on, extra) => `<button type="button" class="ac ${on ? "on" : ""}" aria-pressed="${on}" data-${px}-${grupo}="${esc(val)}">${esc(val)}${extra || ""}</button>`;
  let h = "";
  if (fb.includes(FB_OTRA_MARCA)) h += `<div class="fb-sub"><b>¿Qué POS usa?</b> <em class="fb-oblig">(obligatorio)</em>
      <div class="ac-chips">${COMPETIDORES.map(c => chip("comp", c, e.competidores.includes(c))).join("")}</div>
      ${e.competidores.includes("Otro") ? `<input class="campo" id="${px}Otro" maxlength="60" placeholder="¿Cuál? Ej.: Vendemás" value="${esc(e.competidor_otro || "")}" style="margin-top:8px">` : ""}
      <span class="fb-label">¿Por qué lo prefiere? <span>(opcional)</span></span>
      <div class="ac-chips">${PREFIERE_POR.map(c => chip("pref", c, e.prefiere_por.includes(c))).join("")}</div></div>`;
  if (fb.includes(FB_DEMORA)) h += `<div class="fb-sub"><b>Demora de los abonos</b> <span class="fb-opc">(opcional)</span>
      <label class="fb-label" for="${px}Dias">¿Cuántos días demora? <span>(días desde la venta)</span></label>
      <input class="campo" id="${px}Dias" inputmode="numeric" maxlength="2" placeholder="Ej.: 3" value="${esc(e.dias_demora_abono || "")}" style="max-width:140px">
      <span class="fb-label">¿En qué banco le abonan?</span>
      <div class="ac-chips">${BANCOS_ABONO.map(c => chip("banco", c, e.banco_abono === c)).join("")}</div></div>`;
  if (fb.includes(FB_NO_NECESITA)) h += `<div class="fb-sub"><b>¿Por qué no lo necesita?</b> <span class="fb-opc">(opcional)</span>
      <div class="ac-chips">${NO_NECESITA_POR.map(c => chip("nn", c, e.no_necesita_por === c)).join("")}</div></div>`;
  ramasDe(fb).forEach(g => {
    const mm = modoEfectivo(r);
    const lista = ACCIONES.filter(a => a[1].includes(g)).map(a => a[0]).filter(a => a !== ACC_REAG || mm === "volver");
    if (g === "Decisión y necesidad" && mm === "sin" && fb.filter(t => ramaDe(t) === g).every(t => t === FB_DEC)) return;   // sin compromiso: no se pregunta qué ofreciste
    // 03/11: ya no es obligatorio (lo obligatorio es cómo quedó lo que pide BBVA); va plegado para que el formulario no pese
    const n = lista.filter(a => acc.includes(a)).length;
    h += `<details class="fb-sub ofrec opc ${n ? "hecho" : ""}" ${n || r[px + "AccAbierto"] ? "open" : ""} data-${px}-acc-det><summary><b>¿Algo más que hiciste? · ${esc(RAMAS_CORTAS[g] || g)}</b> <span class="fb-opc">(opcional${n ? " · " + n + " marcada" + (n === 1 ? "" : "s") : ""})</span></summary>
      ${lista.includes(ACC_REAG) ? `<div class="explica" style="margin:6px 0 2px">«Reagendé con quien decide» queda marcado porque quedaste en volver.</div>` : ""}
      ${g === "Equipo y contómetros" && fb.includes(FB_CONTOMETROS) ? `<div class="explica" style="margin:6px 0 2px">La reposición de contómetros demora unos 3 días útiles.</div>` : ""}
      <div class="ac-chips">${lista.map(a => chip("acc", a, acc.includes(a))).join("")}</div></details>`;
  });
  return h;
}
// Al cambiar el feedback, se quitan las acciones y datos que ya no corresponden.
function podarArbol(r){
  const ramas = ramasDe(r.feedback), e = r.fbExt || extVacio();
  r.fbAcc = (r.fbAcc || []).filter(a => (ACCIONES.find(x => x[0] === a) || [,[]])[1].some(g => ramas.includes(g)));
  if (!(r.feedback || []).includes(FB_OTRA_MARCA)){ e.competidores = []; e.competidor_otro = ""; e.tasa_competidor = ""; e.prefiere_por = []; }
  if (!(r.feedback || []).includes(FB_NO_NECESITA)) e.no_necesita_por = null;
  if (!(r.feedback || []).includes(FB_DEMORA)){ e.dias_demora_abono = ""; e.banco_abono = null; }
  if (e.fb_principal && !fbConAccion(r).includes(e.fb_principal)) e.fb_principal = null;
  r.fbExt = e;
  if (!principalDe(r)){ e.accion_estado = null; e.numero_ticket = ""; }
}
// 03/11 (Jose): las 4 fases de la tipificación de BBVA son motivo → submotivo → frase → acción y estado. El ejecutivo marca la
// frase (el motivo y el submotivo salen de ella); si marca más de una, elige la principal; y dice cómo quedó lo que pide BBVA
// para esa frase. «No se encontraba…» y «Sin observaciones» no tienen este paso: la fecha para volver ya es su acción.
const ESTADOS_ACC = ["Hecho", "En trámite", "No se pudo"];
// Decisiones de Jose (03/11): en «Desconfía de la visita» la acción de BBVA no es tarea del ejecutivo, así que no se pregunta
// cómo quedó; y al corregir una visita anterior al 03/11 el estado es opcional.
const SIN_ESTADO = new Set(["Desconfía de la visita (duda que representemos a BBVA)"]), ESTADO_DESDE = "2026-11-03";
const pideEstado = r => !SIN_ESTADO.has(principalDe(r)) && !(r.dia && r.dia < ESTADO_DESDE);
const fbConAccion = r => (r.feedback || []).filter(t => TIPI_BBVA[t]);
function principalDe(r){ const l = fbConAccion(r), p = (r.fbExt || {}).fb_principal; return l.includes(p) ? p : l.length === 1 ? l[0] : null; }
function bloqueAccionBBVA(r, px){
  const l = fbConAccion(r); if (!l.length) return "";
  const e = r.fbExt || extVacio(), pr = principalDe(r);
  const chip = (grupo, val, on, txt) => `<button type="button" class="ac ${on ? "on" : ""}" aria-pressed="${on}" data-${px}-${grupo}="${esc(val)}">${esc(txt || val)}</button>`;
  let h = `<div class="fb-sub acc-bbva ${pr && (e.accion_estado || SIN_ESTADO.has(pr)) ? "hecho" : ""}">`;
  if (l.length > 1) h += `<b>¿Cuál es el motivo principal?</b> <em class="fb-oblig">(obligatorio, uno)</em>
      <div class="ac-chips">${l.map(t => chip("pr", t, t === pr, fbCorto(t))).join("")}</div>`;
  if (pr && SIN_ESTADO.has(pr)) h += `<div class="acc-pide"><small>Lo que pide BBVA${l.length > 1 ? " · " + esc(fbCorto(pr)) : ""}</small><p>${esc(TIPI_BBVA[pr][2])}</p></div>
      <div class="explica">Aquí no tienes que marcar cómo quedó: lo resuelve BBVA.</div>`;
  else if (pr) h += `<div class="acc-pide"><small>Lo que pide BBVA${l.length > 1 ? " · " + esc(fbCorto(pr)) : ""}</small><p>${esc(TIPI_BBVA[pr][2])}</p></div>
      <b>¿Cómo quedó?</b> <em class="fb-oblig">(${pideEstado(r) ? "obligatorio" : "opcional en visitas anteriores al 03/11"})</em>
      <div class="ac-chips">${ESTADOS_ACC.map(s => chip("est", s, e.accion_estado === s)).join("")}</div>
      ${e.accion_estado === "Hecho" || e.accion_estado === "En trámite" ? `<label class="fb-label" for="${px}Ticket">N.º de ticket o caso <span>(opcional)</span></label>
      <input class="campo" id="${px}Ticket" maxlength="40" inputmode="text" placeholder="Ej.: 4587123" value="${esc(e.numero_ticket || "")}" style="max-width:220px">` : ""}`;
  return h + `</div>`;
}
// Faltantes del árbol (para el registro y la corrección)
function faltaArbol(r){
  const f = [], fb = r.feedback || [], e = r.fbExt || extVacio(), acc = r.fbAcc || [];
  if (fb.includes(FB_OTRA_MARCA) && !e.competidores.length) f.push("qué POS usa");
  if (e.competidores.includes("Otro") && !(e.competidor_otro || "").trim()) f.push("el nombre del otro POS");
  const t = (e.tasa_competidor || "").trim().replace(",", ".");
  if (t && !(Number(t) > 0 && Number(t) <= 15)) f.push("una tasa entre 0 y 15 %");
  const dd = String(e.dias_demora_abono || "").trim();
  if (fb.includes(FB_DEMORA) && dd && !(/^\d+$/.test(dd) && Number(dd) >= 1 && Number(dd) <= 60)) f.push("los días de demora (un número entre 1 y 60)");
  // 03/11: lo obligatorio es la frase principal (si marcó más de una) y cómo quedó lo que pide BBVA para ella
  if (fbConAccion(r).length > 1 && !principalDe(r)) f.push("cuál es el motivo principal");
  if (principalDe(r) && !e.accion_estado && pideEstado(r)) f.push("cómo quedó lo que pide BBVA");
  if (acc.includes("Otra acción") && !(r.feedbackNota || "").trim()) f.push("cuál fue la otra acción, en el feedback adicional");
  return f;
}
// Lo que se envía a la base
function payloadArbol(r){
  if (!r.con || r.con === "Nadie" || !(r.feedback || []).length) return { p_fb_acciones:null, p_fb_extra:null };
  const e = r.fbExt || extVacio(), x = {};
  if (e.competidores.length) x.competidores = e.competidores;
  if (e.competidores.includes("Otro") && (e.competidor_otro || "").trim()) x.competidor_otro = e.competidor_otro.trim();
  if ((e.tasa_competidor || "").trim()) x.tasa_competidor = e.tasa_competidor.trim();
  if (e.prefiere_por.length) x.prefiere_por = e.prefiere_por;
  if (e.no_necesita_por) x.no_necesita_por = e.no_necesita_por;
  if (String(e.dias_demora_abono || "").trim()) x.dias_demora_abono = String(e.dias_demora_abono).trim();
  if (e.banco_abono) x.banco_abono = e.banco_abono;
  const pr = principalDe(r);
  if (pr){ x.fb_principal = pr;
    if (e.accion_estado){ x.accion_estado = e.accion_estado; if ((e.numero_ticket || "").trim()) x.numero_ticket = e.numero_ticket.trim(); } }
  return { p_fb_acciones:(r.fbAcc || []).length ? r.fbAcc : null, p_fb_extra:Object.keys(x).length ? x : null };
}
function textoExtra(x){
  if (!x) return "";
  const comp = (x.competidores || []).map(c => c === "Otro" && x.competidor_otro ? x.competidor_otro : c);
  const p = [];
  if (comp.length) p.push("POS de " + comp.join(", ") + ((x.prefiere_por || []).length ? " · lo prefiere por " + x.prefiere_por.join(", ").toLowerCase() : ""));
  if (x.no_necesita_por) p.push("No lo necesita: " + x.no_necesita_por.toLowerCase());
  if (x.fb_principal) p.push("Principal: " + fbCorto(x.fb_principal) + (x.accion_estado ? " · lo que pide BBVA: " + x.accion_estado.toLowerCase() : "") + (x.numero_ticket ? " · ticket " + x.numero_ticket : ""));
  if (x.dias_demora_abono != null || x.banco_abono) p.push("Demora del abono" + (x.dias_demora_abono != null ? ": " + x.dias_demora_abono + " día" + (Number(x.dias_demora_abono) === 1 ? "" : "s") : "") + (x.banco_abono ? " · le abonan en " + (x.banco_abono === "BBVA" ? "BBVA" : "otro banco") : ""));
  return p.length ? "<br>" + p.map(esc).join("<br>") : "";
}
function alternarLista(l, v){ return l.includes(v) ? l.filter(x => x !== v) : l.concat(v); }
// Desplegable «¿Qué lo convenció?» (registro px="msi", corrección px="cmsi"); varias opciones, obligatorio.
function pasoMotivosSi(r, px = "msi"){
  const sel = r.motivosSi || [], abierto = !!r.msiAbierto;
  const chev = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const tick = `<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const op = t => { const on = sel.includes(t);
    return `<button type="button" class="fb-op si ${on ? "on" : ""}" role="option" aria-selected="${on}" data-${px}="${esc(t)}"><span class="fb-caja">${on ? tick : ""}</span><span>${esc(t)}</span></button>`; };
  return `<div class="paso" data-paso="motivosSi"><span class="eyebrow">¿Qué lo convenció? <em class="fb-oblig">(obligatorio)</em></span>
    <button type="button" class="fb-sel si ${abierto ? "abierto" : ""} ${sel.length ? "elegido" : ""}" data-${px}-toggle aria-expanded="${abierto}" aria-haspopup="listbox">
      <span>${sel.length ? sel.map(esc).join(" · ") : "Elige por qué va a usar el POS"}</span>${chev}</button>
    ${abierto ? `<div class="fb-lista si" role="listbox" aria-multiselectable="true" aria-label="Qué lo convenció">
      <div class="fb-grupo fb-primero">${MOTIVOS_SI.map(op).join("")}</div>
      <div class="fb-pie"><span>${sel.length ? (sel.length === 1 ? "1 elegido" : sel.length + " elegidos") : "Puedes marcar más de uno"}</span><button type="button" class="btn btn-sec" data-${px}-toggle>Listo</button></div></div>` : ""}</div>`;
}
function enlazarMotivosSi(p, r, px){
  if (!r) return;
  p.querySelectorAll(`[data-${px}-toggle]`).forEach(b => b.onclick = () => { r.msiAbierto = !r.msiAbierto; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll(`[data-${px}]`).forEach(b => b.onclick = () => { const t = b.dataset[px], l = r.motivosSi || [];
    r.motivosSi = MOTIVOS_SI.filter(x => x === t ? !l.includes(t) : l.includes(x)); S._mantenerScroll = true; pintar(); });
}
function alternarFeedback(r, t){
  const m = modoEfectivo(r);
  if ((m === "volver" || m === "sin") && (t === FB_DEC || t === FB_NINGUNO)) return;   // lo fija «¿Cómo fue la visita?»
  if (m === "hable" && t === FB_DEC) return;
  const antes = principalDe(r);
  let l = r.feedback || [];
  if (t === FB_NINGUNO) l = l.includes(t) ? [] : [t];
  else { l = l.filter(x => x !== FB_NINGUNO); l = l.includes(t) ? l.filter(x => x !== t) : l.concat(t); }
  const orden = [FB_NINGUNO].concat(...FEEDBACK.map(g => g[1]));
  r.feedback = orden.filter(x => l.includes(x));
  // Si ya había una principal (con su estado) y marca otra frase, la principal se mantiene; puede cambiarla
  if (antes && fbConAccion(r).includes(antes) && r.fbExt) r.fbExt.fb_principal = antes;
  podarArbol(r);
}
function enlazarFeedback(p, r, px){
  if (!r) return;
  p.querySelectorAll(`[data-${px}-tema]`).forEach(b => b.onclick = () => { const g = b.dataset[px + "Tema"]; r.fbTema = r.fbTema === g ? null : g; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll(`[data-${px}]`).forEach(b => b.onclick = () => { alternarFeedback(r, b.dataset[px]); S._mantenerScroll = true; pintar(); });
  const n = $("#" + px + "Nota"); if (n) n.oninput = () => { r.feedbackNota = n.value; };
  if (!r.fbExt) r.fbExt = extVacio(); if (!r.fbAcc) r.fbAcc = [];
  const e = r.fbExt, re = () => { S._mantenerScroll = true; pintar(); };
  p.querySelectorAll(`[data-${px}-acc]`).forEach(b => b.onclick = () => { const v = b.dataset[px + "Acc"]; if (v === ACC_REAG) return; r.fbAcc = ACCIONES.map(a => a[0]).filter(a => a === v ? !r.fbAcc.includes(v) : r.fbAcc.includes(a)); re(); });
  p.querySelectorAll(`[data-${px}-comp]`).forEach(b => b.onclick = () => { e.competidores = COMPETIDORES.filter(c => alternarLista(e.competidores, b.dataset[px + "Comp"]).includes(c)); if (!e.competidores.includes("Otro")) e.competidor_otro = ""; re(); });
  p.querySelectorAll(`[data-${px}-pref]`).forEach(b => b.onclick = () => { e.prefiere_por = PREFIERE_POR.filter(c => alternarLista(e.prefiere_por, b.dataset[px + "Pref"]).includes(c)); re(); });
  p.querySelectorAll(`[data-${px}-nn]`).forEach(b => b.onclick = () => { e.no_necesita_por = e.no_necesita_por === b.dataset[px + "Nn"] ? null : b.dataset[px + "Nn"]; re(); });
  const o = $("#" + px + "Otro"); if (o) o.oninput = () => { e.competidor_otro = o.value; };
  p.querySelectorAll(`[data-${px}-banco]`).forEach(b => b.onclick = () => { e.banco_abono = e.banco_abono === b.dataset[px + "Banco"] ? null : b.dataset[px + "Banco"]; re(); });
  const dd = $("#" + px + "Dias"); if (dd) dd.oninput = () => { dd.value = dd.value.replace(/\D/g, "").slice(0, 2); e.dias_demora_abono = dd.value; };
  p.querySelectorAll(`[data-${px}-pr]`).forEach(b => b.onclick = () => { const v = b.dataset[px + "Pr"];
    if (principalDe(r) !== v){ e.fb_principal = v; e.accion_estado = null; e.numero_ticket = ""; } re(); });
  p.querySelectorAll(`[data-${px}-est]`).forEach(b => b.onclick = () => { const v = b.dataset[px + "Est"];
    e.fb_principal = principalDe(r); e.accion_estado = e.accion_estado === v ? null : v; if (e.accion_estado === "No se pudo" || !e.accion_estado) e.numero_ticket = ""; re(); });
  const tk = $("#" + px + "Ticket"); if (tk) tk.oninput = () => { e.numero_ticket = tk.value; };
  p.querySelectorAll(`[data-${px}-acc-det]`).forEach(d => d.ontoggle = () => { r[px + "AccAbierto"] = d.open; });
}
function faltantes(){ return faltantesPasos().map(x => x[1]); }
const formularioConDatos = r => !!(r && (r.modo || r.con || r.ubicado || (r.comentario || "").trim() || (r.voz || "").trim() || r.fechaNueva));
// La pregunta «¿Ubicaste el comercio?» aparece cuando la dirección de la base no es correcta.
const preguntaUbicado = r => !!(r && r.id && r.modo === "noesta");
function cerrarRegistro(){
  const r = S.reg; if (!r) return;
  if (r.enviando) return;
  if (formularioConDatos(r) && !confirm("¿Descartar lo que llevas escrito de esta visita?")) return;
  if (S._rec){ r.pararDictado = true; try { S._rec.stop(); } catch(e){} S._rec = null; }
  S.reg = null; pintar();
}
async function guardarVisita(){
  const r = S.reg;
  if (!r || r.enviando) return;
  if (S._rec){ r.pararDictado = true; try { S._rec.stop(); } catch(e){} }
  r.error = "";
  if (faltantes().length){ r.intento = true; S._mantenerScroll = true; pintar();
    try { navigator.vibrate && navigator.vibrate(120); } catch(e){}
    const primero = document.querySelector(".hoja .falta-paso"); if (primero) primero.scrollIntoView({ behavior:"smooth", block:"center" });
    return; }
  if (PREVIA){ S.reg = null; avisar("Vista previa: el formulario está completo. Aquí no se guarda la visita.", 5000); return; }
  if (r.gps !== "ok" && !confirm("La visita no tiene ubicación y no va a contar. ¿Guardarla igual?")) return;
  const c = S.base.find(x => x.customer_id === r.id); const nueva = !(c && c.visitas_validas > 0);
  const v = { p_customer_id:r.id, p_visitado_en:r.hora.toISOString(), p_lat:r.lat, p_lng:r.lng, p_precision:r.precision,
    p_con:r.con, p_motivo:r.con==="Nadie"?r.motivo:null, p_que:r.con==="Nadie"?"Sin éxito":r.que, p_decision:r.que==="Reunión concretada"?r.decision:null,
    p_equipo:r.decision==="Desiste del producto"?r.equipo:null, p_fecha_reagenda:conFechaVolver(r) ? (r.fechaNueva || null) : null, p_comentario:r.comentario.trim(), p_cliente_uid:r.uid,
    p_direccion_ok: r.con === "Nadie" && r.motivo === "Dirección errada" ? false : r.con === "Nadie" && MOTIVOS_SIN_DIRECCION.includes(r.motivo) ? null
      : r.dirOk === "si" ? true : r.dirOk === "no" ? false : null,
    p_feedback: r.con !== "Nadie" && (r.feedback || []).length ? r.feedback : null,
    p_feedback_nota: r.con !== "Nadie" && (r.feedbackNota || "").trim() ? r.feedbackNota.trim() : null,
    p_motivos_si: r.decision === "Realizará consumos" && (r.motivosSi || []).length ? r.motivosSi : null,
    p_comercio_ubicado: preguntaUbicado(r) ? (r.ubicado === "si" ? true : r.ubicado === "no" ? false : null) : null,
    ...payloadArbol(r),
    p_comentario_voz: (r.voz || "").trim() || null,
    p_ia_propuesta: r.ia ? { modelo:r.ia.modelo, en:r.ia.en, propuesta:r.ia.propuesta } : null };
  r.enviando = true; S._mantenerScroll = true; pintar();
  try {
    await enviar(v);
    if (S.cola.some(x => x.p_cliente_uid === v.p_cliente_uid)){ S.cola = S.cola.filter(x => x.p_cliente_uid !== v.p_cliente_uid); guardarCola(); }
    S.reg = null; delete S.hist[v.p_customer_id];
    await recargarBase();
    const m = metricas();
    avisar(nueva && v.p_lat != null ? `Visita guardada. Llevas <b>${m.visitados}</b> comercios visitados.` : nueva ? "Visita guardada sin ubicación: no suma a tus visitados." : `Visita guardada como seguimiento. Sigues en <b>${m.visitados}</b> visitados.`);
  } catch(e){
    if (/fetch|network|Failed|NetworkError/i.test(e.message || "") || !navigator.onLine){
      S.cola = S.cola.filter(x => x.p_cliente_uid !== v.p_cliente_uid); S.cola.push(v); guardarCola(); S.reg = null;
      avisar(`Sin señal: la visita quedó guardada en el celular con su hora y ubicación. Se envía sola cuando vuelva la conexión; para que cuente tiene que llegar a más tardar el ${fISO(plazoDe(v.p_visitado_en))}.`, 7000);
    } else { r.enviando = false; if (r.desdeCola) marcarRechazo(v.p_cliente_uid, e.message, v);
      if (/otro ejecutivo/.test(e.message || "")){ S.reg = null; recargarBase(); avisar("No se guardó: " + esc(e.message), 7000); }
      else { r.error = e.message || "error desconocido"; S._mantenerScroll = true; pintar(); try { navigator.vibrate && navigator.vibrate([80, 60, 80]); } catch(x){} } }
  }
}

/* ---------------- eventos ---------------- */
function enlazar(){
  const p = $("#pantalla");
  p.querySelectorAll("[data-dictar-campo]").forEach(b => b.onclick = () => dictarCampo(b.dataset.dictarCampo));
  const f = $("#fIngreso"); if (f) f.onsubmit = async ev => { ev.preventDefault(); S.error = "";
    const { data, error } = await sb.auth.signInWithPassword({ email:$("#lCorreo").value.trim().toLowerCase(), password:$("#lClave").value });
    if (error){ S.error = /Invalid/i.test(error.message) ? "Correo o clave incorrectos." : error.message; return pintar(); }
    S.sesion = data.session; cargar(); };
  p.querySelectorAll("[data-salir]").forEach(b => b.onclick = async () => { await sb.auth.signOut(); location.reload(); });
  p.querySelectorAll("[data-reintentar]").forEach(b => b.onclick = cargar);
  p.querySelectorAll("[data-reintentar-avance]").forEach(b => b.onclick = () => { S.avanceErr = ""; S.avance = null; cargarAvance(); });
  p.querySelectorAll("[data-reintentar-act]").forEach(b => b.onclick = () => { S.actErr = ""; S.act = null; cargarActividad(); });
  p.querySelectorAll("[data-refrescar-act]").forEach(b => b.onclick = () => cargarActividad());
  p.querySelectorAll("[data-refrescar-avance]").forEach(b => b.onclick = () => cargarAvance());
  p.querySelectorAll("[data-dia]").forEach(b => b.onclick = () => { S.actDia = b.dataset.dia; S.act = null; cargarActividad(); });
  p.querySelectorAll("[data-acc]").forEach(b => b.onclick = () => abrirAccion(b.dataset.id, b.dataset.acc, b.dataset.acc === "comentario" ? textoComentarioDe(b.dataset.id) : ""));
  p.querySelectorAll("[data-acc-cancelar]").forEach(b => b.onclick = () => { S.accion = null; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-acc-enviar]").forEach(b => b.onclick = enviarAccion);
  p.querySelectorAll("[data-seg]").forEach(b => b.onclick = () => abrirSeguimiento(b.dataset.seg));
  p.querySelectorAll("[data-seg-canal]").forEach(b => b.onclick = () => { if (S.segReg){ S.segReg.canal = b.dataset.segCanal; S.segReg.error = ""; } S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-seg-res]").forEach(b => b.onclick = () => { if (S.segReg){ S.segReg.resultado = b.dataset.segRes; S.segReg.error = ""; } S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-seg-cancelar]").forEach(b => b.onclick = () => { S.segReg = null; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-seg-enviar]").forEach(b => b.onclick = enviarSeguimiento);
  p.querySelectorAll("[data-recup-accion]").forEach(b => b.onclick = () => abrirRecupero(S.ficha, b.dataset.recupAccion));
  p.querySelectorAll("[data-recup-det]").forEach(b => b.onclick = () => { if (S.recupReg){ S.recupReg.detalle = b.dataset.recupDet; S.recupReg.error = ""; } S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-recup-cancelar]").forEach(b => b.onclick = () => { S.recupReg = null; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-recup-enviar]").forEach(b => b.onclick = enviarRecupero);
  p.querySelectorAll("[data-ir-recup]").forEach(b => b.onclick = () => { S.filtroEstado = "recup"; S.filtroVisita = "todos"; S.vista = "base"; S.ficha = null; window.scrollTo(0, 0); pintar(); });
  const rcs = p.querySelector("#recupCaso"); if (rcs) rcs.oninput = e => { if (S.recupReg) S.recupReg.caso = e.target.value; };
  const rno = p.querySelector("#recupNota"); if (rno) rno.oninput = e => { if (S.recupReg) S.recupReg.nota = e.target.value; };
  const sn = p.querySelector("#segNota");
  if (sn) sn.oninput = e => { if (S.segReg) S.segReg.nota = e.target.value; };
  p.querySelectorAll("[data-ir-bbva]").forEach(b => b.onclick = () => { S.filtroEstado = "bbva"; S.filtroVisita = "todos"; S.vista = "base"; S.ficha = null; window.scrollTo(0, 0); pintar(); });
  p.querySelectorAll("[data-ir-sinseg]").forEach(b => b.onclick = () => { S.filtroEstado = "sinseg"; S.filtroVisita = "todos"; S.vista = "base"; S.ficha = null; window.scrollTo(0, 0); pintar(); });
  const ta = p.querySelector("#accTexto");
  if (ta) ta.oninput = e => { if (S.accion) S.accion.texto = e.target.value; };
  p.querySelectorAll("[data-enviar-cola]").forEach(b => b.onclick = vaciarCola);
  p.querySelectorAll("[data-corregir-cola]").forEach(b => b.onclick = () => corregirDeCola(b.dataset.corregirCola));
  p.querySelectorAll("[data-vista]").forEach(b => b.onclick = () => {
    S.vista = b.dataset.vista; S.ficha = null; S.accion = null; S.corr = null;
    if (b.dataset.filtroVisita) { S.filtroVisita = "todos"; S.filtroEstado = "todos"; }
    if (S.vista === "actividad") cargarActividad();
    if (S.vista === "avance") cargarAvance();
    pintar();
  });
  p.querySelectorAll("[data-ficha]").forEach(b => b.onclick = () => { S.ficha = b.dataset.ficha; S.editando = null; S.corr = null; pintar(); });
  p.querySelectorAll("[data-ruta]").forEach(b => b.onclick = () => { S.vista = "base"; S.filtroRuta = b.dataset.ruta; S.filtroEstado = "todos"; S.filtroVisita = "todos"; S.masFiltros = true; pintar(); });
  p.querySelectorAll("[data-cerrar-ficha]").forEach(b => b.onclick = () => { S.ficha = null; S.mover = null; pintar(); });
  p.querySelectorAll("[data-mover]").forEach(b => b.onclick = () => { S.mover = { cid:b.dataset.mover, destino:"", nueva:"", enviando:false, error:"" }; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-mover-cancelar]").forEach(b => b.onclick = () => { S.mover = null; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-mover-guardar]").forEach(b => b.onclick = () => guardarMover(false));
  p.querySelectorAll("[data-mover-volver]").forEach(b => b.onclick = () => guardarMover(true));
  const ma = p.querySelector("#moverA"); if (ma) ma.onchange = () => { S.mover.destino = ma.value; S.mover.error = ""; S._mantenerScroll = true; pintar(); };
  const mn = p.querySelector("#moverNueva"); if (mn) mn.oninput = e => { S.mover.nueva = e.target.value; };
  p.querySelectorAll("[data-armar]").forEach(b => b.onclick = () => abrirArmar(b.dataset.armar || misRutas()[0]));
  p.querySelectorAll("[data-sug-usar]").forEach(b => b.onclick = usarSugerida);
  p.querySelectorAll("[data-sug-otra]").forEach(b => b.onclick = () => { S.sugZona = ((S.sugZona || 0) + 1) % Math.max(1, zonasSugeridas(3).length); S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-armar-cancelar]").forEach(b => b.onclick = () => { S.armar = null; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-armar-guardar]").forEach(b => b.onclick = () => guardarArmar(false));
  p.querySelectorAll("[data-armar-volver]").forEach(b => b.onclick = () => guardarArmar(true));
  const mueve = (i, j) => { const l = S.armar.ids; if (j < 0 || j >= l.length) return; [l[i], l[j]] = [l[j], l[i]]; S.armar.cambiado = true; S._mantenerScroll = true; pintar(); };
  p.querySelectorAll("[data-armar-subir]").forEach(b => b.onclick = () => mueve(+b.dataset.armarSubir, +b.dataset.armarSubir - 1));
  p.querySelectorAll("[data-armar-bajar]").forEach(b => b.onclick = () => mueve(+b.dataset.armarBajar, +b.dataset.armarBajar + 1));
  p.querySelectorAll("[data-armar-quitar]").forEach(b => b.onclick = () => { const id = S.armar.ids.splice(+b.dataset.armarQuitar, 1)[0]; S.armar.nuevos = S.armar.nuevos.filter(x => x !== id); S._mantenerScroll = true; pintar(); });
  const ar = p.querySelector("#armarRuta"); if (ar) ar.onchange = () => abrirArmar(ar.value);
  const ag = p.querySelector("#armarAgregar"); if (ag) ag.onchange = () => { if (!ag.value) return; S.armar.ids.push(ag.value); S.armar.nuevos.push(ag.value); S.armar.cambiado = true; S._mantenerScroll = true; pintar(); };
  p.querySelectorAll("[data-ojo]").forEach(b => b.onclick = () => { S.ver = !S.ver; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-av-tab]").forEach(b => b.onclick = () => { S.avTab = b.dataset.avTab; if (S.avTab === "cierres" && S.misCierres === undefined) cargarMisCierres(); pintar(); });
  p.querySelectorAll("[data-reintentar-cierres]").forEach(b => b.onclick = () => { S.cierresErr = ""; S.misCierres = undefined; cargarMisCierres(); });
  p.querySelectorAll("[data-grupo]").forEach(b => b.onclick = () => { S.vista = "base"; S.filtroVisita = "g" + b.dataset.grupo; S.filtroEstado = "todos"; S.ficha = null; window.scrollTo(0, 0); pintar(); });
  p.querySelectorAll("[data-visita]").forEach(b => b.onclick = () => { S.filtroVisita = b.dataset.visita; S.filtroEstado = "todos"; S.corr = null; pintar(); });
  p.querySelectorAll("[data-quitar-estado]").forEach(b => b.onclick = () => { S.filtroEstado = "todos"; pintar(); });
  p.querySelectorAll("[data-mas]").forEach(b => b.onclick = () => { S.masFiltros = !S.masFiltros; pintar(); });
  p.querySelectorAll("[data-limpiar]").forEach(b => b.onclick = () => {
    S.filtroEstado = "todos"; S.filtroDistrito = ""; S.filtroRuta = ""; S.filtroEjecutivo = ""; pintar(); });
  p.querySelectorAll("[data-corr]").forEach(b => b.onclick = () => abrirCorreccion(b.dataset.corr));
  p.querySelectorAll("[data-corregir-hoy]").forEach(b => b.onclick = () => corregirVisitaDeHoy(b.dataset.corregirHoy));
  p.querySelectorAll("[data-corr-cancelar]").forEach(b => b.onclick = () => { S.corr = null; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-corr-enviar]").forEach(b => b.onclick = guardarCorreccion);
  if (S.corr){
    p.querySelectorAll("[data-cop]").forEach(b => b.onclick = () => { const r = S.corr, k = b.dataset.cop; r[k] = b.dataset.val;
      if (k === "modo"){ r.conQuien = null; if (r.modo !== "nadie") r.motivo = null; if (r.modo === "noesta") r.ubicado = "no"; }
      if (["modo","conQuien","motivo"].includes(k)) aplicarModo(r, true);
      if (k === "decision") r.equipo = null;
      S._mantenerScroll = true; pintar(); });
    enlazarFeedback(p, S.corr, "cfb");
    enlazarMotivosSi(p, S.corr, "cmsi");
    const cc = $("#corrComent"); if (cc) cc.oninput = () => { S.corr.comentario = cc.value; };
    p.querySelectorAll("[data-corr-gps]").forEach(b => b.onclick = tomarGPSCorreccion);
    const crr = $("#corrReemplazar"); if (crr) crr.onchange = () => { S.corr.reemplazar = crr.checked; };
    const cf = $("#corrFecha"); if (cf) cf.onchange = () => { S.corr.fechaNueva = cf.value; S._mantenerScroll = true; pintar(); };
  }
  p.querySelectorAll("[data-registrar]").forEach(b => b.onclick = () => nuevoRegistro(b.dataset.registrar || S.ficha));
  p.querySelectorAll("[data-dictar-visita]").forEach(b => b.onclick = () => nuevoRegistro(b.dataset.dictarVisita, true));
  p.querySelectorAll("[data-editar]").forEach(b => b.onclick = () => { S.editando = S.editando === b.dataset.editar ? null : b.dataset.editar; S._mantenerScroll = true; pintar(); });
  p.querySelectorAll("[data-guardar-datos]").forEach(b => b.onclick = async () => {
    const cid = b.dataset.guardarDatos;
    const { error } = await sb.rpc("v2_corregir_comercio", { p_customer_id:cid, p_nombre:$("#eNombre").value, p_direccion:$("#eDir").value, p_referencia:$("#eRef").value, p_contacto:$("#eCont") ? $("#eCont").value : ((S.base.find(x => x.customer_id === cid) || {}).contacto || "") });
    if (error) return avisar("No se guardó la corrección: " + esc(error.message), 6000);
    S.editando = null; await recargarBase(); avisar("Corrección guardada con tu nombre."); });
  const q = $("#q"); if (q){ q.oninput = () => { S.q = q.value; const pos = q.selectionStart; pintar(); const n = $("#q"); n.focus(); n.setSelectionRange(pos,pos); }; }

  const fd = $("#fDistrito"); if (fd) fd.onchange = () => { S.filtroDistrito = fd.value; pintar(); };
  const fr = $("#fRuta"); if (fr) fr.onchange = () => { S.filtroRuta = fr.value; pintar(); };
  const fe = $("#fEjec"); if (fe) fe.onchange = () => { S.filtroEjecutivo = fe.value; pintar(); };
  if (S.reg){
    p.querySelectorAll("[data-op]").forEach(b => b.onclick = () => { const r = S.reg, k = b.dataset.op; r[k] = b.dataset.val;
      if (k === "modo"){ r.conQuien = null; r.modo2 = null; r.ubicado = null; if (r.modo !== "nadie") r.motivo = null; }
      if (k === "ubicado" && r.ubicado === "no"){ r.modo2 = null; r.conQuien = null; }
      if (k === "modo2") r.conQuien = null;
      if (["modo","modo2","ubicado","conQuien","motivo"].includes(k)) aplicarModo(r);
      if (k === "decision") r.equipo = null;
      S._mantenerScroll = true; pintar(); });
    const bs = $("#busca"); if (bs){ bs.oninput = () => { S.reg.busca = bs.value; S._mantenerScroll = true; const pos = bs.selectionStart; pintar(); const n = $("#busca"); n.focus(); n.setSelectionRange(pos,pos); }; }
    p.querySelectorAll("[data-elegir]").forEach(b => b.onclick = () => { S.reg.id = b.dataset.elegir; S.reg.ubicado = null; S.reg.modo2 = null; aplicarModo(S.reg); S._mantenerScroll = true; pintar(); });
    p.querySelectorAll("[data-cambiar-comercio]").forEach(b => b.onclick = () => { S.reg.id = null; S.reg.busca = ""; S._mantenerScroll = true; pintar(); });
    p.querySelectorAll("[data-gps]").forEach(b => b.onclick = pedirGPS);
    p.querySelectorAll("[data-dictar]").forEach(b => b.onclick = alternarDictado);
    p.querySelectorAll("[data-ia]").forEach(b => b.onclick = llenarConIA);
    const vz = $("#voz"); if (vz) vz.oninput = () => { S.reg.voz = vz.value; const bi = document.querySelector("[data-ia]"); if (bi) bi.disabled = S.reg.iaCargando || S.reg.dictando || vz.value.trim().length < 10; };
    enlazarFeedback(p, S.reg, "fb");
    enlazarMotivosSi(p, S.reg, "msi");
    const cm = $("#coment"); if (cm) cm.oninput = () => { S.reg.comentario = cm.value;
      // si estaba marcado como faltante, se desmarca apenas alcanza el mínimo (sin repintar, para no perder el foco)
      const paso = cm.closest(".paso"); if (paso && S.reg.intento && cm.value.trim().length >= 5 && paso.classList.contains("falta-paso")){ paso.classList.remove("falta-paso"); paso.querySelector(".falta-etq")?.remove(); } };
    const fn = $("#fechaNueva"); if (fn) fn.onchange = () => { S.reg.fechaNueva = fn.value; S._mantenerScroll = true; pintar(); };
    p.querySelectorAll("[data-cancelar]").forEach(b => b.onclick = cerrarRegistro);
    p.querySelectorAll("[data-guardar-visita]").forEach(b => b.onclick = guardarVisita);
    const velo = p.querySelector("[data-cerrar-velo]"); if (velo) velo.onclick = e => { if (e.target === velo && !formularioConDatos(S.reg)){ S.reg = null; pintar(); } };
  }
}
window.addEventListener("online", vaciarCola);
// al volver a la app: si el analista descartó alguna retenida, se quita
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.sesion) sincronizarRetenidas(); });

/* ---------- aviso de versión nueva ----------
   Revisa cada 5 min y cada vez que el ejecutivo vuelve a la app si hay un build publicado distinto al que tiene abierto.
   Si lo hay, muestra un aviso que no se puede cerrar con un solo botón «Actualizar», pero nunca mientras hay un formulario
   a medias (registro, corrección, pedido de anulación o corrección de datos): espera a que lo guarde o lo cancele.
   Las visitas sin enviar viven en localStorage (cola), así que recargar no pierde nada. */
const ocupadoParaActualizar = () => !!(S.reg || S.corr || S.accion || S.editando || S.segReg || S.recupReg || S.mover || (S.armar && S.armar.cambiado));
async function revisarVersion(){
  if (S.versionNueva) return mostrarAvisoVersion();
  try {
    const t = await fetch(location.pathname + "?v=" + Date.now(), { cache:"no-store" }).then(r => r.ok ? r.text() : "");
    const m = t.match(/BUILD = "([a-f0-9]+)"/);
    if (m && m[1] !== BUILD){ S.versionNueva = m[1]; mostrarAvisoVersion(); }
  } catch(e){}
}
function mostrarAvisoVersion(){
  const hay = document.getElementById("avisoVersion");
  if (!S.versionNueva || ocupadoParaActualizar()){ if (hay) hay.remove(); return; }
  if (hay) return;
  document.body.insertAdjacentHTML("beforeend", `<div id="avisoVersion" class="av-velo" role="alertdialog" aria-modal="true" aria-labelledby="avTit" aria-describedby="avTxt">
    <div class="av-caja"><div class="av-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 4v5h-5"/></svg></div>
    <h2 id="avTit">Hay una versión nueva del CRM</h2>
    <p id="avTxt">Toca «Actualizar» para seguir registrando con la versión nueva. Tu sesión y las visitas guardadas en el celular se mantienen.</p>
    <button type="button" class="btn btn-pri" data-actualizar-app>Actualizar</button></div></div>`);
  const b = document.querySelector("[data-actualizar-app]");
  b.onclick = () => { b.disabled = true; b.textContent = "Actualizando…"; guardarCola();
    // URL única: el celular no puede servir la copia vieja que tenga guardada
    location.replace(location.pathname + "?v=" + S.versionNueva + "." + Date.now() + location.hash); };
  setTimeout(() => b.focus(), 50);
}
// Después de cada pintado: si había una versión nueva esperando a que termine un formulario, se muestra ahora.
{ const pintarSinAviso = pintar; pintar = function(){ const r = pintarSinAviso.apply(this, arguments); if (S.versionNueva) mostrarAvisoVersion(); return r; }; }
// Limpia el ?v= de la dirección después de actualizar
try { if (/[?&]v=/.test(location.search)) history.replaceState(null, "", location.pathname + location.hash); } catch(e){}
setTimeout(revisarVersion, 15000);
setInterval(revisarVersion, 5 * 60 * 1000);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") revisarVersion(); });
window.addEventListener("online", revisarVersion);

/* ---------- mudanza al GitHub de Stratis (22/10) ----------
   El CRM pasa a publicarse en el link de Stratis. La cola sin señal y la sesión viven en el navegador y no pasan solas
   a otra dirección, así que en la dirección anterior el celular primero envía lo que tenga guardado y solo con la cola
   vacía pide pasar al link nuevo. Con visitas pendientes o por revisar, la app sigue funcionando aquí (Regla n.º 1).
   Sin señal tampoco pide nada: aquí se puede seguir registrando en la cola, y en el link nuevo todavía no hay sesión.
   URL_NUEVA vacía = sin mudanza. En el link nuevo no hace nada, porque el host ya es otro. */
const URL_NUEVA = "https://crm-bbva-peru-qa.mystratis.com/";
const HOST_ANTERIOR = "jlriosmedina-cloud.github.io";
const MUDANZA = !!URL_NUEVA && location.hostname === HOST_ANTERIOR && !PREVIA && !COMO;
// Si el link nuevo no responde, el aviso se aparta 10 minutos y el ejecutivo sigue aquí.
// La hora se guarda en el navegador para que recargar la app no lo vuelva a mostrar antes de tiempo.
const mudanzaLuego = () => { try { return Number(localStorage.getItem("stratis-v2-mudanza-luego")) || 0; } catch(e){ return 0; } };
function posponerMudanza(ms){
  try { localStorage.setItem("stratis-v2-mudanza-luego", String(Date.now() + ms)); } catch(e){}
  clearTimeout(S._mudanzaTimer); S._mudanzaTimer = setTimeout(revisarMudanza, ms + 1000);
  const hay = document.getElementById("avisoMudanza"); if (hay) hay.remove();
}
const ICO_MUDANZA = `<div class="av-ico" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg></div>`;
// Una sola salida: «Ir al CRM nuevo» (pedido de Jose, 23/10). Con la sesión abierta aquí, el ejecutivo que no recuerda
// su clave crea una nueva (sb.auth.updateUser) y entra al link nuevo con su correo y esa clave. Sin sesión, la cambia Jose.
function cajaMudanza(){
  const caja = document.querySelector("#avisoMudanza .av-caja"); if (!caja) return;
  const correo = S.sesion && S.sesion.user && S.sesion.user.email;
  const m = S._mudanzaClave;
  if (!m){
    caja.innerHTML = `${ICO_MUDANZA}<h2 id="muTit">El CRM de campo cambió de link</h2>
      <p id="muTxt">Tus visitas ya están enviadas. Desde ahora entras por el link nuevo, con tu mismo correo y contraseña. Al abrirlo, guárdalo en la pantalla de inicio de tu celular.</p>
      <button type="button" class="btn btn-pri" data-ir-nuevo>Ir al CRM nuevo</button>
      ${correo ? `<button type="button" class="av-link" data-mudanza-clave>¿No recuerdas tu clave? Crea una nueva</button>` : ""}`;
  } else if (m.lista){
    caja.innerHTML = `${ICO_MUDANZA}<h2 id="muTit">Tu clave nueva quedó guardada</h2>
      <p id="muTxt">En el link nuevo entra con tu correo <b>${esc(correo)}</b> y la clave que acabas de crear.</p>
      <button type="button" class="btn btn-pri" data-ir-nuevo>Ir al CRM nuevo</button>`;
  } else {
    caja.innerHTML = `${ICO_MUDANZA}<h2 id="muTit">Crea tu clave nueva</h2>
      <p id="muTxt">Es para entrar al link nuevo con tu correo <b>${esc(correo)}</b>. Usa al menos 8 caracteres.</p>
      <form class="av-form" data-mudanza-form novalidate>
        <label class="av-lbl" for="muClave1">Clave nueva</label>
        <input class="campo" id="muClave1" type="password" autocomplete="new-password">
        <label class="av-lbl" for="muClave2">Repite la clave</label>
        <input class="campo" id="muClave2" type="password" autocomplete="new-password">
        ${m.error ? `<div class="av-error" role="alert">${esc(m.error)}</div>` : ""}
        <button type="submit" class="btn btn-pri" ${m.enviando ? "disabled" : ""}>${m.enviando ? "Guardando…" : "Guardar mi clave nueva"}</button>
      </form>
      ${m.fallo ? `<button type="button" class="av-link" data-mudanza-aqui>Seguir registrando aquí por ahora</button>` : `<button type="button" class="av-link" data-mudanza-volver>Volver</button>`}`;
  }
  const b = caja.querySelector("[data-ir-nuevo]");
  // Antes de dejar este link, confirma que el nuevo responde; si no, el ejecutivo sigue aquí y se vuelve a pedir más tarde.
  if (b) b.onclick = async () => { b.disabled = true; b.textContent = "Abriendo…";
    try { await fetch(URL_NUEVA, { mode:"no-cors", cache:"no-store" }); location.replace(URL_NUEVA); }
    catch(e){ S._mudanzaClave = null; posponerMudanza(10 * 60 * 1000); avisar("El link nuevo no responde ahora. Sigue registrando aquí; te lo volveremos a pedir más tarde.", 7000); } };
  const c = caja.querySelector("[data-mudanza-clave]"); if (c) c.onclick = () => { S._mudanzaClave = {}; cajaMudanza(); };
  const v = caja.querySelector("[data-mudanza-volver]"); if (v) v.onclick = () => { S._mudanzaClave = null; cajaMudanza(); };
  // Solo si Supabase no guardó la clave: el ejecutivo no queda sin poder registrar (Regla n.º 1) mientras Jose se la cambia.
  const aqui = caja.querySelector("[data-mudanza-aqui]"); if (aqui) aqui.onclick = () => { S._mudanzaClave = null; posponerMudanza(10 * 60 * 1000);
    avisar("Sigue registrando aquí. Avísale a Jose para que te dé una clave; en unos minutos te volvemos a mostrar el link nuevo.", 8000); };
  const f = caja.querySelector("[data-mudanza-form]"); if (f) f.onsubmit = async ev => { ev.preventDefault();
    const c1 = $("#muClave1").value, c2 = $("#muClave2").value, st = S._mudanzaClave;
    if (c1.length < 8){ st.error = "La clave debe tener al menos 8 caracteres."; return cajaMudanza(); }
    if (c1 !== c2){ st.error = "Las dos claves no coinciden. Escríbelas de nuevo."; return cajaMudanza(); }
    st.error = ""; st.enviando = true; cajaMudanza();
    let error = null;
    try { ({ error } = await sb.auth.updateUser({ password: c1 })); } catch(e){ error = e; } finally { st.enviando = false; }
    // ya era su clave: sirve igual
    if (error && (error.code === "same_password" || /different|igual|same/i.test(error.message || ""))){ st.lista = true; return cajaMudanza(); }
    if (error){ st.error = "No se guardó tu clave (" + (error.message || "error desconocido") + "). Avísale a Jose."; st.fallo = true; return cajaMudanza(); }
    st.lista = true; cajaMudanza(); };
  // El foco va a lo que sigue: el botón, o la primera clave si hubo un error
  const foco = m && !m.lista ? $("#muClave1") : b;
  if (foco && !(m && m.enviando)) setTimeout(() => foco.focus(), 50);
}
function revisarMudanza(){
  if (!MUDANZA) return;
  const hay = document.getElementById("avisoMudanza");
  if (hay && S._mudanzaClave && navigator.onLine) return;   // a mitad de crear su clave: no se interrumpe
  if ((S.cola || []).length || ocupadoParaActualizar() || S.versionNueva || !navigator.onLine || mudanzaLuego() > Date.now()){ if (hay) hay.remove(); S._mudanzaClave = null; return; }
  if (hay) return;
  document.body.insertAdjacentHTML("beforeend", `<div id="avisoMudanza" class="av-velo" role="alertdialog" aria-modal="true" aria-labelledby="muTit" aria-describedby="muTxt"><div class="av-caja"></div></div>`);
  cajaMudanza();
}
{ const pintarSinMudanza = pintar; pintar = function(){ const r = pintarSinMudanza.apply(this, arguments); revisarMudanza(); return r; }; }
window.addEventListener("offline", revisarMudanza);
window.addEventListener("online", () => setTimeout(revisarMudanza, 3000));

(async () => {
  const { data } = await sb.auth.getSession();
  S.sesion = data.session;
  sb.auth.onAuthStateChange((ev, ses) => { if (ev === "SIGNED_OUT"){ S.sesion = null; S.yo = null; pintar(); } else if (ses) S.sesion = ses; });
  if (S.sesion) cargar(); else pintar();
})();

