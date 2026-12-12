/* =========================================================
   admin.js: la lógica del panel de Neil
   Qué hace, en orden:
     1. Datos fijos (secciones, libros) y fechas
     2. Entrar con Google y revisar que la cuenta tenga permiso (colección `admins`)
     3. Navegación: barra lateral + direcciones (#home, #studies, #study/abc…)
     4. Home, My studies y Bin (listas tipo Drive, menú ⋮)
     5. Nuevo estudio, paso 1: idiomas + un Word por idioma (arrastrando o eligiendo)
     6. Editor, paso 2: datos a la izquierda + vista previa en vivo a la derecha
     7. Guardar, publicar, quitar del sitio, papelera, historial
     8. Messages: lo que la gente manda desde Contact
     9. Site pages: la cinta de la portada (qué se ve, qué sigue, ajustes)
    10. QR code: el código del sitio para imprimir (una hoja grande o 8 tarjetitas)
   Sin fotos en los estudios: Neil no quiere imágenes (2026-12-12).
   Los datos se guardan en Firestore, colección `readings`.
   ========================================================= */
import { auth, db, ENV } from "../assets/firebase.js";
import {
  GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  doc, getDoc, setDoc, updateDoc, addDoc, collection, query, orderBy, limit, getDocs,
  serverTimestamp, Timestamp
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-firestore.js";
import { planSlides, upcomingChanges, upcomingVerses, verseList, safeLink } from "../assets/ribbon.js";
import { VERSES } from "../assets/verses.js";
import { sectionIcon, inSection } from "../assets/sections.js";
import { plan as voicePlan, getCredits, makeAudio, saveAudio, voiceMessage } from "./voice.js";
import { LANGS, langName, guessLang, studyLangs, flagUrl } from "../assets/langs.js";

const $ = (id) => document.getElementById(id);

/* ---------- 1. Datos fijos ---------- */

const CATEGORIES = [
  { id: "good-news",   name: "Good News",   biblical: false, about: "Stories from my life and what they taught me" },
  { id: "doctrine",    name: "Doctrine",    biblical: false, about: "Teachings about people and how to live as a Christian" },
  { id: "bible-study", name: "Bible Study", biblical: true,  about: "A book, chapter or verses of the Bible, explained" },
  { id: "prophecy",    name: "Prophecy",    biblical: true,  about: "Revelation, Daniel, Isaiah, Ezekiel, Matthew 24…" }
];

const BOOKS = ["Genesis", "Exodus", "Leviticus", "Numbers", "Deuteronomy", "Joshua", "Judges", "Ruth",
  "1 Samuel", "2 Samuel", "1 Kings", "2 Kings", "1 Chronicles", "2 Chronicles", "Ezra", "Nehemiah",
  "Esther", "Job", "Psalms", "Proverbs", "Ecclesiastes", "Song of Solomon", "Isaiah", "Jeremiah",
  "Lamentations", "Ezekiel", "Daniel", "Hosea", "Joel", "Amos", "Obadiah", "Jonah", "Micah", "Nahum",
  "Habakkuk", "Zephaniah", "Haggai", "Zechariah", "Malachi",
  "Matthew", "Mark", "Luke", "John", "Acts", "Romans", "1 Corinthians", "2 Corinthians", "Galatians",
  "Ephesians", "Philippians", "Colossians", "1 Thessalonians", "2 Thessalonians", "1 Timothy",
  "2 Timothy", "Titus", "Philemon", "Hebrews", "James", "1 Peter", "2 Peter", "1 John", "2 John",
  "3 John", "Jude", "Revelation"];

const catName = (id) => (CATEGORIES.find((c) => c.id === id) || {}).name || "";

/* Estado */
let user = null;
let allStudies = [];    // todos los estudios: [{ id, data, st }]
let study = null;       // el que está abierto en el editor
let savedSnapshot = ""; // cómo estaba el editor la última vez que se guardó (para saber si hay cambios)
let studiesTab = "published"; // pestaña de My studies (la que más usa Neil va primero)
let studiesSection = null;    // carpeta abierta: null = ver las 4 carpetas · "all" = todas juntas · o una sección
const NEIL = "Neil Whatmough";
let justSaved = null;   // lo que se acaba de publicar o guardar: Home lo enseña arriba ({ id, kind })
let focusVoice = false; // al abrir un estudio desde "Record it in Neil's voice", ir directo a la tarjeta de la voz

/* ---------- Fechas ---------- */

const pad = (n) => String(n).padStart(2, "0");
const isoOf = (d) => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
const todayIso = () => isoOf(new Date());
const tsToIso = (ts) => isoOf(ts && ts.toDate ? ts.toDate() : new Date());
const millis = (ts) => (ts && ts.toMillis ? ts.toMillis() : 0);

function niceDate(iso, long) {
  return new Date(iso + "T12:00:00").toLocaleDateString("en-US", long
    ? { weekday: "long", month: "long", day: "numeric", year: "numeric" }
    : { month: "short", day: "numeric", year: "numeric" });
}

// Fecha elegida → cuándo sale de verdad:
// hoy (o antes) = ahora mismo (hora del servidor); otro día = ese día a las 6 de la mañana
function publishMoment(iso) {
  if (iso <= todayIso()) return serverTimestamp();
  return Timestamp.fromDate(new Date(iso + "T06:00:00"));
}

function statusOf(r) {
  if (r.status === "published") {
    const when = r.publishAt && r.publishAt.toDate ? r.publishAt.toDate() : new Date();
    return when > new Date() ? { key: "scheduled", label: "Coming up" } : { key: "published", label: "On the website" };
  }
  if (r.status === "trashed") return { key: "trashed", label: "In the bin" };
  return { key: "draft", label: "Draft" };
}

/* ---------- Avisos cortos ("Published ✓") ---------- */

let toastTimer = null;
function toast(text, link) {
  const t = $("toast");
  t.textContent = text;
  if (link) {
    const a = document.createElement("a");
    a.href = link.href;
    a.target = "_blank";
    a.rel = "noopener";
    a.textContent = link.text;
    t.appendChild(a);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 6000);
}

/* ---------- Tema claro / oscuro ---------- */
// Se guarda en "bt-theme", el mismo que usa el lector: así la vista previa
// y el sitio público también se ven en el tema que Neil eligió.
const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

function isDarkNow() {
  const forced = document.documentElement.dataset.theme;
  return forced ? forced === "dark" : systemDark.matches;
}

function paintThemeButton() {
  const dark = isDarkNow();
  document.body.classList.toggle("is-light", !dark);
  const label = dark ? "Switch to light theme" : "Switch to dark theme";
  $("themeBtn").setAttribute("aria-label", label);
  $("themeBtn").title = label;
}

$("themeBtn").addEventListener("click", () => {
  const next = isDarkNow() ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem("bt-theme", next); } catch (e) { /* sin memoria: igual cambia ahora */ }
  paintThemeButton();
  if (document.body.dataset.view === "study") refreshPreview(true); // que la vista previa también cambie
});
systemDark.addEventListener("change", paintThemeButton);
paintThemeButton();

/* ---------- 2. Entrar ---------- */

if (ENV === "test") $("envBadge").hidden = false;

function showGate(name) {
  $("gate").hidden = false;
  $("app").hidden = true;
  ["loading", "signin", "noaccess"].forEach((n) => { $("gate-" + n).hidden = n !== name; });
}

$("signInBtn").addEventListener("click", async () => {
  $("signInError").hidden = true;
  try {
    await signInWithPopup(auth, new GoogleAuthProvider());
  } catch (e) {
    if (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request") return;
    $("signInError").textContent = "Something went wrong signing in. Please try again.";
    $("signInError").hidden = false;
    console.error(e);
  }
});

$("signOutBtn").addEventListener("click", () => {
  if (isDirty() && !confirm("You have changes that are not saved. Sign out anyway?")) return;
  signOut(auth);
});
$("noAccessSignOut").addEventListener("click", () => signOut(auth));

$("copyUidBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("uidBox").textContent);
    $("copyUidBtn").textContent = "Copied ✓";
  } catch (e) { /* si no se puede copiar, el número se puede seleccionar a mano */ }
});

onAuthStateChanged(auth, async (u) => {
  user = u;
  if (!u) { showGate("signin"); return; }

  let allowed = false;
  try {
    allowed = (await getDoc(doc(db, "admins", u.uid))).exists();
  } catch (e) {
    console.error(e);
  }
  if (!allowed) {
    $("noAccessEmail").textContent = u.email || "";
    $("uidBox").textContent = u.uid;
    showGate("noaccess");
    return;
  }

  const first = (u.displayName || "").split(" ")[0];
  const hour = new Date().getHours();
  const part = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  $("greeting").textContent = part + (first ? ", " + first : "");

  $("gate").hidden = true;
  $("app").hidden = false;
  await refreshStudies();
  route();
  refreshMessages(); // para el numerito de mensajes nuevos en el menú
});

/* ---------- 3. Navegación ---------- */
// La dirección dice qué cuarto se ve:
//   #home · #studies (= On the website) · #studies/<pestaña> (4 carpetas)
//   #studies/<pestaña>/<sección o all> (dentro de una carpeta)
//   #bin · #messages · #messages/archived · #site (Site pages) · #qr (QR para imprimir)
//   #study/<id> (un estudio) · #new (el que se acaba de subir, aún sin guardar)

let currentHash = "";
let ignoreHash = false;

function showView(name) {
  document.querySelectorAll(".view").forEach((v) => { v.hidden = v.id !== "view-" + name; });
  document.querySelectorAll("[data-nav]").forEach((a) => {
    a.classList.toggle("on", a.dataset.nav === name || (name === "study" && a.dataset.nav === "studies"));
  });
  document.body.dataset.view = name;
  closeMenu();
  closePop();
  $("main").scrollTo(0, 0); // la hoja de estudios es la que hace scroll
}

async function route() {
  const h = location.hash.slice(1) || "home";
  const [room, arg, sub] = h.split("/");

  if (room === "studies") {
    // #studies/<pestaña>/<carpeta>   ej. #studies/published/good-news · #studies/draft/all
    studiesTab = ["published", "scheduled", "draft", "all"].includes(arg) ? arg : "published";
    studiesSection = sub === "all" || CATEGORIES.some((c) => c.id === sub) ? sub : null;
    showView("studies");
    paintStudies();
  } else if (room === "qr") {
    showView("qr");
    paintQr();
  } else if (room === "bin") {
    showView("bin");
    paintBin();
  } else if (room === "site") {
    showView("site");
    await loadSiteConfig(); // lo que Neil haya guardado (versículos, estudio fijo, aviso)
    paintSite();
  } else if (room === "messages") {
    msgTab = arg === "archived" ? "archived" : "inbox";
    showView("messages");
    paintMessages();
    await refreshMessages(); // trae los más nuevos
    paintMessages();
  } else if (room === "study" && arg) {
    const id = decodeURIComponent(arg);
    if (!study || study.id !== id) {
      try {
        const snap = await getDoc(doc(db, "readings", id));
        if (!snap.exists()) { location.replace("#studies"); return; }
        loadStudy(snap.id, snap.data());
      } catch (e) {
        console.error(e);
        location.replace("#studies");
        return;
      }
    }
    showView("study");
    paintEditor();
  } else if (room === "new" && study && !study.id) {
    showView("study");
    paintEditor();
  } else {
    showView("home");
    paintHome();
  }
  if (room && room !== "home") justSaved = null; // el aviso de "Published" solo se ve al llegar a Home
  if (focusVoice && room === "study") {
    focusVoice = false;
    $("voiceCard").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  currentHash = location.hash;
}

window.addEventListener("hashchange", () => {
  if (ignoreHash) { ignoreHash = false; return; }
  // Salir del editor con cambios sin guardar: preguntar primero
  if (document.body.dataset.view === "study" && isDirty() &&
      !confirm("You have changes that are not saved. Leave without saving?")) {
    ignoreHash = true;
    location.hash = currentHash;
    return;
  }
  if (!location.hash.startsWith("#study/") && location.hash !== "#new") {
    study = null; // al salir del editor se olvida el estudio abierto
    resetVoice();
  }
  route();
});

window.addEventListener("beforeunload", (e) => {
  if (isDirty()) { e.preventDefault(); e.returnValue = ""; }
});

// Menú ☰ en celular
function closeMenu() {
  document.body.classList.remove("menu-open");
  $("scrim").hidden = true;
  $("menuToggle").setAttribute("aria-expanded", "false");
}
$("menuToggle").addEventListener("click", () => {
  const open = !document.body.classList.contains("menu-open");
  document.body.classList.toggle("menu-open", open);
  $("scrim").hidden = !open;
  $("menuToggle").setAttribute("aria-expanded", String(open));
});
$("scrim").addEventListener("click", closeMenu);

/* ---------- 4. Listas ---------- */

async function refreshStudies() {
  try {
    const snap = await getDocs(query(collection(db, "readings"), orderBy("updatedAt", "desc"), limit(500)));
    allStudies = snap.docs.map((d) => ({ id: d.id, data: d.data(), st: statusOf(d.data()) }));
  } catch (e) {
    console.error(e);
  }
  const live = allStudies.filter((x) => x.st.key !== "trashed").length;
  const binned = allStudies.length - live;
  $("navStudiesCount").textContent = live || "";
  $("navBinCount").textContent = binned || "";
  publishUpcoming();
}

// "Coming soon" de la portada: el público no puede leer los estudios programados
// (las reglas los esconden hasta su fecha), así que el panel deja una lista pública
// solo con título, sección y fecha en site/upcoming. Se actualiza sola.
let lastUpcoming = null;
async function publishUpcoming() {
  const items = allStudies.filter((x) => x.st.key === "scheduled")
    .sort((p, q) => millis(p.data.publishAt) - millis(q.data.publishAt))
    .slice(0, 6)
    .map((x) => ({ title: x.data.title || "", category: x.data.category || "", date: tsToIso(x.data.publishAt) }));
  const json = JSON.stringify(items);
  if (json === lastUpcoming) return;
  try {
    await setDoc(doc(db, "site", "upcoming"), { items, updatedAt: serverTimestamp() });
    lastUpcoming = json;
  } catch (e) {
    console.error("site/upcoming:", e); // casi siempre: faltan las reglas nuevas en Firestore
  }
}

// Repinta lo que se esté viendo (después de mandar a la papelera, etc.)
async function refreshAndRepaint() {
  await refreshStudies();
  const v = document.body.dataset.view;
  if (v === "home") paintHome();
  if (v === "studies") paintStudies();
  if (v === "bin") paintBin();
}

const count = (key) => allStudies.filter((x) => x.st.key === key).length;

function headRow(kind) {
  const div = document.createElement("div");
  div.className = "file-row head" + (kind === "bin" ? " bin" : "");
  div.innerHTML = kind === "bin"
    ? "<span>Title</span><span>Section</span><span>Moved to the bin</span><span></span>"
    : "<span>Title</span><span>Section</span><span>Date</span><span>Status</span><span></span>";
  return div;
}

// Nombre de la sección con su puntito de color (cada sección tiene su color)
function paintSection(cell, id) {
  cell.textContent = "";
  if (!id) return;
  const dot = document.createElement("span");
  dot.className = "sec-dot sec-" + id;
  cell.append(dot, catName(id));
}

const KEBAB ='<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="5" r="1.6"/>' +
  '<circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="19" r="1.6"/></svg>';

// Un renglón tipo Drive: [W] Título | Sección | Fecha | Estado | ⋮
function fileRow(item) {
  const r = item.data;
  const row = document.createElement("div");
  row.className = "file-row";
  row.tabIndex = 0;
  row.innerHTML =
    '<div class="name"><span class="doc-icon" aria-hidden="true">W</span>' +
    '<div><strong></strong><span class="sub"></span></div></div>' +
    '<span class="cell c-section"></span><span class="cell c-date"></span>' +
    '<span><span class="chip"></span></span>' +
    '<button class="icon-btn" aria-label="More actions" aria-haspopup="menu">' + KEBAB + "</button>";
  const date = niceDate(tsToIso(r.publishAt));
  row.querySelector("strong").textContent = r.title || "(no title)";
  const langs = studyLangs(r);
  row.querySelector(".sub").textContent = [r.category, ...(r.alsoIn || [])].map(catName).join(" + ") + " · " + date +
    (langs.length > 1 ? " · " + langs.map((c) => c.toUpperCase()).join(" ") : ""); // traducciones
  paintSection(row.querySelector(".c-section"), r.category);
  row.querySelector(".c-date").textContent = date;
  const chip = row.querySelector(".chip");
  chip.textContent = item.st.label;
  chip.classList.add(item.st.key);

  const open = () => { location.hash = "#study/" + encodeURIComponent(item.id); };
  row.addEventListener("click", (e) => { if (!e.target.closest(".icon-btn")) open(); });
  row.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target === row) open(); });
  row.querySelector(".icon-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    openPop(e.currentTarget, rowActions(item));
  });
  return row;
}

// Lo que ofrece el menú ⋮ de cada estudio
function rowActions(item) {
  const open = () => { location.hash = "#study/" + encodeURIComponent(item.id); };
  const acts = [{ label: "Open", run: open }];
  if (item.st.key === "published") {
    acts.push({ label: "View on the website", run: () => window.open("../reading.html?id=" + encodeURIComponent(item.id), "_blank") });
  }
  acts.push({ label: "Use a corrected Word file", run: () => {
    // El selector de archivos se abre aquí mismo (el navegador solo lo deja abrir justo después de un clic);
    // cuando Neil elige el archivo, se abre el estudio con el texto nuevo.
    pendingReplace = item.id;
    $("replaceInput").click();
  } });
  acts.push("-");
  acts.push({ label: "Move to the bin", danger: true, run: () => moveToBin(item.id, item.data) });
  return acts;
}

/* Recién publicado: al darle Publish (o Save changes), el editor se cierra y Home
   enseña arriba lo que se acaba de subir, con "View it on the website" y, si falta,
   "Record it in Neil's voice". El renglón también se marca en Recently edited. */
function paintJustSaved() {
  const box = $("justSaved");
  const item = justSaved && allStudies.find((x) => x.id === justSaved.id);
  box.hidden = !item;
  if (!item) return;
  const r = item.data;
  const live = item.st.key === "published";
  const head = justSaved.kind === "changes" ? "Changes saved" : live ? "Published" : "All set";
  const line = live ? "is on the website now." : "will appear on the website on " + niceDate(tsToIso(r.publishAt), true) + ".";
  const langs = studyLangs(r);
  box.innerHTML = '<div class="just-text"><p class="just-head">✓ <span></span></p><p class="just-line"><strong></strong> <span></span></p>' +
    '<p class="small muted just-langs"></p></div><div class="just-actions"></div>' +
    '<button class="icon-btn just-close" type="button" aria-label="Close">' +
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
  box.querySelector(".just-head span").textContent = head;
  box.querySelector(".just-line strong").textContent = "“" + (r.title || "Untitled study") + "”";
  box.querySelector(".just-line span").textContent = line;
  box.querySelector(".just-langs").textContent = [r.category, ...(r.alsoIn || [])].map(catName).join(" + ") +
    (langs.length > 1 ? " · " + langs.map(langName).join(", ") : "");
  const acts = box.querySelector(".just-actions");
  if (live) {
    const view = document.createElement("a");
    view.className = "btn primary";
    view.href = "../reading.html?id=" + encodeURIComponent(item.id);
    view.target = "_blank";
    view.rel = "noopener";
    view.textContent = "View it on the website ↗";
    acts.appendChild(view);
  }
  const missing = voicesMissing(r);
  if (missing.length) {
    const rec = document.createElement("a");
    rec.className = "btn";
    rec.href = "#study/" + encodeURIComponent(item.id);
    rec.textContent = "Record it in Neil’s voice ›";
    rec.title = "Not recorded yet: " + missing.map(langName).join(", ");
    rec.addEventListener("click", () => { focusVoice = true; });
    acts.appendChild(rec);
  }
  box.querySelector(".just-close").addEventListener("click", () => { justSaved = null; paintHome(); });
}

// Los idiomas de un estudio que no tienen la voz de Neil al día (huella distinta o sin grabar)
function voicesMissing(r) {
  const orig = r.lang || guessLang(r.bodyHtml);
  return studyLangs(Object.assign({}, r, { lang: orig })).filter((code) => {
    const t = code !== orig && r.translations && r.translations[code];
    const reading = t
      ? { title: t.title || r.title || "Untitled study", subtitle: t.subtitle || "", bodyHtml: t.bodyHtml, lang: code }
      : { title: r.title || "Untitled study", subtitle: r.subtitle || "", bodyHtml: r.bodyHtml, lang: orig };
    const audio = t ? t.audio : r.audio;
    try { return !(audio && audio.url && audio.fingerprint === voicePlan(reading).fingerprint); }
    catch (e) { return false; } // si no se puede calcular, mejor no insistir
  });
}

function paintHome() {
  paintJustSaved();
  $("statPublished").textContent = count("published");
  $("statScheduled").textContent = count("scheduled");
  $("statDraft").textContent = count("draft");

  // El programado más cercano; si no hay, el último publicado
  const next = allStudies.filter((x) => x.st.key === "scheduled")
    .sort((p, q) => millis(p.data.publishAt) - millis(q.data.publishAt))[0];
  const last = allStudies.filter((x) => x.st.key === "published")
    .sort((p, q) => millis(q.data.publishAt) - millis(p.data.publishAt))[0];
  const pick = next || last;
  const box = $("nextUp");
  box.hidden = !pick;
  if (pick) {
    box.innerHTML = '<span class="next-label"></span><strong></strong><span class="muted"></span>' +
      '<a class="link next-open">Open ›</a>';
    box.querySelector(".next-label").textContent = next ? "Next study goes out" : "Nothing is scheduled. Last one published";
    box.querySelector("strong").textContent = niceDate(tsToIso(pick.data.publishAt), true);
    box.querySelector(".muted").textContent = "“" + pick.data.title + "”";
    box.querySelector("a").href = "#study/" + encodeURIComponent(pick.id);
  }

  const recent = allStudies.filter((x) => x.st.key !== "trashed").slice(0, 5);
  const list = $("recentList");
  list.innerHTML = "";
  if (recent.length) list.appendChild(headRow());
  recent.forEach((x) => {
    const row = fileRow(x);
    if (justSaved && x.id === justSaved.id) row.classList.add("just");
    list.appendChild(row);
  });
  $("recentEmpty").hidden = recent.length > 0;
}

/* My studies: primero 4 carpetas (una por sección); al abrir una, la lista.
   Cada pestaña (On the website, Drafts, Coming up, All) muestra sus propias
   carpetas: en "On the website" las carpetas solo traen lo publicado, etc.
   Si Neil escribe en el buscador, se salta las carpetas y busca en todo. */
const TAB_NAMES = { published: "On the website", draft: "Drafts", scheduled: "Coming up", all: "All" };

// Cada carpeta lleva el ícono de su sección (los mismos del sitio: assets/sections.js)

let sortBy = "new";
try { sortBy = localStorage.getItem("bt-admin-sort") || "new"; } catch (e) { /* sin memoria: el de siempre */ }

function sortItems(items) {
  const title = (x) => (x.data.title || "").toLowerCase();
  const by = {
    new: (p, q) => millis(q.data.publishAt) - millis(p.data.publishAt),
    old: (p, q) => millis(p.data.publishAt) - millis(q.data.publishAt),
    az: (p, q) => title(p).localeCompare(title(q)),
    za: (p, q) => title(q).localeCompare(title(p))
  };
  return items.sort(by[sortBy] || by.new);
}

function paintStudies() {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.dataset.tab === studiesTab));
  const live = allStudies.filter((x) => x.st.key !== "trashed");
  const n = (k) => (k ? "(" + k + ")" : "");
  $("tabCountAll").textContent = n(live.length);
  $("tabCountPublished").textContent = n(count("published"));
  $("tabCountScheduled").textContent = n(count("scheduled"));
  $("tabCountDraft").textContent = n(count("draft"));

  const inTab = live.filter((x) => studiesTab === "all" || x.st.key === studiesTab);
  const words = $("searchInput").value.trim().toLowerCase();
  const showFolders = !studiesSection && !words;

  // --- Las 4 carpetas ---
  const folders = $("folders");
  folders.hidden = !showFolders;
  folders.innerHTML = "";
  if (showFolders) {
    CATEGORIES.forEach((c) => {
      const k = inTab.filter((x) => inSection(x.data, c.id)).length;
      const a = document.createElement("a");
      a.className = "folder sec-" + c.id + (k ? "" : " is-empty");
      a.href = "#studies/" + studiesTab + "/" + c.id;
      a.innerHTML = '<span class="folder-icon">' + sectionIcon(c.id) + '</span>' +
        '<span class="folder-name"></span><span class="folder-count"></span>';
      a.querySelector(".folder-name").textContent = c.name;
      a.querySelector(".folder-count").textContent = k === 1 ? "1 study" : (k || "No") + " studies";
      folders.appendChild(a);
    });
    if (inTab.length) {
      const all = document.createElement("a");
      all.className = "folder-all link";
      all.href = "#studies/" + studiesTab + "/all";
      all.textContent = "See all " + inTab.length + " together ›";
      folders.appendChild(all);
    }
  }

  // --- La lista (dentro de una carpeta, o resultados de búsqueda) ---
  $("listBar").hidden = showFolders;
  $("pathTab").textContent = TAB_NAMES[studiesTab];
  $("pathBack").href = "#studies/" + studiesTab;
  $("pathHere").textContent = words ? "Search results"
    : studiesSection === "all" ? "All sections" : catName(studiesSection);
  $("sortInput").value = sortBy;

  const items = showFolders ? [] : sortItems(inTab.filter((x) =>
    (words || studiesSection === "all" || inSection(x.data, studiesSection)) &&
    (!words || ((x.data.title || "") + " " + (x.data.subtitle || "")).toLowerCase().includes(words))));

  const list = $("studiesList");
  list.innerHTML = "";
  if (items.length) list.appendChild(headRow());
  items.forEach((x) => list.appendChild(fileRow(x)));

  const empty = $("studiesEmpty");
  empty.hidden = showFolders ? inTab.length > 0 || live.length > 0 : items.length > 0;
  empty.textContent = words ? "No studies match your search."
    : !live.length ? "No studies yet. Click “New study” or drag a Word document here."
    : studiesTab === "scheduled" ? "Nothing here. To publish on a later date, open “Publish it on a later date” when you publish."
    : studiesTab === "draft" ? "No drafts here."
    : "Nothing in this folder yet.";
}

$("searchInput").addEventListener("input", paintStudies);
$("sortInput").addEventListener("change", () => {
  sortBy = $("sortInput").value;
  try { localStorage.setItem("bt-admin-sort", sortBy); } catch (e) { /* no pasa nada */ }
  paintStudies();
});

function paintBin() {
  const items = allStudies.filter((x) => x.st.key === "trashed")
    .sort((p, q) => millis(q.data.trashedAt) - millis(p.data.trashedAt));
  const list = $("binList");
  list.innerHTML = "";
  if (items.length) list.appendChild(headRow("bin"));
  items.forEach((x) => {
    const row = document.createElement("div");
    row.className = "file-row bin";
    row.innerHTML =
      '<div class="name"><span class="doc-icon" aria-hidden="true">W</span>' +
      '<div><strong></strong><span class="sub"></span></div></div>' +
      '<span class="cell c-section"></span><span class="cell c-date"></span>' +
      '<button class="btn small">Put it back</button>';
    const when = x.data.trashedAt ? niceDate(tsToIso(x.data.trashedAt)) : "";
    row.querySelector("strong").textContent = x.data.title || "(no title)";
    row.querySelector(".sub").textContent = catName(x.data.category);
    paintSection(row.querySelector(".c-section"), x.data.category);
    row.querySelector(".c-date").textContent = when;
    const back = row.querySelector("button");
    back.addEventListener("click", async () => {
      back.disabled = true;
      try {
        await updateDoc(doc(db, "readings", x.id), {
          status: "draft", trashedAt: null, updatedAt: serverTimestamp(), updatedBy: user.uid
        });
        toast("“" + x.data.title + "” is back in My studies, as a draft.");
        refreshAndRepaint();
      } catch (e) { console.error(e); back.disabled = false; }
    });
    list.appendChild(row);
  });
  $("binEmpty").hidden = items.length > 0;
}

async function moveToBin(id, r) {
  const onSite = r.status === "published";
  const msg = "Move “" + r.title + "” to the bin?" +
    (onSite ? " It will come off the website." : "") + " You can put it back later.";
  if (!confirm(msg)) return false;
  try {
    await updateDoc(doc(db, "readings", id), {
      status: "trashed", trashedAt: serverTimestamp(), updatedAt: serverTimestamp(), updatedBy: user.uid
    });
    toast("Moved to the bin.");
    await refreshAndRepaint();
    return true;
  } catch (e) {
    console.error(e);
    toast("It couldn’t be moved. Please try again.");
    return false;
  }
}

/* Menú ⋮ (uno solo para todo el panel) */
function openPop(anchor, actions) {
  const menu = $("popMenu");
  menu.innerHTML = "";
  actions.forEach((a) => {
    if (a === "-") { menu.appendChild(document.createElement("hr")); return; }
    const b = document.createElement("button");
    b.setAttribute("role", "menuitem");
    b.textContent = a.label;
    if (a.danger) b.className = "danger";
    b.addEventListener("click", () => { closePop(); a.run(); });
    menu.appendChild(b);
  });
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  menu.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + "px";
  menu.style.top = (r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4) + "px";
  menu.querySelector("button").focus();
}
function closePop() { $("popMenu").hidden = true; }
document.addEventListener("click", (e) => {
  if (!e.target.closest("#popMenu") && !e.target.closest("[aria-haspopup]")) closePop();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePop(); });
window.addEventListener("scroll", closePop, true);

/* ---------- 5. Nuevo estudio, paso 1: idiomas + un Word por idioma ---------- */

function newStudy() {
  return { id: null, category: "", title: "", subtitle: "", book: "", passage: "",
           bodyHtml: "", words: 0, sourceName: "", status: "draft", date: todayIso(),
           publishAt: null, warnings: [], author: NEIL, audio: null, alsoIn: [],
           lang: "en", translations: {} }; // idiomas: ver "Idiomas" más abajo
}

// Lee el Word. Devuelve { result } o { error } (un mensaje amable para Neil)
async function readWord(file) {
  const name = (file.name || "").toLowerCase();
  const saveAs = "<br>Please open it in Word, choose <strong>File → Save As</strong>, pick " +
    "<strong>Word Document (.docx)</strong>, and try again with the new file.";
  if (name.endsWith(".doc")) return { error: "This is an older Word file (.doc)." + saveAs };
  if (name.endsWith(".rtf")) return { error: "This file is saved as Rich Text (.rtf)." + saveAs };
  if (name.endsWith(".pdf")) return { error: "This is a PDF. Please choose the <strong>Word</strong> version " +
    "of this study (it keeps your bold, italics and underlines)." };
  if (!name.endsWith(".docx")) return { error: "Please choose a Word document (its name ends in .docx)." };
  try {
    const result = await window.WordToReading.convert(await file.arrayBuffer());
    return { result };
  } catch (e) {
    console.error(e);
    if (e.message === "EMPTY") return { error: "This document looks empty. Is it the right file?" };
    if (e.message === "TOO_BIG") return { error: "This document is too big for the website. Please send it to Israel." };
    return { error: "Sorry, this document couldn’t be read. Please send it to Israel." };
  }
}

/* La ventana "New study" (paso 1):
   1. Neil marca los idiomas en que tiene el estudio (se recuerda lo que eligió la
      última vez; la primera vez, solo English).
   2. Por cada idioma sale una caja con su bandera: ahí arrastra (o elige) ese Word.
      Si arrastra varios juntos (a la ventana o al panel), cada uno se va a la caja
      de su idioma (se adivina por el texto; si ese idioma no estaba marcado, se marca).
   3. "Continue" se prende cuando todas las cajas marcadas tienen su Word.
   El original es el inglés si está marcado (si no, el primero); los demás quedan
   como traducciones del mismo estudio (ver "Idiomas"). */
const MAIN_LANGS = ["en", "fr", "es", "pt", "ar"]; // los que usa Neil; los demás, en "More languages"
let newChosen = [];   // idiomas marcados, en el orden de LANGS
let newFiles = {};    // idioma → { name, result, guessed } (el Word ya leído)
let newErrors = {};   // idioma → mensaje (ese Word no se pudo usar)
let newTarget = null; // a qué caja va el archivo que se está eligiendo con la ventana de Windows
let newBusy = 0;      // cuántos Word se están leyendo

function loadChosenLangs() {
  try {
    const saved = JSON.parse(localStorage.getItem("bt-admin-langs") || "null");
    if (Array.isArray(saved) && saved.length) return saved.filter((c) => LANGS[c]);
  } catch (e) { /* sin memoria: solo inglés */ }
  return ["en"];
}
function setChosen(list) {
  newChosen = Object.keys(LANGS).filter((c) => list.includes(c)); // siempre en el mismo orden
  try { localStorage.setItem("bt-admin-langs", JSON.stringify(newChosen)); } catch (e) {}
}

function startNew() {
  if (isDirty() && !confirm("You have changes that are not saved. Start a new study anyway?")) return;
  newFiles = {};
  newErrors = {};
  newTarget = null;
  setChosen(loadChosenLangs());
  $("fileInput").value = "";
  $("fileError").hidden = true;
  $("fileWorking").hidden = true;
  $("pickerHint").hidden = true;
  // "More languages" abierto solo si ya hay alguno de esos marcado
  const extra = newChosen.some((c) => !MAIN_LANGS.includes(c));
  $("newLangs").classList.toggle("show-all", extra);
  $("moreLangsBtn").hidden = extra;
  closeMenu();
  paintNewLangs();
  paintNewDrops();
  if (!$("newDialog").open) $("newDialog").showModal();
}
$("newStudyBtn").addEventListener("click", startNew);

const flagImg = (code) => '<img class="flag" src="' + flagUrl(code) + '" alt="" width="28" height="21">';

// Las casillas de idioma, con su bandera
function paintNewLangs() {
  const box = $("newLangs");
  box.innerHTML = "";
  Object.keys(LANGS).forEach((code) => {
    const label = document.createElement("label");
    label.className = "lang-chip" + (MAIN_LANGS.includes(code) ? "" : " extra");
    label.innerHTML = '<input type="checkbox">' + flagImg(code) + "<span></span>";
    label.querySelector("span").textContent = langName(code);
    const input = label.querySelector("input");
    input.value = code;
    input.checked = newChosen.includes(code);
    input.addEventListener("change", () => {
      const next = input.checked ? [...newChosen, code] : newChosen.filter((c) => c !== code);
      if (!next.length) { input.checked = true; return; } // al menos un idioma
      setChosen(next);
      paintNewDrops();
    });
    box.appendChild(label);
  });
}
$("moreLangsBtn").addEventListener("click", () => {
  $("newLangs").classList.add("show-all");
  $("moreLangsBtn").hidden = true;
});

// Una caja por idioma marcado: vacía ("drag it here") o con su Word ya leído (✓)
function paintNewDrops() {
  const box = $("newDrops");
  box.innerHTML = "";
  newChosen.forEach((code) => {
    const f = newFiles[code];
    const drop = document.createElement("div");
    drop.className = "drop-box" + (f ? " done" : "");
    drop.tabIndex = 0;
    drop.setAttribute("role", "button");
    drop.dataset.lang = code;
    drop.innerHTML = '<div class="drop-box-head">' + flagImg(code) + "<strong></strong></div>" +
      '<p class="drop-box-text"></p><p class="drop-box-more small muted"></p><p class="drop-box-warn small" hidden></p>';
    drop.querySelector("strong").textContent = langName(code);
    const text = drop.querySelector(".drop-box-text"), more = drop.querySelector(".drop-box-more");
    const warn = drop.querySelector(".drop-box-warn");
    if (f) {
      text.textContent = "✓ " + f.name;
      more.textContent = "“" + (f.result.title || "No title") + "” · " +
        f.result.words.toLocaleString("en-US") + " words · Click to use a different file";
      // ¿El texto parece de otro idioma? (se adivina: puede fallar, por eso solo avisa)
      if (f.guessed !== code) {
        warn.textContent = "This looks like " + langName(f.guessed) + ". Is it the right file?";
        warn.hidden = false;
      }
    } else {
      text.innerHTML = "Drag the <strong>" + langName(code) + "</strong> Word document here";
      more.textContent = "or click to choose it";
    }
    if (newErrors[code]) {
      warn.innerHTML = newErrors[code];
      warn.hidden = false;
      warn.classList.add("error");
    }
    const choose = () => { newTarget = code; $("fileInput").click(); };
    drop.addEventListener("click", choose);
    drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } });
    // Arrastrar sobre una caja: ese Word va a ESA caja (si son varios, los demás se acomodan solos)
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove("over");
      $("newDialog").classList.remove("over");
      const files = Array.from(e.dataTransfer.files || []);
      if (files[0]) addNewFile(files[0], code);
      files.slice(1).forEach((file) => addNewFile(file));
    });
    box.appendChild(drop);
  });
  paintNewReady();
}

function paintNewReady() {
  const done = newChosen.filter((c) => newFiles[c]).length;
  const all = newChosen.length;
  $("newReady").textContent = newBusy ? "Reading…" : all > 1 ? done + " of " + all + " ready" : "";
  $("newContinue").disabled = !!newBusy || !all || done < all;
  $("newContinue").textContent = all > 1 && done === all ? "Continue with " + all + " languages ›" : "Continue ›";
  $("fileWorking").hidden = !newBusy;
}

// Lee un Word y lo pone en su caja. target = la caja donde lo soltó (si no, se adivina)
async function addNewFile(file, target) {
  if (!file) return;
  $("fileError").hidden = true;
  newBusy++;
  paintNewReady();
  const { result, error } = await readWord(file);
  newBusy--;
  if (error) {
    if (target) newErrors[target] = error;
    else { $("fileError").innerHTML = "<strong>" + escapeText(file.name) + ":</strong> " + error; $("fileError").hidden = false; }
    paintNewDrops();
    return;
  }
  const guessed = guessLang(result.bodyHtml);
  let code = target;
  if (!code) {
    // Sin caja: la de su idioma. Si esa ya tiene otro Word, la primera vacía.
    if (!newChosen.includes(guessed)) setChosen([...newChosen, guessed]);
    code = !newFiles[guessed] ? guessed : newChosen.find((c) => !newFiles[c]) || guessed;
    if (!MAIN_LANGS.includes(code)) { $("newLangs").classList.add("show-all"); $("moreLangsBtn").hidden = true; }
    paintNewLangs();
  }
  delete newErrors[code];
  newFiles[code] = { name: file.name, result, guessed };
  paintNewDrops();
}
const escapeText = (t) => String(t).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);

$("fileInput").addEventListener("change", (e) => {
  $("pickerHint").hidden = true;
  const file = e.target.files[0];
  e.target.value = "";
  addNewFile(file, newTarget);
  newTarget = null;
});

// La ventana de Windows para elegir archivo bloquea la página mientras está abierta
// (y a veces sale en el otro monitor). Mientras tanto, un aviso dice dónde buscarla.
// Se quita al elegir, al darle Cancel o cuando la página vuelve a tener el foco.
$("fileInput").addEventListener("click", () => { $("pickerHint").hidden = false; });
$("fileInput").addEventListener("cancel", () => { $("pickerHint").hidden = true; });
window.addEventListener("focus", () => {
  setTimeout(() => { $("pickerHint").hidden = true; }, 400);
});

// Soltar Word(s) en cualquier parte de la ventana (fuera de las cajas): cada uno a su idioma
const newDialog = $("newDialog");
newDialog.addEventListener("dragover", (e) => { e.preventDefault(); newDialog.classList.add("over"); });
newDialog.addEventListener("dragleave", (e) => {
  if (!newDialog.contains(e.relatedTarget)) newDialog.classList.remove("over");
});
newDialog.addEventListener("drop", (e) => {
  e.preventDefault();
  e.stopPropagation();
  newDialog.classList.remove("over");
  Array.from(e.dataTransfer.files || []).forEach((file) => addNewFile(file));
});

// "Continue": arma el estudio (el original + sus traducciones) y abre el paso 2
$("newContinue").addEventListener("click", () => {
  if (newBusy || !newChosen.length || newChosen.some((c) => !newFiles[c])) return;
  const orig = newChosen.includes("en") ? "en" : newChosen[0];
  const o = newFiles[orig];
  study = newStudy();
  resetVoice();
  Object.assign(study, {
    title: o.result.title, subtitle: o.result.subtitle, bodyHtml: o.result.bodyHtml,
    words: o.result.words, warnings: o.result.warnings.slice(), sourceName: o.name, lang: orig
  });
  newChosen.filter((c) => c !== orig).forEach((code) => {
    const t = newFiles[code];
    study.translations[code] = { title: t.result.title, subtitle: t.result.subtitle, bodyHtml: t.result.bodyHtml,
                                 words: t.result.words, sourceName: t.name, audio: null };
    t.result.warnings.forEach((w) => study.warnings.push("(" + langName(code) + ") " + w));
  });
  voiceLang = "";
  showLangInPreview(orig);
  savedSnapshot = ""; // nuevo = todavía no se ha guardado nada
  newDialog.close();
  if (location.hash === "#new") route();
  else { ignoreHash = true; location.hash = "#new"; route(); }
});

// Arrastrar Word(s) sobre cualquier parte del panel (menos el editor) = nuevo estudio
let dragDepth = 0;
const draggingFile = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files");
const canDropHere = () => !$("app").hidden && document.body.dataset.view !== "study" && !newDialog.open;
window.addEventListener("dragenter", (e) => {
  if (!draggingFile(e) || !canDropHere()) return;
  dragDepth++;
  $("dropOverlay").hidden = false;
});
window.addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $("dropOverlay").hidden = true;
});
window.addEventListener("dragover", (e) => { if (draggingFile(e)) e.preventDefault(); });
window.addEventListener("drop", (e) => {
  e.preventDefault(); // que el navegador no abra el archivo
  dragDepth = 0;
  $("dropOverlay").hidden = true;
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  if (!canDropHere() || !files.length) return;
  startNew();
  if (!newDialog.open) return; // dijo que no (cambios sin guardar)
  // Los idiomas marcados se ajustan a lo que soltó: empieza sin ninguno y cada Word marca el suyo
  newChosen = [];
  paintNewLangs();
  paintNewDrops();
  files.forEach((file) => addNewFile(file));
});

/* ---------- 6. Editor (paso 2): datos + vista previa ---------- */

// Paso "Choose the section": 4 botones, cada uno con el color de su sección
CATEGORIES.forEach((c) => {
  const label = document.createElement("label");
  label.className = "sec-option sec-" + c.id;
  label.innerHTML = '<input type="radio" name="category"><span class="sec-dot"></span><span></span>';
  label.querySelector("input").value = c.id;
  label.lastChild.textContent = c.name;
  $("sectionPick").appendChild(label);
});
const getCategory = () => (document.querySelector('input[name="category"]:checked') || {}).value || "";
function setCategory(id) {
  document.querySelectorAll('input[name="category"]').forEach((r) => { r.checked = r.value === id; });
}

// "Also show it in": el mismo estudio puede salir en otras secciones además de la suya
// (campo alsoIn). Una casilla por sección; la de la sección elegida arriba se esconde.
CATEGORIES.forEach((c) => {
  const label = document.createElement("label");
  label.className = "also-option";
  label.innerHTML = '<input type="checkbox" name="alsoIn"><span></span>';
  label.querySelector("input").value = c.id;
  label.lastChild.textContent = c.name;
  $("alsoPick").appendChild(label);
});
const getAlsoIn = () => [...document.querySelectorAll('input[name="alsoIn"]:checked')].map((x) => x.value);
function setAlsoIn(ids) {
  document.querySelectorAll('input[name="alsoIn"]').forEach((x) => { x.checked = (ids || []).includes(x.value); });
}
function paintAlsoIn() {
  const main = getCategory();
  $("alsoPick").hidden = !main;
  document.querySelectorAll('input[name="alsoIn"]').forEach((x) => {
    x.parentElement.hidden = x.value === main;
    if (x.value === main) x.checked = false;
  });
}

// Paso "Whose name goes on it?": Neil, anónimo u otro nombre.
// En Firestore: author = "Neil Whatmough" · "" (anónimo) · el otro nombre
function getAuthor() {
  const pick = (document.querySelector('input[name="author"]:checked') || {}).value || "neil";
  if (pick === "anon") return "";
  if (pick === "other") return $("authorOther").value.trim();
  return NEIL;
}
function setAuthor(name) {
  const pick = name === NEIL ? "neil" : name === "" ? "anon" : "other";
  document.querySelectorAll('input[name="author"]').forEach((r) => { r.checked = r.value === pick; });
  $("authorOther").value = pick === "other" ? name : "";
  $("authorOther").hidden = pick !== "other";
}
const authorPick = () => (document.querySelector('input[name="author"]:checked') || {}).value || "neil";

$("bookInput").innerHTML = '<option value="">Choose a book…</option>';
BOOKS.forEach((b) => {
  const o = document.createElement("option");
  o.value = o.textContent = b;
  $("bookInput").appendChild(o);
});

function loadStudy(id, r) {
  if (!study || study.id !== id) { resetVoice(); voiceLang = ""; } // otro estudio: empezar de cero
  study = { id, category: r.category, alsoIn: Array.isArray(r.alsoIn) ? r.alsoIn.slice() : [], title: r.title, subtitle: r.subtitle || "", book: r.book || "",
            passage: r.passage || "", bodyHtml: r.bodyHtml, words: r.words || 0,
            sourceName: r.sourceName || "", status: r.status, date: tsToIso(r.publishAt),
            publishAt: r.publishAt || null, warnings: [],
            author: typeof r.author === "string" ? r.author : NEIL,
            audio: r.audio || null, // la voz de Neil guardada (ver "La voz de Neil")
            // Estudios de antes de los idiomas no traen `lang`: se adivina por el texto
            // (si no es inglés, sale "Changes not saved" para que se guarde el idioma)
            lang: r.lang || guessLang(r.bodyHtml),
            // Copia de cada traducción (el audio se queda igual, con su fecha de Firestore)
            translations: Object.fromEntries(Object.entries(r.translations || {}).map(([k, t]) => [k, { ...t }])) };
  savedSnapshot = snapshot(Object.assign({}, study, { lang: r.lang || "en" }));
}

// Lo que importa para saber si hay cambios sin guardar
function snapshot(s) {
  const tr = Object.keys(s.translations || {}).sort()
    .map((k) => [k, s.translations[k].title, s.translations[k].subtitle, s.translations[k].bodyHtml]);
  return JSON.stringify([s.category, s.title, s.subtitle, s.book, s.passage, s.date, s.bodyHtml, s.author,
    s.lang, tr, (s.alsoIn || []).slice().sort()]);
}
function isDirty() {
  return !!study && document.body.dataset.view === "study" && snapshot(study) !== savedSnapshot;
}

const isBiblical = () => !!(CATEGORIES.find((c) => c.id === study.category) || {}).biblical;

// Llena el editor con el estudio abierto
function paintEditor() {
  setCategory(study.category);
  setAlsoIn(study.alsoIn);
  $("titleInput").value = study.title;
  $("subtitleInput").value = study.subtitle;
  $("bookInput").value = study.book;
  $("passageInput").value = study.passage;
  setAuthor(study.author);
  $("dateInput").value = study.date;
  $("laterBox").open = study.date > todayIso(); // si ya tiene fecha futura, que se vea
  $("docName").textContent = study.sourceName || "Word document";
  paintWords();
  $("docWarnings").hidden = !study.warnings.length;
  $("docWarnings").textContent = study.warnings.join(" ");
  $("replaceError").hidden = true;
  $("sectionPick").classList.remove("need");
  editorProblem("");
  addChosen = [];
  addShowAll = false;
  paintLangs();
  syncEditor();
  refreshPreview(true);
  paintVoice(true);
}

// "850 words" (sin límite: Neil escribe tan largo como quiera)
function paintWords() {
  const n = study.words || 0;
  $("docWords").textContent = n ? n.toLocaleString("en-US") + " words" : "";
}

// Lee los campos y los guarda en `study`
function readFields() {
  study.category = getCategory();
  study.alsoIn = getAlsoIn().filter((id) => id !== study.category);
  study.title = $("titleInput").value.trim();
  study.subtitle = $("subtitleInput").value.trim();
  study.book = isBiblical() ? $("bookInput").value : "";
  study.passage = isBiblical() ? $("passageInput").value.trim() : "";
  study.author = getAuthor();
  study.date = $("dateInput").value || todayIso();
}

// Título, estado, botones, "cambios sin guardar" y cuál paso sigue
function syncEditor() {
  const isNew = !study.id;
  const published = study.status === "published";
  const dirty = isNew || isDirty();
  const st = isNew ? { key: "draft", label: "Not saved yet" } : statusOf({ status: study.status, publishAt: study.publishAt });
  const future = study.date > todayIso();

  $("editorStep").hidden = !isNew;
  $("editorTitle").textContent = study.title || "Untitled study";
  $("editorChip").className = "chip " + st.key;
  $("editorChip").textContent = st.label;
  $("saveState").textContent = isNew ? "" : dirty ? "Changes not saved" : "All changes saved";
  $("saveState").classList.toggle("dirty", dirty && !isNew);

  const c = CATEGORIES.find((x) => x.id === study.category);
  $("categoryAbout").textContent = c ? c.about : "Where it will appear on the website.";
  paintAlsoIn();
  $("passageFields").hidden = !isBiblical();
  $("authorOther").hidden = authorPick() !== "other";

  $("publishTitle").textContent = published ? "Save your changes" : "Publish";
  $("saveDraftBtn").hidden = published;
  $("saveDraftBtn").disabled = !dirty;
  $("saveChangesBtn").hidden = !published;
  $("saveChangesBtn").disabled = !dirty;
  $("publishBtn").hidden = published;
  $("publishBtn").disabled = false;
  $("publishBtn").textContent = future ? "Schedule for " + niceDate(study.date) : "Publish now";

  // El paso que sigue se ilumina: sección → título → (otro nombre) → publicar
  const next = !study.category ? "stepSection"
    : !study.title ? "stepTitle"
    : authorPick() === "other" && !study.author ? "stepAuthor"
    : dirty ? "stepPublish" : "";
  ["stepSection", "stepTitle", "stepAuthor", "stepPublish"].forEach((id) => {
    $(id).classList.toggle("next", id === next);
  });
}

// Cada vez que Neil escribe o elige algo: actualizar y refrescar la vista previa
function onEdit(e) {
  readFields();
  if (e && e.target && e.target.name === "category") $("sectionPick").classList.remove("need");
  syncEditor();
  refreshPreview();
  paintVoice();
}
["titleInput", "subtitleInput", "bookInput", "passageInput", "dateInput", "authorOther"].forEach((id) => {
  $(id).addEventListener("input", onEdit);
});
$("sectionPick").addEventListener("change", onEdit);
$("alsoPick").addEventListener("change", onEdit);
document.querySelectorAll('input[name="author"]').forEach((r) => r.addEventListener("change", (e) => {
  onEdit(e);
  if (r.value === "other" && r.checked) $("authorOther").focus();
}));

/* ---------- Idiomas ----------
   Neil traduce él mismo algunos estudios. Cada traducción es otro Word del MISMO
   estudio (no un estudio aparte): se guarda en study.translations.fr = { title,
   subtitle, bodyHtml, words, sourceName, audio }. En el sitio, un botón cambia de
   idioma (texto y voz). El idioma del Word se adivina y Neil lo puede corregir.
   Los cambios se guardan con los botones de siempre (Save changes / Publish). */
let langFileFor = null; // a qué traducción va el Word que se está eligiendo (null = una nueva)

// Opciones de idioma; las que ya se usan en este estudio salen apagadas
function langOptions(select, current) {
  const used = [study.lang, ...Object.keys(study.translations)];
  select.innerHTML = "";
  Object.keys(LANGS).forEach((code) => {
    const o = document.createElement("option");
    o.value = code;
    o.textContent = LANGS[code].name + (LANGS[code].native !== LANGS[code].name ? " (" + LANGS[code].native + ")" : "");
    o.disabled = code !== current && used.includes(code);
    select.appendChild(o);
  });
  select.value = current;
}

function paintLangs() {
  langOptions($("origLangInput"), study.lang);
  $("langError").hidden = true;
  const list = $("langList");
  list.innerHTML = "";
  const codes = Object.keys(study.translations);
  $("langHelp").hidden = codes.length > 0;
  codes.forEach((code) => {
    const t = study.translations[code];
    const row = document.createElement("div");
    row.className = "lang-row";
    row.innerHTML =
      '<div class="lang-row-head">' +
        '<select class="lang-pick" aria-label="Language of this translation"></select>' +
        '<span class="muted small lang-meta"></span>' +
      "</div>" +
      '<label class="field"><span>Title</span><input type="text" class="t-title" autocomplete="off"></label>' +
      '<label class="field"><span>Subtitle <em>(optional)</em></span><input type="text" class="t-sub" autocomplete="off"></label>' +
      '<div class="lang-row-actions">' +
        '<button class="btn small t-see" type="button">See it in the preview</button>' +
        '<button class="btn small t-replace" type="button">Use a corrected Word file</button>' +
        '<button class="link-btn danger t-remove" type="button">Remove</button>' +
      "</div>";
    const pick = row.querySelector(".lang-pick");
    langOptions(pick, code);
    row.querySelector(".lang-meta").textContent =
      (t.words ? t.words.toLocaleString("en-US") + " words · " : "") + (t.sourceName || "Word document");
    const title = row.querySelector(".t-title"), sub = row.querySelector(".t-sub");
    title.value = t.title || "";
    sub.value = t.subtitle || "";
    title.lang = sub.lang = code;
    if (LANGS[code] && LANGS[code].rtl) title.dir = sub.dir = "rtl";
    const edited = () => {
      t.title = title.value.trim();
      t.subtitle = sub.value.trim();
      syncEditor();
      refreshPreview();
      paintVoice();
    };
    title.addEventListener("input", edited);
    sub.addEventListener("input", edited);

    // Cambiar el idioma de esta traducción (si se adivinó mal)
    pick.addEventListener("change", () => {
      const next = pick.value;
      delete study.translations[code];
      study.translations[next] = t;
      if (voiceLang === code) voiceLang = next;
      showLangInPreview(next);
      afterLangChange();
    });
    row.querySelector(".t-see").addEventListener("click", () => {
      showLangInPreview(code);
      refreshPreview(true);
    });
    row.querySelector(".t-replace").addEventListener("click", () => {
      langFileFor = code;
      $("langFile").click();
    });
    row.querySelector(".t-remove").addEventListener("click", () => {
      if (!confirm("Remove the " + langName(code) + " translation from this study?\n" +
                   "(It is only removed for good when you save.)")) return;
      delete study.translations[code];
      afterLangChange();
      toast("The " + langName(code) + " translation was removed. Save to make it final.");
    });
    list.appendChild(row);
  });
  paintAddLangs();
}

// La vista previa abre en ese idioma (la lee reading-loader.js; misma pestaña = mismo sessionStorage)
function showLangInPreview(code) {
  try { sessionStorage.setItem("bt-preview-lang", code); } catch (e) {}
}

function afterLangChange() {
  paintLangs();
  syncEditor();
  refreshPreview(true);
  paintVoice();
}

// El idioma del Word original
$("origLangInput").addEventListener("change", () => {
  study.lang = $("origLangInput").value;
  afterLangChange();
});

/* "Add a translation" (para un estudio que ya existe; en uno nuevo todo se sube en el paso 1):
   igual que el paso 1, casillas con bandera de los idiomas que el estudio todavía no tiene
   y, por cada una marcada, una caja para arrastrar (o elegir) ese Word. */
let addChosen = [];   // idiomas marcados que todavía esperan su Word
let addTarget = null; // a qué caja va el Word que se está eligiendo con la ventana de Windows
let addShowAll = false;

function paintAddLangs() {
  const used = [study.lang, ...Object.keys(study.translations)];
  addChosen = addChosen.filter((c) => !used.includes(c));
  const chips = $("addLangChips");
  chips.innerHTML = "";
  chips.classList.toggle("show-all", addShowAll);
  Object.keys(LANGS).filter((c) => !used.includes(c)).forEach((code) => {
    const label = document.createElement("label");
    label.className = "lang-chip" + (MAIN_LANGS.includes(code) ? "" : " extra");
    label.innerHTML = '<input type="checkbox">' + flagImg(code) + "<span></span>";
    label.querySelector("span").textContent = langName(code);
    const input = label.querySelector("input");
    input.checked = addChosen.includes(code);
    input.addEventListener("change", () => {
      addChosen = input.checked ? [...addChosen, code] : addChosen.filter((c) => c !== code);
      paintAddLangs();
    });
    chips.appendChild(label);
  });
  $("addMoreLangsBtn").hidden = addShowAll || !chips.querySelector(".extra");

  const drops = $("addLangDrops");
  drops.innerHTML = "";
  addChosen.forEach((code) => {
    const drop = document.createElement("div");
    drop.className = "drop-box";
    drop.tabIndex = 0;
    drop.setAttribute("role", "button");
    drop.innerHTML = '<div class="drop-box-head">' + flagImg(code) + "<strong></strong></div>" +
      '<p class="drop-box-text"></p><p class="drop-box-more small muted">or click to choose it</p>';
    drop.querySelector("strong").textContent = langName(code);
    drop.querySelector(".drop-box-text").innerHTML = "Drag the <strong>" + langName(code) + "</strong> Word document here";
    const choose = () => { addTarget = code; $("langFile").click(); };
    drop.addEventListener("click", choose);
    drop.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(); } });
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      drop.classList.remove("over");
      addTranslation(e.dataTransfer.files[0], code);
    });
    drops.appendChild(drop);
  });
}
$("addMoreLangsBtn").addEventListener("click", () => { addShowAll = true; paintAddLangs(); });

// Lee el Word de una traducción nueva y la agrega al estudio (se guarda con Save/Publish)
async function addTranslation(file, code) {
  if (!file || !study) return;
  $("langError").hidden = true;
  const { result, error } = await readWord(file);
  if (error) {
    $("langError").innerHTML = "<strong>" + langName(code) + ":</strong> " + error;
    $("langError").hidden = false;
    return;
  }
  study.translations[code] = { title: result.title, subtitle: result.subtitle, bodyHtml: result.bodyHtml,
                               words: result.words, sourceName: file.name, audio: null };
  addChosen = addChosen.filter((c) => c !== code);
  const guessed = guessLang(result.bodyHtml);
  toast(guessed !== code
    ? langName(code) + " added, but it looks like " + langName(guessed) + ". If it’s the wrong file, remove it. Then save."
    : langName(code) + " translation added. Check the preview, then save.");
  showLangInPreview(code);
  afterLangChange();
}

$("langFile").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (addTarget) { const code = addTarget; addTarget = null; addTranslation(file, code); return; }
  if (!file || !study) return;
  $("langError").hidden = true;
  const { result, error } = await readWord(file);
  if (error) {
    $("langError").innerHTML = error;
    $("langError").hidden = false;
    return;
  }
  let code = langFileFor;
  if (code && study.translations[code]) {
    // Corrección de una traducción que ya estaba: cambia el texto, conserva el idioma
    Object.assign(study.translations[code], {
      title: result.title || study.translations[code].title, subtitle: result.subtitle || study.translations[code].subtitle,
      bodyHtml: result.bodyHtml, words: result.words, sourceName: file.name
    });
    toast("New " + langName(code) + " text loaded. Check the preview, then save.");
  } else {
    // Nueva: se adivina el idioma; si ya está ocupado, el primero libre (Neil lo corrige en la lista)
    const used = [study.lang, ...Object.keys(study.translations)];
    code = guessLang(result.bodyHtml);
    if (used.includes(code)) code = Object.keys(LANGS).find((c) => !used.includes(c));
    study.translations[code] = { title: result.title, subtitle: result.subtitle, bodyHtml: result.bodyHtml,
                                 words: result.words, sourceName: file.name, audio: null };
    toast(langName(code) + " translation added. If the language is wrong, change it in the list. Then save.");
  }
  langFileFor = null;
  showLangInPreview(code);
  afterLangChange();
});

/* Vista previa en vivo: la página real del lector (reading.html?preview=1)
   dentro de un "celular". Cuando carga, nos avisa y le mandamos la lectura
   tal como está en el editor, sin guardar nada en Firestore. */
let previewTimer = null;
function refreshPreview(now) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    const f = $("previewFrame");
    if (f.getAttribute("src")) f.contentWindow.location.reload();
    else f.src = "../reading.html?preview=1";
  }, now ? 0 : 700);
}

/* ---------- La voz de Neil ----------
   "Record in Neil's voice" arma el audio con ElevenLabs, lo sube a Firebase Storage
   y lo guarda en el estudio (campo `audio`). La página de lectura lo toca con el
   botón Listen mientras el texto siga igual (lo sabe por la "huella" del texto).
   Si Neil cambia el texto, aquí se le avisa que lo grabe otra vez; mientras tanto
   el sitio usa la voz de la computadora. Ver admin/voice.js. */
let voiceBusy = false;
let voiceCredits = null;  // { left, limit, resetsAt } o { error }
let voiceUnsaved = null;  // una grabación que no se pudo subir: { studyId, result } (para no volver a gastar)

// Cada idioma se graba aparte (y gasta sus propios créditos). voiceLang = el idioma
// elegido arriba de la tarjeta; "" o uno que ya no existe = el original.
let voiceLang = "";
function voiceLangNow() {
  return voiceLang && voiceLang !== study.lang && study.translations[voiceLang] ? voiceLang : study.lang;
}

// El estudio en un idioma, tal como lo arma el sitio (assets/langs.js → inLang):
// así la "huella" del texto es la misma aquí y en la página de lectura
function readingForVoice(code) {
  const l = code || voiceLangNow();
  const t = l !== study.lang && study.translations[l];
  if (t) return { title: t.title || study.title || "Untitled study", subtitle: t.subtitle || "", bodyHtml: t.bodyHtml, lang: l };
  return { title: study.title || "Untitled study", subtitle: study.subtitle, bodyHtml: study.bodyHtml, lang: study.lang };
}

// La grabación guardada de un idioma (o null)
function savedAudio(code) {
  const l = code || voiceLangNow();
  const a = l !== study.lang && study.translations[l] ? study.translations[l].audio : study.audio;
  return a && a.url ? a : null;
}

// Botones de idioma arriba de la tarjeta (solo con traducciones), con ✓ si ya está grabado
function paintVoiceLangs() {
  const box = $("voiceLangs");
  const codes = [study.lang, ...Object.keys(study.translations)];
  box.hidden = codes.length < 2;
  box.innerHTML = "";
  if (codes.length < 2) return;
  codes.forEach((code) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "seg-btn" + (code === voiceLangNow() ? " on" : "");
    b.setAttribute("aria-pressed", String(code === voiceLangNow()));
    const a = savedAudio(code);
    const done = !!a && a.fingerprint === voicePlan(readingForVoice(code)).fingerprint;
    b.textContent = langName(code) + (done ? " ✓" : "");
    b.title = done ? "Recorded" : "Not recorded yet";
    b.addEventListener("click", () => {
      if (voiceBusy) return;
      voiceLang = code;
      $("voiceError").hidden = true;
      paintVoice();
    });
    box.appendChild(b);
  });
}

async function paintVoice(fetchCredits) {
  if (!study || voiceBusy) return;
  const info = $("voiceInfo"), btn = $("voiceBtn"), player = $("voiceAudio");
  if (fetchCredits) {
    try { voiceCredits = await getCredits(); }
    catch (err) { voiceCredits = { error: err }; }
    if (!study || voiceBusy) return;
  }
  paintVoiceLangs();
  const p = voicePlan(readingForVoice());
  const saved = savedAudio();
  const upToDate = !!saved && saved.fingerprint === p.fingerprint;

  // El reproductor: la grabación guardada (aunque sea de un texto anterior)
  if (saved) {
    if (player.getAttribute("src") !== saved.url) player.src = saved.url;
    player.hidden = false;
  } else {
    player.pause();
    player.removeAttribute("src");
    player.hidden = true;
  }

  // Grabaciones de antes del 2026-11-28 no traen tiempos por palabra (wordTimes):
  // se oyen bien, pero el resaltado va menos exacto. Se ofrece regrabar (gasta créditos).
  const oldRecording = upToDate && !saved.wordTimes;
  if (upToDate && !oldRecording) {
    info.textContent = "✓ Done. It’s already on the website (no need to save): the Listen button plays this study in Neil’s voice.";
    btn.hidden = true;
    return;
  }
  btn.hidden = false;
  btn.textContent = saved ? "Record it again" : "Record in Neil’s voice";

  // Si la llave solo no puede VER los créditos, la voz sí funciona: se sigue sin saber cuántos quedan
  if (voiceCredits && voiceCredits.error && voiceCredits.error.code === "key-permissions") voiceCredits = null;
  if (voiceCredits && voiceCredits.error) {
    info.textContent = voiceMessage(voiceCredits.error);
    btn.disabled = true;
    return;
  }

  // Se graba lo que está guardado. Si falta guardar, el botón guarda primero solo
  // (nuevo → borrador; publicado → sus cambios). Neil ya no tiene que guardar antes (2026-12-12).
  const mustSave = !study.id || isDirty();
  const saveNote = !study.id ? " Recording saves the study as a draft first (it is not on the website until you publish it)."
    : mustSave ? (study.status === "published" ? " Recording saves your changes first." : " Recording saves the draft first.") : "";

  const pending = !!voiceUnsaved && voiceUnsaved.studyId === study.id && voiceUnsaved.result.fingerprint === p.fingerprint;
  const left = voiceCredits ? voiceCredits.left : null;
  const enough = pending || left == null || left >= p.cost;
  const resets = voiceCredits && voiceCredits.resetsAt
    ? " (more on " + new Date(voiceCredits.resetsAt).toLocaleDateString("en-US", { month: "long", day: "numeric" }) + ")" : "";
  info.textContent =
    (oldRecording ? "✓ It’s on the website. It was recorded before word-by-word highlighting existed: record it again if you want the highlighting to follow Neil exactly. "
     : saved ? "The text changed since it was recorded. Until you record it again, the website reads it with the computer’s voice. "
           : "Not recorded yet: the website reads it with the computer’s voice. ") +
    "Recording takes about a minute and uses about " + p.cost.toLocaleString("en-US") + " voice credits" +
    (left != null ? "; " + left.toLocaleString("en-US") + " left this month" + resets : "") + "." +
    (enough ? "" : " Not enough credits for this study.") + saveNote;
  btn.disabled = !enough;
}

$("voiceBtn").addEventListener("click", async () => {
  if (voiceBusy || !study) return;
  // Primero guardar lo que falte (ver paintVoice): nuevo o borrador → borrador; publicado → cambios
  if (!study.id || isDirty()) {
    const btn = $("voiceBtn");
    btn.disabled = true;
    let ok = false;
    try { ok = await save(study.status === "published" ? "changes" : "draft"); }
    catch (e) { console.error(e); editorProblem("It couldn’t be saved. Please check the internet connection and try again."); }
    syncEditor();
    if (!ok) { // falta algo (sección, título…): el mensaje ya salió arriba de Publish
      $("voiceError").textContent = "Please fix the problem shown in the Publish box, then try again.";
      $("voiceError").hidden = false;
      paintVoice();
      return;
    }
  }
  const id = study.id;
  const lang = voiceLangNow();
  const isOriginal = lang === study.lang;
  const forVoice = readingForVoice(lang);
  voiceBusy = true;
  $("voiceBtn").disabled = true;
  $("voiceError").hidden = true;
  $("voiceProgress").hidden = false;
  $("voiceBar").style.width = "4%";
  $("voiceProgressText").textContent = "Recording in Neil’s voice… this takes about a minute.";
  let problem = null;
  try {
    // Si ya se grabó este mismo texto pero no se pudo subir, se reusa (no gasta otra vez)
    const fp = voicePlan(forVoice).fingerprint;
    let result = voiceUnsaved && voiceUnsaved.studyId === id && voiceUnsaved.result.fingerprint === fp
      ? voiceUnsaved.result : null;
    if (!result) {
      result = await makeAudio(forVoice, (done, total) => {
        $("voiceBar").style.width = Math.round((done / total) * 100) + "%";
        $("voiceProgressText").textContent = "Recording in Neil’s voice… part " + done + " of " + total;
      });
      voiceUnsaved = { studyId: id, result };
    }
    $("voiceProgressText").textContent = "Saving it on the website…";
    // El original va en `audio`; una traducción en `translations.fr.audio` (archivo fr-huella.mp3)
    const old = savedAudio(lang);
    const audio = await saveAudio(id, result, old && old.path, isOriginal ? "" : lang);
    await updateDoc(doc(db, "readings", id), {
      [isOriginal ? "audio" : "translations." + lang + ".audio"]: Object.assign({}, audio, { recordedAt: serverTimestamp() }),
      updatedAt: serverTimestamp(), updatedBy: user.uid
    });
    voiceUnsaved = null;
    if (study && study.id === id) {
      if (isOriginal) study.audio = audio;
      else if (study.translations[lang]) study.translations[lang].audio = { ...audio, recordedAt: Timestamp.now() };
    }
    showLangInPreview(lang);
    refreshPreview(true); // la vista previa también usa la voz nueva
  } catch (err) {
    console.error(err);
    problem = err && err.code ? err : { code: "upload" };
  }
  voiceBusy = false;
  $("voiceProgress").hidden = true;
  await paintVoice(true); // se gastaron créditos: volver a preguntar cuántos quedan
  if (problem) {
    $("voiceError").textContent = voiceMessage(problem);
    $("voiceError").hidden = false;
  } else if (study) {
    toast("Done! “" + forVoice.title + "” can now be heard in Neil’s voice" +
          (Object.keys(study.translations).length ? " (" + langName(lang) + ")." : "."));
  }
});

// Al abrir otro estudio: parar el reproductor y quitar avisos viejos
function resetVoice() {
  $("voiceAudio").pause();
  $("voiceAudio").removeAttribute("src");
  $("voiceError").hidden = true;
}

window.addEventListener("message", (e) => {
  if (e.origin !== location.origin || !e.data || e.data.type !== "bt-preview-ready" || !study) return;
  $("previewFrame").contentWindow.postMessage({
    type: "bt-preview",
    reading: {
      id: study.id || "new",
      category: study.category || "good-news",
      title: study.title || "Untitled study",
      subtitle: study.subtitle,
      author: study.author,
      publishedAt: study.date,
      pdfUrl: null,
      bodyHtml: study.bodyHtml,
      audio: study.audio || null, // si el texto cambió, el lector usa la voz de la computadora
      lang: study.lang,
      translations: study.translations // reading-loader.js elige el idioma (botón en la vista previa)
    }
  }, location.origin);
});

document.querySelectorAll(".preview-bar .seg-btn").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".preview-bar .seg-btn").forEach((x) => {
    x.classList.toggle("on", x === b);
    x.setAttribute("aria-pressed", String(x === b));
  });
  $("previewBox").className = "preview-box " + b.dataset.size;
}));

// "Use a corrected Word file": cambia el texto, conserva los datos.
// Se puede pedir desde el editor o desde el ⋮ de la lista (pendingReplace = qué estudio).
let pendingReplace = null;
$("replaceBtn").addEventListener("click", () => { pendingReplace = null; $("replaceInput").click(); });
$("replaceInput").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  const { result, error } = await readWord(file);

  // Desde la lista: primero abrir ese estudio
  if (pendingReplace) {
    const id = pendingReplace;
    pendingReplace = null;
    location.hash = "#study/" + encodeURIComponent(id);
    // Esperar a que el editor tenga ese estudio abierto (máximo 10 segundos)
    for (let i = 0; i < 100 && !(study && study.id === id && document.body.dataset.view === "study"); i++) {
      await new Promise((ok) => setTimeout(ok, 100));
    }
    if (!study || study.id !== id) return;
  }
  $("replaceError").hidden = true;
  if (error) {
    $("replaceError").innerHTML = error;
    $("replaceError").hidden = false;
    return;
  }
  study.bodyHtml = result.bodyHtml;
  study.words = result.words;
  study.warnings = result.warnings;
  study.sourceName = file.name;
  paintEditor();
  toast("New text loaded. Check the preview, then save.");
});

/* ---------- 7. Guardar y publicar ---------- */

function editorProblem(msg) {
  $("editorError").textContent = msg;
  $("editorError").hidden = !msg;
}

function checkFields() {
  readFields();
  if (!study.category) {
    $("sectionPick").classList.add("need");
    $("stepSection").scrollIntoView({ behavior: "smooth", block: "center" });
    editorProblem("Please choose a section for this study (step 1).");
    return false;
  }
  if (!study.title) {
    $("titleInput").focus();
    editorProblem("Please write a title.");
    return false;
  }
  if (authorPick() === "other" && !study.author) {
    $("authorOther").focus();
    editorProblem("Please write the name that goes on the study, or choose another option.");
    return false;
  }
  editorProblem("");
  return true;
}

// Guarda en Firestore. mode: "draft" | "publish" | "changes" (uno que ya está publicado)
async function save(mode) {
  if (!checkFields()) return false;
  const data = {
    category: study.category, alsoIn: study.alsoIn || [], title: study.title, subtitle: study.subtitle,
    book: study.book, passage: study.passage, bodyHtml: study.bodyHtml, words: study.words,
    sourceName: study.sourceName, author: study.author,
    lang: study.lang, translations: study.translations, // idiomas (ver "Idiomas")
    updatedAt: serverTimestamp(), updatedBy: user.uid
  };
  // Firestore guarda hasta 1 MB por estudio (con todas sus traducciones). Un estudio
  // normal pesa ~30 KB; solo pasaría con fotos pegadas dentro de varios Word.
  if (new Blob([JSON.stringify(data)]).size > 950 * 1024) {
    editorProblem("This study and its translations are too big to save together. Please tell Israel.");
    return false;
  }
  if (mode === "publish") {
    data.status = "published";
    data.publishAt = publishMoment(study.date);
  } else if (mode === "draft") {
    data.status = "draft";
    data.publishAt = Timestamp.fromDate(new Date(study.date + "T06:00:00"));
  } else {
    // Ya publicado: la fecha solo cambia si Neil la cambió
    data.status = "published";
    const oldDate = savedSnapshot ? JSON.parse(savedSnapshot)[5] : "";
    if (study.date !== oldDate) data.publishAt = publishMoment(study.date);
  }

  if (study.id) {
    await keepOldVersion(study.id, data);
    await updateDoc(doc(db, "readings", study.id), data);
  } else {
    const ref = doc(collection(db, "readings"));
    data.createdAt = serverTimestamp();
    data.createdBy = user.uid;
    await setDoc(ref, data);
    study.id = ref.id;
    // La dirección pasa de #new a #study/<id> sin volver a cargar
    history.replaceState(null, "", "#study/" + encodeURIComponent(study.id));
    currentHash = location.hash;
  }
  study.status = data.status;
  if (data.publishAt) {
    // serverTimestamp() todavía no tiene valor aquí: para pintar, "ahora" basta
    study.publishAt = data.publishAt instanceof Timestamp ? data.publishAt : Timestamp.now();
  }
  savedSnapshot = snapshot(study);
  await refreshStudies(); // así Home ya enseña lo que se acaba de guardar
  return true;
}

async function withBusy(btn, fn) {
  btn.disabled = true;
  try {
    await fn();
  } catch (e) {
    console.error(e);
    editorProblem("It couldn’t be saved. Please check the internet connection and try again.");
  } finally {
    syncEditor();
    paintVoice(); // ya guardado: se puede grabar la voz
  }
}

function liveLink() {
  return statusOf({ status: study.status, publishAt: study.publishAt }).key === "published"
    ? { href: "../reading.html?id=" + encodeURIComponent(study.id), text: "View it" } : null;
}

$("saveDraftBtn").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  if (await save("draft")) toast("Saved as a draft. It is not on the website.");
}));

// Publish y Save changes cierran el editor y llevan a Home, donde se ve lo que se subió
// (quedarse en el editor confundía: ¿sí se publicó?). Save as draft se queda en el editor.
function leaveToHome(kind) {
  justSaved = { id: study.id, kind };
  location.hash = "#home"; // sin cambios pendientes: no pregunta nada
}

$("saveChangesBtn").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  if (!(await save("changes"))) return;
  toast("Changes saved.", liveLink());
  leaveToHome("changes");
}));

$("publishBtn").addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const future = study.date > todayIso();
  if (!(await save("publish"))) return;
  if (future) toast("All set! It will appear on the website on " + niceDate(study.date, true) + ".");
  else toast("Published! “" + study.title + "” is on the website.", liveLink());
  leaveToHome("publish");
}));

// ⋮ del editor
$("editorMoreBtn").addEventListener("click", (e) => {
  e.stopPropagation();
  const acts = [];
  const st = study.id ? statusOf({ status: study.status, publishAt: study.publishAt }).key : "new";
  if (st === "published") {
    acts.push({ label: "View on the website", run: () => window.open(liveLink().href, "_blank") });
  }
  if (study.status === "published") {
    acts.push({ label: st === "scheduled" ? "Cancel the date (back to draft)" : "Take it off the website", run: unpublish });
  }
  if (study.id) {
    if (acts.length) acts.push("-");
    acts.push({ label: "Move to the bin", danger: true, run: async () => {
      if (await moveToBin(study.id, study)) { savedSnapshot = snapshot(study); location.hash = "#studies"; }
    } });
  } else {
    acts.push({ label: "Discard this study", danger: true, run: () => {
      if (!confirm("Discard this study? Nothing has been saved yet.")) return;
      savedSnapshot = snapshot(study);
      location.hash = "#studies";
    } });
  }
  openPop(e.currentTarget, acts);
});

async function unpublish() {
  if (!confirm("Take “" + study.title + "” off the website? It will stay in My studies as a draft.")) return;
  try {
    await updateDoc(doc(db, "readings", study.id), {
      status: "draft", updatedAt: serverTimestamp(), updatedBy: user.uid
    });
    study.status = "draft";
    syncEditor();
    refreshStudies();
    toast("It is off the website. It stays here as a draft.");
  } catch (e) {
    console.error(e);
    editorProblem("It couldn’t be changed. Please try again.");
  }
}

// Historial: antes de cambiar el texto o el título, guarda una copia de cómo estaba
// (readings/{id}/versions). Así un error nunca borra el trabajo de Neil.
async function keepOldVersion(id, next) {
  const snap = await getDoc(doc(db, "readings", id));
  if (!snap.exists()) return;
  const old = snap.data();
  // Las traducciones también (sin el audio): si Neil reemplaza una, la anterior queda aquí
  const textOf = (tr) => JSON.stringify(Object.keys(tr || {}).sort()
    .map((k) => [k, tr[k].title || "", tr[k].subtitle || "", tr[k].bodyHtml || ""]));
  if (old.bodyHtml === next.bodyHtml && old.title === next.title && old.subtitle === next.subtitle &&
      textOf(old.translations) === textOf(next.translations)) return;
  const oldTr = {};
  Object.keys(old.translations || {}).forEach((k) => {
    const t = old.translations[k];
    oldTr[k] = { title: t.title || "", subtitle: t.subtitle || "", bodyHtml: t.bodyHtml || "", sourceName: t.sourceName || "" };
  });
  await addDoc(collection(db, "readings", id, "versions"), {
    lang: old.lang || "en", translations: oldTr,
    title: old.title || "", subtitle: old.subtitle || "", bodyHtml: old.bodyHtml || "",
    category: old.category || "", sourceName: old.sourceName || "", status: old.status || "",
    savedAt: serverTimestamp(), savedBy: user.uid
  });
}

/* ---------- 8. Messages: lo que la gente manda desde Contact ----------
   Vienen de la colección `messages` ({ name, email, type, message, status, createdAt }).
   status: "new" (sin leer) → "read" (al abrirlo) → "archived" (si Neil lo archiva).
   Responder = abre el correo de Neil con la dirección de esa persona ya puesta. */

const MSG_TYPES = { question: "Question", suggestion: "Suggestion", observation: "Observation",
  request: "Request", thanks: "Thank you" };
let messages = [];       // [{ id, data }]
let msgTab = "inbox";    // "inbox" (nuevos y leídos) o "archived"
let openMsgId = null;    // el que está abierto

function paintMsgBadge() {
  const unread = messages.filter((m) => m.data.status === "new").length;
  $("navMsgCount").textContent = unread;
  $("navMsgCount").hidden = !unread;
}

async function refreshMessages() {
  try {
    const snap = await getDocs(query(collection(db, "messages"), orderBy("createdAt", "desc"), limit(300)));
    messages = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
  } catch (e) {
    console.error("messages:", e); // casi siempre: faltan las reglas nuevas en Firestore
  }
  paintMsgBadge();
}

function msgWhen(ts) {
  const d = ts && ts.toDate ? ts.toDate() : new Date();
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) + ", " +
    d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

async function setMsgStatus(m, status) {
  try {
    await updateDoc(doc(db, "messages", m.id), { status });
    m.data.status = status;
  } catch (e) {
    console.error(e);
    toast("It couldn’t be changed. Please try again.");
  }
  paintMsgBadge();
  paintMessages();
}

function paintMessages() {
  document.querySelectorAll("[data-msgtab]").forEach((t) => t.classList.toggle("on", t.dataset.msgtab === msgTab));
  const inbox = messages.filter((m) => m.data.status !== "archived");
  const archived = messages.filter((m) => m.data.status === "archived");
  $("msgCountInbox").textContent = inbox.length ? "(" + inbox.length + ")" : "";
  $("msgCountArchived").textContent = archived.length ? "(" + archived.length + ")" : "";

  const items = msgTab === "archived" ? archived : inbox;
  const list = $("msgList");
  list.innerHTML = "";
  items.forEach((m) => {
    const r = m.data;
    const open = m.id === openMsgId;
    const box = document.createElement("article");
    box.className = "msg" + (r.status === "new" ? " unread" : "") + (open ? " open" : "");

    // Renglón: • Nombre · [Tipo] · primeras palabras · fecha
    const head = document.createElement("button");
    head.className = "msg-head";
    head.setAttribute("aria-expanded", String(open));
    head.innerHTML = '<span class="msg-dot" aria-hidden="true"></span><strong class="msg-name"></strong>' +
      '<span class="msg-type"></span><span class="msg-preview"></span><span class="msg-date"></span>';
    head.querySelector(".msg-name").textContent = r.name || "(no name)";
    head.querySelector(".msg-type").textContent = MSG_TYPES[r.type] || "Message";
    head.querySelector(".msg-preview").textContent = (r.message || "").slice(0, 120);
    head.querySelector(".msg-date").textContent = msgWhen(r.createdAt);
    head.addEventListener("click", () => {
      openMsgId = open ? null : m.id;
      if (!open && r.status === "new") setMsgStatus(m, "read"); // al abrirlo, queda leído
      else paintMessages();
    });
    box.appendChild(head);

    // Abierto: el mensaje completo + botones
    if (open) {
      const body = document.createElement("div");
      body.className = "msg-body";
      body.innerHTML = '<p class="msg-from"></p><p class="msg-text"></p><div class="msg-actions"></div>';
      body.querySelector(".msg-from").textContent = (r.name || "") + " · " + (r.email || "");
      body.querySelector(".msg-text").textContent = r.message || "";
      const acts = body.querySelector(".msg-actions");

      const reply = document.createElement("a");
      reply.className = "btn primary small";
      reply.textContent = "Reply by email";
      reply.href = "mailto:" + encodeURIComponent(r.email || "") +
        "?subject=" + encodeURIComponent("Re: your message on Bible Talks");
      acts.appendChild(reply);

      const btn = (label, fn) => {
        const b = document.createElement("button");
        b.className = "btn small";
        b.textContent = label;
        b.addEventListener("click", fn);
        acts.appendChild(b);
      };
      if (r.status === "archived") {
        btn("Move back to the inbox", () => { openMsgId = null; setMsgStatus(m, "read"); });
      } else {
        btn("Mark as unread", () => { openMsgId = null; setMsgStatus(m, "new"); });
        btn("Archive", () => { openMsgId = null; setMsgStatus(m, "archived"); toast("Archived. It is in the Archived tab."); });
      }
      box.appendChild(body);
    }
    list.appendChild(box);
  });

  $("msgEmpty").hidden = items.length > 0;
  $("msgEmpty").textContent = msgTab === "archived" ? "Nothing archived."
    : "No messages yet. When someone writes from the Contact page of the website, it appears here.";
}

/* ---------- 9. Site pages: la cinta de la portada ----------
   Enseña qué se ve hoy y qué sigue (con las MISMAS reglas que la portada:
   assets/ribbon.js) y deja cambiar 3 cosas, guardadas en Firestore site/home:
     verses   → lista propia de versículos (null = la estándar de verses.js)
     pinnedId → un estudio fijo, primero en la cinta (null = ninguno)
     season   → aviso de temporada { on, kicker, title, text, link } */

let siteConfig = {};     // lo que hay en site/home
let verseDraft = [];     // la lista mientras Neil la edita

const fmtDay = (d) => d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
const publishedNewestFirst = () => allStudies.filter((x) => x.st.key === "published")
  .sort((p, q) => millis(q.data.publishAt) - millis(p.data.publishAt));

async function loadSiteConfig() {
  try {
    const snap = await getDoc(doc(db, "site", "home"));
    siteConfig = snap.exists() ? snap.data() : {};
  } catch (e) {
    console.error("site/home:", e);
    siteConfig = {};
  }
}

async function saveSiteConfig(changes, okText) {
  try {
    await setDoc(doc(db, "site", "home"), Object.assign({}, changes, { updatedAt: serverTimestamp() }), { merge: true });
    Object.assign(siteConfig, changes);
    toast(okText);
    paintSite();
    return true;
  } catch (e) {
    console.error(e);
    toast("It couldn’t be saved. Please try again.");
    return false;
  }
}

function li(parent, label, title, note) {
  const item = document.createElement("li");
  const b = document.createElement("span");
  b.className = "slide-label";
  b.textContent = label;
  const t = document.createElement("strong");
  t.textContent = title;
  item.append(b, t);
  if (note) {
    const n = document.createElement("span");
    n.className = "muted small";
    n.textContent = note;
    item.append(n);
  }
  parent.appendChild(item);
}

function paintSite() {
  const studies = publishedNewestFirst();
  const changes = upcomingChanges(studies, siteConfig, 5);
  const nextChange = changes[1] ? "until " + fmtDay(new Date(changes[1].date.getTime() - 864e5)) : "";
  const verses = upcomingVerses(siteConfig, 5);
  const verseUntil = "until Sunday, " + new Date(verses[1].monday.getTime() - 864e5)
    .toLocaleDateString("en-US", { month: "long", day: "numeric" });

  // Hoy, en el orden de la cinta
  const now = $("siteNow");
  now.innerHTML = "";
  planSlides(studies, siteConfig).forEach((s) => {
    if (s.role === "pinned") li(now, "Kept on the banner", s.item.data.title, "Always, until you take it off");
    else if (s.role === "verse") li(now, "Verse of the week", s.ref, verseUntil);
    else if (s.role === "new") li(now, "New", s.item.data.title, nextChange);
    else if (s.role === "library") li(now, "From the library", s.item.data.title, nextChange);
    else if (s.role === "season") li(now, "Seasonal message", s.title, "While it is turned on");
  });

  // Lo que sigue
  const next = $("siteNext");
  next.innerHTML = "";
  changes.slice(1).forEach((c) => {
    const parts = [];
    if (c.fresh) parts.push("New: " + c.fresh.data.title);
    if (c.library.length) parts.push("From the library: " + c.library.map((x) => x.data.title).join(", "));
    li(next, fmtDay(c.date), parts.join(" · "));
  });
  if (!changes.slice(1).length) li(next, "", "Nothing changes for now.");

  // Versículos
  const custom = Array.isArray(siteConfig.verses) && siteConfig.verses.length;
  $("verseSource").textContent = custom
    ? "Your own list (" + siteConfig.verses.length + " verses). It changes every Monday."
    : "The standard list (" + VERSES.length + " verses, King James Version). It changes every Monday.";
  const vl = $("siteVerses");
  vl.innerHTML = "";
  verses.forEach((v, i) => li(vl, i === 0 ? "This week" : "From " + fmtDay(v.monday), v.verse.ref, v.verse.text));
  $("resetVersesBtn").hidden = !custom;

  // Estudio fijo
  const sel = $("pinSelect");
  sel.innerHTML = "";
  const none = document.createElement("option");
  none.value = "";
  none.textContent = "None (the banner chooses by itself)";
  sel.appendChild(none);
  studies.forEach((x) => {
    const o = document.createElement("option");
    o.value = x.id;
    o.textContent = x.data.title + " · " + catName(x.data.category);
    sel.appendChild(o);
  });
  sel.value = studies.some((x) => x.id === siteConfig.pinnedId) ? siteConfig.pinnedId : "";

  // Aviso de temporada
  const s = siteConfig.season || {};
  $("seasonOn").checked = !!s.on;
  $("seasonKicker").value = s.kicker || "";
  $("seasonTitle").value = s.title || "";
  $("seasonText").value = s.text || "";
  $("seasonLink").value = s.link || "";
}

/* Editor de versículos */
function paintVerseRows() {
  const box = $("verseRows");
  box.innerHTML = "";
  const thisWeek = upcomingVerses({ verses: verseDraft }, 1)[0].verse;
  verseDraft.forEach((v, i) => {
    const row = document.createElement("div");
    row.className = "verse-row" + (v === thisWeek ? " this-week" : "");
    row.innerHTML = '<span class="verse-num"></span><div class="verse-fields">' +
      '<input type="text" class="verse-ref" placeholder="Reference, e.g. John 3:16" maxlength="60">' +
      '<textarea class="verse-text" rows="2" placeholder="The verse" maxlength="600"></textarea></div>' +
      '<button class="icon-btn" aria-label="Remove this verse" title="Remove">' +
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>';
    row.querySelector(".verse-num").textContent = v === thisWeek ? (i + 1) + " · this week" : String(i + 1);
    const ref = row.querySelector(".verse-ref"), text = row.querySelector(".verse-text");
    ref.value = v.ref || "";
    text.value = v.text || "";
    ref.addEventListener("input", () => { v.ref = ref.value; });
    text.addEventListener("input", () => { v.text = text.value; });
    row.querySelector("button").addEventListener("click", () => { verseDraft.splice(i, 1); paintVerseRows(); });
    box.appendChild(row);
  });
}

$("editVersesBtn").addEventListener("click", () => {
  verseDraft = verseList(siteConfig).map((v) => ({ ref: v.ref, text: v.text }));
  paintVerseRows();
  $("verseEditor").hidden = false;
  $("editVersesBtn").hidden = true;
});
$("addVerseBtn").addEventListener("click", () => {
  verseDraft.push({ ref: "", text: "" });
  paintVerseRows();
  const refs = document.querySelectorAll(".verse-ref");
  refs[refs.length - 1].focus();
});
function closeVerseEditor() {
  $("verseEditor").hidden = true;
  $("editVersesBtn").hidden = false;
}
$("cancelVersesBtn").addEventListener("click", closeVerseEditor);
$("saveVersesBtn").addEventListener("click", async () => {
  const list = verseDraft.map((v) => ({ ref: (v.ref || "").trim(), text: (v.text || "").trim() }))
    .filter((v) => v.ref || v.text);
  if (!list.length || list.some((v) => !v.ref || !v.text)) {
    toast("Each verse needs its reference and its text.");
    return;
  }
  if (await saveSiteConfig({ verses: list }, "Verses saved.")) closeVerseEditor();
});
$("resetVersesBtn").addEventListener("click", async () => {
  if (!confirm("Go back to the standard list of " + VERSES.length + " verses? Your own list will be removed.")) return;
  if (await saveSiteConfig({ verses: null }, "Back to the standard list.")) closeVerseEditor();
});

$("savePinBtn").addEventListener("click", () => {
  const id = $("pinSelect").value || null;
  saveSiteConfig({ pinnedId: id }, id ? "That study will stay on the banner." : "No study is kept on the banner now.");
});

$("saveSeasonBtn").addEventListener("click", () => {
  const season = {
    on: $("seasonOn").checked,
    kicker: $("seasonKicker").value.trim(),
    title: $("seasonTitle").value.trim(),
    text: $("seasonText").value.trim(),
    link: $("seasonLink").value.trim()
  };
  if (season.on && !season.title) { toast("Please write a title for the seasonal message."); return; }
  if (season.link && !safeLink(season.link)) {
    toast("The link must start with https:// (or be a page of this website).");
    return;
  }
  saveSiteConfig({ season }, season.on ? "The seasonal message is on the banner." : "Seasonal message saved (turned off).");
});

/* ---------- 10. QR code: el código del sitio para imprimir ----------
   Neil reparte el QR en papel. Siempre apunta a bible-talks.com (no a la dirección
   del panel): lo impreso dura años. La librería qrcode-generator se carga por CDN
   en admin/index.html. "Print" llena #printArea y abre la ventana de imprimir;
   admin.css (@media print) esconde todo lo demás. */
const SITE_URL = "https://bible-talks.com";

// Una tarjeta: logo, nombre, código, instrucción y dirección
function qrCard() {
  const card = document.createElement("div");
  card.className = "qr-card";
  if (typeof qrcode !== "function") {
    card.innerHTML = '<p class="error">The QR code could not load. Please check the internet connection and open this page again.</p>';
    return card;
  }
  const qr = qrcode(0, "M"); // "M": aguanta algo de doblez o suciedad en el papel
  qr.addData(SITE_URL);
  qr.make();
  card.innerHTML =
    '<div class="qr-card-brand"><img src="../assets/img/logo.svg" alt=""><span>Bible Talks</span></div>' +
    '<p class="qr-card-sub">Bible studies by Neil Whatmough</p>' +
    '<div class="qr-card-code">' + qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true }) + "</div>" +
    '<p class="qr-card-hint">Point your phone’s camera here</p>' +
    '<p class="qr-card-url">' + SITE_URL.replace(/^https:\/\//, "") + "</p>";
  return card;
}

function paintQr() {
  const box = $("qrCardPreview");
  box.replaceWith(Object.assign(qrCard(), { id: "qrCardPreview" }));
  $("qrSiteName").textContent = SITE_URL.replace(/^https:\/\//, "");
}

function printQr(kind) {
  const area = $("printArea");
  area.innerHTML = "";
  area.className = "print-area " + kind;
  for (let i = 0; i < (kind === "cards" ? 8 : 1); i++) area.appendChild(qrCard());
  document.body.classList.add("printing");
  // Esperar a que el logo esté listo antes de abrir la ventana de imprimir
  const imgs = Array.from(area.querySelectorAll("img"));
  Promise.all(imgs.map((img) => img.complete ? null : new Promise((ok) => { img.onload = img.onerror = ok; })))
    .then(() => window.print());
}
window.addEventListener("afterprint", () => {
  document.body.classList.remove("printing");
  $("printArea").innerHTML = "";
});
$("printQrBig").addEventListener("click", () => printQr("big"));
$("printQrCards").addEventListener("click", () => printQr("cards"));
