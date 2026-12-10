"use strict";
// Prueba de captura sin señal. No es la app real: solo comprueba que los puntos y fotos
// se guardan en el celular, sobreviven a cerrar la app y suben al recuperar la señal.

const NOMBRE_BD = "prueba_sin_senal";
const TABLA = "prueba_puntos";
const FOTO_MAX_KB = 300;
const $ = (id) => document.getElementById(id);

let bd = null;
let lectura = null; // última lectura de GPS

// ---------- Registro en pantalla ----------
function registrar(texto) {
  const hora = new Date().toLocaleTimeString("es-CO");
  const caja = $("registro");
  caja.textContent = `${hora}  ${texto}\n` + caja.textContent;
  caja.textContent = caja.textContent.split("\n").slice(0, 60).join("\n");
}

// ---------- Base de datos del celular (IndexedDB) ----------
function abrirBD() {
  return new Promise((ok, mal) => {
    const pedido = indexedDB.open(NOMBRE_BD, 1);
    pedido.onupgradeneeded = () => pedido.result.createObjectStore("puntos", { keyPath: "id" });
    pedido.onsuccess = () => ok(pedido.result);
    pedido.onerror = () => mal(pedido.error);
  });
}
function transaccion(modo, trabajo) {
  return new Promise((ok, mal) => {
    const t = bd.transaction("puntos", modo);
    const almacen = t.objectStore("puntos");
    const resultado = trabajo(almacen);
    t.oncomplete = () => ok(resultado && resultado.result !== undefined ? resultado.result : undefined);
    t.onerror = () => mal(t.error);
    t.onabort = () => mal(t.error);
  });
}
const guardarPunto = (p) => transaccion("readwrite", (a) => a.put(p));
const todosLosPuntos = () => transaccion("readonly", (a) => a.getAll()).then((r) => r || []);
const borrarTodo = () => transaccion("readwrite", (a) => a.clear());

// ---------- Foto: se achica en el celular a unos 300 KB ----------
async function comprimirFoto(archivo) {
  const imagen = await createImageBitmap(archivo);
  let ancho = Math.min(1280, imagen.width);
  let calidad = 0.7;
  for (let intento = 0; intento < 8; intento++) {
    const alto = Math.round(imagen.height * (ancho / imagen.width));
    const lienzo = document.createElement("canvas");
    lienzo.width = ancho;
    lienzo.height = alto;
    lienzo.getContext("2d").drawImage(imagen, 0, 0, ancho, alto);
    const blob = await new Promise((ok) => lienzo.toBlob(ok, "image/jpeg", calidad));
    if (blob.size <= FOTO_MAX_KB * 1024 || intento === 7) return blob;
    calidad = Math.max(0.4, calidad - 0.1);
    ancho = Math.round(ancho * 0.85);
  }
}

// ---------- Pantalla ----------
async function refrescar() {
  const puntos = (await todosLosPuntos()).sort((a, b) => b.tomado_en.localeCompare(a.tomado_en));
  const pendientes = puntos.filter((p) => p.estado === "pendiente").length;
  $("pendientes").textContent = pendientes;
  $("pendientes").className = pendientes ? "mal" : "ok";
  const lista = $("lista");
  lista.innerHTML = "";
  for (const p of puntos) {
    const li = document.createElement("li");
    if (p.foto) {
      const img = document.createElement("img");
      img.className = "mini";
      img.src = URL.createObjectURL(p.foto);
      img.onload = () => URL.revokeObjectURL(img.src);
      li.appendChild(img);
    }
    const texto = document.createElement("span");
    let precision = p.precision == null ? "sin GPS" : `±${Math.round(p.precision)} m`;
    if (p.precision_primera != null) precision += ` (1.ª ±${Math.round(p.precision_primera)} m, ${p.segundos_gps} s)`;
    const coords = p.lat == null ? "—" : `${p.lat.toFixed(6)}, ${p.lon.toFixed(6)}`;
    texto.innerHTML = `${new Date(p.tomado_en).toLocaleTimeString("es-CO")} · ${coords} · ${precision}` +
      `${p.foto ? ` · foto ${Math.round(p.foto.size / 1024)} KB` : ""}` +
      `${p.nota ? ` · ${p.nota.replace(/[<>&]/g, "")}` : ""} · ` +
      `<span class="${p.estado === "pendiente" ? "pend" : "env"}">${p.estado === "pendiente" ? "PENDIENTE" : "ENVIADO"}</span>`;
    li.appendChild(texto);
    lista.appendChild(li);
  }
  $("btnEnviar").disabled = pendientes === 0;
}

function pintarConexion() {
  const conectado = navigator.onLine;
  $("conexion").textContent = conectado ? "Con señal" : "SIN SEÑAL";
  $("conexion").className = conectado ? "ok" : "mal";
}

async function pintarAlmacenamiento() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      const ya = await navigator.storage.persisted();
      const logrado = ya || (await navigator.storage.persist());
      $("persistente").textContent = logrado ? "Sí" : "No concedido";
      $("persistente").className = logrado ? "ok" : "mal";
      registrar(logrado ? "Almacenamiento protegido: SÍ" : "Almacenamiento protegido: el navegador NO lo concedió");
    } else {
      $("persistente").textContent = "No disponible";
    }
    if (navigator.storage && navigator.storage.estimate) {
      const e = await navigator.storage.estimate();
      $("espacio").textContent = `${(e.usage / 1048576).toFixed(1)} MB`;
    }
  } catch (error) {
    registrar("Almacenamiento: " + error.message);
  }
}

// ---------- GPS ----------
// El GPS mejora si se le da tiempo: se escucha hasta ESPERA_GPS_S segundos y se guarda
// la mejor lectura. El mismo botón permite cortar antes («Usar esta lectura»).
const ESPERA_GPS_S = 15;
let busqueda = null; // lectura en curso

function alLeerGps() {
  if (busqueda) return terminarBusqueda(); // segundo toque: usar la mejor que haya
  if (!navigator.geolocation) {
    $("gps").textContent = "Este navegador no tiene GPS";
    return;
  }
  lectura = null;
  $("btnGuardar").disabled = true;
  $("btnGps").textContent = "Buscando… (toca para cancelar)";
  $("gps").textContent = "Buscando señal de GPS…";
  busqueda = { inicio: Date.now(), primera: null, mejor: null, ultima: null };
  busqueda.vigilancia = navigator.geolocation.watchPosition(alRecibirPosicion, alFallarGps,
    { enableHighAccuracy: true, timeout: 25000, maximumAge: 0 });
  busqueda.reloj = setInterval(pintarBusqueda, 1000);
}

function alRecibirPosicion(pos) {
  if (!busqueda) return;
  const nueva = { lat: pos.coords.latitude, lon: pos.coords.longitude, precision: pos.coords.accuracy };
  if (!busqueda.primera) {
    busqueda.primera = nueva;
    $("btnGps").textContent = "Usar esta lectura";
  }
  if (!busqueda.mejor || nueva.precision < busqueda.mejor.precision) busqueda.mejor = nueva;
  busqueda.ultima = nueva;
  pintarBusqueda();
}

function pintarBusqueda() {
  if (!busqueda) return;
  const segundos = Math.round((Date.now() - busqueda.inicio) / 1000);
  if (busqueda.mejor) {
    $("gps").innerHTML = `Mejor hasta ahora: <b>±${Math.round(busqueda.mejor.precision)} m</b><br>` +
      `Última: ±${Math.round(busqueda.ultima.precision)} m · ${segundos} de ${ESPERA_GPS_S} s`;
    if (segundos >= ESPERA_GPS_S) terminarBusqueda();
  } else {
    $("gps").textContent = `Buscando señal de GPS… ${segundos} s`;
  }
}

function cerrarBusqueda() {
  navigator.geolocation.clearWatch(busqueda.vigilancia);
  clearInterval(busqueda.reloj);
  const hecha = busqueda;
  busqueda = null;
  $("btnGps").textContent = "Leer GPS";
  return hecha;
}

function terminarBusqueda() {
  const hecha = cerrarBusqueda();
  if (!hecha.mejor) {
    $("gps").textContent = "Lectura cancelada. Toca «Leer GPS» de nuevo.";
    return;
  }
  const segundos = Math.round((Date.now() - hecha.inicio) / 1000);
  lectura = { ...hecha.mejor, primera: hecha.primera.precision, segundos };
  $("gps").innerHTML = `<b>${lectura.lat.toFixed(6)}, ${lectura.lon.toFixed(6)}</b><br>` +
    `Precisión: ±${Math.round(lectura.precision)} m (la primera fue ±${Math.round(lectura.primera)} m, ${segundos} s)`;
  $("btnGuardar").disabled = false;
  registrar(`GPS: primera ±${Math.round(lectura.primera)} m, mejor ±${Math.round(lectura.precision)} m, ${segundos} s`);
}

function alFallarGps(error) {
  if (!busqueda) return;
  // si ya hay alguna lectura, un fallo posterior no la borra
  if (busqueda.mejor) return;
  cerrarBusqueda();
  $("gps").textContent = "No se pudo leer el GPS: " + error.message;
  registrar("GPS falló: " + error.message);
}

// ---------- Guardar ----------
async function guardar(conGps) {
  const archivo = $("foto").files[0];
  let foto = null;
  if (archivo) {
    try {
      foto = await comprimirFoto(archivo);
    } catch (error) {
      registrar("No se pudo achicar la foto: " + error.message);
    }
  }
  const punto = {
    id: crypto.randomUUID(),
    tomado_en: new Date().toISOString(),
    lat: conGps ? lectura.lat : null,
    lon: conGps ? lectura.lon : null,
    precision: conGps ? lectura.precision : null,
    precision_primera: conGps ? lectura.primera : null,
    segundos_gps: conGps ? lectura.segundos : null,
    nota: $("nota").value.trim(),
    foto,
    estado: "pendiente",
  };
  try {
    await guardarPunto(punto);
    registrar(`Punto guardado en el celular${foto ? ` con foto de ${Math.round(foto.size / 1024)} KB` : ""}`);
  } catch (error) {
    registrar("ERROR al guardar: " + error.message);
    alert("No se pudo guardar el punto: " + error.message);
    return;
  }
  $("foto").value = "";
  $("nota").value = "";
  lectura = null;
  $("btnGuardar").disabled = true;
  $("gps").textContent = "Punto guardado. Toca «Leer GPS» para el siguiente.";
  await refrescar();
  pintarAlmacenamiento();
  if (navigator.onLine) enviarPendientes();
}

// ---------- Enviar a Supabase ----------
function configuracion() {
  return { url: localStorage.getItem("cfgUrl") || "", key: localStorage.getItem("cfgKey") || "" };
}

function blobABase64(blob) {
  return new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result).split(",")[1]);
    lector.onerror = () => mal(lector.error);
    lector.readAsDataURL(blob);
  });
}

let enviando = false;
async function enviarPendientes() {
  if (enviando) return;
  const { url, key } = configuracion();
  if (!url || !key) {
    registrar("Envío omitido: falta la conexión con Supabase (se llena después)");
    return;
  }
  if (!navigator.onLine) {
    registrar("Envío omitido: sin señal");
    return;
  }
  enviando = true;
  $("btnEnviar").disabled = true;
  try {
    const pendientes = (await todosLosPuntos()).filter((p) => p.estado === "pendiente");
    for (const p of pendientes) {
      const cuerpo = {
        id: p.id, tomado_en: p.tomado_en, lat: p.lat, lon: p.lon, precision_m: p.precision, nota: p.nota,
        precision_primera_m: p.precision_primera ?? null, segundos_gps: p.segundos_gps ?? null,
        foto_base64: p.foto ? await blobABase64(p.foto) : null,
      };
      const respuesta = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${TABLA}`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(cuerpo),
      });
      // 409 = ya estaba en el servidor (reintento): también cuenta como enviado
      if (respuesta.ok || respuesta.status === 409) {
        p.estado = "enviado";
        await guardarPunto(p);
        registrar(`Enviado ${p.id.slice(0, 8)}`);
        await refrescar();
      } else {
        registrar(`Falló el envío (${respuesta.status}). Se reintentará.`);
        break;
      }
    }
  } catch (error) {
    registrar("Error de red al enviar: " + error.message + ". Se reintentará.");
  }
  enviando = false;
  await refrescar();
}

// ---------- Respaldo ----------
async function exportarRespaldo() {
  const puntos = await todosLosPuntos();
  const salida = [];
  for (const p of puntos) {
    salida.push({ ...p, foto: p.foto ? await blobABase64(p.foto) : null });
  }
  const archivo = new Blob([JSON.stringify(salida, null, 1)], { type: "application/json" });
  const enlace = document.createElement("a");
  enlace.href = URL.createObjectURL(archivo);
  enlace.download = `respaldo_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`;
  enlace.click();
  registrar(`Respaldo exportado: ${puntos.length} puntos`);
}

// ---------- Arranque ----------
async function iniciar() {
  try {
    bd = await abrirBD();
  } catch (error) {
    registrar("ERROR: no se pudo abrir el guardado del celular: " + error.message);
    return;
  }
  $("btnGps").onclick = alLeerGps;
  $("btnGuardar").onclick = () => guardar(true);
  $("btnSinGps").onclick = () => guardar(false);
  $("btnEnviar").onclick = enviarPendientes;
  $("btnRespaldo").onclick = exportarRespaldo;
  $("btnBorrar").onclick = async () => {
    if (confirm("¿Borrar todos los puntos guardados en este celular?")) {
      await borrarTodo();
      registrar("Todo borrado");
      refrescar();
    }
  };
  const { url, key } = configuracion();
  $("cfgUrl").value = url;
  $("cfgKey").value = key;
  $("btnCfg").onclick = () => {
    localStorage.setItem("cfgUrl", $("cfgUrl").value.trim());
    localStorage.setItem("cfgKey", $("cfgKey").value.trim());
    registrar("Conexión guardada");
  };
  window.addEventListener("online", () => { pintarConexion(); registrar("Volvió la señal"); enviarPendientes(); });
  window.addEventListener("offline", () => { pintarConexion(); registrar("Se perdió la señal"); });
  pintarConexion();
  await refrescar();
  await pintarAlmacenamiento();
  registrar("Página lista (versión 2: espera el mejor GPS)");
  if (navigator.onLine) enviarPendientes();

  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("sw.js");
      registrar("Modo sin señal preparado");
    } catch (error) {
      registrar("No se pudo preparar el modo sin señal: " + error.message);
    }
  }
}
iniciar();
