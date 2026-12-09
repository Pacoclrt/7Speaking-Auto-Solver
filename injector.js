(() => {
  // ==========================================
  // CONFIGURATION & ÉTAT
  // ==========================================
  let isRunning = false;
  let delayBetweenQuestions = 2; // Temps d'attente en secondes
  let questionsDataList = [];    // Liste complète des objets questions
  let currentIndex = 0;
  let isProcessing = false;
  let lastProcessedIdentifier = null;

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // ==========================================
  // 1. EXTRACTION INTELLIGENTE DU JSON (quiz.cfc)
  // ==========================================
  function parseQuizPayload(json) {
    const rawData = json?.payload?.questions?.data;
    if (Array.isArray(rawData) && rawData.length > 0) {
      questionsDataList = rawData.map((q, idx) => {
        let answers = [];
        const rawAns = q?.answerOptions?.answer;

        // Gestion tableau (cartes à ordonner ou choix multiples)
        if (Array.isArray(rawAns)) {
          answers = rawAns
            .map((item) => {
              if (typeof item === 'object' && item !== null) {
                return String(item.value ?? item.text ?? item.label ?? '').trim();
              }
              return String(item).trim();
            })
            .filter(Boolean);
        } else if (rawAns && typeof rawAns === 'object') {
          if (rawAns.value) answers = [String(rawAns.value).trim()];
        } else if (rawAns !== undefined && rawAns !== null) {
          answers = [String(rawAns).trim()];
        }

        // Fallback sur d'autres clés éventuelles
        if (!answers.length && q?.answer) {
          if (Array.isArray(q.answer)) answers = q.answer.map((a) => String(a.value ?? a).trim());
          else answers = [String(q.answer.value ?? q.answer).trim()];
        }

        return {
          index: idx,
          id: q?.id ?? idx,
          title: String(q?.title ?? q?.text ?? q?.statement ?? q?.question ?? '').trim(),
          answers: answers,
          isCards: answers.length > 1
        };
      });

      currentIndex = 0;
      updateUIStatus(`Quiz chargé : ${questionsDataList.length} questions`, 'ready');
      updateUIProgress();
      console.log('[AutoSolver] Questions analysées :', questionsDataList);
    }
  }

  // Interception Fetch
  const originalFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await originalFetch.apply(this, args);
    const url = typeof args[0] === 'string' ? args[0] : args[0]?.url || '';
    if (url.includes('quiz.cfc')) {
      try {
        const clone = response.clone();
        clone.json().then(parseQuizPayload).catch(() => {});
      } catch (_) {}
    }
    return response;
  };

  // Interception XMLHttpRequest
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this._url = url;
    return originalOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    this.addEventListener('load', function () {
      if (typeof this._url === 'string' && this._url.includes('quiz.cfc')) {
        try {
          parseQuizPayload(JSON.parse(this.responseText));
        } catch (_) {}
      }
    });
    return originalSend.apply(this, arguments);
  };

  // ==========================================
  // 2. SYNCHRONISATION DYNAMIQUE DE LA QUESTION
  // ==========================================
  // Détecte le numéro de question affiché à l'écran (ex: "3 / 10" ou "Question 3")
  function detectLiveQuestionIndex() {
    if (!questionsDataList.length) return null;

    const candidateElements = [
      ...document.querySelectorAll(
        '.durationCounter, .quiz__stepper, .question-stepper, .stepper, .question-count, [class*="stepper"], [class*="counter"], [class*="progress"], header'
      )
    ];

    for (const el of candidateElements) {
      const match = el.innerText.match(/(\d+)\s*[/|sur|of]\s*(\d+)/i);
      if (match) {
        const liveNum = parseInt(match[1], 10) - 1;
        if (liveNum >= 0 && liveNum < questionsDataList.length) {
          return liveNum;
        }
      }
    }

    const container = document.querySelector('.quiz__container, .question-container, .question_content');
    if (container) {
      const match = container.innerText.match(/\b(\d+)\s*\/\s*(\d+)\b/);
      if (match) {
        const liveNum = parseInt(match[1], 10) - 1;
        if (liveNum >= 0 && liveNum < questionsDataList.length) {
          return liveNum;
        }
      }
    }

    return null;
  }

  function syncCurrentIndex() {
    const liveIdx = detectLiveQuestionIndex();
    if (liveIdx !== null && liveIdx !== currentIndex) {
      console.log(`[AutoSolver] Recalage auto : Q${currentIndex + 1} -> Q${liveIdx + 1}`);
      currentIndex = liveIdx;
      lastProcessedIdentifier = null;
      updateUIProgress();
    }
  }

  // ==========================================
  // 3. RÉSOLUTION DES QUESTIONS & CARTES
  // ==========================================
  function setReactInputValue(input, val) {
    input.focus();
    // On remplace la valeur via le setter natif (pour que React la prenne en
    // compte), puis on notifie avec des événements input/change. Pas de
    // execCommand('insertText') ici : il réécrivait la valeur par-dessus et
    // doublait le texte saisi (« wentwent »).
    const nativeSetter = Object.getOwnPropertyDescriptor(
      input instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype,
      'value'
    )?.set;

    if (nativeSetter) {
      nativeSetter.call(input, val);
    } else {
      input.value = val;
    }

    input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: val }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function findSubmitOrNextButton() {
    const selectors = [
      '.question__form button[type=submit]',
      '.buttons_container button:last-child',
      'button.question__validate',
      '.question-container button[type=submit]',
      '.bottom-navigation button:last-child'
    ];

    for (const sel of selectors) {
      const btn = document.querySelector(sel);
      if (btn && btn.offsetParent !== null) return btn;
    }

    const allBtns = [...document.querySelectorAll('button')];
    return allBtns.find((b) => {
      const txt = b.innerText.trim().toLowerCase();
      return ['valider', 'validate', 'suivant', 'next', 'continuer'].includes(txt);
    });
  }

  // Résolution pour les exercices de cartes / mots à ordonner
  async function solveCardsQuestion(orderedAnswers) {
    const cardSelectors = [
      '[draggable="true"]',
      '.draggable',
      '.chip',
      '.card',
      '.token',
      '.word',
      '.sortable-item',
      '.MuiChip-root',
      '.words__item',
      '.question-container button:not([type=submit])',
      '.cards-container > *',
      '.words-container > *'
    ];

    let successCount = 0;
    const clickedElements = new Set();

    for (const word of orderedAnswers) {
      const cards = [...document.querySelectorAll(cardSelectors.join(', '))];
      const match = cards.find((el) => {
        if (clickedElements.has(el)) return false;
        const text = el.innerText.trim();
        return text.toLowerCase() === word.toLowerCase();
      });

      if (match) {
        clickedElements.add(match);
        // Simulation du clic pour envoyer la carte dans la zone de réponse
        match.click();
        match.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        match.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        successCount++;
        await wait(120);
      }
    }

    return successCount > 0;
  }

  async function step() {
    if (!isRunning || isProcessing || !questionsDataList.length) return;

    // Recalage instantané si l'humain ou la page a avancé
    syncCurrentIndex();

    // 1. Si un bouton "Suivant" est en attente
    const nextOrValidateBtn = findSubmitOrNextButton();
    const btnText = nextOrValidateBtn?.innerText?.trim()?.toLowerCase() || '';

    if (nextOrValidateBtn && ['suivant', 'next', 'continuer'].includes(btnText)) {
      isProcessing = true;
      nextOrValidateBtn.click();
      await wait(400);
      syncCurrentIndex();
      isProcessing = false;
      return;
    }

    // 2. Vérification du conteneur de question
    const questionContainer = document.querySelector('.question-container, .question_content, .question__form');
    if (!questionContainer) return;

    const questionIdentifier = questionContainer.innerText.slice(0, 50);
    if (questionIdentifier === lastProcessedIdentifier) return;

    if (currentIndex >= questionsDataList.length) {
      updateUIStatus('Quiz terminé !', 'ready');
      return;
    }

    const currentQ = questionsDataList[currentIndex];
    if (!currentQ || !currentQ.answers.length) return;

    isProcessing = true;
    updateUIStatus(`Résolution Q${currentIndex + 1}…`, 'loading');
    showCurrentAnswerHUD(currentQ);

    let resolved = false;

    // A. Cas des cartes à bouger / ordonner (plusieurs réponses)
    if (currentQ.isCards) {
      resolved = await solveCardsQuestion(currentQ.answers);
      if (!resolved) {
        // Si l'automatisation n'a pas pu cliquer sur les cartes, on laisse la main sans bloquer
        updateUIStatus(`Q${currentIndex + 1} : déplace les cartes`, 'error');
        isProcessing = false;
        return;
      }
    }

    // B. Cas Choix Multiple (QCM simple)
    if (!resolved) {
      const singleAnswer = currentQ.answers[0];
      const options = [
        ...document.querySelectorAll(
          '.answer-container button, .question_variant label, .question__customLabel, [role="radio"]'
        )
      ];

      for (const opt of options) {
        const text = opt.innerText.trim();
        if (text.toLowerCase() === singleAnswer.toLowerCase() || text.toLowerCase().includes(singleAnswer.toLowerCase())) {
          const targetClick = opt.closest('button') || opt;
          targetClick.click();
          resolved = true;
          break;
        }
      }
    }

    // C. Cas Champ de saisie (Texte)
    if (!resolved) {
      const singleAnswer = currentQ.answers[0];
      const input = document.querySelector('.question__form input, .question__form textarea, input.question__input');
      if (input) {
        setReactInputValue(input, singleAnswer);
        resolved = true;
      }
    }

    if (!resolved) {
      updateUIStatus(`Q${currentIndex + 1} : réponse introuvable sur la page`, 'error');
    }

    if (resolved) {
      lastProcessedIdentifier = questionIdentifier;
      await wait(250);

      // Clic sur "Valider"
      const submitBtn = findSubmitOrNextButton();
      if (submitBtn) {
        submitBtn.click();
        await wait(350);

        // Clic sur "Suivant" s'il s'affiche
        const afterBtn = findSubmitOrNextButton();
        if (afterBtn) {
          afterBtn.click();
        }
      }

      currentIndex++;
      updateUIProgress();

      // Pause paramétrable
      if (delayBetweenQuestions > 0 && currentIndex < questionsDataList.length) {
        for (let remaining = delayBetweenQuestions; remaining > 0; remaining--) {
          if (!isRunning) break;
          updateUIStatus(`Pause : ${remaining} s…`, 'loading');
          await wait(1000);
        }
      }
    }

    await wait(200);
    isProcessing = false;
  }

  // ==========================================
  // 4. INTERFACE (HUD) — Shadow DOM : aucun conflit avec le CSS du site
  // ==========================================
  // Le script tourne dans le monde MAIN (pour intercepter fetch/XHR) : chrome.storage
  // n'y est pas disponible, les préférences du HUD vont donc dans le localStorage du site.
  const PREFS_KEY = 'sk-autosolver-hud';
  const prefs = (() => {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch (_) { return {}; }
  })();
  const savePrefs = () => {
    try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (_) {}
  };
  if (Number.isFinite(prefs.delay)) delayBetweenQuestions = prefs.delay;

  let ui = null;
  let host = null;
  let uiState = 'idle';
  let uiText = 'En attente du quiz';

  const narrow = window.matchMedia('(max-width: 600px)');

  const CSS = `
    :host { all: initial; }
    .sk {
      --bg: #ffffff; --bg2: #f4f5f8; --fg: #0f172a; --mut: #64748b; --line: #e3e6ec;
      --acc: #6366f1; --acc2: #4f46e5; --acc-fg: #ffffff;
      --ok: #16a34a; --ok-bg: #f0fdf4; --ok-line: #bbf7d0;
      --warn: #b45309; --warn-bg: #fffbeb; --warn-line: #fde68a;
      --err: #dc2626; --err-bg: #fef2f2; --err-line: #fecaca;
      --blue: #2563eb;
      --shadow: 0 18px 50px -12px rgba(15,23,42,.35), 0 4px 12px rgba(15,23,42,.08);
      font: 13.5px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--fg);
    }
    .sk[data-theme="dark"] {
      --bg: #12141c; --bg2: #1d2130; --fg: #eef1f7; --mut: #98a2b8; --line: #2c3245;
      --acc: #818cf8; --acc2: #6366f1; --acc-fg: #0b0d14;
      --ok: #4ade80; --ok-bg: #0b2a18; --ok-line: #166534;
      --warn: #fbbf24; --warn-bg: #2a1f06; --warn-line: #854d0e;
      --err: #f87171; --err-bg: #2c0f12; --err-line: #7f1d1d;
      --blue: #60a5fa;
      --shadow: 0 18px 50px -12px rgba(0,0,0,.75);
    }
    .sk[data-theme="dark"] .btn:not(:disabled) { color: #06210f; }
    .sk[data-theme="dark"] .btn.stop:not(:disabled) { color: #2c0f12; }
    * { box-sizing: border-box; }
    button, input { font: inherit; color: inherit; }
    [hidden] { display: none !important; }

    /* Bulle (panneau fermé) */
    .fab { position: fixed; right: 20px; bottom: 24px; z-index: 2147483647; width: 50px; height: 50px; border-radius: 50%;
      border: none; background: var(--acc); color: var(--acc-fg); font-size: 22px; cursor: pointer; display: grid; place-items: center;
      box-shadow: 0 8px 24px rgba(0,0,0,.28); transition: transform .18s cubic-bezier(.2,.8,.2,1), opacity .18s; }
    .fab:hover { transform: translateY(-2px) scale(1.05); }
    .fab:active { transform: scale(.94); }
    .fab:focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }
    .fab .ring { position: absolute; inset: -4px; border-radius: 50%; border: 3px solid transparent; pointer-events: none; }
    .fab[data-s="loading"] .ring { border-top-color: var(--acc); border-right-color: var(--acc); animation: spin .8s linear infinite; }
    .fab .dot { position: absolute; top: 1px; right: 1px; width: 13px; height: 13px; border-radius: 50%; border: 2px solid var(--bg);
      transform: scale(0); transition: transform .2s cubic-bezier(.3,1.6,.5,1); }
    .fab[data-s="ready"] .dot { background: var(--ok); transform: scale(1); }
    .fab[data-s="error"] .dot { background: var(--err); transform: scale(1); }
    .sk.open .fab { opacity: 0; pointer-events: none; transform: scale(.6); }

    /* Panneau */
    .panel { position: fixed; right: 20px; top: 20px; z-index: 2147483647; width: 300px; max-width: calc(100vw - 24px);
      max-height: calc(100vh - 40px); display: flex; flex-direction: column; background: var(--bg);
      border: 1px solid var(--line); border-radius: 16px; box-shadow: var(--shadow); overflow: hidden;
      opacity: 0; transform: translateY(-6px) scale(.97); transform-origin: top right; pointer-events: none; visibility: hidden;
      transition: opacity .16s ease, transform .2s cubic-bezier(.2,.8,.2,1), visibility 0s linear .2s; }
    .sk.open .panel { opacity: 1; transform: none; pointer-events: auto; visibility: visible; transition-delay: 0s; }

    header { display: flex; align-items: center; gap: 8px; padding: 9px 8px 9px 14px; border-bottom: 1px solid var(--line);
      cursor: grab; user-select: none; touch-action: none; }
    header.drag { cursor: grabbing; }
    header .t { font-weight: 750; font-size: 14px; flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .icon { width: 28px; height: 28px; border-radius: 8px; border: none; background: transparent; color: var(--mut); cursor: pointer;
      display: grid; place-items: center; font-size: 14px; flex: none; }
    .icon:hover { background: var(--bg2); color: var(--fg); }
    .icon:focus-visible, .btn:focus-visible, .nav:focus-visible, input:focus-visible { outline: 2px solid var(--blue); outline-offset: 1px; }

    .body { overflow: auto; overscroll-behavior: contain; padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 10px; }

    .chip { align-self: flex-start; max-width: 100%; font-size: 12px; font-weight: 650; padding: 4px 10px; border-radius: 999px;
      background: var(--bg2); color: var(--mut); display: inline-flex; align-items: center; gap: 6px; }
    .chip span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .chip::before { content: ""; flex: none; width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
    .chip[data-s="loading"] { color: var(--acc); } .chip[data-s="loading"]::before { animation: pulse 1s ease-in-out infinite; }
    .chip[data-s="ready"] { color: var(--ok); background: var(--ok-bg); }
    .chip[data-s="error"] { color: var(--warn); background: var(--warn-bg); }

    .row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .lbl { color: var(--mut); font-size: 12.5px; }
    .prog { display: flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; font-weight: 650; }
    .nav { width: 26px; height: 26px; border-radius: 7px; border: 1px solid var(--line); background: var(--bg2); cursor: pointer;
      display: grid; place-items: center; font-size: 12px; color: var(--fg); }
    .nav:hover:not(:disabled) { border-color: var(--acc); }
    .nav:disabled { opacity: .4; cursor: default; }
    .bar { height: 5px; border-radius: 99px; background: var(--bg2); overflow: hidden; }
    .bar i { display: block; height: 100%; width: 0; background: var(--acc); border-radius: inherit; transition: width .25s ease; }

    .ans { border-radius: 11px; border: 1px solid var(--ok-line); background: var(--ok-bg); padding: 8px 11px;
      max-height: 120px; overflow: auto; word-break: break-word; }
    .ans small { display: block; color: var(--mut); font-size: 11.5px; margin-bottom: 2px; }
    .ans b { color: var(--ok); font-size: 14px; }
    .ans.empty b { color: var(--mut); font-weight: 500; }


    .delay { display: flex; align-items: center; gap: 4px; }
    .delay input { width: 52px; padding: 4px 6px; border-radius: 7px; border: 1px solid var(--line); background: var(--bg2);
      text-align: center; font-variant-numeric: tabular-nums; }
    .btn { width: 100%; padding: 9px; border: none; border-radius: 10px; font-weight: 750; letter-spacing: .02em; cursor: pointer;
      background: var(--ok); color: #fff; transition: filter .15s, transform .1s; }
    .btn:hover:not(:disabled) { filter: brightness(1.08); }
    .btn:active:not(:disabled) { transform: scale(.98); }
    .btn.stop { background: var(--err); }
    .btn:disabled { background: var(--bg2); color: var(--mut); cursor: not-allowed; }
    .hint { color: var(--mut); font-size: 11.5px; text-align: center; }
    kbd { font: 600 11px/1 ui-monospace, monospace; padding: 2px 5px; border-radius: 5px; border: 1px solid var(--line); background: var(--bg2); }

    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes pulse { 50% { opacity: .3; } }

    /* Fenêtre basse : le panneau prend toute la hauteur dispo */
    @media (max-height: 560px) {
      .panel { max-height: calc(100vh - 16px); top: 8px; }
    }
    /* Petit écran : panneau en bas, pleine largeur, pas de déplacement */
    @media (max-width: 600px) {
      .panel { left: 8px !important; right: 8px !important; top: auto !important; bottom: 8px !important; width: auto;
        max-width: none; max-height: 70vh; border-radius: 18px; transform-origin: bottom center !important; }
      header { cursor: default; padding-top: 14px; position: relative; }
      header::before { content: ""; position: absolute; top: 5px; left: 50%; width: 36px; height: 4px; margin-left: -18px;
        border-radius: 2px; background: var(--line); }
      .icon, .nav { width: 36px; height: 36px; font-size: 16px; }
      .delay input { font-size: 16px; }
      .fab { right: 14px; bottom: 16px; }
      .hint { display: none; }
    }
    @media (prefers-reduced-motion: reduce) { *, *::before { animation: none !important; transition: none !important; } }
  `;

  const HTML = `
    <div class="sk" data-theme="light">
      <button class="fab" data-s="idle" title="Ouvrir le panneau (Alt+S)" aria-label="Ouvrir le panneau 7Speaking Auto Solver">
        <span class="ring"></span>⚡<span class="dot"></span>
      </button>
      <section class="panel" role="dialog" aria-label="7Speaking Auto Solver">
        <header>
          <span class="t">⚡ 7Speaking Bot</span>
          <button class="icon theme" title="Thème clair / sombre" aria-label="Changer de thème">🌓</button>
          <button class="icon close" title="Fermer (Échap ou Alt+S)" aria-label="Fermer">✕</button>
        </header>
        <div class="body">
          <span class="chip" data-s="idle" role="status" aria-live="polite"><span>En attente du quiz</span></span>

          <div class="normal">
            <div class="row">
              <span class="lbl">Progression</span>
              <div class="prog">
                <button class="nav prev" title="Question précédente" aria-label="Question précédente">‹</button>
                <span class="count">0 / 0</span>
                <button class="nav next" title="Question suivante" aria-label="Question suivante">›</button>
              </div>
            </div>
            <div class="bar" style="margin:6px 0 10px"><i></i></div>

            <div class="ans empty"><small>Réponse</small><b>—</b></div>

            <div class="row" style="margin-top:10px">
              <label class="lbl" for="sk-delay">Pause entre questions</label>
              <span class="delay"><input id="sk-delay" type="number" min="0" max="60" step="1" inputmode="numeric"> s</span>
            </div>

            <button class="btn start" style="margin-top:12px">▶ Démarrer</button>
          </div>

          <div class="hint">Glisse l'en-tête pour déplacer · double-clic pour replacer · <kbd>Alt</kbd>+<kbd>S</kbd></div>
        </div>
      </section>
    </div>
  `;

  function createUI() {
    host = document.createElement('div');
    host.id = 'sk-hud-host';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style>${HTML}`;
    (document.body || document.documentElement).appendChild(host);

    const $ = (sel) => root.querySelector(sel);
    ui = {
      root, wrap: $('.sk'), fab: $('.fab'), panel: $('.panel'), header: $('header'), chip: $('.chip'),
      chipText: $('.chip span'), normal: $('.normal'), count: $('.count'), bar: $('.bar i'),
      prev: $('.prev'), next: $('.next'), ans: $('.ans'), ansText: $('.ans b'), delay: $('#sk-delay'),
      start: $('.start'), close: $('.close'), theme: $('.theme')
    };

    // Thème : choix mémorisé, sinon celui du système
    const sysDark = window.matchMedia('(prefers-color-scheme: dark)');
    const applyTheme = () => { ui.wrap.dataset.theme = prefs.theme || (sysDark.matches ? 'dark' : 'light'); };
    applyTheme();
    sysDark.addEventListener?.('change', applyTheme);
    ui.theme.onclick = () => {
      prefs.theme = ui.wrap.dataset.theme === 'dark' ? 'light' : 'dark';
      savePrefs();
      applyTheme();
    };

    // Ouvrir / fermer (état mémorisé, ouvert par défaut)
    ui.fab.onclick = () => setOpen(true);
    ui.close.onclick = () => setOpen(false);
    root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
    });
    setOpen(prefs.open !== false, false);

    // Démarrer / arrêter
    ui.start.onclick = () => {
      isRunning = !isRunning;
      if (isRunning) updateUIStatus(questionsDataList.length ? 'Actif' : 'Actif : en attente du quiz', 'loading');
      else updateUIStatus('En pause', 'idle');
      renderStart();
    };

    ui.prev.onclick = () => {
      if (currentIndex <= 0) return;
      currentIndex--;
      lastProcessedIdentifier = null;
      updateUIProgress();
      showCurrentAnswerHUD(questionsDataList[currentIndex]);
    };
    ui.next.onclick = () => {
      if (currentIndex >= questionsDataList.length - 1) return;
      currentIndex++;
      lastProcessedIdentifier = null;
      updateUIProgress();
      showCurrentAnswerHUD(questionsDataList[currentIndex]);
    };

    ui.delay.value = delayBetweenQuestions;
    ui.delay.oninput = () => {
      const val = parseInt(ui.delay.value, 10);
      delayBetweenQuestions = isNaN(val) || val < 0 ? 0 : Math.min(val, 60);
      prefs.delay = delayBetweenQuestions;
      savePrefs();
    };

    // Les touches tapées dans le HUD ne doivent pas déclencher les raccourcis du site
    ['keydown', 'keyup', 'keypress'].forEach((t) => root.addEventListener(t, (e) => {
      if (e.key !== 'Escape') e.stopPropagation();
    }));

    initDrag();
    renderNormal();
  }

  function setOpen(open, remember = true) {
    if (!ui) return;
    ui.wrap.classList.toggle('open', open);
    ui.panel.setAttribute('aria-hidden', String(!open));
    if (remember) {
      prefs.open = open;
      savePrefs();
      (open ? ui.close : ui.fab).focus({ preventScroll: true });
    }
  }

  // Raccourci global : Alt+S ouvre / ferme (e.code pour marcher aussi sur Mac)
  document.addEventListener('keydown', (e) => {
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS') {
      e.preventDefault();
      setOpen(!ui?.wrap.classList.contains('open'));
    }
  }, true);

  // ---------- Déplacement par l'en-tête (position mémorisée) ----------
  function place(pos) {
    if (!pos || !ui || narrow.matches) return;
    const w = ui.panel.offsetWidth || 300;
    const x = Math.min(Math.max(8, pos.x), window.innerWidth - w - 8);
    const y = Math.min(Math.max(8, pos.y), window.innerHeight - 56);
    Object.assign(ui.panel.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto', transformOrigin: 'top left' });
  }

  function resetPlace() {
    Object.assign(ui.panel.style, { left: '', top: '', right: '', bottom: '', transformOrigin: '' });
    delete prefs.pos;
    savePrefs();
  }

  function initDrag() {
    ui.header.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button') || narrow.matches) return;
      const r = ui.panel.getBoundingClientRect();
      const dx = e.clientX - r.left;
      const dy = e.clientY - r.top;
      ui.header.setPointerCapture(e.pointerId);
      ui.header.classList.add('drag');
      let raf = 0;
      let last = null;
      const move = (ev) => {
        last = { x: ev.clientX - dx, y: ev.clientY - dy };
        if (!raf) raf = requestAnimationFrame(() => { raf = 0; place(last); });
      };
      const up = () => {
        ui.header.removeEventListener('pointermove', move);
        ui.header.classList.remove('drag');
        if (last) { prefs.pos = last; savePrefs(); }
      };
      ui.header.addEventListener('pointermove', move);
      ui.header.addEventListener('pointerup', up, { once: true });
      ui.header.addEventListener('pointercancel', up, { once: true });
    });
    ui.header.addEventListener('dblclick', (e) => {
      if (!e.target.closest('button')) resetPlace();
    });
    place(prefs.pos);
  }

  let rz = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(rz);
    rz = requestAnimationFrame(() => place(prefs.pos));
  }, { passive: true });

  // ---------- Rendu ----------
  function renderStart() {
    if (!ui) return;
    ui.start.classList.toggle('stop', isRunning);
    ui.start.textContent = isRunning ? '■ Arrêter' : '▶ Démarrer';
  }

  function renderNormal() {
    if (!ui) return;
    ui.normal.hidden = false;
    updateUIStatus(uiText, uiState);
    updateUIProgress();
    showCurrentAnswerHUD(questionsDataList[currentIndex]);
    renderStart();
  }

  // state : idle | loading | ready | error
  function updateUIStatus(text, state = 'idle') {
    uiText = text;
    uiState = state;
    if (!ui) return;
    ui.chipText.textContent = text;
    ui.chip.dataset.s = state;
    ui.fab.dataset.s = state;
    ui.fab.title = `${text} — ouvrir le panneau (Alt+S)`;
  }

  function updateUIProgress() {
    if (!ui) return;
    const total = questionsDataList.length || 0;
    const shown = total ? Math.min(currentIndex + 1, total) : 0;
    ui.count.textContent = `${shown} / ${total}`;
    ui.bar.style.width = total ? `${(shown / total) * 100}%` : '0';
    ui.prev.disabled = !total || currentIndex <= 0;
    ui.next.disabled = !total || currentIndex >= total - 1;
  }

  function showCurrentAnswerHUD(q) {
    if (!ui) return;
    if (!q || !q.answers.length) {
      ui.ans.classList.add('empty');
      ui.ansText.textContent = '—';
      return;
    }
    ui.ans.classList.remove('empty');
    ui.ansText.textContent = q.isCards ? q.answers.join(' ➔ ') : q.answers[0];
  }

  // Écouteur global : si l'utilisateur clique sur Suivant/Valider à la main, recalage immédiat
  document.addEventListener('click', (e) => {
    const btn = e.target.closest?.('button');
    if (!btn) return;
    const txt = btn.innerText.trim().toLowerCase();
    if (['suivant', 'next', 'continuer', 'valider', 'validate'].includes(txt)) {
      setTimeout(syncCurrentIndex, 300);
    }
  });

  // Boucle d'exécution permanente
  setInterval(() => {
    if (!document.documentElement) return;
    if (!host || !host.isConnected) {
      if (document.body) createUI();
      else return;
    }
    step();
  }, 100);
})();
