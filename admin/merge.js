/* =========================================================
   merge.js: limpieza de UNA SOLA VEZ (2026-12-12)
   Antes de que existieran los idiomas, Neil subió cada traducción como un
   estudio aparte, y algunos estudios los subió dos veces. Esta página:
     1. mete cada traducción suelta DENTRO de su estudio en inglés
        (translations.{fr,es,pt,ar}), con su voz si ya estaba grabada;
     2. manda a la papelera los repetidos y los que venían mal;
     3. marca los que Neil quiere en dos secciones (alsoIn).
   Lo decidió Neil con Isra el 2026-12-12 (ver BITACORA.md).

   Nada se borra: lo que sale va a la papelera del panel (se puede regresar).
   Antes de cambiar un estudio se guarda una copia en su historial (versions).
   Los enlaces viejos de un estudio que se juntó llevan al nuevo
   (site/merged, lo lee assets/reading-loader.js).
   Se puede abrir otra vez sin peligro: lo que ya está hecho se salta.
   Cuando todo quede bien, este archivo y merge.html se pueden borrar.
   ========================================================= */
import { auth, db, ENV } from "../assets/firebase.js";
import {
  doc, getDoc, updateDoc, setDoc, addDoc, collection, serverTimestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";

// ---------- El plan (IDs de los estudios en Firestore) ----------
// join:  { into: estudio en inglés, from: estudio suelto, lang, fromTranslation?: tomar
//          la traducción que ya traía adentro, fixTitle?: quitar algo del título }
// trash: { id, why }
// also:  { id, sections: [...] }   (que salga también en esas secciones)
const PLAN = [
  { group: "Repetidos: salen en dos secciones", ops: [
    { type: "also",  id: "IvyXbof3HyT1sYJV20Ac", sections: ["good-news"], label: "The Normal Christian Life (Doctrine) → también en Good News" },
    { type: "trash", id: "KEKDNoce5LfqNdzgTcSC", label: "The Normal Christian Life (copia en Good News)" },
    { type: "also",  id: "UNNkI952Qhifh0a3wCyO", sections: ["good-news"], label: "Thy Kingdom Come (Prophecy) → también en Good News" },
    { type: "trash", id: "mvh14QzyB1g5heSIfxKm", label: "Thy Kingdom Come (copia en Good News, sin subtítulo ni voz)" }
  ]},
  { group: "Repetidos: el incompleto a la papelera", ops: [
    { type: "trash", id: "eiKqpC7HfvTev6pzkcn5", label: "Jesus Saves (copia vieja, sin voz ni últimas correcciones)" },
    { type: "trash", id: "ayrGsnfXXP5O6MFDP3K6", label: "Patrick en francés (suelto; ya está dentro del español)" }
  ]},
  { group: "Venían mal: a la papelera", ops: [
    { type: "trash", id: "88jSQHw6UX8mwSIK6ISx", label: "A Vida Cristã Normal (portugués con el primer párrafo en español)" }
  ]},
  { group: "God's Heart", ops: [
    { type: "join", into: "K5KnYtAKyj6NbvV9mbrA", from: "3UO3WzwfdJ8C35apAhOe", lang: "es", label: "Español (Corazón de Dios)" },
    { type: "join", into: "K5KnYtAKyj6NbvV9mbrA", from: "SglxtuuJNnhO4YRuF9Ls", lang: "fr", label: "Francés (Le Coeur de Dieu)" },
    { type: "join", into: "K5KnYtAKyj6NbvV9mbrA", from: "feotiFN5msbpQHM8H61g", lang: "pt", label: "Portugués (Coração de Deus)" }
  ]},
  { group: "Jesus Saves", ops: [
    { type: "join", into: "qbSmb9SMXekKdOywxNkO", from: "YYcQKextIXMSMBFoT76k", lang: "fr", label: "Francés (Jésus sauve)" },
    { type: "join", into: "qbSmb9SMXekKdOywxNkO", from: "oedRkl2cMWsmlO1hQxPo", lang: "es", label: "Español (Jesús salva; se quita “(Spanish)” del título)", fixTitle: /\s*\(Spanish\)\s*/i },
    { type: "join", into: "qbSmb9SMXekKdOywxNkO", from: "Mq60lLY5ajJMI3g7ur5j", lang: "pt", label: "Portugués (Jesus salva)" },
    { type: "join", into: "qbSmb9SMXekKdOywxNkO", from: "tfPMBvdEfWmeLOe5Co4X", lang: "ar", label: "Árabe (يسوع يخلص), con su voz" }
  ]},
  { group: "Patrick", ops: [
    { type: "join", into: "GLD8ZFudtRTO86dAyFg7", from: "uObB7VSBAFDuK5DSIIsr", lang: "es", label: "Español (Un puñado de harina fina), con su voz" },
    { type: "join", into: "GLD8ZFudtRTO86dAyFg7", from: "uObB7VSBAFDuK5DSIIsr", lang: "fr", fromTranslation: "fr", label: "Francés (el que ya venía dentro del español)" },
    { type: "join", into: "GLD8ZFudtRTO86dAyFg7", from: "GsPw4YjSplc1SzVVtMWg", lang: "pt", label: "Portugués (Uma pequena quantidade de farinha fina)" }
  ]},
  { group: "The Normal Christian Life", ops: [
    { type: "join", into: "IvyXbof3HyT1sYJV20Ac", from: "PbtiOmKUzkSZmau0JiwE", lang: "es", label: "Español (La Vida Cristiana Normal), con su voz" }
  ]},
  { group: "Israel in the Land", ops: [
    { type: "join", into: "aDwNiL6FkrgceUnIwTRu", from: "kihHdVB7imTyJfyti7Gi", lang: "pt", label: "Portugués (Israel — de volta à “Terra”)" }
  ]},
  { group: "Found by God", ops: [
    { type: "join", into: "gPXi49KVfbtQnHPxSkMO", from: "5fMISIRQh6DeTJUmfWt5", lang: "fr", label: "Francés (Retrouvé par Dieu)" }
  ]},
  // El árabe de "God is loving & merciful": el ARCHIVO se llama "Jesus' Death Resurrection",
  // pero el título y el texto sí son de "God is loving & merciful". Neil elige una de las dos.
  { group: "God is Loving & Merciful (árabe): elige UNA", pick: true, ops: [
    { type: "join",  into: "4GrbN7h9R5ZOrz830wYs", from: "vMhnPZ3KpJrHTXUzPOb8", lang: "ar", off: true, label: "Juntarlo como su traducción al árabe (el texto sí corresponde), con su voz" },
    { type: "trash", id: "vMhnPZ3KpJrHTXUzPOb8", off: true, label: "Mandarlo a la papelera" }
  ]}
];

// ---------- Ayudantes ----------
const $ = (id) => document.getElementById(id);
const cache = {};
async function read(id, fresh) {
  if (fresh || !cache[id]) {
    const s = await getDoc(doc(db, "readings", id));
    cache[id] = s.exists() ? s.data() : null;
  }
  return cache[id];
}
function log(text, kind) {
  const li = document.createElement("li");
  li.textContent = text;
  if (kind) li.className = kind;
  $("log").appendChild(li);
}
const stamp = () => ({ updatedAt: serverTimestamp(), updatedBy: auth.currentUser.uid });

// Copia en el historial, igual que el panel (keepOldVersion en admin.js)
async function keepVersion(id, old) {
  const tr = {};
  Object.keys(old.translations || {}).forEach((k) => {
    const t = old.translations[k];
    tr[k] = { title: t.title || "", subtitle: t.subtitle || "", bodyHtml: t.bodyHtml || "", sourceName: t.sourceName || "" };
  });
  await addDoc(collection(db, "readings", id, "versions"), {
    lang: old.lang || "en", translations: tr,
    title: old.title || "", subtitle: old.subtitle || "", bodyHtml: old.bodyHtml || "",
    category: old.category || "", sourceName: old.sourceName || "", status: old.status || "",
    savedAt: serverTimestamp(), savedBy: auth.currentUser.uid
  });
}

// ¿La voz grabada sigue sirviendo con este texto e idioma? (misma "huella")
function voiceStillFits(t, lang) {
  if (!t.audio || !t.audio.fingerprint || !window.SpokenText) return null;
  const scr = SpokenText.script({ title: t.title, subtitle: t.subtitle, bodyHtml: t.bodyHtml, lang });
  return SpokenText.fingerprint(scr.blocks.join("\n")) === t.audio.fingerprint;
}

async function trash(id, extra) {
  await updateDoc(doc(db, "readings", id), Object.assign(
    { status: "trashed", trashedAt: serverTimestamp() }, extra || {}, stamp()));
  cache[id] = Object.assign({}, cache[id], { status: "trashed" });
}

// ---------- Cada tipo de operación ----------
async function doTrash(op) {
  const r = await read(op.id, true);
  if (!r) return log("No existe: " + op.label, "warn");
  if (r.status === "trashed") return log("Ya estaba en la papelera: " + op.label, "skip");
  await trash(op.id);
  log("A la papelera: " + op.label, "ok");
}

async function doAlso(op) {
  const r = await read(op.id, true);
  if (!r) return log("No existe: " + op.label, "warn");
  if (op.sections.every((s) => (r.alsoIn || []).includes(s))) return log("Ya estaba: " + op.label, "skip");
  await updateDoc(doc(db, "readings", op.id), Object.assign({ alsoIn: arrayUnion(...op.sections) }, stamp()));
  log("Hecho: " + op.label, "ok");
}

const mergedMap = {}; // estudio suelto → { to, lang } (para site/merged)

async function doJoin(op) {
  const base = await read(op.into, true);
  const src = await read(op.from, true);
  if (!base || !src) return log("Falta un estudio: " + op.label, "warn");
  if (base.translations && base.translations[op.lang]) return log("Ya tenía " + op.lang.toUpperCase() + ": " + op.label, "skip");
  if (src.status === "trashed" && !op.fromTranslation) return log("El suelto ya está en la papelera (¿ya se juntó?): " + op.label, "skip");

  // De dónde sale el texto: el estudio suelto, o una traducción que él ya traía adentro
  const t = op.fromTranslation ? (src.translations || {})[op.fromTranslation] : src;
  if (!t) return log("No encontré el texto: " + op.label, "warn");
  const entry = {
    title: op.fixTitle ? String(t.title || "").replace(op.fixTitle, " ").trim() : (t.title || ""),
    subtitle: t.subtitle || "",
    bodyHtml: t.bodyHtml || "",
    words: t.words || 0,
    sourceName: t.sourceName || "",
    audio: t.audio || null
  };

  await keepVersion(op.into, base);
  await updateDoc(doc(db, "readings", op.into), Object.assign({
    ["translations." + op.lang]: entry,
    lang: base.lang || "en"
  }, stamp()));
  cache[op.into] = null;

  let voice = "";
  const fits = voiceStillFits(entry, op.lang);
  if (fits === true) voice = " · voz conservada ✓";
  if (fits === false) voice = " · la voz hay que grabarla otra vez en el panel";
  log("Juntado: " + op.label + voice, "ok");

  if (!op.fromTranslation) mergedMap[op.from] = { to: op.into, lang: op.lang };
}

// Los sueltos que se juntaron van a la papelera DESPUÉS de copiar todo lo que traían
// (Patrick en español trae también el francés: primero se copian los dos).
async function trashJoined() {
  for (const [from, m] of Object.entries(mergedMap)) {
    const r = await read(from, true);
    if (r && r.status !== "trashed") {
      await trash(from, { mergedInto: m.to, mergedLang: m.lang });
      log("Suelto a la papelera (ya vive dentro de su estudio): " + (r.title || from), "ok");
    }
  }
  if (Object.keys(mergedMap).length) {
    await setDoc(doc(db, "site", "merged"), mergedMap, { merge: true });
    log("Enlaces viejos → estudio nuevo: listo (" + Object.keys(mergedMap).length + ").", "ok");
  }
}

// ---------- Pantalla ----------
function paintPlan() {
  const box = $("plan");
  PLAN.forEach((g, gi) => {
    const sec = document.createElement("fieldset");
    const leg = document.createElement("legend");
    leg.textContent = g.group;
    sec.appendChild(leg);
    g.ops.forEach((op, oi) => {
      const label = document.createElement("label");
      const input = document.createElement("input");
      input.type = g.pick ? "radio" : "checkbox";
      input.name = g.pick ? "pick" + gi : "";
      input.checked = !op.off;
      input.dataset.g = gi;
      input.dataset.o = oi;
      const span = document.createElement("span");
      span.textContent = op.label;
      label.append(input, span);
      sec.appendChild(label);
    });
    if (g.pick) {
      const none = document.createElement("label");
      none.innerHTML = '<input type="radio" checked><span>Todavía no (dejarlo como está)</span>';
      none.querySelector("input").name = "pick" + gi;
      sec.appendChild(none);
    }
    box.appendChild(sec);
  });
}

async function run() {
  $("runBtn").disabled = true;
  $("log").innerHTML = "";
  const chosen = [...document.querySelectorAll("#plan input[data-g]:checked")]
    .map((i) => PLAN[+i.dataset.g].ops[+i.dataset.o]);
  try {
    // Primero copiar (juntar y secciones), al final mandar a la papelera
    for (const op of chosen.filter((o) => o.type === "also")) await doAlso(op);
    for (const op of chosen.filter((o) => o.type === "join")) await doJoin(op);
    await trashJoined();
    for (const op of chosen.filter((o) => o.type === "trash")) await doTrash(op);
    log("Terminado. Revisa el sitio y el panel.", "ok");
  } catch (e) {
    console.error(e);
    log("Se detuvo por un error: " + (e.message || e) + ". Lo hecho hasta aquí ya quedó guardado; puedes volver a darle (se salta lo hecho).", "warn");
  }
  $("runBtn").disabled = false;
}

(async function start() {
  await auth.authStateReady();
  $("env").textContent = ENV === "real" ? "Proyecto REAL (bible-talks-ee75e)" : "Proyecto de PRUEBA: aquí no están los estudios de Neil";
  if (!auth.currentUser) {
    $("who").innerHTML = 'No has entrado. <a href="./">Entra al panel</a> y vuelve a esta página.';
    return;
  }
  $("who").textContent = "Entraste como " + (auth.currentUser.displayName || "admin") + ".";
  paintPlan();
  $("runBtn").hidden = false;
  $("runBtn").addEventListener("click", () => {
    if (confirm("¿Hacer todo lo marcado? Lo que sale va a la papelera (se puede regresar).")) run();
  });
})();
