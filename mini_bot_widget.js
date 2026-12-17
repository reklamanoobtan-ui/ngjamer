// Shared Jamer.live Always-on-Top Mini-Bot (Document Picture-in-Picture + Draggable Fallback)
// + Georgian Voice Input Microphone (Web Speech API, ka-GE) for:
//   1) Main search bar (#askForm)
//   2) Main follow-up bar (#followupForm — "ჩაკითხვა")
//   3) Always-on-Top Mini-Bot popup (with automatic contextual follow-up mode!)
(function (global) {
  "use strict";

  const SpeechRec = global.SpeechRecognition || global.webkitSpeechRecognition || null;

  function initMiniBotWidget(cfg = {}) {
    const serverName = cfg.serverName || "JamerRP AI ბოტი";
    const accent = cfg.accent || "#2ee6d6";
    const quickChips = Array.isArray(cfg.quickChips) ? cfg.quickChips : [];
    const getServerTitle = typeof cfg.getServerTitle === "function" ? cfg.getServerTitle : () => serverName;
    const onSubmitQuery = typeof cfg.onSubmitQuery === "function" ? cfg.onSubmitQuery : null;
    const canFollowup = typeof cfg.canFollowup === "function" ? cfg.canFollowup : () => false;
    const onFollowupQuery = typeof cfg.onFollowupQuery === "function" ? cfg.onFollowupQuery : null;
    const onResetChat = typeof cfg.onResetChat === "function" ? cfg.onResetChat : null;
    const onStopAudio = typeof cfg.onStopAudio === "function" ? cfg.onStopAudio : null;
    const onPlayPause = typeof cfg.onPlayPause === "function" ? cfg.onPlayPause : null;
    const onToggleVoice = typeof cfg.onToggleVoice === "function" ? cfg.onToggleVoice : null;
    const getVoiceLabel = typeof cfg.getVoiceLabel === "function" ? cfg.getVoiceLabel : () => "გიორგი";

    let pipWindow = null;
    let fallbackEl = null;
    let miniRefs = null;
    let recognition = null;
    let activeMicTarget = null; // "main" | "followup" | "mini" | null
    let manualMicActive = false;
    let micFinalText = "";
    let micInterimText = "";
    let micOrigPlaceholder = "";
    let micTargetInput = null;
    let mainMicBtn = null;
    let followupMicBtn = null;
    let topMiniBtn = null;
    let dockMiniBtn = null;

    // ---------------------------------------------------------
    // 1. Inject Compact Styles into Main Page
    // ---------------------------------------------------------
    const style = document.createElement("style");
    style.textContent = `
      .jmr-mic-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 38px;
        height: 38px;
        min-width: 38px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,0.14);
        background: rgba(255,255,255,0.05);
        color: #e6eef7;
        font-size: 16px;
        cursor: pointer;
        transition: all 0.16s ease;
        flex-shrink: 0;
      }
      .jmr-mic-btn:hover {
        border-color: ${accent};
        background: rgba(46,230,214,0.14);
        transform: translateY(-1px);
      }
      .jmr-mic-btn.listening {
        border-color: #ef4444;
        background: rgba(239,68,68,0.24);
        color: #fecaca;
        box-shadow: 0 0 0 0 rgba(239,68,68,0.55);
        animation: jmrMicPulse 1.2s infinite;
      }
      @keyframes jmrMicPulse {
        0% { box-shadow: 0 0 0 0 rgba(239,68,68,0.55); }
        70% { box-shadow: 0 0 0 10px rgba(239,68,68,0); }
        100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); }
      }
      .jmr-pip-top-btn {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 9px 12px;
        border-radius: 11px;
        border: 1px solid rgba(46,230,214,0.34);
        background: rgba(46,230,214,0.1);
        color: #e6eef7;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        transition: all 0.16s ease;
      }
      .jmr-pip-top-btn:hover, .jmr-pip-top-btn.active {
        border-color: ${accent};
        background: rgba(46,230,214,0.22);
        color: #ffffff;
        box-shadow: 0 6px 18px rgba(0,0,0,0.28);
      }
      /* Draggable in-page fallback popup (for Firefox / Safari) */
      .jmr-fallback-win {
        position: fixed;
        top: 84px;
        right: 78px;
        width: 360px;
        max-width: calc(100vw - 24px);
        max-height: 78vh;
        z-index: 99999;
        border-radius: 16px;
        border: 1px solid rgba(46,230,214,0.4);
        background: linear-gradient(180deg, rgba(13,20,30,0.97), rgba(9,14,22,0.98));
        box-shadow: 0 22px 60px rgba(0,0,0,0.65);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        color: #e6eef7;
        font-family: inherit;
        resize: both;
      }
      .jmr-fallback-win.hidden { display: none; }
      @media (max-width: 720px) {
        .jmr-pip-top-btn span.jmr-pip-label { display: none; }
        .jmr-pip-top-btn { padding: 8px 10px; }
      }
    `;
    document.head.appendChild(style);

    // ---------------------------------------------------------
    // 2. Shared Styles & HTML Builder for Mini-Bot Body (PiP & Fallback)
    // ---------------------------------------------------------
    function getMiniBotCSS() {
      return `
        * { box-sizing: border-box; margin: 0; padding: 0; }
        html, body {
          width: 100%; height: 100%;
          background: #0b111a;
          color: #e6eef7;
          font-family: "Noto Sans Georgian", system-ui, -apple-system, "Segoe UI", sans-serif;
          overflow: hidden;
        }
        .mb-root {
          display: flex;
          flex-direction: column;
          height: 100%;
          width: 100%;
          background: radial-gradient(circle at top right, rgba(46,230,214,0.12), transparent 55%), #0b111a;
        }
        .mb-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 9px 12px;
          background: rgba(17,26,38,0.96);
          border-bottom: 1px solid rgba(255,255,255,0.1);
          user-select: none;
        }
        .mb-head.draggable { cursor: move; }
        .mb-brand {
          display: flex;
          align-items: center;
          gap: 7px;
          min-width: 0;
        }
        .mb-dot {
          width: 9px; height: 9px;
          border-radius: 50%;
          background: ${accent};
          box-shadow: 0 0 8px ${accent};
          flex-shrink: 0;
        }
        .mb-dot.listening { background: #ef4444; box-shadow: 0 0 10px #ef4444; }
        .mb-dot.speaking { background: #22c55e; box-shadow: 0 0 10px #22c55e; }
        .mb-title {
          font-size: 13px;
          font-weight: 800;
          color: #f8fafc;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .mb-status {
          font-size: 11px;
          color: #94a3b8;
          white-space: nowrap;
        }
        .mb-close {
          width: 26px; height: 26px;
          border-radius: 7px;
          border: 1px solid rgba(255,255,255,0.14);
          background: rgba(255,255,255,0.06);
          color: #cbd5e1;
          cursor: pointer;
          font-size: 13px;
          flex-shrink: 0;
        }
        .mb-close:hover { background: rgba(239,68,68,0.22); border-color: #ef4444; color: #fff; }
        .mb-ask {
          display: flex;
          gap: 6px;
          padding: 9px 10px;
          border-bottom: 1px solid rgba(255,255,255,0.08);
          background: rgba(13,20,30,0.9);
        }
        .mb-input {
          flex: 1;
          min-width: 0;
          padding: 8px 10px;
          border-radius: 9px;
          border: 1px solid rgba(255,255,255,0.14);
          background: rgba(255,255,255,0.05);
          color: #f8fafc;
          font-family: inherit;
          font-size: 12.5px;
          outline: none;
        }
        .mb-input:focus { border-color: ${accent}; }
        .mb-btn {
          height: 34px;
          padding: 0 10px;
          border-radius: 9px;
          border: 1px solid rgba(255,255,255,0.14);
          background: rgba(255,255,255,0.06);
          color: #e6eef7;
          font-family: inherit;
          font-size: 13px;
          font-weight: 700;
          cursor: pointer;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
        }
        .mb-btn:hover { border-color: ${accent}; background: rgba(46,230,214,0.16); }
        .mb-btn.primary {
          background: ${accent};
          color: #061318;
          border-color: ${accent};
        }
        .mb-btn.primary:hover { filter: brightness(1.08); }
        .mb-btn.listening {
          border-color: #ef4444;
          background: rgba(239,68,68,0.28);
          color: #fecaca;
          animation: mbPulse 1.1s infinite;
        }
        @keyframes mbPulse {
          0% { box-shadow: 0 0 0 0 rgba(239,68,68,0.55); }
          70% { box-shadow: 0 0 0 8px rgba(239,68,68,0); }
          100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); }
        }
        .mb-controls {
          display: flex;
          align-items: center;
          gap: 5px;
          padding: 6px 10px;
          border-bottom: 1px solid rgba(255,255,255,0.07);
          background: rgba(11,17,26,0.92);
        }
        .mb-ctrl {
          flex: 1;
          padding: 5px 6px;
          border-radius: 7px;
          border: 1px solid rgba(255,255,255,0.1);
          background: rgba(255,255,255,0.04);
          color: #cbd5e1;
          font-family: inherit;
          font-size: 11px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
        }
        .mb-ctrl:hover { border-color: ${accent}; color: #fff; }
        .mb-ctrl.danger:hover { border-color: #ef4444; color: #fecaca; background: rgba(239,68,68,0.18); }
        .mb-mode-bar {
          display: none;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          padding: 5px 10px;
          background: rgba(46,230,214,0.1);
          border-bottom: 1px solid rgba(46,230,214,0.22);
          font-size: 11px;
          color: #a7f3d0;
          font-weight: 700;
        }
        .mb-mode-bar.active { display: flex; }
        .mb-new-btn {
          padding: 3px 8px;
          border-radius: 6px;
          border: 1px solid rgba(46,230,214,0.4);
          background: rgba(11,17,26,0.75);
          color: #e6eef7;
          font-family: inherit;
          font-size: 10.5px;
          font-weight: 700;
          cursor: pointer;
          white-space: nowrap;
        }
        .mb-new-btn:hover { border-color: ${accent}; background: rgba(46,230,214,0.22); color: #fff; }
        .mb-body {
          flex: 1;
          overflow-y: auto;
          padding: 10px 12px 14px;
          font-size: 12.5px;
          line-height: 1.5;
        }
        .mb-ans-title {
          font-size: 13px;
          font-weight: 800;
          color: ${accent};
          margin-bottom: 4px;
        }
        .mb-ans-badge {
          display: inline-block;
          font-size: 10.5px;
          color: #94a3b8;
          margin-bottom: 7px;
        }
        .mb-ans-summary {
          color: #f1f5f9;
          font-weight: 600;
          margin-bottom: 8px;
          white-space: pre-wrap;
        }
        .mb-ans-bullets {
          padding-left: 16px;
          display: grid;
          gap: 5px;
          color: #cbd5e1;
          font-size: 12px;
        }
        .mb-ans-links, .mb-turn-links {
          display: flex;
          flex-wrap: wrap;
          gap: 5px;
          margin-top: 7px;
        }
        .mb-ans-link {
          display: inline-flex;
          align-items: center;
          padding: 4px 9px;
          border-radius: 999px;
          background: rgba(46,230,214,0.14);
          border: 1px solid rgba(46,230,214,0.45);
          color: #eafffb;
          font-size: 11px;
          font-weight: 700;
          text-decoration: none;
          line-height: 1.25;
        }
        .mb-ans-link:hover { background: rgba(46,230,214,0.26); }
        .mb-thread {
          margin-top: 10px;
          padding-top: 9px;
          border-top: 1px dashed rgba(255,255,255,0.14);
          display: grid;
          gap: 8px;
        }
        .mb-turn {
          padding: 8px 9px;
          border-radius: 10px;
          background: rgba(255,255,255,0.04);
          border: 1px solid rgba(255,255,255,0.08);
          display: grid;
          gap: 4px;
        }
        .mb-turn-q {
          font-size: 11.5px;
          font-weight: 700;
          color: #7dd3fc;
        }
        .mb-turn-a {
          font-size: 12px;
          color: #f1f5f9;
          white-space: pre-wrap;
        }
        .mb-turn-bullets {
          padding-left: 15px;
          font-size: 11.5px;
          color: #cbd5e1;
          display: grid;
          gap: 3px;
        }
        .mb-empty {
          color: #94a3b8;
          font-size: 12px;
          display: grid;
          gap: 8px;
        }
        .mb-chips {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
          margin-top: 2px;
        }
        .mb-chip {
          padding: 5px 9px;
          border-radius: 999px;
          border: 1px solid rgba(46,230,214,0.28);
          background: rgba(46,230,214,0.08);
          color: #e2e8f0;
          font-family: inherit;
          font-size: 11px;
          cursor: pointer;
        }
        .mb-chip:hover { border-color: ${accent}; background: rgba(46,230,214,0.2); }
      `;
    }

    function buildMiniBotDOM(targetDoc, isFallback) {
      const root = targetDoc.createElement("div");
      root.className = "mb-root";
      root.innerHTML = `
        <div class="mb-head${isFallback ? " draggable" : ""}">
          <div class="mb-brand">
            <span class="mb-dot" data-ref="dot"></span>
            <span class="mb-title" data-ref="srvTitle"></span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="mb-status" data-ref="status">მზადაა</span>
            <button type="button" class="mb-close" data-ref="close" title="დახურვა">✕</button>
          </div>
        </div>
        <form class="mb-ask" data-ref="form" autocomplete="off">
          <input class="mb-input" data-ref="input" type="text" placeholder="ჰკითხე ან დააჭირე 🎙️..." />
          <button type="button" class="mb-btn" data-ref="mic" title="კითხვა მიკროფონით (ქართული)">🎙️</button>
          <button type="submit" class="mb-btn primary" title="გაგზავნა">➤</button>
        </form>
        <div class="mb-controls">
          <button type="button" class="mb-ctrl" data-ref="newChat" title="ახალი საუბრის დაწყება (კონტექსტის გასუფთავება)">🆕 ახალი საუბარი</button>
          <button type="button" class="mb-ctrl" data-ref="playPause" title="დაკვრა / პაუზა">▶ / ⏸</button>
          <button type="button" class="mb-ctrl danger" data-ref="stop" title="ხმის გაჩერება">⏹ გაჩერება</button>
        </div>
        <div class="mb-mode-bar" data-ref="modeBar">
          <span>💬 ჩაკითხვა აქტიურია (წინა კონტექსტით)</span>
          <button type="button" class="mb-new-btn" data-ref="newTopic">🆕 ახალი</button>
        </div>
        <div class="mb-body" data-ref="body">
          <div class="mb-empty" data-ref="empty">
            <div>📌 <strong>მინი-ბოტი სულ ზემოთაა!</strong> ჩაწერე კითხვა ან დააჭირე <strong>🎙️</strong> მიკროფონს — ბოტი გიპასუხებს ვოისით. შემდეგი კითხვა ავტომატურად ჩაკითხვად გაგრძელდება!</div>
            <div class="mb-chips" data-ref="chips"></div>
          </div>
          <div data-ref="ansWrap" style="display:none;">
            <div class="mb-ans-title" data-ref="ansTitle"></div>
            <div class="mb-ans-badge" data-ref="ansBadge"></div>
            <div class="mb-ans-summary" data-ref="ansSummary"></div>
            <ul class="mb-ans-bullets" data-ref="ansBullets"></ul>
            <div class="mb-ans-links" data-ref="ansLinks" style="display:none;"></div>
            <div class="mb-thread" data-ref="thread" style="display:none;"></div>
          </div>
        </div>
      `;

      const q = (r) => root.querySelector(`[data-ref="${r}"]`);
      const refs = {
        doc: targetDoc,
        root,
        head: root.querySelector(".mb-head"),
        dot: q("dot"),
        srvTitle: q("srvTitle"),
        status: q("status"),
        closeBtn: q("close"),
        form: q("form"),
        input: q("input"),
        micBtn: q("mic"),
        newChatBtn: q("newChat"),
        playPauseBtn: q("playPause"),
        stopBtn: q("stop"),
        modeBar: q("modeBar"),
        newTopicBtn: q("newTopic"),
        body: q("body"),
        empty: q("empty"),
        chips: q("chips"),
        ansWrap: q("ansWrap"),
        ansTitle: q("ansTitle"),
        ansBadge: q("ansBadge"),
        ansSummary: q("ansSummary"),
        ansBullets: q("ansBullets"),
        ansLinks: q("ansLinks"),
        thread: q("thread")
      };

      refs.srvTitle.textContent = getServerTitle();

      for (const chipText of quickChips.slice(0, 5)) {
        const b = targetDoc.createElement("button");
        b.type = "button";
        b.className = "mb-chip";
        b.textContent = chipText;
        b.addEventListener("click", () => submitMainQuery(chipText));
        refs.chips.appendChild(b);
      }

      refs.form.addEventListener("submit", (e) => {
        e.preventDefault();
        if (manualMicActive) {
          stopMicrophone(true);
          return;
        }
        const val = (refs.input.value || "").trim();
        if (!val) return;
        refs.input.value = "";
        submitFromMini(val);
      });

      refs.micBtn.addEventListener("click", () => toggleMicrophone("mini"));
      refs.stopBtn.addEventListener("click", () => {
        if (onStopAudio) onStopAudio();
        setMiniStatus("idle", "გაჩერებულია");
      });
      refs.playPauseBtn.addEventListener("click", () => {
        if (onPlayPause) onPlayPause();
      });
      function handleStartNewChat() {
        if (manualMicActive) stopMicrophone(false);
        if (onResetChat) onResetChat();
        resetMiniUI();
        if (refs.input) {
          refs.input.value = "";
          try { refs.input.focus(); } catch (_) {}
        }
      }
      if (refs.newChatBtn) refs.newChatBtn.addEventListener("click", handleStartNewChat);
      refs.newTopicBtn.addEventListener("click", handleStartNewChat);
      refs.closeBtn.addEventListener("click", () => closeMiniBot());

      return refs;
    }

    // ---------------------------------------------------------
    // 3. Submit Query (New vs Automatic Follow-up) & Live Sync
    // ---------------------------------------------------------
    function submitMainQuery(text) {
      const q = String(text || "").trim();
      if (!q) return;
      const mainInput = document.getElementById("askInput");
      if (mainInput) mainInput.value = q;
      setMiniStatus("speaking", "⏳ ეძებს...");
      if (onSubmitQuery) {
        onSubmitQuery(q);
      } else {
        const form = document.getElementById("askForm");
        if (form) form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
      }
    }

    function submitFollowupQuery(text) {
      const q = String(text || "").trim();
      if (!q) return;
      if (onFollowupQuery && canFollowup()) {
        setMiniStatus("speaking", "⏳ ფიქრობს ჩაკითხვაზე...");
        onFollowupQuery(q);
      } else {
        submitMainQuery(q);
      }
    }

    // Inside Mini-Bot: if a conversation is already open, next question is AUTOMATICALLY a contextual follow-up!
    function submitFromMini(text) {
      const q = String(text || "").trim();
      if (!q) return;
      if (onFollowupQuery && canFollowup()) {
        submitFollowupQuery(q);
      } else {
        submitMainQuery(q);
      }
    }

    function resetMiniUI() {
      if (!miniRefs) return;
      miniRefs.empty.style.display = "grid";
      miniRefs.ansWrap.style.display = "none";
      miniRefs.thread.innerHTML = "";
      miniRefs.thread.style.display = "none";
      miniRefs.modeBar.classList.remove("active");
      miniRefs.input.placeholder = "ჰკითხე ან დააჭირე 🎙️...";
      setMiniStatus("idle", "მზადაა");
    }

    function updateMiniModeUI() {
      if (!miniRefs) return;
      const followupActive = !!(onFollowupQuery && canFollowup());
      miniRefs.modeBar.classList.toggle("active", followupActive);
      if (activeMicTarget !== "mini") {
        miniRefs.input.placeholder = followupActive
          ? "💬 ჩაეკითხე წინა პასუხზე ან 🎙️..."
          : "ჰკითხე ან დააჭირე 🎙️...";
      }
    }

    function setMiniStatus(mode, text) {
      if (!miniRefs) return;
      if (miniRefs.dot) {
        miniRefs.dot.classList.toggle("listening", mode === "listening");
        miniRefs.dot.classList.toggle("speaking", mode === "speaking");
      }
      if (miniRefs.status && text) {
        miniRefs.status.textContent = text;
      }
    }

    function readMainAnswerState() {
      const panel = document.getElementById("answerPanel");
      const visible = !!(panel && panel.classList.contains("visible"));
      if (!visible) {
        return { visible: false, title: "", badge: "", summary: "", bullets: [], links: [], turns: [] };
      }
      const readLinks = (rootEl) => Array.from((rootEl || document).querySelectorAll("a.answer-doc-link")).map((a) => ({
        label: a.textContent.trim(),
        href: a.dataset.fullUrl || a.getAttribute("href") || ""
      })).filter((l) => l.href);

      const titleEl = document.getElementById("answerTitle") || document.getElementById("ansTitle");
      const summaryEl = document.getElementById("answerSimpleSummary");
      const bulletsEl = document.getElementById("answerSimpleBullets");
      const badgeEl = document.getElementById("intentBadgeWrap");
      const ansSimpleEl = document.getElementById("ansSimple"); // server.html
      const threadEl = document.getElementById("followupThread");

      const title = titleEl ? titleEl.textContent.trim() : "";
      let summary = "";
      let bullets = [];
      if (summaryEl) {
        summary = summaryEl.textContent.trim();
        if (bulletsEl) {
          bullets = Array.from(bulletsEl.querySelectorAll("li")).map((li) => li.textContent.trim()).filter(Boolean);
        }
      } else if (ansSimpleEl) {
        summary = ansSimpleEl.textContent.replace(/^🟢\s*მარტივი ახსნა:\s*/i, "").trim();
        bullets = Array.from(ansSimpleEl.querySelectorAll("li")).map((li) => li.textContent.trim()).filter(Boolean);
      }
      const badge = badgeEl ? badgeEl.textContent.trim() : "";
      const mainLinks = readLinks(document.getElementById("answerDirectLinks"));

      const turns = [];
      if (threadEl) {
        for (const t of threadEl.querySelectorAll(".followup-turn")) {
          const fq = t.querySelector(".followup-q");
          const fa = t.querySelector(".followup-a");
          const fb = Array.from(t.querySelectorAll(".followup-a-bullets li")).map((li) => li.textContent.trim()).filter(Boolean);
          const fl = readLinks(t);
          turns.push({
            q: fq ? fq.textContent.replace(/^[?❓]\s*/, "").trim() : "",
            a: fa ? fa.textContent.trim() : "",
            bullets: fb,
            links: fl
          });
        }
      }

      return { visible: true, title, badge, summary, bullets, links: mainLinks, turns };
    }

    function syncAnswerToMini() {
      if (!miniRefs) return;
      const st = readMainAnswerState();
      updateMiniModeUI();
      if (!st.visible || (!st.title && !st.summary)) {
        resetMiniUI();
        return;
      }

      miniRefs.empty.style.display = "none";
      miniRefs.ansWrap.style.display = "block";
      miniRefs.ansTitle.textContent = st.title || "პასუხი";
      miniRefs.ansBadge.textContent = st.badge || "";
      miniRefs.ansBadge.style.display = st.badge ? "inline-block" : "none";
      miniRefs.ansSummary.textContent = st.summary || "";
      miniRefs.ansBullets.innerHTML = "";
      for (const b of st.bullets.slice(0, 6)) {
        const li = miniRefs.doc.createElement("li");
        li.textContent = b;
        miniRefs.ansBullets.appendChild(li);
      }
      if (miniRefs.ansLinks) {
        miniRefs.ansLinks.innerHTML = "";
        if (st.links && st.links.length) {
          miniRefs.ansLinks.style.display = "flex";
          for (const l of st.links) {
            const a = miniRefs.doc.createElement("a");
            a.className = "mb-ans-link";
            a.href = l.href;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            a.textContent = l.label;
            miniRefs.ansLinks.appendChild(a);
          }
        } else {
          miniRefs.ansLinks.style.display = "none";
        }
      }

      if (st.turns && st.turns.length) {
        miniRefs.thread.style.display = "grid";
        miniRefs.thread.innerHTML = "";
        for (const turn of st.turns) {
          const box = miniRefs.doc.createElement("div");
          box.className = "mb-turn";
          const qDiv = miniRefs.doc.createElement("div");
          qDiv.className = "mb-turn-q";
          qDiv.textContent = `❓ ${turn.q}`;
          const aDiv = miniRefs.doc.createElement("div");
          aDiv.className = "mb-turn-a";
          aDiv.textContent = turn.a;
          box.appendChild(qDiv);
          box.appendChild(aDiv);
          if (turn.bullets && turn.bullets.length) {
            const ul = miniRefs.doc.createElement("ul");
            ul.className = "mb-turn-bullets";
            for (const b of turn.bullets) {
              const li = miniRefs.doc.createElement("li");
              li.textContent = b;
              ul.appendChild(li);
            }
            box.appendChild(ul);
          }
          if (turn.links && turn.links.length) {
            const linkWrap = miniRefs.doc.createElement("div");
            linkWrap.className = "mb-turn-links";
            for (const l of turn.links) {
              const a = miniRefs.doc.createElement("a");
              a.className = "mb-ans-link";
              a.href = l.href;
              a.target = "_blank";
              a.rel = "noopener noreferrer";
              a.textContent = l.label;
              linkWrap.appendChild(a);
            }
            box.appendChild(linkWrap);
          }
          miniRefs.thread.appendChild(box);
        }
        // Auto-scroll to latest follow-up reply inside popup
        try { miniRefs.body.scrollTop = miniRefs.body.scrollHeight; } catch (_) {}
      } else {
        miniRefs.thread.innerHTML = "";
        miniRefs.thread.style.display = "none";
      }
    }

    function syncSpeakStatusToMini() {
      if (!miniRefs || activeMicTarget) return;
      const speakEl = document.getElementById("speakStatus");
      const txt = speakEl ? speakEl.textContent.trim() : "";
      if (!txt) return;
      if (/საუბრობს|იტვირთება/.test(txt)) {
        setMiniStatus("speaking", txt.replace(/^🔊\s*/, ""));
      } else {
        setMiniStatus("idle", txt);
      }
    }

    // Observe main page answerPanel (class + content + follow-up thread!) & speakStatus
    const ansPanel = document.getElementById("answerPanel");
    if (ansPanel && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => syncAnswerToMini()).observe(ansPanel, {
        attributes: true,
        attributeFilter: ["class"],
        childList: true,
        subtree: true,
        characterData: true
      });
    }
    const speakStatusEl = document.getElementById("speakStatus");
    if (speakStatusEl && typeof MutationObserver !== "undefined") {
      new MutationObserver(() => syncSpeakStatusToMini()).observe(speakStatusEl, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }

    // ---------------------------------------------------------
    // 4. Georgian Microphone (Manual Start / Manual Stop Continuous ka-GE)
    //    Stays recording continuously until the user manually clicks 🔴 to stop & send!
    // ---------------------------------------------------------
    function setMicButtonsState(target) {
      activeMicTarget = target;
      const onMain = target === "main";
      const onFollow = target === "followup";
      const onMini = target === "mini";

      if (mainMicBtn) {
        mainMicBtn.classList.toggle("listening", onMain);
        mainMicBtn.textContent = onMain ? "🔴" : "🎙️";
        mainMicBtn.title = onMain ? "ვუსმენ... დააჭირე გაჩერებისა და გაგზავნისთვის" : "კითხვა მიკროფონით (ქართული)";
      }
      if (followupMicBtn) {
        followupMicBtn.classList.toggle("listening", onFollow);
        followupMicBtn.textContent = onFollow ? "🔴" : "🎙️";
        followupMicBtn.title = onFollow ? "ვუსმენ ჩაკითხვას... დააჭირე გასაგზავნად" : "ჩაკითხვა მიკროფონით (ქართული)";
      }
      if (miniRefs && miniRefs.micBtn) {
        miniRefs.micBtn.classList.toggle("listening", onMini);
        miniRefs.micBtn.textContent = onMini ? "🔴" : "🎙️";
        miniRefs.micBtn.title = onMini ? "ვუსმენ... დააჭირე 🔴 გასაგზავნად" : "კითხვა მიკროფონით (ქართული)";
      }
      if (target) {
        setMiniStatus("listening", onMini && canFollowup() ? "🔴 გისმენ (დააჭირე 🔴 გასაგზავნად)" : "🔴 გისმენ (დააჭირე 🔴)");
      } else {
        setMiniStatus("idle", "მზადაა");
        updateMiniModeUI();
      }
    }

    // Fix frequent Georgian Web Speech (Google STT) mishearings in RP voice queries
    function cleanGeorgianSTT(raw) {
      let s = String(raw || "").replace(/\s+/g, " ").trim();
      if (!s) return "";
      s = s.replace(/₾/g, "ლ");
      s = s.replace(/სისიხლ/gi, "სისხლ");
      s = s.replace(/ბუხრებ/gi, "მუხლებ");
      s = s.replace(/ბუხლებ/gi, "მუხლებ");
      s = s.replace(/არარეგალურ|არა\s+რეგალურ|არ\s+რეგალურ/gi, "არალეგალურ");
      s = s.replace(/იცენზე|იცენზია|იცენზი/gi, "ლიცენზია");
      s = s.replace(/იარაღებიე/gi, "იარაღები");
      s = s.replace(/დავიძირე|დავიძი\b/gi, "დავიჭირე");
      if (/(კრიმინალ|ქურდ|ტიპ|კაც|პოლიც|მანქან|გამტაც|მძარცვ|მუხლ|ჩავსვ|დავაკავ|რა ვქნ)/i.test(s)) {
        s = s.replace(/დავიჯერე/gi, "დავიჭირე");
      }
      return s.replace(/\s+/g, " ").trim();
    }

    function dispatchSpoken(target, text) {
      const clean = cleanGeorgianSTT(text);
      if (!clean) return;
      if (target === "followup") {
        const fi = document.getElementById("followupInput");
        if (fi) fi.value = "";
        submitFollowupQuery(clean);
      } else if (target === "mini") {
        if (miniRefs && miniRefs.input) miniRefs.input.value = "";
        submitFromMini(clean);
      } else {
        submitMainQuery(clean);
      }
    }

    function stopMicrophone(sendCollected = true) {
      const target = activeMicTarget;
      const fullText = [micFinalText, micInterimText].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
      manualMicActive = false;
      micFinalText = "";
      micInterimText = "";

      if (recognition) {
        const oldRec = recognition;
        recognition = null;
        oldRec.onend = null;
        oldRec.onerror = null;
        oldRec.onresult = null;
        try { oldRec.stop(); } catch (_) {}
      }

      if (micTargetInput && micOrigPlaceholder) {
        micTargetInput.placeholder = micOrigPlaceholder;
      }
      micTargetInput = null;
      micOrigPlaceholder = "";
      setMicButtonsState(null);

      if (sendCollected && fullText && target) {
        dispatchSpoken(target, fullText);
      }
    }

    function startRecognitionSession(target) {
      if (!manualMicActive || !SpeechRec) return;
      const rec = new SpeechRec();
      rec.lang = "ka-GE";
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;
      recognition = rec;

      rec.onresult = (ev) => {
        if (!manualMicActive) return;
        let interim = "";
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const piece = (ev.results[i][0] && ev.results[i][0].transcript) ? ev.results[i][0].transcript.trim() : "";
          if (!piece) continue;
          if (ev.results[i].isFinal) {
            micFinalText = (micFinalText ? micFinalText + " " : "") + piece;
          } else {
            interim += (interim ? " " : "") + piece;
          }
        }
        micInterimText = interim;
        const preview = [micFinalText, micInterimText].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
        if (preview && micTargetInput) {
          micTargetInput.value = preview;
        }
      };

      rec.onerror = (ev) => {
        const err = ev && ev.error;
        if (err === "not-allowed" || err === "service-not-allowed") {
          stopMicrophone(false);
          setMiniStatus("idle", "მიკროფონის ნებართვა დაბლოკილია");
          alert("გთხოვ ბრაუზერში დაუშვა მიკროფონის გამოყენება (Allow) და კიდევ სცადო.");
        } else if (err === "audio-capture") {
          stopMicrophone(false);
          setMiniStatus("idle", "მიკროფონი ვერ მოიძებნა");
        }
        // Ignore "no-speech" / "aborted" while manualMicActive === true; onend will keep listening!
      };

      rec.onend = () => {
        // Keep listening continuously until the user manually clicks 🔴 to stop!
        if (manualMicActive) {
          if (micInterimText) {
            micFinalText = (micFinalText ? micFinalText + " " : "") + micInterimText;
            micInterimText = "";
          }
          setTimeout(() => {
            if (manualMicActive) startRecognitionSession(target);
          }, 120);
        }
      };

      try {
        rec.start();
      } catch (_) {
        if (manualMicActive) {
          setTimeout(() => {
            if (manualMicActive) startRecognitionSession(target);
          }, 250);
        }
      }
    }

    function toggleMicrophone(target = "main") {
      if (manualMicActive) {
        const wasSame = activeMicTarget === target;
        // Clicking the active red mic stops recording and sends the entire spoken message!
        stopMicrophone(wasSame);
        if (wasSame) return;
      }
      if (!SpeechRec) {
        alert("მიკროფონით ქართული ამოცნობა მუშაობს Chrome, Edge, Brave ან Opera ბრაუზერებში.");
        return;
      }
      // Pause bot audio before listening so mic never captures bot's own voice
      if (onStopAudio) {
        try { onStopAudio(); } catch (_) {}
      }

      micFinalText = "";
      micInterimText = "";
      micTargetInput =
        target === "followup"
          ? document.getElementById("followupInput")
          : target === "mini"
            ? (miniRefs && miniRefs.input)
            : document.getElementById("askInput");
      micOrigPlaceholder = micTargetInput ? micTargetInput.placeholder : "";
      if (micTargetInput) {
        micTargetInput.value = "";
        micTargetInput.placeholder = (target === "followup" || (target === "mini" && canFollowup()))
          ? "🔴 ისაუბრე... დააჭირე 🔴 გასაგზავნად"
          : "🔴 ისაუბრე... დააჭირე 🔴 გასაგზავნად";
      }

      manualMicActive = true;
      setMicButtonsState(target);
      startRecognitionSession(target);
    }

    // ---------------------------------------------------------
    // 5. Open / Close Always-on-Top Mini-Bot Window (PiP + Fallback)
    // ---------------------------------------------------------
    function updateMiniButtonsActive(open) {
      if (topMiniBtn) topMiniBtn.classList.toggle("active", open);
      if (dockMiniBtn) dockMiniBtn.classList.toggle("active", open);
    }

    function closeMiniBot() {
      if (pipWindow) {
        try { pipWindow.close(); } catch (_) {}
        pipWindow = null;
      }
      if (fallbackEl) {
        fallbackEl.classList.add("hidden");
      }
      miniRefs = null;
      updateMiniButtonsActive(false);
    }

    async function openMiniBot() {
      if (pipWindow && !pipWindow.closed) {
        closeMiniBot();
        return;
      }
      if (fallbackEl && !fallbackEl.classList.contains("hidden")) {
        closeMiniBot();
        return;
      }

      // Preferred: REAL Always-on-Top OS Window via Document Picture-in-Picture (Chrome / Edge)
      if ("documentPictureInPicture" in global && global.documentPictureInPicture && typeof global.documentPictureInPicture.requestWindow === "function") {
        try {
          const win = await global.documentPictureInPicture.requestWindow({
            width: 370,
            height: 460
          });
          pipWindow = win;
          win.document.title = `${getServerTitle()} — მინი-ბოტი`;
          const st = win.document.createElement("style");
          st.textContent = getMiniBotCSS();
          win.document.head.appendChild(st);

          miniRefs = buildMiniBotDOM(win.document, false);
          win.document.body.innerHTML = "";
          win.document.body.appendChild(miniRefs.root);

          win.addEventListener("pagehide", () => {
            pipWindow = null;
            miniRefs = null;
            updateMiniButtonsActive(false);
          });

          updateMiniButtonsActive(true);
          syncAnswerToMini();
          setTimeout(() => { try { miniRefs.input.focus(); } catch (_) {} }, 80);
          return;
        } catch (err) {
          console.warn("Document PiP fallback:", err);
        }
      }

      // Fallback: Sleek Draggable In-Page Mini Window (Firefox / Safari)
      if (!fallbackEl) {
        fallbackEl = document.createElement("div");
        fallbackEl.className = "jmr-fallback-win";
        const st = document.createElement("style");
        st.textContent = getMiniBotCSS();
        fallbackEl.appendChild(st);
        document.body.appendChild(fallbackEl);
      } else {
        fallbackEl.innerHTML = "";
        const st = document.createElement("style");
        st.textContent = getMiniBotCSS();
        fallbackEl.appendChild(st);
      }

      miniRefs = buildMiniBotDOM(document, true);
      fallbackEl.appendChild(miniRefs.root);
      fallbackEl.classList.remove("hidden");

      let dragging = false;
      let startX = 0, startY = 0, origLeft = 0, origTop = 0;
      miniRefs.head.addEventListener("pointerdown", (e) => {
        if (e.target && e.target.closest("button")) return;
        dragging = true;
        const rect = fallbackEl.getBoundingClientRect();
        origLeft = rect.left;
        origTop = rect.top;
        startX = e.clientX;
        startY = e.clientY;
        fallbackEl.style.right = "auto";
        fallbackEl.style.left = `${origLeft}px`;
        fallbackEl.style.top = `${origTop}px`;
        miniRefs.head.setPointerCapture(e.pointerId);
      });
      miniRefs.head.addEventListener("pointermove", (e) => {
        if (!dragging) return;
        const nx = Math.max(6, Math.min(window.innerWidth - 120, origLeft + (e.clientX - startX)));
        const ny = Math.max(6, Math.min(window.innerHeight - 60, origTop + (e.clientY - startY)));
        fallbackEl.style.left = `${nx}px`;
        fallbackEl.style.top = `${ny}px`;
      });
      miniRefs.head.addEventListener("pointerup", () => { dragging = false; });

      updateMiniButtonsActive(true);
      syncAnswerToMini();
      setTimeout(() => { try { miniRefs.input.focus(); } catch (_) {} }, 60);
    }

    // ---------------------------------------------------------
    // 6. Mount 🎙️ Mic Buttons (Main Search + Follow-up) & 📌 Mini-Bot Buttons
    // ---------------------------------------------------------
    const askForm = document.getElementById("askForm");
    const askInput = document.getElementById("askInput");
    if (askForm && askInput && !document.getElementById("jmrMainMicBtn")) {
      mainMicBtn = document.createElement("button");
      mainMicBtn.id = "jmrMainMicBtn";
      mainMicBtn.type = "button";
      mainMicBtn.className = "jmr-mic-btn";
      mainMicBtn.textContent = "🎙️";
      mainMicBtn.title = SpeechRec
        ? "კითხვა მიკროფონით (ქართული)"
        : "მიკროფონი მუშაობს Chrome/Edge-ში";
      mainMicBtn.addEventListener("click", () => toggleMicrophone("main"));
      askInput.insertAdjacentElement("afterend", mainMicBtn);
    }

    // Mount 🎙️ Mic inside Main Site Follow-Up ("ჩაკითხვა") bar too!
    const followupForm = document.getElementById("followupForm");
    const followupInput = document.getElementById("followupInput");
    if (followupForm && followupInput && !document.getElementById("jmrFollowupMicBtn")) {
      followupMicBtn = document.createElement("button");
      followupMicBtn.id = "jmrFollowupMicBtn";
      followupMicBtn.type = "button";
      followupMicBtn.className = "jmr-mic-btn";
      followupMicBtn.textContent = "🎙️";
      followupMicBtn.title = SpeechRec
        ? "ჩაკითხვა მიკროფონით (ქართული)"
        : "მიკროფონი მუშაობს Chrome/Edge-ში";
      followupMicBtn.addEventListener("click", () => toggleMicrophone("followup"));
      followupInput.insertAdjacentElement("afterend", followupMicBtn);
    }

    const presetsWrap = document.getElementById("presetsWrap");
    if (presetsWrap && !document.getElementById("jmrTopMiniBtn")) {
      topMiniBtn = document.createElement("button");
      topMiniBtn.id = "jmrTopMiniBtn";
      topMiniBtn.type = "button";
      topMiniBtn.className = "jmr-pip-top-btn";
      topMiniBtn.title = "გახსენი მუდმივად ზემოთ მყოფი პატარა მინი-ბოტი (Always-on-Top)";
      topMiniBtn.innerHTML = `<span>📌</span><span class="jmr-pip-label">მინი-ბოტი</span>`;
      topMiniBtn.addEventListener("click", () => openMiniBot());
      presetsWrap.insertAdjacentElement("afterend", topMiniBtn);
    }

    const floatingDock = document.getElementById("floatingVoiceDock") || document.querySelector(".right-voice-dock");
    if (floatingDock && !document.getElementById("jmrDockMiniBtn")) {
      dockMiniBtn = document.createElement("button");
      dockMiniBtn.id = "jmrDockMiniBtn";
      dockMiniBtn.type = "button";
      dockMiniBtn.className = floatingDock.id === "floatingVoiceDock"
        ? "dock-btn auto-btn dock-collapsible"
        : "vd-btn";
      dockMiniBtn.title = "მინი-ბოტი (მთავარ ეკრანზე სულ ზემოთ)";
      dockMiniBtn.textContent = "📌 მინი";
      dockMiniBtn.addEventListener("click", () => openMiniBot());
      floatingDock.appendChild(dockMiniBtn);
    }

    return { openMiniBot, closeMiniBot, toggleMicrophone, syncAnswerToMini };
  }

  global.initJamerMiniBot = initMiniBotWidget;
})(window);
