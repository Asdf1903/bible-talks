/* =========================================================
   admin/voice.js: la voz de Neil (ElevenLabs) desde el panel
   Habla con la "ventanilla" /api/voice (api/voice.js en Vercel), que es la
   única que conoce la llave de ElevenLabs.

   Cómo se arma el audio de un estudio:
     1. SpokenText convierte el estudio en "texto para hablar", párrafo por párrafo
     2. Se parte en pedazos de ~2,000 letras (sin cortar párrafos)
     3. Cada pedazo se pide a la ventanilla, uno tras otro → MP3 + tiempos
     4. Los MP3 se pegan en uno solo y se anota en qué segundo empieza cada
        párrafo (para que el lector cambie de página solo mientras habla)

     5. saveAudio() sube el MP3 a Firebase Storage (audio/{estudio}/{huella}.mp3)
        y regresa los datos que admin.js guarda en el estudio (campo `audio`).
        La página de lectura toca ese MP3 mientras la huella siga igual al texto.

   Gastar créditos: solo al ARMAR el audio. Escucharlo no gasta.
   ========================================================= */
import { app, auth } from "../assets/firebase.js";
import {
  getStorage, ref, uploadBytes, getDownloadURL, deleteObject
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-storage.js";

const storage = getStorage(app);

const CHUNK_CHARS = 2000;

// Mensajes para cada código de error de la ventanilla
const MESSAGES = {
  "not-set-up": "Neil’s voice isn’t connected yet (the key is missing in Vercel).",
  "not-allowed": "Your account can’t use Neil’s voice. Try signing out and in again.",
  "no-credits": "There are no voice credits left this month.",
  "key-permissions": "The ElevenLabs key is missing a permission (it needs Text to Speech, and User → Read to see the credits).",
  "bad-key":"ElevenLabs didn’t accept the key. It may have been changed or deleted.",
  "busy": "ElevenLabs is busy right now. Please try again in a minute.",
  "too-long": "One part of the study is too long to read in one go.",
  "offline": "Neil’s voice only works on the website, not on this computer’s test copy.",
  "network": "Couldn’t reach the internet. Check the connection and try again.",
  "upload": "The recording was made but couldn’t be saved. Please press the button again (it won’t use credits again).",
  "upload-not-allowed": "The website isn’t allowed to save the recording yet (Storage rules). Please tell Israel."
};
export function voiceMessage(err) {
  return MESSAGES[err && err.code] || "Something went wrong with Neil’s voice" +
    (err && err.detail ? " (" + err.detail + ")" : "") + ".";
}

// Llama a la ventanilla con el "pase" de la sesión
async function call(payload) {
  if (!auth.currentUser) throw { code: "not-allowed" };
  const token = await auth.currentUser.getIdToken();
  let r;
  try {
    r = await fetch("/api/voice", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify(payload)
    });
  } catch (e) {
    throw { code: "network" };
  }
  // En la compu (servidor sencillo) /api/voice no existe: responde 404 o una página HTML
  const type = r.headers.get("content-type") || "";
  if (r.status === 404 || r.status === 405 || !type.includes("json")) throw { code: "offline" };
  const data = await r.json();
  if (!r.ok) throw { code: data.error, detail: data.detail };
  return data;
}

// ¿Cuántos créditos quedan? → { used, limit, left, resetsAt }
// (Se guarda un minuto para no preguntar cada vez que se abre un estudio.)
let creditsCache = null;
export async function getCredits(fresh) {
  if (!fresh && creditsCache && Date.now() - creditsCache.at < 60000) return creditsCache.data;
  const d = await call({ action: "credits" });
  const data = { used: d.used, limit: d.limit, left: Math.max(0, d.limit - d.used), resetsAt: d.resetsAt };
  creditsCache = { at: Date.now(), data };
  return data;
}

// El guion del estudio y lo que costaría (1 crédito ≈ 1 letra en el modelo normal)
export function plan(reading) {
  const script = window.SpokenText.script(reading);
  const parts = window.SpokenText.chunks(script, CHUNK_CHARS);
  return {
    script,
    parts,
    cost: parts.reduce((n, p) => n + p.text.length, 0),
    fingerprint: window.SpokenText.fingerprint(script.blocks.join("\n")),
    words: window.SpokenText.countWords(reading.bodyHtml)
  };
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

// Cuánto dura un pedazo de MP3, en segundos (lo mide el navegador)
let audioCtx = null;
async function durationOf(bytes, fallback) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const buf = await audioCtx.decodeAudioData(bytes.slice().buffer);
    return buf.duration;
  } catch (e) {
    return fallback;
  }
}

// Arma el audio completo de un estudio.
// onProgress(hechos, total) se llama después de cada pedazo.
// Regresa { blob, duration, blockTimes, wordTimes, fingerprint, chars }
//   blockTimes[n] = segundo en que empieza el párrafo n (0 = portada) o null si no se lee
//   wordTimes[n]  = segundos en que empieza cada palabra DICHA del párrafo n, separados
//                   por espacio ("12.3 12.61 12.9"; "" si no se lee). Va como texto porque
//                   Firestore no acepta listas dentro de listas. Con esto el lector sabe
//                   qué palabra va diciendo Neil (y la resalta).
export async function makeAudio(reading, onProgress) {
  const p = plan(reading);
  if (!p.parts.length) throw { code: "empty" };

  const pieces = [];
  const blockTimes = p.script.blocks.map(() => null);
  const words = p.script.blocks.map(() => []);
  let offset = 0;

  for (let i = 0; i < p.parts.length; i++) {
    const part = p.parts[i];
    const out = await call({
      action: "speak",
      text: part.text,
      previousText: i > 0 ? p.parts[i - 1].text : "",
      nextText: i < p.parts.length - 1 ? p.parts[i + 1].text : ""
    });
    const bytes = base64ToBytes(out.audio);
    const starts = out.alignment.starts || [];
    const ends = out.alignment.ends || [];
    const lastEnd = ends.length ? ends[ends.length - 1] : 0;
    const duration = await durationOf(bytes, lastEnd);

    part.starts.forEach((s) => {
      // Si los tiempos no traen esa letra, se calcula por proporción
      const t = starts[s.at] != null ? starts[s.at] : (s.at / part.text.length) * duration;
      blockTimes[s.block] = Math.round((offset + t) * 100) / 100;
    });

    // Cada palabra del trozo: el segundo de su primera letra
    part.pieces.forEach((pc) => {
      const re = /\S+/g;
      const txt = part.text.slice(pc.at, pc.at + pc.len);
      let m;
      while ((m = re.exec(txt))) {
        const at = pc.at + m.index;
        const t = starts[at] != null ? starts[at] : (at / part.text.length) * duration;
        words[pc.block].push((Math.round((offset + t) * 100) / 100).toString());
      }
    });

    pieces.push(bytes);
    offset += duration;
    if (onProgress) onProgress(i + 1, p.parts.length);
  }

  // Los MP3 se pueden pegar uno tras otro y siguen siendo un MP3 válido
  return {
    blob: new Blob(pieces, { type: "audio/mpeg" }),
    duration: Math.round(offset * 10) / 10,
    blockTimes,
    wordTimes: words.map((w) => w.join(" ")),
    fingerprint: p.fingerprint,
    chars: p.cost
  };
}

// Sube el audio a Firebase Storage y regresa lo que se guarda en el estudio.
// Cada grabación tiene su propio nombre (la huella del texto): así ningún celular
// se queda con una copia vieja guardada. La grabación anterior se borra.
// lang: "" para el original; "fr", "es"… para una traducción (audio/{id}/fr-{huella}.mp3)
export async function saveAudio(readingId, result, oldPath, lang) {
  const path = "audio/" + readingId + "/" + (lang ? lang + "-" : "") + result.fingerprint + ".mp3";
  const file = ref(storage, path);
  try {
    await uploadBytes(file, result.blob, {
      contentType: "audio/mpeg",
      cacheControl: "public, max-age=31536000" // nunca cambia: se puede guardar un año
    });
  } catch (e) {
    console.error(e);
    throw { code: e && e.code === "storage/unauthorized" ? "upload-not-allowed" : "upload" };
  }
  let url;
  try {
    url = await getDownloadURL(file);
  } catch (e) {
    console.error(e);
    throw { code: "upload" };
  }
  if (oldPath && oldPath !== path) {
    deleteObject(ref(storage, oldPath)).catch(() => {}); // si falla, solo queda un archivo de más
  }
  return {
    url,
    path,
    duration: result.duration,
    blockTimes: result.blockTimes,
    wordTimes: result.wordTimes,
    fingerprint: result.fingerprint,
    chars: result.chars
  };
}
