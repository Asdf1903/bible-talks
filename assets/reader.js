/* =========================================================
   Bible Talks: lógica de la página de lectura
   Qué hace este archivo, en orden:
     1. Pinta la lectura (portada + texto + cierre)
     2. La parte en páginas del tamaño de la pantalla (modo libro)
     3. Cambio de página: botones, swipe, toque en los bordes, teclado
     4. Tamaño de letra (A− / A+)
     5. Modo nocturno
     6. Escuchar (el navegador lee en voz alta)
     7. Recordar dónde se quedó el lector
   Sin librerías: JavaScript normal.
   ========================================================= */
// reading-loader.js llama a BibleReader.start(lectura) cuando ya tiene la lectura
window.BibleReader = { start: function (reading) {
  "use strict";

  var CATEGORIES = {
    "good-news": "Good News",
    "doctrine": "Doctrine",
    "bible-study": "Bible Study",
    "prophecy": "Prophecy"
  };

  // Elementos de la página
  var $ = function (id) { return document.getElementById(id); };
  var viewport = $("viewport");
  var pagesEl = $("pages");
  var prevBtn = $("prevBtn");
  var nextBtn = $("nextBtn");
  var pageLabel = $("pageLabel");
  var progressFill = $("progressFill");
  var listenBtn = $("listenBtn");
  var themeBtn = $("themeBtn");

  // localStorage puede fallar (modo incógnito, etc.): siempre con try/catch
  function load(key, fallback) {
    try { var v = localStorage.getItem(key); return v === null ? fallback : v; }
    catch (e) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); } catch (e) {}
  }

  /* ---------- 1. Pintar la lectura ---------- */

  function escapeHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  // Vista previa del panel (reading.html?preview=1): siempre abre en la página 1
  // y no recuerda dónde se quedó (si no, cada estudio nuevo abría donde se quedó el anterior).
  var isPreview = /[?&]preview=/.test(location.search);
  // Dónde se quedó, guardado por estudio Y por idioma (las páginas no coinciden entre idiomas)
  var posKey = "bt-pos-" + reading.id + (reading.lang && reading.original === false ? "-" + reading.lang : "");
  // Árabe (y otros de derecha a izquierda): por ahora se lee con scroll, no en páginas,
  // porque el modo libro pasa las hojas de izquierda a derecha. Ver BITACORA (punto 7).
  var isRtl = reading.dir === "rtl";

  function render() {
    var category = CATEGORIES[reading.category] || "";
    var words = reading.bodyHtml.replace(/<[^>]+>/g, " ").trim().split(/\s+/).length;
    var minutes = Math.max(1, Math.round(words / 200));
    var author = (reading.author || "").trim();

    document.title = reading.title + " · Bible Talks";
    // El idioma del texto: así el navegador parte bien las palabras y elige bien las letras
    if (reading.lang) pagesEl.lang = reading.lang;
    pagesEl.dir = isRtl ? "rtl" : "ltr";
    $("backLabel").textContent = category || "Back";
    $("backLink").href = "index.html#" + reading.category;

    // Lo que se dice en la portada (assets/spoken-text.js; la voz de Neil usa lo mismo)
    var spoken = window.SpokenText ? SpokenText.titleText(reading)
      : reading.title + ". " + (reading.subtitle ? reading.subtitle.replace(/·/g, ",") + ". " : "");

    pagesEl.innerHTML =
      '<header class="title-block" data-say="' + escapeHtml(spoken) + '">' +
        (category ? '<p class="eyebrow">' + escapeHtml(category) + "</p>" : "") +
        "<h1>" + escapeHtml(reading.title) + "</h1>" +
        (reading.subtitle ? '<p class="subtitle">' + escapeHtml(reading.subtitle) + "</p>" : "") +
        // Cada dato en su cajita: si no cabe, baja completo (sin puntos huérfanos).
        // Sin fecha: Neil no quiere que se vea. Sin autor = anónimo (no sale "By").
        '<p class="meta">' + (author ? "<span>By " + escapeHtml(author) + "</span> <span>· " : "<span>") +
        minutes + " min read</span></p>" +
      "</header>" +
      '<div class="body">' + reading.bodyHtml + "</div>" +
      '<footer class="end-card">' +
        '<div class="fleuron" aria-hidden="true">✦</div>' +
        (author ? '<p class="sign">' + escapeHtml(author) + "</p>" : "") +
        '<p>Questions or thoughts? <a href="index.html#contact">' +
          (author === "Neil Whatmough" ? "Write to Neil" : "Write to us") + "</a></p>" +
        '<div class="end-actions">' +
          '<button class="btn" type="button" data-share>Share this study</button>' +
          (reading.pdfUrl ? '<a class="btn" href="' + encodeURI(reading.pdfUrl) + '" download>Download PDF</a>' : "") +
          '<a class="btn ghost" href="index.html#' + reading.category + '">More ' + escapeHtml(category) + "</a>" +
        "</div>" +
        '<span id="endMark"></span>' +
      "</footer>";

    // Cada párrafo es un "bloque" que se puede leer en voz alta.
    // La lista sale de assets/spoken-text.js: así el audio de Neil y el texto
    // cuentan los párrafos igual (incluye los renglones de las listas con guion).
    pagesEl.querySelectorAll(window.SpokenText ? SpokenText.BLOCKS
      : ".body > p, .body > blockquote, .body > h2, .body > h3, .body > ul > li, .body > ol > li")
      .forEach(function (el) { el.setAttribute("data-say", ""); });

    // Vista previa del panel: solo el estudio, sin salidas a otras páginas
    // (si no, Neil podía terminar navegando el sitio dentro del "celular").
    if (isPreview) {
      $("backLink").style.visibility = "hidden";
      $("shareBtn").style.display = "none"; // compartir no tiene sentido en la vista previa
      $("qrBtn").style.display = "none";    // ni el QR
      var endActions = pagesEl.querySelector(".end-actions");
      if (endActions) endActions.remove();
      pagesEl.querySelectorAll(".end-card a").forEach(function (a) {
        a.replaceWith(document.createTextNode(a.textContent)); // "Write to Neil" como texto
      });
      // Enlaces dentro del estudio (YouTube, etc.): que se abran aparte, no dentro de la vista previa
      pagesEl.querySelectorAll(".body a[href]").forEach(function (a) {
        a.target = "_blank";
        a.rel = "noopener";
      });
    }
  }

  /* ---------- 2. Partir en páginas ---------- */
  // Truco: el texto se acomoda en columnas del alto de la pantalla.
  // Cada columna es una página. Para "cambiar de página" movemos el texto
  // hacia la izquierda el ancho de una página (o de dos, en pantallas grandes).

  var perView = 1;     // páginas visibles a la vez (1 en celular, 2 en pantalla grande)
  var step = 0;        // ancho de una página + el espacio entre páginas
  var totalPages = 1;
  var totalViews = 1;
  var view = 0;        // vista actual (0 = la primera)

  function blocks() {
    return pagesEl.querySelectorAll("[data-say]");
  }

  // Modo de respaldo: lectura con scroll normal (sin páginas)
  var scrollMode = false;
  function setScrollMode(on) {
    scrollMode = on;
    document.body.classList.toggle("scroll-mode", on);
    if (on) {
      pagesEl.style.transform = "none";
      pageLabel.textContent = "Scroll to read";
      prevBtn.disabled = true;
      nextBtn.disabled = true;
      updateScrollProgress();
    }
  }

  function updateScrollProgress() {
    var max = viewport.scrollHeight - viewport.clientHeight;
    progressFill.style.width = (max > 0 ? viewport.scrollTop / max * 100 : 100) + "%";
  }

  viewport.addEventListener("scroll", function () {
    if (!scrollMode) return;
    updateScrollProgress();
    if (!isPreview) save(posKey, String(firstBlockInView()));
  }, { passive: true });

  // ¿En qué página (0, 1, 2...) cae este elemento?
  function pageOf(el) {
    var left = el.getBoundingClientRect().left - pagesEl.getBoundingClientRect().left;
    return Math.max(0, Math.floor((left + 2) / step));
  }

  function viewOf(el) {
    return Math.floor(pageOf(el) / perView);
  }

  // Primer párrafo visible en la vista actual (para no perder el lugar)
  function firstBlockInView() {
    var list = blocks();
    if (scrollMode) {
      var top = viewport.getBoundingClientRect().top;
      for (var j = 0; j < list.length; j++) {
        if (list[j].getBoundingClientRect().bottom > top + 4) return j;
      }
      return 0;
    }
    var firstPage = view * perView;
    for (var i = 0; i < list.length; i++) {
      var rects = list[i].getClientRects();
      var last = rects[rects.length - 1];
      if (!last) continue;
      var endPage = Math.floor((last.left - pagesEl.getBoundingClientRect().left + 2) / step);
      if (endPage >= firstPage) return i;
    }
    return 0;
  }

  // Un título con una palabra muy larga ("PROPITIATION") no se parte en dos renglones:
  // se achica la letra del título hasta que la palabra quepa en la página.
  function fitTitle() {
    var h1 = pagesEl.querySelector(".title-block h1");
    if (!h1) return;
    h1.style.fontSize = "";
    var size = 2.1; // el mismo de reader.css
    while (h1.scrollWidth > h1.clientWidth + 1 && size > 1.2) {
      size -= 0.1;
      h1.style.fontSize = size.toFixed(1) + "em";
    }
  }

  function layout(keepBlock) {
    var width = viewport.clientWidth;
    var height = viewport.clientHeight;
    if (!width || !height) return; // la página aún no tiene tamaño
    if (isRtl) {
      // Derecha a izquierda: scroll normal (ver arriba, isRtl)
      setScrollMode(true);
      var br = blocks()[keepBlock];
      if (br && keepBlock > 0) br.scrollIntoView({ block: "start" });
      return;
    }
    perView = window.innerWidth >= 900 ? 2 : 1; // igual que el @media de reader.css
    var gap = perView === 2 ? 112 : 44;

    setScrollMode(false);
    var colWidth = (width - (perView - 1) * gap) / perView;
    pagesEl.style.height = height + "px";
    // Ancho de columna (y no "número de columnas"): así lo hacen los lectores de
    // libros en iPhone. El -1 evita que un redondeo deje una columna menos.
    pagesEl.style.columnCount = "auto";
    pagesEl.style.columnWidth = Math.floor(colWidth - 1) + "px";
    pagesEl.style.columnGap = gap + "px";
    fitTitle();

    step = colWidth + gap;
    var endMark = $("endMark");
    totalPages = pageOf(endMark) + 1;
    totalViews = Math.ceil(totalPages / perView);

    // Respaldo: si el navegador no partió el texto en páginas (el final del texto
    // quedó más abajo de la pantalla), se lee con scroll normal.
    if (endMark.getBoundingClientRect().bottom > viewport.getBoundingClientRect().bottom + 4) {
      setScrollMode(true);
      var b0 = blocks()[keepBlock];
      if (b0 && keepBlock > 0) b0.scrollIntoView({ block: "start" });
      return;
    }

    var target = 0;
    if (typeof keepBlock === "number") {
      var b = blocks()[keepBlock];
      if (b) target = viewOf(b);
    }
    goTo(target, false);
  }

  function goTo(v, animate) {
    if (scrollMode) return;
    view = Math.max(0, Math.min(v, totalViews - 1));
    pagesEl.classList.toggle("dragging", animate === false);
    pagesEl.style.transform = "translateX(" + (-view * perView * step) + "px)";
    if (animate === false) {
      pagesEl.offsetWidth; // fuerza el repintado antes de reactivar la animación
      pagesEl.classList.remove("dragging");
    }

    var first = view * perView + 1;
    var last = Math.min(first + perView - 1, totalPages);
    pageLabel.textContent = (first === last ? "Page " + first : "Pages " + first + "–" + last) +
      " of " + totalPages;
    prevBtn.disabled = view === 0;
    nextBtn.disabled = view >= totalViews - 1;
    progressFill.style.width = ((view + 1) / totalViews * 100) + "%";

    if (!isPreview) save(posKey, String(firstBlockInView()));
  }

  function next() { goTo(view + 1); }
  function prev() { goTo(view - 1); }

  /* ---------- 3. Cambiar de página ---------- */

  prevBtn.addEventListener("click", prev);
  nextBtn.addEventListener("click", next);

  document.addEventListener("keydown", function (e) {
    if (e.key === "ArrowRight" || e.key === "PageDown") { next(); e.preventDefault(); }
    if (e.key === "ArrowLeft" || e.key === "PageUp") { prev(); e.preventDefault(); }
  });

  // Swipe con el dedo: el texto sigue al dedo y al soltar cambia de página
  var touch = null;

  viewport.addEventListener("touchstart", function (e) {
    if (scrollMode || e.touches.length !== 1) return;
    touch = { x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, horizontal: null };
  }, { passive: true });

  viewport.addEventListener("touchmove", function (e) {
    if (!touch) return;
    touch.dx = e.touches[0].clientX - touch.x;
    var dy = e.touches[0].clientY - touch.y;
    if (touch.horizontal === null && (Math.abs(touch.dx) > 8 || Math.abs(dy) > 8)) {
      touch.horizontal = Math.abs(touch.dx) > Math.abs(dy);
    }
    if (touch.horizontal) {
      pagesEl.classList.add("dragging");
      // Resistencia al jalar más allá de la primera o la última página
      var edge = (view === 0 && touch.dx > 0) || (view === totalViews - 1 && touch.dx < 0);
      var dx = edge ? touch.dx * 0.25 : touch.dx;
      pagesEl.style.transform = "translateX(" + (-view * perView * step + dx) + "px)";
    }
  }, { passive: true });

  viewport.addEventListener("touchend", function () {
    if (!touch) return;
    pagesEl.classList.remove("dragging");
    if (touch.horizontal && Math.abs(touch.dx) > 50) {
      touch.dx < 0 ? next() : prev();
    } else {
      goTo(view); // regresa a su lugar
    }
    touch = null;
  });

  // Toque o click en el borde izquierdo / derecho de la página
  viewport.addEventListener("click", function (e) {
    if (scrollMode || e.target.closest("a, button")) return;
    if (!aaPanel.hidden || !langMenu.hidden) return; // ese toque solo cierra el panelito
    if (window.getSelection && String(window.getSelection())) return; // está seleccionando texto
    var r = viewport.getBoundingClientRect();
    var x = (e.clientX - r.left) / r.width;
    if (x < 0.25) prev();
    else if (x > 0.75) next();
  });

  /* ---------- 4. Tamaño de letra ---------- */

  var SIZES = [16, 17, 19, 21, 24, 27, 30];
  var sizeIndex = Math.min(SIZES.length - 1, Math.max(0, parseInt(load("bt-size", "2"), 10) || 2));

  function applySize(newIndex) {
    var keep = firstBlockInView();
    sizeIndex = newIndex;
    pagesEl.style.setProperty("--read-size", SIZES[sizeIndex] + "px");
    $("fontDown").disabled = sizeIndex === 0;
    $("fontUp").disabled = sizeIndex === SIZES.length - 1;
    save("bt-size", String(sizeIndex));
    layout(keep);
  }

  $("fontDown").addEventListener("click", function () { if (sizeIndex > 0) applySize(sizeIndex - 1); });
  $("fontUp").addEventListener("click", function () { if (sizeIndex < SIZES.length - 1) applySize(sizeIndex + 1); });

  /* Velocidad de Listen (panel "Aa"): Slower 0.85 · Normal 1 · Faster 1.15. Se recuerda (bt-speed).
     Con la voz de Neil cambia al momento (playbackRate: el tono no cambia y el resaltado
     sigue al audio); con la voz de la computadora, desde la siguiente oración. */
  var speed = parseFloat(load("bt-speed", "1")) || 1;
  function paintSpeed() {
    Array.prototype.forEach.call(document.querySelectorAll("[data-speed]"), function (b) {
      b.setAttribute("aria-pressed", String(parseFloat(b.dataset.speed) === speed));
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll("[data-speed]"), function (b) {
    b.addEventListener("click", function () {
      speed = parseFloat(b.dataset.speed) || 1;
      save("bt-speed", String(speed));
      if (neil) neil.playbackRate = speed;
      paintSpeed();
    });
  });
  paintSpeed();

  /* ---------- 5. Modo nocturno ---------- */

  var ICON_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  var ICON_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var systemDark = window.matchMedia("(prefers-color-scheme: dark)");

  function isDark() {
    var t = document.documentElement.dataset.theme;
    return t ? t === "dark" : systemDark.matches;
  }

  // El botón está en el panelito "Aa": ícono + lo que hace al tocarlo
  function paintThemeButton() {
    themeBtn.innerHTML = (isDark() ? ICON_SUN : ICON_MOON) + (isDark() ? "Day mode" : "Night mode");
  }

  themeBtn.addEventListener("click", function () {
    var theme = isDark() ? "light" : "dark";
    document.documentElement.dataset.theme = theme;
    save("bt-theme", theme);
    paintThemeButton();
  });
  systemDark.addEventListener("change", paintThemeButton);

  /* ---------- 5b. Panelito "Aa" y menú de idioma ----------
     A la vista solo quedan idioma, "Aa" y Listen. "Aa" abre un panelito con
     tamaño de letra, modo nocturno, compartir y QR (como Kindle / Apple Books).
     Se cierra al tocar afuera o con Escape. */
  var aaBtn = $("aaBtn"), aaPanel = $("aaPanel");
  var langBtn = $("langBtn"), langMenu = $("langMenu");

  function closePanels(except) {
    [[aaBtn, aaPanel], [langBtn, langMenu]].forEach(function (p) {
      if (p[1] === except) return;
      p[1].hidden = true;
      p[0].setAttribute("aria-expanded", "false");
    });
  }
  function togglePanel(btn, panel) {
    var open = panel.hidden;
    closePanels(panel);
    panel.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
    if (open) fitPanel(panel);
  }
  // Que el panelito quepa en la pantalla: abre pegado a la derecha de su botón, pero si
  // se sale por un lado (celular angosto, botón a media barra), se recorre hasta caber.
  function fitPanel(panel) {
    panel.style.right = "";
    panel.style.left = "";
    var margin = 8;
    var r = panel.getBoundingClientRect();
    var wide = document.documentElement.clientWidth;
    var shift = 0;
    if (r.left < margin) shift = margin - r.left;                       // se sale por la izquierda → a la derecha
    else if (r.right > wide - margin) shift = (wide - margin) - r.right; // se sale por la derecha → a la izquierda
    if (shift) panel.style.right = (parseFloat(getComputedStyle(panel).right) || 0) - shift + "px";
  }
  window.addEventListener("resize", function () {
    [aaPanel, langMenu].forEach(function (p) { if (!p.hidden) fitPanel(p); });
  });
  aaBtn.addEventListener("click", function (e) { e.stopPropagation(); togglePanel(aaBtn, aaPanel); });
  langBtn.addEventListener("click", function (e) { e.stopPropagation(); togglePanel(langBtn, langMenu); });
  document.addEventListener("click", function (e) {
    if (!e.target.closest(".pop-panel")) closePanels();
  });
  document.addEventListener("keydown", function (e) { if (e.key === "Escape") closePanels(); });
  // Compartir y QR abren su propia ventana: el panelito se cierra
  $("shareBtn").addEventListener("click", function () { closePanels(); });
  $("qrBtn").addEventListener("click", function () { closePanels(); });

  // Idiomas: reading.langs = [{ code, name }] (solo si hay más de uno; lo arma reading-loader.js)
  var langs = reading.langs || [];
  if (langs.length > 1) {
    langBtn.hidden = false;
    $("langCode").textContent = String(reading.lang || "").toUpperCase();
    langBtn.setAttribute("aria-label", "Language: " + (langs.filter(function (l) {
      return l.code === reading.lang; })[0] || {}).name + ". Choose another language");
    langs.forEach(function (l) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "aa-item" + (l.code === reading.lang ? " on" : "");
      b.setAttribute("role", "menuitemradio");
      b.setAttribute("aria-checked", String(l.code === reading.lang));
      b.lang = l.code;
      b.textContent = l.name;
      b.addEventListener("click", function () {
        closePanels();
        if (l.code === reading.lang || !window.BibleReader.onLang) return;
        stopAll();
        // Abrir el otro idioma más o menos en el mismo lugar (los párrafos casi coinciden)
        try { sessionStorage.setItem("bt-switch-pos", String(firstBlockInView() / Math.max(1, blocks().length))); } catch (err) {}
        window.BibleReader.onLang(l.code);
      });
      langMenu.appendChild(b);
    });
  }

  /* ---------- 6. Escuchar ---------- */
  // Usa la voz que ya trae el celular o la computadora (gratis).
  // Lee ORACIÓN por oración (los párrafos de Neil son largos): resalta la oración
  // que va leyendo y, si la voz lo permite, también la palabra. Cuando lo que lee
  // ya está en la página siguiente, cambia de página solo.
  //
  // Cómo resalta sin tocar el texto: con "rangos" (un pedazo de texto marcado del
  // carácter X al Y) y la función de resaltado del navegador (CSS Custom Highlight).
  // Si el navegador es viejo y no la tiene, resalta el párrafo completo.

  var ICON_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12-7.5a1 1 0 0 0 0-1.72l-12-7.5A1 1 0 0 0 7 4.5z"/></svg>';
  var ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';

  var synth = window.speechSynthesis;
  var voice = null;
  var playing = false;
  var session = 0;     // cambia cada vez que se detiene, para ignorar avisos viejos
  var current = null;  // dónde va: { block: párrafo, unit: pedazo dentro del párrafo }

  var canHighlight = !!(window.CSS && CSS.highlights && window.Highlight);
  var hlSentence = canHighlight ? new Highlight() : null;
  var hlWord = canHighlight ? new Highlight() : null;
  if (canHighlight) {
    CSS.highlights.set("bt-sentence", hlSentence);
    CSS.highlights.set("bt-word", hlWord);
  }

  function paintListenButton() {
    listenBtn.innerHTML = (playing ? ICON_PAUSE : ICON_PLAY) +
      '<span class="listen-label">' + (playing ? "Pause" : "Listen") + "</span>";
    listenBtn.setAttribute("aria-label", playing ? "Pause reading" : "Listen to this reading");
  }

  // Escoge la voz del idioma del estudio que suene más natural
  // (un estudio en francés, con una voz francesa)
  var readLang = (reading.lang || "en").toLowerCase();
  function pickVoice() {
    if (!synth) return;
    var mine = synth.getVoices().filter(function (v) {
      return String(v.lang).toLowerCase().replace("_", "-").split("-")[0] === readLang;
    });
    var preferred = /natural|neural|google|samantha|daniel|karen|moira|serena|aria|jenny|guy|thomas|amelie|monica|paulina|maged/i;
    voice = mine.filter(function (v) { return preferred.test(v.name); })[0] ||
            mine.filter(function (v) { return v.localService; })[0] ||
            mine[0] || null;
  }

  // --- El texto de un párrafo como una sola tira, sabiendo de qué nodo sale cada letra ---
  function textMap(el) {
    var nodes = [], text = "", n;
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while ((n = walker.nextNode())) {
      nodes.push({ node: n, start: text.length });
      text += n.nodeValue;
    }
    return { text: text, nodes: nodes };
  }

  // Rango del carácter `from` al `to` dentro de un párrafo
  function rangeFor(map, from, to) {
    function at(pos, isEnd) {
      for (var i = 0; i < map.nodes.length; i++) {
        var item = map.nodes[i], end = item.start + item.node.nodeValue.length;
        if (pos < end || (isEnd && pos === end)) return { node: item.node, offset: Math.max(0, pos - item.start) };
      }
      var last = map.nodes[map.nodes.length - 1];
      return { node: last.node, offset: last.node.nodeValue.length };
    }
    var a = at(from, false), b = at(to, true);
    var r = document.createRange();
    r.setStart(a.node, a.offset);
    r.setEnd(b.node, b.offset);
    return r;
  }

  // Parte el texto en oraciones. Un punto cuenta como fin de oración solo si:
  //   - lo sigue un espacio (así "3.16" no se corta),
  //   - lo que sigue NO empieza en minúscula o número ("1 Cor. 13" no se corta), y
  //   - no es una abreviatura conocida ("Mr. Smith", "Rom. 5").
  // Pedacitos muy cortos se pegan al siguiente.
  var ABBR = /(?:^|[\s(])(mr|mrs|ms|dr|st|rev|gen|ex|lev|num|deut|josh|judg|sam|kgs|chron|neh|esth|ps|prov|eccl|isa|jer|lam|ezek|dan|hos|obad|mic|nah|hab|zeph|hag|zech|mal|matt|mk|lk|jn|rom|cor|gal|eph|phil|col|thess|tim|tit|philem|heb|jas|pet|vs|cf|ch|vv|e\.g|i\.e|etc|no)\.$/i;
  function sentenceSpans(text) {
    var out = [], start = 0, i = 0, L = text.length;
    function push(a, b) {
      while (a < b && /\s/.test(text[a])) a++;
      while (b > a && /\s/.test(text[b - 1])) b--;
      if (b > a) out.push({ from: a, to: b });
    }
    while (i < L) {
      if (/[.!?…]/.test(text[i])) {
        var j = i + 1;
        while (j < L && /[.!?…"”’)\]]/.test(text[j])) j++;
        var after = text.slice(j).match(/^\s+(\S)/);
        var isEnd = j >= L || (after && !/[a-z0-9]/.test(after[1]));
        if (isEnd && text[i] === "." && j === i + 1 && ABBR.test(text.slice(Math.max(start, i - 8), i + 1))) isEnd = false;
        if (isEnd) { push(start, j); start = j; i = j; continue; }
      }
      i++;
    }
    push(start, L);
    for (var k = 0; k < out.length - 1; k++) {
      if (out[k].to - out[k].from < 12) { out[k + 1].from = out[k].from; out.splice(k, 1); k--; }
    }
    return out;
  }

  // Lo que se le da a la voz de un jalón. Oraciones muy largas se parten en comas,
  // porque algunas voces se cortan solas a los ~15 segundos.
  var MAX_CHUNK = 180;
  function speechUnits(text) {
    var units = [];
    sentenceSpans(text).forEach(function (s) {
      var from = s.from;
      while (s.to - from > MAX_CHUNK) {
        var piece = text.slice(from, from + MAX_CHUNK);
        var cut = Math.max(piece.lastIndexOf(", "), piece.lastIndexOf("; "), piece.lastIndexOf(": "),
                           piece.lastIndexOf(" — "), piece.lastIndexOf(" – "));
        if (cut < 40) cut = piece.lastIndexOf(" ");
        if (cut < 1) break;
        units.push({ from: from, to: from + cut + 1, sFrom: s.from, sTo: s.to });
        from += cut + 1;
        while (from < s.to && /\s/.test(text[from])) from++;
      }
      units.push({ from: from, to: s.to, sFrom: s.from, sTo: s.to });
    });
    return units.map(function (u) { u.text = text.slice(u.from, u.to); return u; });
  }

  // Los pedazos de un bloque. El encabezado trae su propio texto (data-say="…"):
  // se lee entero y se resalta el bloque.
  function unitsOf(el) {
    var say = el.getAttribute("data-say");
    if (say) return { map: null, list: [{ text: say }] };
    var map = textMap(el);
    return { map: map, list: map.nodes.length ? speechUnits(map.text) : [] };
  }

  // ¿En qué vista (pantalla de páginas) está este rango? -1 si no se sabe
  function viewOfRange(r) {
    var rect = r.getClientRects()[0];
    if (!rect) return -1;
    var page = Math.max(0, Math.floor((rect.left - pagesEl.getBoundingClientRect().left + 2) / step));
    return Math.floor(page / perView);
  }

  // Que se vea lo que se está leyendo: cambia de página (o hace scroll) si hace falta
  function showRange(r) {
    if (scrollMode) {
      var rect = r.getClientRects()[0], vr = viewport.getBoundingClientRect();
      if (rect && (rect.top < vr.top || rect.bottom > vr.bottom)) {
        viewport.scrollBy({ top: rect.top - vr.top - vr.height / 3, behavior: "smooth" });
      }
      return;
    }
    var v = viewOfRange(r);
    if (v >= 0 && v !== view) goTo(v);
  }

  function showBlock(el) {
    if (scrollMode) { el.scrollIntoView({ block: "center", behavior: "smooth" }); return; }
    var v = viewOf(el);
    if (v !== view) goTo(v);
  }

  function clearMarks() {
    pagesEl.querySelectorAll(".speaking").forEach(function (el) { el.classList.remove("speaking"); });
    if (canHighlight) { hlSentence.clear(); hlWord.clear(); }
  }

  // Resalta la oración que empieza a leer
  function markUnit(el, info, unit) {
    clearMarks();
    if (!info.map) { el.classList.add("speaking"); showBlock(el); return; }
    if (canHighlight) hlSentence.add(rangeFor(info.map, unit.sFrom, unit.sTo));
    else el.classList.add("speaking");
    showRange(rangeFor(info.map, unit.from, unit.to));
  }

  // Resalta la palabra que está diciendo (solo si la voz avisa en qué palabra va)
  function markWord(info, unit, charIndex, charLength) {
    var from = unit.from + charIndex;
    var len = charLength || ((/^\S+/.exec(info.map.text.slice(from, unit.to)) || [""])[0].length);
    var to = Math.min(from + len, unit.to);
    if (to <= from) return;
    var r = rangeFor(info.map, from, to);
    if (canHighlight) { hlWord.clear(); hlWord.add(r); }
    showRange(r); // la página cambia justo en la palabra que pasa a la otra hoja
  }

  function speakFrom(bi, ui, mySession) {
    if (mySession !== session) return;
    var list = blocks();
    if (bi >= list.length) { stopListening(); clearMarks(); current = null; return; }
    var el = list[bi];
    var info = unitsOf(el);
    if (ui >= info.list.length) { speakFrom(bi + 1, 0, mySession); return; }
    var unit = info.list[ui];
    current = { block: bi, unit: ui };
    markUnit(el, info, unit);

    var u = new SpeechSynthesisUtterance(unit.text);
    if (voice) { u.voice = voice; u.lang = voice.lang; } else { u.lang = readLang === "en" ? "en-US" : readLang; }
    u.rate = 0.92 * speed; // un poco más pausado que lo normal, por la velocidad elegida en "Aa"
    u.onboundary = function (e) {
      if (mySession !== session || !info.map || (e.name && e.name !== "word")) return;
      markWord(info, unit, e.charIndex, e.charLength);
    };
    u.onend = function () { speakFrom(bi, ui + 1, mySession); };
    u.onerror = function (e) {
      if (e.error === "interrupted" || e.error === "canceled") return;
      speakFrom(bi, ui + 1, mySession);
    };
    synth.speak(u);
  }

  // Desde dónde empezar: lo que se quedó resaltado si sigue a la vista;
  // si no, la primera oración que se ve en esta página.
  function startPoint() {
    var list = blocks();
    if (current && list[current.block]) {
      var info0 = unitsOf(list[current.block]), u0 = info0.list[current.unit];
      if (scrollMode || !u0) return current;
      var v0 = info0.map ? viewOfRange(rangeFor(info0.map, u0.from, u0.to)) : viewOf(list[current.block]);
      if (v0 === view) return current;
    }
    var bi = firstBlockInView();
    var el = list[bi];
    if (!el || scrollMode) return { block: bi, unit: 0 };
    var info = unitsOf(el);
    if (info.map) {
      for (var k = 0; k < info.list.length; k++) {
        if (viewOfRange(rangeFor(info.map, info.list[k].from, info.list[k].to)) >= view) return { block: bi, unit: k };
      }
    }
    return { block: bi, unit: 0 };
  }

  function startListening() {
    if (!voice) pickVoice();
    synth.cancel();
    var from = startPoint();
    playing = true;
    session++;
    paintListenButton();
    speakFrom(from.block, from.unit, session);
  }

  // Pausa: la oración se queda resaltada para saber dónde iba
  function stopListening() {
    playing = false;
    session++;
    if (synth) synth.cancel();
    paintListenButton();
  }

  /* ---------- 6b. La voz de Neil (MP3 grabado desde el panel) ----------
     Si el estudio tiene grabación (reading.audio) y el texto no ha cambiado desde
     que se grabó (misma "huella", assets/spoken-text.js), Listen toca el MP3.
     Si no, usa la voz de la computadora (arriba).
     El panel anotó en qué segundo empieza cada párrafo (audio.blockTimes). Con eso
     se resalta el párrafo que va diciendo; dentro del párrafo, la oración se calcula
     por proporción del tiempo. Cuando lo que dice pasa a otra página, cambia sola. */
  var canSpeak = !!synth && typeof SpeechSynthesisUtterance !== "undefined";
  var useNeil = false;   // se decide al arrancar, ya con la lectura pintada
  var neil = null;       // el reproductor (<audio>) con la voz de Neil
  var neilTimes = [];    // segundo en que empieza cada bloque (null = no se dice)
  var neilMark = "";     // lo último resaltado ("bloque:oración"), para no repetir
  var neilStarted = false;

  function neilAudioOk() {
    var a = reading.audio;
    if (!a || !/^https:\/\//.test(a.url || "") || !a.blockTimes || !window.SpokenText) return false;
    try {
      var scr = SpokenText.script(reading);
      return SpokenText.fingerprint(scr.blocks.join("\n")) === a.fingerprint &&
        a.blockTimes.length === blocks().length;
    } catch (e) {
      return false;
    }
  }

  // ¿Qué bloque se está diciendo en el segundo t? (-1 = todavía ninguno)
  function neilBlockAt(t) {
    var bi = -1;
    for (var i = 0; i < neilTimes.length; i++) {
      if (neilTimes[i] != null && neilTimes[i] <= t + 0.05) bi = i;
    }
    return bi;
  }
  // Segundo en que termina el bloque bi (= empieza el siguiente que se dice)
  function neilEndOf(bi) {
    for (var j = bi + 1; j < neilTimes.length; j++) if (neilTimes[j] != null) return neilTimes[j];
    return (neil && isFinite(neil.duration) && neil.duration) || reading.audio.duration || neilTimes[bi] + 1;
  }

  /* Tiempos por palabra (grabaciones hechas desde el 2026-11-28; audio.wordTimes).
     El panel anotó en qué segundo empieza cada palabra DICHA. Pero lo dicho no es
     idéntico a lo que se ve ("ROMANS 3v23" se dice "Romans chapter 3, verse 23"),
     así que se emparejan en dos pasos:
       1. Cada palabra dicha busca su igual entre las siguientes que se ven ("Romans" = "ROMANS").
       2. Las que no encontraron pareja ("chapter 3, verse 23") se reparten entre las
          palabras que se ven y quedaron sin pareja en ese hueco (aquí, "3v23").
     Así el resaltado va palabra por palabra. */
  var neilSpoken = null;   // el guion (SpokenText.script) del estudio, una sola vez
  var neilWordCache = [];  // por bloque: { el, list: [{ t, from, to }] } o list = null
  var neilWordMark = "";

  function normWord(w) {
    return w.toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]/gu, "");
  }

  function neilWordsOf(bi, el, info) {
    var c = neilWordCache[bi];
    if (c && c.el === el) return c.list;
    var list = null;
    var times = (reading.audio.wordTimes || [])[bi];
    if (times && info.map) {
      if (!neilSpoken) neilSpoken = SpokenText.script(reading).blocks;
      var said = (neilSpoken[bi] || "").split(/\s+/).filter(Boolean);
      var secs = times.split(" ").map(Number);
      var seen = [], re = /\S+/g, m;
      while ((m = re.exec(info.map.text))) {
        var n = normWord(m[0]);
        if (n) seen.push({ from: m.index, to: m.index + m[0].length, n: n });
      }
      if (said.length && said.length === secs.length && seen.length) {
        // Paso 1: parejas seguras (pair[k] = palabra que se ve, o -1)
        var pair = [], j = 0, k, d;
        for (k = 0; k < said.length; k++) {
          var w = normWord(said[k]), hit = -1;
          if (w) for (d = 0; d < 4 && j + d < seen.length; d++) {
            if (seen[j + d].n === w) { hit = j + d; break; }
          }
          pair.push(hit);
          if (hit >= 0) j = hit + 1;
        }
        // Paso 2: cada tramo sin pareja se reparte en el hueco entre sus vecinas
        for (k = 0; k < said.length; k++) {
          if (pair[k] >= 0) continue;
          var a = k;
          while (k + 1 < said.length && pair[k + 1] < 0) k++;
          var prev = a > 0 ? pair[a - 1] : -1;
          var next = k + 1 < said.length ? pair[k + 1] : seen.length;
          var gap = next - prev - 1, len = k - a + 1;
          for (d = 0; d < len; d++) {
            pair[a + d] = gap > 0 ? prev + 1 + Math.floor(d * gap / len)
                                  : (next < seen.length ? next : Math.max(prev, 0));
          }
        }
        list = said.map(function (s, i) {
          var v = seen[pair[i]];
          return { t: secs[i], from: v.from, to: v.to };
        });
      }
    }
    neilWordCache[bi] = { el: el, list: list };
    return list;
  }

  // Resalta oración + palabra a partir de la palabra que Neil está diciendo
  function neilMarkWord(bi, el, info, wl, t) {
    var k = 0;
    while (k < wl.length - 1 && wl[k + 1].t <= t + 0.05) k++;
    var w = wl[k], ui = 0;
    while (ui < info.list.length - 1 && info.list[ui].to <= w.from) ui++;
    var key = bi + ":" + ui;
    if (key !== neilMark) {
      neilMark = key;
      neilWordMark = "";
      current = { block: bi, unit: ui };
      clearMarks();
      var u = info.list[ui];
      if (canHighlight) hlSentence.add(rangeFor(info.map, u.sFrom, u.sTo));
      else el.classList.add("speaking");
    }
    var wkey = bi + ":" + w.from;
    if (wkey === neilWordMark) return;
    neilWordMark = wkey;
    var r = rangeFor(info.map, w.from, w.to);
    if (canHighlight) { hlWord.clear(); hlWord.add(r); }
    showRange(r); // la página cambia justo en la palabra que pasa a la otra hoja
  }

  function neilTick() {
    var t = neil.currentTime, bi = neilBlockAt(t);
    var el = blocks()[bi];
    if (!el) return;
    var info = unitsOf(el);
    if (!info.list.length) return;
    var wl = neilWordsOf(bi, el, info);
    if (wl) { neilMarkWord(bi, el, info, wl, t); return; }
    var ui = 0;
    if (info.map && info.list.length > 1) {
      var start = neilTimes[bi], end = neilEndOf(bi);
      var pos = Math.max(0, Math.min(0.999, (t - start) / Math.max(0.1, end - start))) * info.map.text.length;
      while (ui < info.list.length - 1 && info.list[ui].to <= pos) ui++;
    }
    var key = bi + ":" + ui;
    if (key === neilMark) return;
    neilMark = key;
    current = { block: bi, unit: ui };
    markUnit(el, info, info.list[ui]);
  }

  // Segundo donde empieza un punto { block, unit } del texto
  function neilTimeOf(point) {
    var bi = point.block;
    while (bi < neilTimes.length && neilTimes[bi] == null) bi++;
    if (bi >= neilTimes.length) return 0;
    var t = neilTimes[bi];
    if (bi === point.block && point.unit > 0) {
      var el = blocks()[bi], info = unitsOf(el), u = info.list[point.unit];
      var wl = u ? neilWordsOf(bi, el, info) : null;
      if (wl) {
        for (var k = 0; k < wl.length; k++) if (wl[k].from >= u.from) return wl[k].t;
      } else if (info.map && u) {
        t += (u.from / info.map.text.length) * (neilEndOf(bi) - t);
      }
    }
    return t;
  }

  // "timeupdate" avisa solo ~4 veces por segundo: muy lento para ir palabra por
  // palabra. Mientras suena, se revisa en cada cuadro de la pantalla.
  var neilFrame = 0;
  function neilLoop() {
    cancelAnimationFrame(neilFrame);
    if (!neil || neil.paused) return;
    neilTick();
    neilFrame = requestAnimationFrame(neilLoop);
  }

  function neilSeek(t) {
    // Antes de saber cuánto dura, el celular no deja moverse: esperar a que sepa
    if (neil.readyState >= 1) neil.currentTime = t;
    else neil.addEventListener("loadedmetadata", function () { neil.currentTime = t; }, { once: true });
  }

  function neilSetup() {
    neil = new Audio(reading.audio.url);
    neil.preload = "auto";
    neil.playbackRate = speed; // la velocidad elegida en "Aa"
    neil.defaultPlaybackRate = speed;
    neilTimes = reading.audio.blockTimes;
    neil.addEventListener("timeupdate", neilTick);
    // Pausa o play desde afuera (pantalla bloqueada, audífonos): el botón se entera
    neil.addEventListener("play", function () { playing = true; paintListenButton(); });
    neil.addEventListener("playing", neilLoop);
    neil.addEventListener("pause", function () { playing = false; paintListenButton(); });
    neil.addEventListener("ended", function () {
      playing = false;
      neilStarted = false;
      neilMark = ""; neilWordMark = "";
      current = null;
      clearMarks();
      paintListenButton();
    });
    // Si el MP3 no carga (sin internet, se borró), la voz de la computadora lo lee
    neil.addEventListener("error", function () {
      var was = playing;
      useNeil = false;
      playing = false;
      paintListenButton();
      if (!canSpeak) listenBtn.hidden = true;
      else if (was) startListening();
    });
    // Nombre en la pantalla bloqueada del celular
    if ("mediaSession" in navigator && window.MediaMetadata) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: reading.title, artist: reading.author || "Bible Talks", album: "Bible Talks"
        });
      } catch (e) {}
    }
  }

  function neilStart() {
    if (!neil) neilSetup();
    var from = startPoint();
    // Pausa y play en el mismo lugar: solo seguir. Si cambió de página: desde lo que ve.
    if (!(neilStarted && from === current)) {
      neilSeek(neilTimeOf(from));
      neilMark = ""; neilWordMark = "";
    }
    neilStarted = true;
    playing = true;
    paintListenButton();
    neil.play().catch(function () { playing = false; paintListenButton(); });
  }

  function neilStop() {
    if (neil) neil.pause();
    playing = false;
    paintListenButton();
  }

  if (canSpeak) {
    pickVoice();
    if (synth.addEventListener) synth.addEventListener("voiceschanged", pickVoice);
  }
  listenBtn.addEventListener("click", function () {
    if (playing) { if (useNeil) neilStop(); else stopListening(); return; }
    if (useNeil) neilStart(); else if (canSpeak) startListening();
  });
  function stopAll() { if (useNeil) neilStop(); else stopListening(); }
  window.addEventListener("pagehide", stopAll);

  /* ---------- 7. Arrancar ---------- */

  render();
  paintThemeButton();
  paintListenButton();
  useNeil = neilAudioOk();
  listenBtn.hidden = !useNeil && !canSpeak; // sin voz de Neil ni del navegador: no hay botón

  var savedBlock = isPreview ? 0 : (parseInt(load(posKey, "0"), 10) || 0);
  // Recién cambió de idioma: abrir más o menos donde iba en el otro idioma
  try {
    var switchPos = sessionStorage.getItem("bt-switch-pos");
    if (switchPos !== null) {
      sessionStorage.removeItem("bt-switch-pos");
      savedBlock = Math.round(parseFloat(switchPos) * blocks().length) || 0;
    }
  } catch (e) {}
  pagesEl.style.setProperty("--read-size", SIZES[sizeIndex] + "px");
  $("fontDown").disabled = sizeIndex === 0;
  $("fontUp").disabled = sizeIndex === SIZES.length - 1;
  layout(savedBlock);

  // Cuando terminan de cargar las letras, o si se gira el celular, se vuelve a acomodar
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { layout(firstBlockInView()); });
  }
  // Se vuelve a acomodar cada vez que cambia el tamaño del espacio del libro
  // (girar el celular, la barra del navegador que aparece y desaparece, etc.)
  var resizeTimer, keepOnResize = null, lastSize = "";
  function onResize() {
    var size = viewport.clientWidth + "x" + viewport.clientHeight;
    if (size === lastSize) return;
    lastSize = size;
    if (keepOnResize === null) keepOnResize = firstBlockInView();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      layout(keepOnResize);
      keepOnResize = null;
    }, 150);
  }
  lastSize = viewport.clientWidth + "x" + viewport.clientHeight;
  window.addEventListener("resize", onResize);
  window.addEventListener("load", function () { layout(firstBlockInView()); });
  if (window.ResizeObserver) new ResizeObserver(onResize).observe(viewport);
} };
