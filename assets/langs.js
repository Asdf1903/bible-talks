/* =========================================================
   langs.js: los idiomas de un estudio
   Neil traduce él mismo algunos estudios. Un estudio = un documento de Firestore:
     - lang: el idioma del Word original ("en" si no dice)
     - title, subtitle, bodyHtml, audio: el original, como siempre
     - translations: { fr: { title, subtitle, bodyHtml, words, sourceName, audio }, es: {…} }
   Cada traducción tiene su propia grabación con la voz de Neil (audio).

   Lo usan reading-loader.js (qué idioma abrir), home.js (las listas) y el panel.

   Uso:
     LANGS.fr                    → { name: "French", native: "Français" }
     studyLangs(r)               → ["en", "fr", "es"] (el original primero)
     pickLang(r, pedido)         → el idioma en que se abre el estudio
     inLang(r, "fr")             → { lang, title, subtitle, bodyHtml, words, audio }
     rememberLang("fr")          → se recuerda para los siguientes estudios
     guessLang(texto)            → "fr" (adivina; Neil confirma en el panel)
   ========================================================= */

// name = cómo se dice en inglés (para el panel) · native = cómo se dice en su idioma (para el sitio)
// flag = país de la banderita del panel (código de flagcdn.com). Para cambiar una bandera,
// basta cambiar este código (ej. pt: "br" para Brasil).
export const LANGS = {
  en: { name: "English", native: "English", flag: "gb" },
  fr: { name: "French", native: "Français", flag: "fr" },
  es: { name: "Spanish", native: "Español", flag: "es" },
  ar: { name: "Arabic", native: "العربية", rtl: true, flag: "sa" },
  pt: { name: "Portuguese", native: "Português", flag: "pt" },
  de: { name: "German", native: "Deutsch", flag: "de" },
  it: { name: "Italian", native: "Italiano", flag: "it" },
  nl: { name: "Dutch", native: "Nederlands", flag: "nl" },
  ru: { name: "Russian", native: "Русский", flag: "ru" },
  uk: { name: "Ukrainian", native: "Українська", flag: "ua" },
  zh: { name: "Chinese", native: "中文", flag: "cn" },
  ko: { name: "Korean", native: "한국어", flag: "kr" },
  hi: { name: "Hindi", native: "हिन्दी", flag: "in" },
  tl: { name: "Tagalog", native: "Tagalog", flag: "ph" },
  sw: { name: "Swahili", native: "Kiswahili", flag: "ke" }
};

// La banderita de un idioma (imagen chiquita de flagcdn.com; las banderas en emoji
// no se ven en Windows: salen como letras)
export function flagUrl(code) {
  const f = LANGS[code] && LANGS[code].flag;
  return f ? "https://flagcdn.com/w40/" + f + ".png" : "";
}

export const langName = (code) => (LANGS[code] || { name: code }).name;
export const langNative = (code) => (LANGS[code] || { native: code }).native;
export const isRtl = (code) => !!(LANGS[code] && LANGS[code].rtl);

// El idioma del original
export const originalLang = (r) => (r && r.lang) || "en";

// Todos los idiomas del estudio, el original primero
export function studyLangs(r) {
  const out = [originalLang(r)];
  Object.keys((r && r.translations) || {}).forEach((code) => {
    const t = r.translations[code];
    if (t && t.bodyHtml && !out.includes(code)) out.push(code);
  });
  return out;
}

// El estudio en un idioma (si no existe esa traducción, el original)
export function inLang(r, code) {
  const t = r.translations && r.translations[code];
  if (code !== originalLang(r) && t && t.bodyHtml) {
    return { lang: code, title: t.title || r.title, subtitle: t.subtitle || "", bodyHtml: t.bodyHtml,
             words: t.words || 0, audio: t.audio || null };
  }
  return { lang: originalLang(r), title: r.title, subtitle: r.subtitle || "", bodyHtml: r.bodyHtml,
           words: r.words || 0, audio: r.audio || null };
}

// localStorage puede fallar (modo incógnito): siempre con try/catch
export function rememberLang(code) {
  try { localStorage.setItem("bt-lang", code); } catch (e) {}
}
function savedLang() {
  try { return localStorage.getItem("bt-lang") || ""; } catch (e) { return ""; }
}

// En qué idioma se abre:
//   1. el que pide la dirección (?lang=fr, un enlace compartido)
//   2. el que la persona eligió antes en otro estudio
//   3. el del navegador (un celular en francés abre la traducción francesa)
//   4. el original
export function pickLang(r, requested) {
  const have = studyLangs(r);
  if (requested && have.includes(requested)) return requested;
  const saved = savedLang();
  if (saved && have.includes(saved)) return saved;
  const browser = (navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || ""])
    .map((l) => String(l).toLowerCase().split("-")[0]);
  for (const b of browser) if (have.includes(b)) return b;
  return have[0];
}

// Adivina el idioma de un texto. Primero por el alfabeto; si son letras latinas,
// por las palabras cortas más comunes de cada idioma. Neil lo confirma en el panel.
const COMMON = {
  en: "the and of to is that it for you was with his not are this be have from they",
  fr: "le les et des est une que qui dans pour pas vous il sur au du ce nous sont mais",
  es: "el los las y que en un una es por para con no se del su lo como más pero",
  pt: "o os as e que em um uma é para com não do da se seu mais como mas ao",
  de: "der die das und ist nicht ein eine zu den mit sich auf auch dem ich sie es",
  it: "il che di e un una per non sono del della con si gli le ma anche come",
  nl: "de het een en van is dat niet op te zijn die met voor hij ook als",
  tl: "ang ng sa na at mga ay si ito ko hindi niya para kung siya",
  sw: "na ya wa kwa ni la za katika hii kama yeye lakini sana"
};
export function guessLang(text) {
  const t = String(text || "").replace(/<[^>]+>/g, " ");
  const letters = (t.match(/\p{L}/gu) || []).length || 1;
  const share = (re) => (t.match(re) || []).length / letters;
  if (share(/[؀-ۿ]/g) > 0.3) return "ar";
  if (share(/[Ѐ-ӿ]/g) > 0.3) return /[іїєґ]/i.test(t) ? "uk" : "ru";
  if (share(/[一-鿿]/g) > 0.2) return "zh";
  if (share(/[가-힯]/g) > 0.2) return "ko";
  if (share(/[ऀ-ॿ]/g) > 0.3) return "hi";
  const words = t.toLowerCase().split(/[^\p{L}]+/u).filter(Boolean).slice(0, 2000);
  let best = "en", bestScore = 0;
  Object.keys(COMMON).forEach((code) => {
    const set = new Set(COMMON[code].split(" "));
    const score = words.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0);
    if (score > bestScore) { best = code; bestScore = score; }
  });
  return best;
}
