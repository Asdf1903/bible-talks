/* =========================================================
   reading-loader.js
   Decide QUÉ lectura mostrar y se la pasa al lector (reader.js).

   - reading.html?id=abc  → la trae de Firestore
   - reading.html         → la lectura de prueba (assets/sample-reading.js)

   El público solo puede abrir lecturas publicadas (lo cuidan las reglas
   de Firestore). Neil e Isra, con sesión iniciada, también ven borradores:
   así funciona la vista previa del panel.

   Idiomas (assets/langs.js): si Neil subió traducciones, aquí se decide en
   cuál se abre (?lang=fr, la elección anterior, el idioma del celular, o el
   original) y el lector muestra el botón para cambiar de idioma.
   ========================================================= */
import { db, auth } from "./firebase.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { pickLang, inLang, studyLangs, originalLang, langNative, isRtl, rememberLang } from "./langs.js";

const params = new URLSearchParams(location.search);
const id = params.get("id");

// Arranca el lector con el estudio en un idioma.
// base = lo que no cambia con el idioma (id, sección, autor, fecha, foto)
// r = el documento completo (con translations) · lang = el idioma elegido
function startIn(base, r, lang, onLang) {
  const t = inLang(r, lang);
  const langs = studyLangs(r);
  window.BibleReader.onLang = onLang; // el lector lo llama al elegir otro idioma
  window.BibleReader.start(Object.assign({}, base, {
    title: t.title,
    subtitle: t.subtitle,
    bodyHtml: t.bodyHtml,
    audio: t.audio,               // la voz de Neil EN ESE idioma, si ya se grabó
    lang: t.lang,
    original: t.lang === originalLang(r),
    dir: isRtl(t.lang) ? "rtl" : "ltr",
    langs: langs.length > 1 ? langs.map((code) => ({ code, name: langNative(code) })) : []
  }));
}

// Convierte una fecha de Firestore en "2026-11-15"
function isoDate(ts) {
  const d = ts && ts.toDate ? ts.toDate() : new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
}

// Traducciones que Neil había subido como estudios sueltos y que se juntaron dentro de
// su estudio en inglés (página de una sola vez admin/merge.js, ya borrada; 2026-12-12): site/merged = { idViejo: { to, lang } }.
// Un enlace viejo ya compartido abre el estudio nuevo en ese idioma.
async function goToMerged() {
  try {
    const m = await getDoc(doc(db, "site", "merged"));
    const to = m.exists() && m.data()[id];
    if (!to || !to.to) return false;
    location.replace("reading.html?id=" + encodeURIComponent(to.to) + "&lang=" + encodeURIComponent(to.lang || ""));
    return true;
  } catch (e) {
    return false;
  }
}

function showMissing() {
  document.getElementById("pages").innerHTML =
    '<div class="reading-missing"><h1>Reading not found</h1>' +
    "<p>This reading may have been moved, or it is not published yet.</p>" +
    '<p><a href="index.html">Go to the home page</a></p></div>';
  document.querySelector(".pager").hidden = true;
}

// Vista previa del panel (reading.html?preview=1, dentro de un iframe):
// la lectura no viene de Firestore, la manda el panel tal como está en el editor.
// El idioma que Neil eligió en la vista previa se guarda en sessionStorage
// (el panel también lo pone al agregar una traducción).
function previewMode() {
  window.addEventListener("message", (e) => {
    if (e.origin !== location.origin || !e.data || e.data.type !== "bt-preview") return;
    const r = e.data.reading;
    let wanted = "";
    try { wanted = sessionStorage.getItem("bt-preview-lang") || ""; } catch (err) {}
    const lang = studyLangs(r).includes(wanted) ? wanted : originalLang(r);
    startIn(r, r, lang, (code) => {
      try { sessionStorage.setItem("bt-preview-lang", code); } catch (err) {}
      location.reload(); // el panel vuelve a mandar el estudio, ya en ese idioma
    });
  }, { once: true });
  window.parent.postMessage({ type: "bt-preview-ready" }, location.origin);
}

async function load() {
  if (new URLSearchParams(location.search).get("preview") && window.parent !== window) {
    previewMode();
    return;
  }
  if (!id) {
    window.BibleReader.start(window.SAMPLE_READING);
    return;
  }

  // Esperar a saber si hay sesión iniciada (para la vista previa de borradores)
  await auth.authStateReady();

  let snap;
  try {
    snap = await getDoc(doc(db, "readings", id));
  } catch (e) {
    // "permission-denied" = no está publicada y no eres Neil/Isra
    if (!(await goToMerged())) showMissing();
    return;
  }
  if (!snap.exists()) { if (!(await goToMerged())) showMissing(); return; }

  const r = snap.data();
  const base = {
    id: snap.id,
    category: r.category,
    author: typeof r.author === "string" ? r.author : "Neil Whatmough", // "" = anónimo
    publishedAt: isoDate(r.publishAt),
    pdfUrl: r.pdfUrl || null
  };
  // Cambiar de idioma = la misma página con ?lang=fr (así el enlace que se comparte
  // ya abre en ese idioma). replace: el botón "atrás" no pasa por cada idioma.
  startIn(base, r, pickLang(r, params.get("lang")), (code) => {
    rememberLang(code);
    const url = new URL(location.href);
    url.searchParams.set("lang", code);
    location.replace(url.href);
  });

  // Vista previa de un borrador: aviso que también sirve para regresar al panel.
  // (Dentro del "celular" del panel no hace falta: ahí ya están los botones.)
  if (r.status !== "published" && window.self === window.top) {
    const banner = document.createElement("a");
    banner.className = "preview-banner";
    banner.href = "admin/#study/" + encodeURIComponent(snap.id); // el panel abre este estudio
    banner.textContent = "Preview · not published yet · ‹ Back to the desk";
    document.body.appendChild(banner);
  }
}

load();
