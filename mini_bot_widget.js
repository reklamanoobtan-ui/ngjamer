// Shared Jamer.live Always-on-Top Mini-Bot (Document Picture-in-Picture + Draggable Fallback)
// + Georgian Voice Input Microphone (Web Speech API, ka-GE) for:
//   1) Main search bar (#askForm)
//   2) Main follow-up bar (#followupForm — "ჩაკითხვა")
//   3) Always-on-Top Mini-Bot popup (with automatic contextual follow-up mode!)
(function (global) {
  "use strict";

  function getSpeechRecCtor() {
    try {
      return global.SpeechRecognition || global.webkitSpeechRecognition || null;
    } catch (_) {
      return null;
    }
  }
  function isSpeechRecSupported() {
    return Boolean(getSpeechRecCtor()) && global.isSecureContext !== false;
  }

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
    let micStopping = false;
    let micStopSend = false;
    let micStopTimer = null;
    let micRestartTimer = null;
    let micSessionStartedAt = 0;
    let micConsecutiveQuickEnds = 0;
    let micSessionWindow = [];
    let micFinalText = "";
    let micSessionPieces = [];
    let micOrigPlaceholder = "";
    let micTargetInput = null;
    let micToastEl = null;
    let micToastMsgEl = null;
    let micToastBarTrack = null;
    let micToastBarFill = null;
    let micToastTimer = null;
    let micSilenceTimer = null;
    let micAutoSendInterval = null;
    let micAutoSendDeadline = 0;
    let micLastSpeechSnapshot = "";
    let micVadCtx = null;
    let micVadTimer = null;
    let micAnySpeech = false;
    const MIC_AUTO_SEND_SILENCE_MS = 5000;
    let micLastTarget = "main";
    let micDiag = null;
    let micCustomStream = null;
    let micNetworkRetries = 0;
    let mediaRecorder = null;
    let mediaRecChunks = [];
    let mediaRecActive = false;
    let mediaRecCancel = false;
    let preferServerSTT = false;
    let serverSTTCheckPromise = null;
    let serverSTTAvailable = null; // null = unknown, true/false = probed
    let serverSTTProvider = "none";
    let hybridRecorder = null;
    let hybridChunks = [];
    let hybridMime = "audio/webm";
    let hybridStopResolver = null;
    let mainMicBtn = null;
    let followupMicBtn = null;
    let topMiniBtn = null;
    let dockMiniBtn = null;

    const MIC_SAVED_ID_KEY = "jmr_mic_device_id_v1";
    const MIC_SAVED_LABEL_KEY = "jmr_mic_device_label_v1";

    function loadSavedMicDevice() {
      try {
        return {
          deviceId: String(localStorage.getItem(MIC_SAVED_ID_KEY) || ""),
          label: String(localStorage.getItem(MIC_SAVED_LABEL_KEY) || "")
        };
      } catch (_) {
        return { deviceId: "", label: "" };
      }
    }

    function saveMicDevice(deviceId, label) {
      const id = String(deviceId || "");
      const lbl = String(label || "");
      try {
        if (id) {
          localStorage.setItem(MIC_SAVED_ID_KEY, id);
          localStorage.setItem(MIC_SAVED_LABEL_KEY, lbl);
        } else {
          localStorage.removeItem(MIC_SAVED_ID_KEY);
          localStorage.removeItem(MIC_SAVED_LABEL_KEY);
        }
      } catch (_) {}
      return { deviceId: id, label: lbl };
    }

    function resolveSavedDeviceId(devices, saved) {
      const s = saved || loadSavedMicDevice();
      const list = Array.isArray(devices) ? devices : [];
      if (s.deviceId && list.some((d) => d && d.deviceId === s.deviceId)) {
        return s.deviceId;
      }
      if (s.label) {
        const byLbl = list.find((d) => d && d.label === s.label);
        if (byLbl && byLbl.deviceId) return byLbl.deviceId;
      }
      return "";
    }

    function releaseMicCustomStream() {
      if (micCustomStream && typeof micCustomStream.getTracks === "function") {
        try {
          micCustomStream.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} });
        } catch (_) {}
      }
      micCustomStream = null;
    }

    async function acquireMicStream(forceOpen) {
      const nav = global.navigator || {};
      if (!nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== "function") return null;
      const saved = loadSavedMicDevice();
      if (!forceOpen && !saved.deviceId && !saved.label) return null;

      // Reuse already-live stream if it matches
      if (micCustomStream) {
        const tr = micCustomStream.getAudioTracks && micCustomStream.getAudioTracks()[0];
        if (tr && tr.readyState === "live") return micCustomStream;
        releaseMicCustomStream();
      }

      let targetId = saved.deviceId || "";
      if ((saved.deviceId || saved.label) && typeof nav.mediaDevices.enumerateDevices === "function") {
        try {
          const all = await nav.mediaDevices.enumerateDevices();
          const inputs = (all || []).filter((d) => d && d.kind === "audioinput");
          const matched = resolveSavedDeviceId(inputs, saved);
          if (matched) targetId = matched;
        } catch (_) {}
      }

      const baseConstraints = { echoCancellation: true, noiseSuppression: true };
      if (targetId) {
        try {
          const st = await nav.mediaDevices.getUserMedia({
            audio: Object.assign({ deviceId: { exact: targetId } }, baseConstraints)
          });
          micCustomStream = st;
          return st;
        } catch (_) {
          // Selected device may have been unplugged; fall back cleanly to default
        }
      }
      if (!forceOpen) return null;
      try {
        const st = await nav.mediaDevices.getUserMedia({ audio: baseConstraints });
        micCustomStream = st;
        return st;
      } catch (_) {
        return null;
      }
    }

    async function checkServerSTTAvailable() {
      if (serverSTTAvailable !== null) return serverSTTAvailable;
      if (!serverSTTCheckPromise) {
        serverSTTCheckPromise = (async () => {
          if (!global.location || !/^https?:/i.test(global.location.protocol || "")) {
            serverSTTAvailable = false;
            return false;
          }
          try {
            const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
            const timer = ctrl ? setTimeout(() => ctrl.abort(), 3000) : null;
            const r = await fetch("/api/stt?status=1", ctrl ? { signal: ctrl.signal } : undefined);
            if (timer) clearTimeout(timer);
            if (!r.ok) {
              serverSTTAvailable = false;
              return false;
            }
            const d = await r.json().catch(() => ({}));
            serverSTTAvailable = Boolean(d && d.ok && d.configured);
            serverSTTProvider = (d && d.provider) || "none";
            return serverSTTAvailable;
          } catch (_) {
            serverSTTAvailable = false;
            serverSTTProvider = "none";
            return false;
          }
        })();
      }
      return serverSTTCheckPromise;
    }

    function pickBestRecorderMime() {
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
      if (typeof global.MediaRecorder !== "undefined" && typeof global.MediaRecorder.isTypeSupported === "function") {
        for (const c of candidates) {
          if (global.MediaRecorder.isTypeSupported(c)) return c;
        }
      }
      return "";
    }

    async function startHybridWhisperCapture() {
      stopHybridWhisperDiscard();
      if (typeof global.MediaRecorder === "undefined") return;
      const hasStt = await checkServerSTTAvailable();
      if (!hasStt || !manualMicActive) return;
      const stream = await acquireMicStream(true);
      if (!stream || !manualMicActive) return;
      const mime = pickBestRecorderMime();
      let mr;
      try {
        const opts = { audioBitsPerSecond: 24000 };
        if (mime) opts.mimeType = mime;
        mr = new global.MediaRecorder(stream, opts);
      } catch (_) {
        try { mr = new global.MediaRecorder(stream); } catch (e) { return; }
      }
      hybridRecorder = mr;
      hybridChunks = [];
      hybridMime = mr.mimeType || mime || "audio/webm";
      hybridStopResolver = null;
      mr.ondataavailable = (ev) => {
        if (ev && ev.data && ev.data.size > 0) hybridChunks.push(ev.data);
      };
      mr.onstop = () => {
        const chunks = hybridChunks.slice();
        const usedMime = hybridMime;
        const resolver = hybridStopResolver;
        hybridRecorder = null;
        hybridChunks = [];
        hybridStopResolver = null;
        if (resolver) {
          resolver(chunks.length ? new Blob(chunks, { type: usedMime }) : null);
        }
      };
      try { mr.start(250); } catch (_) { hybridRecorder = null; }
    }

    function stopHybridWhisperDiscard() {
      const mr = hybridRecorder;
      hybridRecorder = null;
      hybridChunks = [];
      const resolver = hybridStopResolver;
      hybridStopResolver = null;
      if (resolver) resolver(null);
      if (mr && mr.state && mr.state !== "inactive") {
        try { mr.onstop = null; mr.stop(); } catch (_) {}
      }
    }

    function stopHybridWhisperAndGetBlob() {
      const mr = hybridRecorder;
      if (!mr) return Promise.resolve(null);
      if (!mr.state || mr.state === "inactive") {
        const chunks = hybridChunks.slice();
        const usedMime = hybridMime;
        hybridRecorder = null;
        hybridChunks = [];
        return Promise.resolve(chunks.length ? new Blob(chunks, { type: usedMime }) : null);
      }
      return new Promise((resolve) => {
        let settled = false;
        const done = (blob) => {
          if (settled) return;
          settled = true;
          resolve(blob);
        };
        hybridStopResolver = done;
        try { mr.stop(); } catch (_) { done(null); }
        setTimeout(() => done(null), 700);
      });
    }

    async function transcribeBlobWithWhisper(blob) {
      if (!blob || blob.size < 400) return "";
      try {
        const b64 = await blobToBase64(blob);
        const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 5500) : null;
        const resp = await fetch("/api/stt", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ audioBase64: b64, mimeType: blob.type || hybridMime || "audio/webm", lang: "ka" }),
          ...(ctrl ? { signal: ctrl.signal } : {})
        });
        if (timer) clearTimeout(timer);
        if (!resp.ok) return "";
        const data = await resp.json().catch(() => ({}));
        return (data && data.ok && data.text) ? String(data.text).trim() : "";
      } catch (_) {
        return "";
      }
    }

    const MIC_DIAG_CSS = `
      .jmr-diag-overlay {
        position: fixed;
        inset: 0;
        z-index: 2147483200;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 14px;
        background: rgba(2, 8, 13, 0.78);
        backdrop-filter: blur(5px);
        font-family: inherit;
      }
      .jmr-diag-card {
        width: min(580px, 100%);
        max-height: 92vh;
        overflow-y: auto;
        border-radius: 16px;
        border: 1px solid rgba(46, 230, 214, 0.45);
        background: linear-gradient(180deg, rgba(12, 22, 32, 0.99), rgba(6, 13, 20, 0.99));
        color: #e6f7ff;
        box-shadow: 0 28px 80px rgba(0, 0, 0, 0.72), 0 0 32px rgba(46, 230, 214, 0.12);
        padding: 16px 16px 14px;
        font-size: 13.5px;
        line-height: 1.5;
      }
      .jmr-diag-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 10px;
      }
      .jmr-diag-title { font-size: 17px; font-weight: 800; color: #ffffff; }
      .jmr-diag-reason { font-size: 13px; color: #bae6fd; margin-top: 4px; }
      .jmr-diag-x {
        width: 32px; height: 32px; flex-shrink: 0;
        border-radius: 9px;
        border: 1px solid rgba(255,255,255,0.16);
        background: rgba(255,255,255,0.06);
        color: #e2e8f0;
        font-size: 15px;
        cursor: pointer;
      }
      .jmr-diag-x:hover { border-color: #ef4444; background: rgba(239,68,68,0.22); color: #fff; }
      .jmr-diag-checks { display: grid; gap: 5px; margin-bottom: 12px; }
      .jmr-diag-check {
        display: flex;
        align-items: flex-start;
        gap: 8px;
        padding: 7px 9px;
        border-radius: 9px;
        border: 1px solid rgba(255,255,255,0.08);
        background: rgba(255,255,255,0.035);
        font-size: 12.8px;
      }
      .jmr-diag-check .ic { flex-shrink: 0; width: 18px; text-align: center; }
      .jmr-diag-check .lbl { font-weight: 700; color: #f1f5f9; }
      .jmr-diag-check .val { color: #cbd5e1; }
      .jmr-diag-check.ok { border-color: rgba(34, 197, 94, 0.32); background: rgba(34, 197, 94, 0.08); }
      .jmr-diag-check.warn { border-color: rgba(245, 158, 11, 0.38); background: rgba(245, 158, 11, 0.09); }
      .jmr-diag-check.bad { border-color: rgba(239, 68, 68, 0.42); background: rgba(239, 68, 68, 0.10); }
      .jmr-diag-test {
        border: 1px solid rgba(46, 230, 214, 0.28);
        background: rgba(46, 230, 214, 0.06);
        border-radius: 12px;
        padding: 10px 11px;
        margin-bottom: 11px;
      }
      .jmr-diag-test-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12.8px;
        font-weight: 800;
        color: #ccfbf1;
        margin-bottom: 8px;
        flex-wrap: wrap;
      }
      .jmr-diag-select-row {
        display: flex;
        align-items: center;
        gap: 7px;
        width: 100%;
        flex-wrap: wrap;
      }
      .jmr-diag-select {
        flex: 1 1 220px;
        max-width: 100%;
        background: #08131c;
        color: #e2e8f0;
        border: 1px solid rgba(46, 230, 214, 0.35);
        border-radius: 8px;
        padding: 6px 8px;
        font-family: inherit;
        font-size: 12px;
      }
      .jmr-diag-btn.save {
        background: rgba(34, 197, 94, 0.16);
        border-color: rgba(34, 197, 94, 0.55);
        color: #bbf7d0;
        padding: 6px 11px;
        white-space: nowrap;
      }
      .jmr-diag-btn.save:hover {
        background: rgba(34, 197, 94, 0.28);
        border-color: #22c55e;
        color: #ffffff;
      }
      .jmr-diag-saved-note {
        font-size: 11.8px;
        color: #86efac;
        margin-bottom: 7px;
      }
      .jmr-diag-meter-wrap {
        height: 12px;
        border-radius: 999px;
        background: rgba(255,255,255,0.09);
        overflow: hidden;
        margin-bottom: 7px;
      }
      .jmr-diag-meter {
        height: 100%;
        width: 0%;
        border-radius: 999px;
        background: linear-gradient(90deg, #22c55e, #facc15, #ef4444);
        transition: width 0.08s linear;
      }
      .jmr-diag-test-status { font-size: 12.5px; color: #cbd5e1; min-height: 19px; }
      .jmr-diag-test-status[data-tone="ok"] { color: #86efac; }
      .jmr-diag-test-status[data-tone="warn"] { color: #fde68a; }
      .jmr-diag-test-status[data-tone="bad"] { color: #fecaca; }
      .jmr-diag-help {
        display: grid;
        gap: 5px;
        margin-bottom: 12px;
        font-size: 12.5px;
        color: #dbeafe;
      }
      .jmr-diag-help-item {
        padding: 7px 9px;
        border-radius: 8px;
        background: rgba(59, 130, 246, 0.09);
        border: 1px solid rgba(96, 165, 250, 0.24);
      }
      .jmr-diag-actions { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 8px; }
      .jmr-diag-btn {
        padding: 8px 11px;
        border-radius: 9px;
        border: 1px solid rgba(255,255,255,0.16);
        background: rgba(255,255,255,0.06);
        color: #e6f7ff;
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
      }
      .jmr-diag-btn:hover { border-color: #2ee6d6; background: rgba(46, 230, 214, 0.16); }
      .jmr-diag-btn.primary {
        background: #2ee6d6;
        border-color: #2ee6d6;
        color: #04151a;
      }
      .jmr-diag-btn.primary:hover { filter: brightness(1.08); }
      .jmr-diag-btn:disabled { opacity: 0.5; cursor: default; }
      .jmr-diag-foot { font-size: 11.5px; color: #94a3b8; }
      @media (max-width: 480px) {
        .jmr-diag-card { padding: 13px 11px 11px; font-size: 13px; }
        .jmr-diag-title { font-size: 15.5px; }
        .jmr-diag-btn { flex: 1 1 auto; }
      }
    `;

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
      .jmr-mic-btn.unsupported {
        opacity: 0.55;
        border-style: dashed;
      }
      @keyframes jmrMicPulse {
        0% { box-shadow: 0 0 0 0 rgba(239,68,68,0.55); }
        70% { box-shadow: 0 0 0 10px rgba(239,68,68,0); }
        100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); }
      }
      .jmr-mic-toast {
        position: fixed;
        left: 50%;
        bottom: 26px;
        transform: translate(-50%, 14px);
        max-width: min(560px, calc(100vw - 28px));
        padding: 11px 16px;
        border-radius: 12px;
        border: 1px solid rgba(46,230,214,0.55);
        background: rgba(6,14,21,0.97);
        color: #e6f7ff;
        font-family: inherit;
        font-size: 13.5px;
        font-weight: 600;
        line-height: 1.45;
        text-align: center;
        box-shadow: 0 16px 44px rgba(0,0,0,0.6);
        z-index: 2147483000;
        opacity: 0;
        pointer-events: none;
        transition: opacity .18s ease, transform .18s ease;
      }
      .jmr-mic-toast.visible {
        opacity: 1;
        transform: translate(-50%, 0);
      }
      .jmr-mic-toast[data-tone="error"] {
        border-color: rgba(239,68,68,0.75);
        color: #fecaca;
      }
      .jmr-mic-toast.sticky {
        border-color: rgba(239,68,68,0.8);
      }
      .jmr-mic-cd-track {
        display: none;
        width: 100%;
        height: 5px;
        margin-top: 8px;
        border-radius: 999px;
        background: rgba(255,255,255,0.12);
        overflow: hidden;
      }
      .jmr-mic-toast.has-countdown .jmr-mic-cd-track {
        display: block;
      }
      .jmr-mic-cd-fill {
        width: 100%;
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(90deg, #2ee6d6, #f59e0b);
        transition: width 0.1s linear, background 0.2s ease;
      }
      .jmr-mic-cd-fill.urgent {
        background: linear-gradient(90deg, #f59e0b, #ef4444);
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
    ` + MIC_DIAG_CSS;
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
        .mb-cd-track {
          display: none;
          width: 100%;
          height: 4px;
          background: rgba(255,255,255,0.1);
          overflow: hidden;
        }
        .mb-cd-track.active { display: block; }
        .mb-cd-fill {
          width: 100%;
          height: 100%;
          background: linear-gradient(90deg, ${accent}, #f59e0b);
          transition: width 0.1s linear, background 0.2s ease;
        }
        .mb-cd-fill.urgent {
          background: linear-gradient(90deg, #f59e0b, #ef4444);
        }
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
        .mb-ans-link.ext {
          background: rgba(251,191,36,0.16);
          border-color: rgba(251,191,36,0.5);
          color: #fef3c7;
        }
        .mb-ans-link.ext:hover { background: rgba(251,191,36,0.28); }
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
        <div class="mb-cd-track" data-ref="cdTrack"><div class="mb-cd-fill" data-ref="cdFill"></div></div>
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
        cdTrack: q("cdTrack"),
        cdFill: q("cdFill"),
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
        if (manualMicActive || micStopping) {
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
        if (manualMicActive || micStopping) cancelMicrophone();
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
      setMiniStatus("listening", "🔴 ბოტი ახლა ფიქრობს, გთხოვთ დამელოდოთ...");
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
        setMiniStatus("listening", "🔴 ბოტი ახლა ფიქრობს, გთხოვთ დამელოდოთ...");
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

    let lastMiniAnswerSig = "";

    function resetMiniUI() {
      lastMiniAnswerSig = "";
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
      const readLinks = (rootEl) => Array.from((rootEl || document).querySelectorAll("a.answer-doc-link, a.answer-ext-link")).map((a) => ({
        label: a.textContent.trim(),
        href: a.classList.contains("answer-ext-link") ? (a.href || a.getAttribute("href") || "") : (a.dataset.fullUrl || a.getAttribute("href") || ""),
        isExt: a.classList.contains("answer-ext-link")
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
      const sig = JSON.stringify(st);
      if (sig === lastMiniAnswerSig) return;
      lastMiniAnswerSig = sig;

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
            a.className = l.isExt ? "mb-ans-link ext" : "mb-ans-link";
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
              a.className = l.isExt ? "mb-ans-link ext" : "mb-ans-link";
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
      new MutationObserver((records) => {
        const onlySpeechSync = records.length > 0 && records.every((r) =>
          r.type === "attributes" && r.target && r.target.classList && r.target.classList.contains("tts-wg")
        );
        if (onlySpeechSync) return;
        syncAnswerToMini();
      }).observe(ansPanel, {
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
    // 4. Georgian Microphone (Continuous ka-GE, graceful stop, clear error UX)
    //    Records continuously until user clicks 🔴 (or presses Enter) to send.
    // ---------------------------------------------------------
    function ensureMicToast() {
      if (micToastEl && micToastEl.isConnected) return micToastEl;
      const el = document.createElement("div");
      el.className = "jmr-mic-toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      const msg = document.createElement("div");
      msg.className = "jmr-mic-toast-msg";
      const track = document.createElement("div");
      track.className = "jmr-mic-cd-track";
      const fill = document.createElement("div");
      fill.className = "jmr-mic-cd-fill";
      track.appendChild(fill);
      el.appendChild(msg);
      el.appendChild(track);
      (document.body || document.documentElement).appendChild(el);
      micToastEl = el;
      micToastMsgEl = msg;
      micToastBarTrack = track;
      micToastBarFill = fill;
      return el;
    }

    function showMicToast(text, opts = {}) {
      if (!text) {
        hideMicToast();
        return;
      }
      const el = ensureMicToast();
      clearTimeout(micToastTimer);
      micToastTimer = null;
      if (micToastMsgEl) micToastMsgEl.textContent = text;
      else el.textContent = text;
      el.dataset.tone = opts.tone || "info";
      el.classList.toggle("sticky", Boolean(opts.sticky));
      if (!opts.keepCountdown) {
        el.classList.remove("has-countdown");
      }
      el.classList.add("visible");
      if (!opts.sticky) {
        micToastTimer = setTimeout(() => hideMicToast(), opts.duration || 6000);
      }
    }

    function hideMicToast() {
      clearTimeout(micToastTimer);
      micToastTimer = null;
      if (micToastEl) {
        micToastEl.classList.remove("visible");
        micToastEl.classList.remove("sticky");
        micToastEl.classList.remove("has-countdown");
      }
    }

    function stopAutoSendCountdown() {
      clearInterval(micAutoSendInterval);
      micAutoSendInterval = null;
      micAutoSendDeadline = 0;
      if (micToastEl) micToastEl.classList.remove("has-countdown");
      if (micToastBarFill) {
        micToastBarFill.style.width = "100%";
        micToastBarFill.classList.remove("urgent");
      }
      if (miniRefs && miniRefs.cdTrack) miniRefs.cdTrack.classList.remove("active");
      if (miniRefs && miniRefs.cdFill) {
        miniRefs.cdFill.style.width = "100%";
        miniRefs.cdFill.classList.remove("urgent");
      }
    }

    function stopMicVad() {
      clearInterval(micVadTimer);
      micVadTimer = null;
      const ctx = micVadCtx;
      micVadCtx = null;
      if (ctx) {
        try { ctx.close(); } catch (_) {}
      }
    }

    function updateAutoSendCountdownUI() {
      if (!manualMicActive && !mediaRecActive) {
        stopAutoSendCountdown();
        return;
      }
      if (!micAutoSendDeadline) return;
      const remMs = Math.max(0, micAutoSendDeadline - Date.now());
      const pct = Math.max(0, Math.min(100, (remMs / MIC_AUTO_SEND_SILENCE_MS) * 100));
      const remSecText = (remMs / 1000).toFixed(1);
      const el = ensureMicToast();
      el.classList.add("sticky", "visible", "has-countdown");
      el.dataset.tone = "info";
      if (micToastMsgEl) {
        micToastMsgEl.textContent = remMs <= 0
          ? "⏳ 5 წამი სიჩუმე — იგზავნება ბოტთან..."
          : `🎙️ გისმენ... თუ აღარ ლაპარაკობ, გაიგზავნება ${remSecText} წმ-ში (ან დააჭირე 🔴 / Enter)`;
      }
      if (micToastBarFill) {
        micToastBarFill.style.width = `${pct.toFixed(1)}%`;
        micToastBarFill.classList.toggle("urgent", remMs <= 2000);
      }
      if (miniRefs && activeMicTarget) {
        setMiniStatus("listening", remMs <= 0
          ? "⏳ იგზავნება ბოტთან..."
          : `🔴 გისმენ · ⏱️ ${remSecText} წმ`);
        if (miniRefs.cdTrack) miniRefs.cdTrack.classList.add("active");
        if (miniRefs.cdFill) {
          miniRefs.cdFill.style.width = `${pct.toFixed(1)}%`;
          miniRefs.cdFill.classList.toggle("urgent", remMs <= 2000);
        }
      }
      if (remMs <= 0) {
        stopAutoSendCountdown();
        stopMicrophone(true);
      }
    }

    function resetAutoSendCountdown() {
      if (!manualMicActive && !mediaRecActive) return;
      micAutoSendDeadline = Date.now() + MIC_AUTO_SEND_SILENCE_MS;
      if (!micAutoSendInterval) {
        micAutoSendInterval = setInterval(updateAutoSendCountdownUI, 100);
      }
      updateAutoSendCountdownUI();
    }

    function startMicVadOnStream(stream) {
      stopMicVad();
      if (!stream) return;
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        const src = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        src.connect(analyser);
        micVadCtx = ctx;
        const buf = new Uint8Array(analyser.fftSize);
        let speechStreak = 0;
        micVadTimer = setInterval(() => {
          if (!mediaRecActive || !manualMicActive) {
            stopMicVad();
            return;
          }
          try {
            analyser.getByteTimeDomainData(buf);
            let sum = 0;
            for (let i = 0; i < buf.length; i++) {
              const v = (buf[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / buf.length);
            if (rms > 0.02) {
              speechStreak++;
              if (speechStreak >= 2) {
                micAnySpeech = true;
                resetAutoSendCountdown();
              }
            } else {
              speechStreak = 0;
            }
          } catch (_) {}
        }, 120);
      } catch (_) {}
    }

    function micNotice(text, opts = {}) {
      showMicToast(text, opts);
      if (miniRefs && opts.tone === "error") {
        setMiniStatus("idle", String(text).replace(/^[^\p{L}\p{N}]+/u, "").slice(0, 64));
      }
    }

    // ---------------------------------------------------------
    // 4a. Microphone diagnostics popup (permissions, device, live level test)
    // ---------------------------------------------------------
    function detectBrowserEnv() {
      const nav = global.navigator || {};
      const ua = nav.userAgent || "";
      const pick = (re) => { const m = ua.match(re); return (m && m[1]) || ""; };
      let name = "უცნობი";
      let version = "";
      const isBrave = Boolean(nav.brave);
      if (/Edg\//.test(ua)) { name = "Microsoft Edge"; version = pick(/Edg\/([\d.]+)/); }
      else if (/OPR\//.test(ua)) { name = "Opera"; version = pick(/OPR\/([\d.]+)/); }
      else if (isBrave) { name = "Brave"; version = pick(/Chrome\/([\d.]+)/); }
      else if (/SamsungBrowser\//.test(ua)) { name = "Samsung Internet"; version = pick(/SamsungBrowser\/([\d.]+)/); }
      else if (/YaBrowser\//.test(ua)) { name = "Yandex Browser"; version = pick(/YaBrowser\/([\d.]+)/); }
      else if (/FxiOS\//.test(ua)) { name = "Firefox (iOS)"; version = pick(/FxiOS\/([\d.]+)/); }
      else if (/Firefox\//.test(ua)) { name = "Firefox"; version = pick(/Firefox\/([\d.]+)/); }
      else if (/CriOS\//.test(ua)) { name = "Chrome (iOS)"; version = pick(/CriOS\/([\d.]+)/); }
      else if (/Chrome\//.test(ua)) { name = "Chrome"; version = pick(/Chrome\/([\d.]+)/); }
      else if (/Safari\//.test(ua)) { name = "Safari"; version = pick(/Version\/([\d.]+)/); }

      let os = "სხვა";
      if (/Windows NT/.test(ua)) os = "Windows";
      else if (/Android/.test(ua)) os = "Android";
      else if (/iPhone|iPad|iPod/.test(ua)) os = "iOS";
      else if (/Mac OS X/.test(ua)) os = "macOS";
      else if (/Linux/.test(ua)) os = "Linux";

      let inApp = "";
      const inApps = [
        [/FBAN|FBAV|FB_IAB/i, "Facebook"],
        [/Instagram/i, "Instagram"],
        [/Messenger/i, "Messenger"],
        [/Telegram/i, "Telegram"],
        [/Viber/i, "Viber"],
        [/TikTok|BytedanceWebview/i, "TikTok"],
        [/Snapchat/i, "Snapchat"],
        [/MicroMessenger/i, "WeChat"],
        [/GSA\//i, "Google App"],
        [/\bwv\b/i, "Android WebView"],
      ];
      for (const [re, label] of inApps) {
        if (re.test(ua)) { inApp = label; break; }
      }
      const uadMobile = !!(nav.userAgentData && nav.userAgentData.mobile);
      const mobile = uadMobile || /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
      return { name, version, os, inApp, mobile, ua };
    }

    function getMicReasonInfo(reason, data) {
      const env = (data && data.env) || detectBrowserEnv();
      const map = {
        "no-speech": "ხმა ვერ აღიქვა — თითქოს საიტი არ გისმენს. მოდი ერთად შევამოწმოთ მიკროფონი და ნებართვა.",
        silence: "მიკროფონი ჩართულია, მაგრამ 7 წამია ხმა არ აღიქმება. შეამოწმე მიკროფონი და ნებართვა.",
        permission: "მიკროფონის ნებართვა დაბლოკილია ან არ არის მინიჭებული — საიტი ვერ ისმენს.",
        "audio-capture": "მიკროფონი ვერ მოიძებნა ან სხვა აპლიკაცია იყენებს მას.",
        network: "მიკროფონს შეიძლება არაფერი ჭირდეს — ბრაუზერის ხმის ამოცნობის სერვისი მიუწვდომელია (ინტერნეტი / VPN / ბლოკი).",
        language: "ამ ბრაუზერს ქართული ხმის ამოცნობა არ აქვს.",
        stalled: "მიკროფონი ვერ ამუშავდა — ბრაუზერმა ამოცნობა მაშინვე შეწყვიტა.",
        "voice-loop": "ხმის ამოცნობა არასტაბილურად მუშაობს — ციკლი შეწყდა.",
        insecure: "მიკროფონი მუშაობს მხოლოდ დაცულ HTTPS მისამართზე (https://www.jamer.live).",
        unsupported: `ამ ბრაუზერს/მოწყობილობას ხმის აღქმა არ აქვს (${env.name}${env.inApp ? " · " + env.inApp : ""}).`,
        manual: "მიკროფონის შემოწმება და დახმარება.",
      };
      return map[reason] || map.manual;
    }

    function describeMediaError(err) {
      const name = (err && err.name) || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        return { tone: "bad", text: "❌ მიკროფონის ნებართვა უარყოფილია/დაბლოკილია. მისამართის ველში 🔒-ზე დააჭირე → Site settings → Microphone → Allow და განაახლე გვერდი." };
      }
      if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        return { tone: "bad", text: "❌ მიკროფონი ვერ მოიძებნა. შეაერთე მიკროფონი ან შეამოწმე სისტემის Sound settings." };
      }
      if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError") {
        return { tone: "warn", text: "⚠️ მიკროფონი დაკავებულია სხვა აპით ან ვერ იხსნება. დახურე Zoom/Discord/OBS/სხვა ჩამწერი და სცადე ისევ." };
      }
      if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
        return { tone: "warn", text: "⚠️ არჩეული მიკროფონი ვერ მოიძებნა — აირჩიე „ავტომატური (ნაგულისხმევი)“." };
      }
      if (name === "SecurityError") {
        return { tone: "bad", text: "❌ მიკროფონი დაბლოკილია უსაფრთხოების გამო — გახსენი საიტი https://www.jamer.live-ზე." };
      }
      return { tone: "bad", text: `❌ მიკროფონის გახსნა ვერ მოხერხდა (${name || (err && err.message) || "უცნობი შეცდომა"}).` };
    }

    async function collectMicDiagnostics(reason) {
      const env = detectBrowserEnv();
      const nav = global.navigator || {};
      let permission = "unknown";
      if (nav.permissions && typeof nav.permissions.query === "function") {
        try {
          const st = await nav.permissions.query({ name: "microphone" });
          permission = (st && st.state) || "unknown";
        } catch (_) {}
      }
      let devices = [];
      let deviceError = "";
      if (nav.mediaDevices && typeof nav.mediaDevices.enumerateDevices === "function") {
        try {
          const all = await nav.mediaDevices.enumerateDevices();
          devices = (all || [])
            .filter((dv) => dv && dv.kind === "audioinput")
            .map((dv) => ({ deviceId: dv.deviceId || "", label: dv.label || "" }));
        } catch (e) {
          deviceError = (e && e.name) || String(e);
        }
      }
      return {
        env,
        permission,
        devices,
        deviceError,
        secure: global.isSecureContext !== false,
        speechSupported: Boolean(getSpeechRecCtor()),
        onLine: nav.onLine !== false,
        host: (global.location && global.location.host) || "",
        protocol: (global.location && global.location.protocol) || "",
        reason: reason || "manual",
      };
    }

    function buildMicHelpSteps(reason, data) {
      const steps = [];
      const env = data.env || detectBrowserEnv();
      if (!data.secure) steps.push("გახსენი საიტი https://www.jamer.live-ით (HTTPS) — HTTP-ზე მიკროფონი დაიბლოკება.");
      if (env.inApp) steps.push(`ეს გვერდი ${env.inApp}-ის ჩაშენებულ ბრაუზერშია — ხმის აღქმა იქ ხშირად არ მუშაობს. გახსენი ლინკი Chrome ან Edge-ში.`);
      if (!data.speechSupported) steps.push("ამ ბრაუზერს ხმის ამოცნობის API არ აქვს (მაგ. Firefox). გახსენი Chrome, Edge ან Opera (მობილურზეც Chrome).");
      if (data.permission === "denied" || reason === "permission") {
        steps.push("მისამართის ველში 🔒 ლოკზე დააჭირე → Site settings → Microphone → Allow → განაახლე გვერდი.");
      } else if (data.permission === "prompt") {
        steps.push("დაჭირე „🎤 მიკროფონის ტესტს“ და ბრაუზერის მოთხოვნაზე აირჩიე Allow (დაშვება).");
      } else if (data.permission === "unknown" && data.speechSupported) {
        steps.push("თუ ბრაუზერი ნებართვას არ ითხოვს — მისამართის ველში 🔒-ზე დააჭირე და Microphone → Allow მონიშნე.");
      }
      if (reason === "network" || !data.onLine) {
        if (env.name === "Brave") {
          steps.push("Brave ბრაუზერი შიდად ბლოკავს Google-ის ხმის ამოცნობის სერვისს (network შეცდომა). გახსენი საიტი Google Chrome-ში ან Microsoft Edge-ში.");
        } else {
          steps.push("გამორთე VPN/Proxy ან AdBlock — ბრაუზერის ხმის ამოცნობა გარე სერვისს იყენებს (ან სცადე სტანდარტული Chrome / Edge).");
        }
      }
      if (data.devices.length === 0) steps.push("მიკროფონი სისტემას ვერ ხედავს — შეაერთე ის ან შეამოწმე Sound settings → Input.");
      else steps.push("შეამოწმე მიკროფონი mute-ზე არ არის და სისტემაში სწორი მიკროფონია არჩეული (ზემოთ სიიდანაც შეგიძლია არჩევა).");
      if (env.os === "Windows") steps.push("Windows-ზე: Settings → Privacy & security → Microphone → ჩართე „Microphone access“ და ნება მიეცი ბრაუზერს.");
      if (env.os === "Android" || env.mobile) steps.push("მობილურზე: მისამართის ველში 🔒 → Permissions → Microphone → Allow; სისტემურ პარამეტრებშიც შეამოწმე ბრაუზერის მიკროფონის ნებართვა.");
      steps.push("თუ ტესტზე ხმის დონე იძვრება, მაგრამ საიტი მაინც ვერ იგებს — პრობლემა ხმის ამოცნობის სერვისშია: სცადე Chrome/Edge და გამორთე VPN/AdBlock.");
      return steps;
    }

    function ensureDiagStyle(doc) {
      if (!doc || doc.getElementById("jmrMicDiagStyle")) return;
      const st = doc.createElement("style");
      st.id = "jmrMicDiagStyle";
      st.textContent = MIC_DIAG_CSS;
      (doc.head || doc.documentElement).appendChild(st);
    }

    function setDiagTestStatus(text, tone) {
      if (!micDiag || !micDiag.refs || !micDiag.refs.testStatus) return;
      micDiag.refs.testStatus.textContent = text;
      micDiag.refs.testStatus.dataset.tone = tone || "info";
    }

    function stopMicTest() {
      if (!micDiag) return;
      const d = micDiag;
      if (d.testInterval) { clearInterval(d.testInterval); d.testInterval = null; }
      if (d.audioCtx) { try { d.audioCtx.close(); } catch (_) {} d.audioCtx = null; }
      if (d.testStream && typeof d.testStream.getTracks === "function") {
        try { d.testStream.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} }); } catch (_) {}
      }
      d.testStream = null;
      d.analyser = null;
      d.testRunning = false;
      if (d.refs) {
        if (d.refs.testBtn) { d.refs.testBtn.textContent = "🎤 მიკროფონის ტესტი"; d.refs.testBtn.disabled = false; }
        if (d.refs.meter) d.refs.meter.style.width = "0%";
      }
    }

    async function startMicTest() {
      if (!micDiag) return;
      const nav = global.navigator || {};
      if (!nav.mediaDevices || typeof nav.mediaDevices.getUserMedia !== "function") {
        setDiagTestStatus("❌ ამ ბრაუზერს მიკროფონზე წვდომის API არ აქვს.", "bad");
        return;
      }
      stopMicTest();
      if (!micDiag) return;
      const d = micDiag;
      d.testRunning = true;
      if (d.refs.testBtn) { d.refs.testBtn.textContent = "⏹ ტესტის შეწყვეტა"; d.refs.testBtn.disabled = false; }
      setDiagTestStatus("⏳ ვითხოვ მიკროფონზე წვდომას...", "info");
      const sel = d.refs.deviceSelect && d.refs.deviceSelect.value ? d.refs.deviceSelect.value : "";
      d.selectedDeviceId = sel;
      const audioConstraints = sel
        ? { deviceId: { exact: sel }, echoCancellation: true, noiseSuppression: true }
        : { echoCancellation: true, noiseSuppression: true };
      let stream;
      try {
        stream = await nav.mediaDevices.getUserMedia({ audio: audioConstraints });
      } catch (err) {
        if (!micDiag) return;
        micDiag.testRunning = false;
        if (micDiag.refs.testBtn) micDiag.refs.testBtn.textContent = "🎤 მიკროფონის ტესტი";
        const info = describeMediaError(err);
        setDiagTestStatus(info.text, info.tone);
        refreshMicDiagnostics();
        return;
      }
      if (!micDiag) { try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {} return; }
      const d2 = micDiag;
      if (!d2.testRunning) { try { stream.getTracks().forEach((t) => t.stop()); } catch (_) {} return; }
      d2.testStream = stream;
      const track = stream.getAudioTracks && stream.getAudioTracks()[0];
      const label = (track && track.label) || "";
      refreshMicDiagnostics();
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) {
        setDiagTestStatus(`✅ მიკროფონი გაიხსნა${label ? " (" + label + ")" : ""}, მაგრამ ბრაუზერს ხმის დონის გაზომვა არ შეუძლია.`, "ok");
        return;
      }
      let analyser;
      try {
        const ctx = new AC();
        d2.audioCtx = ctx;
        if (ctx.state === "suspended") { try { await ctx.resume(); } catch (_) {} }
        const source = ctx.createMediaStreamSource(stream);
        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analyser.smoothingTimeConstant = 0.35;
        source.connect(analyser);
        d2.analyser = analyser;
      } catch (e) {
        setDiagTestStatus("⚠️ მიკროფონი გაიხსნა, მაგრამ ხმის დონის გაზომვა ვერ მოხერხდა: " + ((e && e.message) || e), "warn");
        return;
      }
      const buf = new Uint8Array(analyser.fftSize);
      const startedAt = Date.now();
      let heard = false;
      let lastWarnAt = 0;
      const tick = () => {
        if (!micDiag || micDiag.analyser !== analyser) return;
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        const pct = Math.max(0, Math.min(100, Math.round(rms * 280)));
        if (micDiag.refs.meter) micDiag.refs.meter.style.width = pct + "%";
        if (pct >= 7) heard = true;
        if (heard) {
          setDiagTestStatus(`✅ ხმა აღიქმება!${label ? " მიკროფონი: " + label + "." : ""} დააჭირე „💾 შენახვა“ და შემდეგ „🔄 სცადე ისევ“ (თუ ისევ network შეცდომაა — ბრაუზერის ხმის სერვისია დაბლოკილი).`, "ok");
        } else if (Date.now() - startedAt > 3200 && Date.now() - lastWarnAt > 1500) {
          lastWarnAt = Date.now();
          const secs = Math.round((Date.now() - startedAt) / 1000);
          setDiagTestStatus(`⚠️ ${secs} წმ-ია ხმა თითქმის არ მოდის (დონე ${pct}%). ილაპარაკე ხმამაღლა, შეამოწმე mute ღილაკი ან აირჩიე სხვა მიკროფონი სიიდან.`, "warn");
        }
      };
      d2.testInterval = setInterval(tick, 70);
      tick();
    }

    function legacyCopy(text, doc) {
      try {
        const d = doc || document;
        const ta = d.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.left = "-9999px";
        (d.body || d.documentElement).appendChild(ta);
        ta.focus();
        ta.select();
        const ok = (typeof d.execCommand === "function") && d.execCommand("copy");
        ta.remove();
        return !!ok;
      } catch (_) {
        return false;
      }
    }

    function copyMicDiagnostics() {
      if (!micDiag) return;
      const d = micDiag;
      const data = d.data || { env: detectBrowserEnv(), devices: [], permission: "unknown", reason: d.reason };
      const env = data.env || detectBrowserEnv();
      const lines = [
        "🎙️ მიკროფონის დიაგნოსტიკა — jamer.live",
        `მიზეზი: ${d.reason}`,
        `დრო: ${new Date().toISOString()}`,
        `გვერდი: ${data.protocol || ""}//${data.host || ""}`,
        `ბრაუზერი: ${env.name} ${env.version || ""} / ${env.os}${env.mobile ? " / mobile" : ""}${env.inApp ? " / in-app: " + env.inApp : ""}`,
        `HTTPS: ${data.secure ? "yes" : "NO"}`,
        `SpeechRecognition: ${data.speechSupported ? "yes" : "NO"}`,
        `ნებართვა: ${data.permission}`,
        `მიკროფონები: ${(data.devices || []).length}${(data.devices || []).some((x) => x.label) ? " — " + (data.devices || []).map((x) => x.label).filter(Boolean).join(", ") : ""}`,
        `ონლაინ: ${data.onLine === false ? "NO" : "yes"}`,
        `UA: ${env.ua || ""}`,
      ];
      if (d.refs && d.refs.testStatus) lines.push(`ტესტი: ${d.refs.testStatus.textContent}`);
      const text = lines.join("\n");
      const done = (ok) => {
        if (!micDiag || !micDiag.refs || !micDiag.refs.copyBtn) return;
        const btn = micDiag.refs.copyBtn;
        btn.textContent = ok ? "✅ დაკოპირდა" : "⚠️ ვერ დაკოპირდა";
        setTimeout(() => {
          if (micDiag && micDiag.refs && micDiag.refs.copyBtn) micDiag.refs.copyBtn.textContent = "📋 დიაგნოსტიკის კოპირება";
        }, 1800);
        if (!ok && micDiag.refs.foot) micDiag.refs.foot.textContent = "კლიპბორდზე კოპირება ვერ მოხერხდა — სცადე ხელახლა.";
      };
      try {
        const nav = global.navigator || {};
        if (nav.clipboard && typeof nav.clipboard.writeText === "function") {
          nav.clipboard.writeText(text).then(() => done(true)).catch(() => done(legacyCopy(text, d.doc)));
        } else {
          done(legacyCopy(text, d.doc));
        }
      } catch (_) {
        done(false);
      }
    }

    function renderMicDiagnostics(data, reason) {
      if (!micDiag) return;
      const refs = micDiag.refs;
      const doc = micDiag.doc;
      const env = data.env || detectBrowserEnv();
      if (refs.reason) refs.reason.textContent = getMicReasonInfo(reason, data);
      const checks = [];
      checks.push({
        status: data.secure ? "ok" : "bad",
        label: "დაცული კავშირი (HTTPS)",
        value: data.secure ? `${data.protocol}//${data.host}` : `ახლა ${data.protocol || "http:"} — საჭიროა https://`,
      });
      checks.push({
        status: env.inApp ? "warn" : (data.speechSupported ? "ok" : "bad"),
        label: "ბრაუზერი / მოწყობილობა",
        value: `${env.name}${env.version ? " " + env.version : ""} · ${env.os}${env.mobile ? " · მობილური" : ""}${env.inApp ? " · " + env.inApp + "-ის ჩაშენებული ბრაუზერი" : ""}`,
      });
      checks.push({
        status: data.speechSupported ? "ok" : "bad",
        label: "ხმის ამოცნობა (ka-GE)",
        value: data.speechSupported ? "ხელმისაწვდომია" : "ამ ბრაუზერს SpeechRecognition არ აქვს — გახსენი Chrome/Edge/Opera",
      });
      const permMap = {
        granted: { status: "ok", value: "ნებადართულია" },
        denied: { status: "bad", value: "დაბლოკილია — უნდა დაუშვა (Allow)" },
        prompt: { status: "warn", value: "ჯერ არ არის მინიჭებული — დაჭირე „მიკროფონის ტესტს“" },
        unknown: { status: "warn", value: "ვერ დადგინდა — ტესტი გამოავლენს" },
      };
      const perm = permMap[data.permission] || permMap.unknown;
      checks.push({ status: perm.status, label: "მიკროფონის ნებართვა", value: perm.value });
      let devStatus = "ok";
      let devText = "";
      const savedMic = loadSavedMicDevice();
      if (!data.devices.length) {
        devStatus = "bad";
        devText = data.deviceError ? `ვერ მოიძებნა (${data.deviceError})` : "მიკროფონი არ ჩანს";
      } else {
        const labels = data.devices.map((dv) => dv.label).filter(Boolean);
        devText = `${data.devices.length} მიკროფონი` + (labels.length ? `: ${labels.slice(0, 2).join(", ")}${labels.length > 2 ? "…" : ""}` : " (სახელების სანახავად საჭიროა ნებართვა)");
        if (savedMic.label || savedMic.deviceId) {
          devText += ` · 💾 შენახული: ${savedMic.label || "არჩეული მიკროფონი"}`;
        }
      }
      checks.push({ status: devStatus, label: "მიკროფონის მოწყობილობა", value: devText });
      checks.push({ status: data.onLine ? "ok" : "warn", label: "ინტერნეტი", value: data.onLine ? "ონლაინ" : "გამორთულია" });
      checks.push({
        status: serverSTTAvailable ? "ok" : "warn",
        label: "Whisper სიზუსტე (სერვერული)",
        value: serverSTTAvailable
          ? `აქტიურია (${serverSTTProvider}) — 0 დატვირთვა შენს მოწყობილობაზე`
          : "მზადაა კოდში — ჩასართავად დაამატე უფასო GROQ_API_KEY Vercel-ში"
      });

      if (refs.checks) {
        refs.checks.innerHTML = "";
        for (const c of checks) {
          const row = doc.createElement("div");
          row.className = "jmr-diag-check " + c.status;
          const ic = doc.createElement("span");
          ic.className = "ic";
          ic.textContent = c.status === "ok" ? "✅" : (c.status === "warn" ? "⚠️" : "❌");
          const txt = doc.createElement("span");
          const lbl = doc.createElement("span");
          lbl.className = "lbl";
          lbl.textContent = c.label + ": ";
          const val = doc.createElement("span");
          val.className = "val";
          val.textContent = c.value;
          txt.appendChild(lbl);
          txt.appendChild(val);
          row.appendChild(ic);
          row.appendChild(txt);
          refs.checks.appendChild(row);
        }
      }

      if (refs.deviceSelect) {
        const select = refs.deviceSelect;
        const saved = loadSavedMicDevice();
        const prev = micDiag.selectedDeviceId !== undefined && micDiag.selectedDeviceId !== ""
          ? micDiag.selectedDeviceId
          : (resolveSavedDeviceId(data.devices, saved) || select.value || "");
        select.innerHTML = "";
        const autoOpt = doc.createElement("option");
        autoOpt.value = "";
        autoOpt.textContent = "🎤 ავტომატური (ნაგულისხმევი)";
        select.appendChild(autoOpt);
        data.devices.forEach((dv, idx) => {
          const opt = doc.createElement("option");
          opt.value = dv.deviceId || "";
          opt.textContent = dv.label || `მიკროფონი ${idx + 1}`;
          select.appendChild(opt);
        });
        const hasPrev = prev && Array.from(select.options).some((o) => o.value === prev);
        select.value = hasPrev ? prev : "";
        const showPicker = data.devices.length > 0;
        if (refs.selectRow) refs.selectRow.style.display = showPicker ? "flex" : "none";
        select.style.display = showPicker ? "" : "none";
        micDiag.selectedDeviceId = select.value;
        const chosenOpt = select.options[select.selectedIndex];
        micDiag.selectedDeviceLabel = select.value && chosenOpt ? chosenOpt.textContent : "";
        if (refs.savedMicNote) {
          if (saved.deviceId || saved.label) {
            refs.savedMicNote.textContent = `💾 შენახული მიკროფონი: ${saved.label || micDiag.selectedDeviceLabel || "არჩეული მიკროფონი"}`;
          } else {
            refs.savedMicNote.textContent = "🎤 ახლა არჩეულია ნაგულისხმევი მიკროფონი — აირჩიე სასურველი და დააჭირე „💾 შენახვა“.";
          }
        }
      }

      if (refs.help) {
        refs.help.innerHTML = "";
        for (const step of buildMicHelpSteps(reason, data)) {
          const item = doc.createElement("div");
          item.className = "jmr-diag-help-item";
          item.textContent = "• " + step;
          refs.help.appendChild(item);
        }
      }

      if (refs.foot) {
        refs.foot.textContent = `დიაგნოსტიკა განახლდა: ${new Date().toLocaleTimeString("ka-GE")} · ${env.name} ${env.version || ""} · ${env.os}`;
      }
    }

    async function refreshMicDiagnostics() {
      if (!micDiag) return;
      const d = micDiag;
      const reason = d.reason;
      let data;
      try {
        data = await collectMicDiagnostics(reason);
      } catch (_) {
        data = {
          env: detectBrowserEnv(),
          permission: "unknown",
          devices: [],
          deviceError: "",
          secure: global.isSecureContext !== false,
          speechSupported: Boolean(getSpeechRecCtor()),
          onLine: true,
          host: "",
          protocol: "",
          reason,
        };
      }
      if (!micDiag || micDiag !== d) return;
      d.data = data;
      renderMicDiagnostics(data, reason);
    }

    function closeMicDiagnostics() {
      if (!micDiag) return;
      stopMicTest();
      const d = micDiag;
      try { d.doc.removeEventListener("keydown", d.keyHandler, true); } catch (_) {}
      if (d.overlay && d.overlay.parentNode) d.overlay.parentNode.removeChild(d.overlay);
      micDiag = null;
    }

    function openMicDiagnostics(reason = "manual", target = null) {
      if (target) micLastTarget = target;
      hideMicToast();
      if (micDiag && micDiag.overlay && micDiag.overlay.isConnected) {
        micDiag.reason = reason;
        refreshMicDiagnostics();
        return;
      }
      const doc = (pipWindow && !pipWindow.closed && pipWindow.document) ? pipWindow.document : document;
      ensureDiagStyle(doc);
      const overlay = doc.createElement("div");
      overlay.className = "jmr-diag-overlay";
      overlay.innerHTML = `
        <div class="jmr-diag-card" role="dialog" aria-modal="true" aria-label="მიკროფონის დიაგნოსტიკა">
          <div class="jmr-diag-head">
            <div>
              <div class="jmr-diag-title">🎙️ მიკროფონის დიაგნოსტიკა</div>
              <div class="jmr-diag-reason" data-ref="reason"></div>
            </div>
            <button type="button" class="jmr-diag-x" data-ref="close" aria-label="დახურვა">✕</button>
          </div>
          <div class="jmr-diag-checks" data-ref="checks"></div>
          <div class="jmr-diag-test">
            <div class="jmr-diag-test-head">
              <span>🎤 მიკროფონის არჩევა და ტესტი — მოდის თუ არა ხმა?</span>
              <div class="jmr-diag-select-row" data-ref="selectRow" style="display:none;">
                <select class="jmr-diag-select" data-ref="deviceSelect" title="მიკროფონის არჩევა"></select>
                <button type="button" class="jmr-diag-btn save" data-ref="saveMicBtn">💾 შენახვა</button>
              </div>
            </div>
            <div class="jmr-diag-saved-note" data-ref="savedMicNote"></div>
            <div class="jmr-diag-meter-wrap"><div class="jmr-diag-meter" data-ref="meter"></div></div>
            <div class="jmr-diag-test-status" data-ref="testStatus" data-tone="info">დაჭირე „მიკროფონის ტესტს“ — ვნახავთ, მოდის თუ არა ხმა მიკროფონიდან.</div>
          </div>
          <div class="jmr-diag-help" data-ref="help"></div>
          <div class="jmr-diag-actions">
            <button type="button" class="jmr-diag-btn primary" data-ref="testBtn">🎤 მიკროფონის ტესტი</button>
            <button type="button" class="jmr-diag-btn" data-ref="retryBtn">🔄 სცადე ისევ</button>
            <button type="button" class="jmr-diag-btn" data-ref="copyBtn">📋 დიაგნოსტიკის კოპირება</button>
            <button type="button" class="jmr-diag-btn" data-ref="refreshBtn">⟳ განახლება</button>
          </div>
          <div class="jmr-diag-foot" data-ref="foot"></div>
        </div>
      `;
      const q = (r) => overlay.querySelector(`[data-ref="${r}"]`);
      const refs = {
        overlay,
        reason: q("reason"),
        close: q("close"),
        checks: q("checks"),
        selectRow: q("selectRow"),
        deviceSelect: q("deviceSelect"),
        saveMicBtn: q("saveMicBtn"),
        savedMicNote: q("savedMicNote"),
        meter: q("meter"),
        testStatus: q("testStatus"),
        help: q("help"),
        testBtn: q("testBtn"),
        retryBtn: q("retryBtn"),
        copyBtn: q("copyBtn"),
        refreshBtn: q("refreshBtn"),
        foot: q("foot"),
      };
      const keyHandler = (e) => {
        if (e.key === "Escape" && micDiag) {
          e.preventDefault();
          e.stopPropagation();
          closeMicDiagnostics();
        }
      };
      const savedInit = loadSavedMicDevice();
      micDiag = {
        overlay,
        doc,
        refs,
        reason,
        target: micLastTarget,
        data: null,
        testStream: null,
        audioCtx: null,
        analyser: null,
        testInterval: null,
        testRunning: false,
        selectedDeviceId: savedInit.deviceId || "",
        selectedDeviceLabel: savedInit.label || "",
        keyHandler,
      };
      const persistSelectedMic = (showFeedback) => {
        if (!micDiag || !refs.deviceSelect) return;
        const val = refs.deviceSelect.value || "";
        const opt = refs.deviceSelect.options[refs.deviceSelect.selectedIndex];
        const lbl = val && opt ? opt.textContent : "";
        micDiag.selectedDeviceId = val;
        micDiag.selectedDeviceLabel = lbl;
        saveMicDevice(val, lbl);
        releaseMicCustomStream();
        if (refs.savedMicNote) {
          refs.savedMicNote.textContent = val
            ? `💾 შენახული მიკროფონი: ${lbl}`
            : "🎤 შენახულია: ავტომატური (ნაგულისხმევი მიკროფონი)";
        }
        if (showFeedback) {
          if (refs.saveMicBtn) {
            refs.saveMicBtn.textContent = "✅ შეინახა!";
            setTimeout(() => {
              if (micDiag && micDiag.refs && micDiag.refs.saveMicBtn) {
                micDiag.refs.saveMicBtn.textContent = "💾 შენახვა";
              }
            }, 1800);
          }
          setDiagTestStatus(
            val
              ? `✅ მიკროფონი შეინახა (${lbl})! ახლა დააჭირე „🔄 სცადე ისევ“.`
              : "✅ არჩეულია ავტომატური (ნაგულისხმევი) მიკროფონი.",
            "ok"
          );
        }
      };
      refs.close.addEventListener("click", () => closeMicDiagnostics());
      overlay.addEventListener("click", (e) => { if (e.target === overlay) closeMicDiagnostics(); });
      doc.addEventListener("keydown", keyHandler, true);
      refs.testBtn.addEventListener("click", () => {
        if (!micDiag) return;
        if (micDiag.testRunning) stopMicTest();
        else startMicTest();
      });
      if (refs.saveMicBtn) {
        refs.saveMicBtn.addEventListener("click", () => {
          persistSelectedMic(true);
          refreshMicDiagnostics();
        });
      }
      refs.retryBtn.addEventListener("click", () => {
        persistSelectedMic(false);
        const t = (micDiag && micDiag.target) || micLastTarget || "main";
        closeMicDiagnostics();
        setTimeout(() => toggleMicrophone(t), 220);
      });
      refs.copyBtn.addEventListener("click", () => copyMicDiagnostics());
      refs.refreshBtn.addEventListener("click", () => refreshMicDiagnostics());
      refs.deviceSelect.addEventListener("change", () => {
        if (!micDiag) return;
        persistSelectedMic(true);
        if (micDiag.testRunning) startMicTest();
      });
      (doc.body || doc.documentElement).appendChild(overlay);
      if (miniRefs) setMiniStatus("idle", "მიკროფონის დიაგნოსტიკა");
      refreshMicDiagnostics();
      setTimeout(() => { try { refs.close.focus(); } catch (_) {} }, 30);
    }

    function setMicButtonsState(target) {
      activeMicTarget = target;
      const onMain = target === "main";
      const onFollow = target === "followup";
      const onMini = target === "mini";
      const supported = isSpeechRecSupported();

      if (mainMicBtn) {
        mainMicBtn.classList.toggle("listening", onMain);
        mainMicBtn.textContent = onMain ? "🔴" : "🎙️";
        mainMicBtn.title = onMain
          ? "ვუსმენ... დააჭირე გაჩერებისა და გაგზავნისთვის"
          : (supported ? "კითხვა მიკროფონით (ქართული)" : "ხმით კითხვა: გახსენი Chrome/Edge-ში");
      }
      if (followupMicBtn) {
        followupMicBtn.classList.toggle("listening", onFollow);
        followupMicBtn.textContent = onFollow ? "🔴" : "🎙️";
        followupMicBtn.title = onFollow
          ? "ვუსმენ ჩაკითხვას... დააჭირე გასაგზავნად"
          : (supported ? "ჩაკითხვა მიკროფონით (ქართული)" : "ხმით ჩაკითხვა: გახსენი Chrome/Edge-ში");
      }
      if (miniRefs && miniRefs.micBtn) {
        miniRefs.micBtn.classList.toggle("listening", onMini);
        miniRefs.micBtn.textContent = onMini ? "🔴" : "🎙️";
        miniRefs.micBtn.title = onMini
          ? "ვუსმენ... დააჭირე 🔴 გასაგზავნად"
          : (supported ? "კითხვა მიკროფონით (ქართული)" : "ხმით კითხვა: გახსენი Chrome/Edge-ში");
      }
      if (target) {
        setMiniStatus("listening", "🔴 გისმენ (დააჭირე 🔴 გასაგზავნად)");
      } else {
        setMiniStatus("idle", "მზადაა");
        updateMiniModeUI();
      }
    }

    // Collapse immediate 1..4-word voice STT echo repeats (e.g. "არის კიდე არის კიდე" -> "არის კიდე")
    function dedupeAdjacentRepeats(str) {
      const words = String(str || "").trim().split(/\s+/).filter(Boolean);
      if (words.length < 2) return words.join(" ");
      let out = words.slice();
      for (let pass = 0; pass < 2; pass++) {
        const next = [];
        let i = 0;
        while (i < out.length) {
          let skipped = false;
          for (let span = Math.min(4, Math.floor((out.length - i) / 2)); span >= 1; span--) {
            let match = true;
            for (let k = 0; k < span; k++) {
              if (out[i + k].toLowerCase() !== out[i + span + k].toLowerCase()) {
                match = false;
                break;
              }
            }
            if (match) {
              for (let k = 0; k < span; k++) next.push(out[i + k]);
              i += span * 2;
              skipped = true;
              break;
            }
          }
          if (!skipped) {
            next.push(out[i]);
            i++;
          }
        }
        out = next;
      }
      return out.join(" ");
    }

    // Fix frequent Georgian Web Speech (Google STT) mishearings in RP voice queries
    function cleanGeorgianSTT(raw) {
      let s = String(raw || "").replace(/\s+/g, " ").trim();
      if (!s) return "";
      s = dedupeAdjacentRepeats(s);
      s = s.replace(/₾/g, "ლ");
      s = s.replace(/სისიხლ/gi, "სისხლ");
      s = s.replace(/ბუხრებ/gi, "მუხლებ");
      s = s.replace(/ბუხლებ/gi, "მუხლებ");
      s = s.replace(/არარეგალურ|არა\s+რეგალურ|არ\s+რეგალურ/gi, "არალეგალურ");
      s = s.replace(/იცენზე|იცენზია|იცენზი/gi, "ლიცენზია");
      s = s.replace(/იარაღებიე/gi, "იარაღები");
      s = s.replace(/დავიძირე|დავიძი\b/gi, "დავიჭირე");
      s = s.replace(/(?:ჯამერ|რამერ|ღამერ)(?:ის|ების)?\s+ომ/gi, "ჰამერების ომ");
      s = s.replace(/(?:რამერებ|ღამერებ)/gi, "ჰამერებ");
      s = s.replace(/(?:გიარპ|ჯიარპ|გი\s*არ\s*პ|ჯი\s*არ\s*პ)[იაეოუ]*/gi, "GRP");
      s = s.replace(/თავმორჩილებლობ([ა-ჰ]*)/gi, "დაუმორჩილებლობ$1");
      s = s.replace(/(?:დემო\s*ორგან|დემო\s*რგან|დემოკან|დემორკან|დემორღან)([ა-ჰ]*)/gi, "დემორგან$1");
      s = s.replace(/(?:non\s+არაფ[ია]\s*კოპ[ია]?|ნონ\s*არაყ[ია]?\s*კოპ[ია]?|ნული\s+rp\s*copy|rp\s*copy|ნოლბეკოპ[ია]?|რინერბეკოპ[ია]?|ნონ\s*-?\s*(?:რპ|ერპე|არპი)\s*კოპ[ია]?)/gi, "NonRP Cop");
      s = s.replace(/(?:ნონ|non)[\s\-]*(?:არაყ[ია]?|არაფ[ია]?|ერპ[იაე]|არპ[ია])/gi, "NonRP");
      s = s.replace(/ბედ[\s\-]*(?:არაყ[ია]?|არაფ[ია]?|ერპ[იაე])/gi, "Bad RP");
      s = s.replace(/(?:არაყ[ია]?|არაფ[ია]?)\s*(?=ბიოგრაფ|წეს|სერვერ|სიტუაცი|თამაშ|ტერმინ|კოპ|რა\s+არის|რა\s+არი|რას\s+ნიშნ)/gi, "RP ");
      s = s.replace(/(?:gta\s*5?|ჯეი\s*თი\s*ეი|თამაშში|ენჯი|ng)\s+(?:არაყ[ია]?|არაფ[ია]?)\b/gi, (m) => m.replace(/(?:არაყ[ია]?|არაფ[ია]?)$/i, "RP"));
      s = s.replace(/ბეთ\s+პერსონ/gi, "ბედ პერსონ");
      s = s.replace(/ენკი\s+პროექტ/gi, "NG პროექტ");
      s = s.replace(/ენჯი\s+პროექტ/gi, "NG პროექტ");
      if (/(კრიმინალ|ქურდ|ტიპ|კაც|პოლიც|მანქან|გამტაც|მძარცვ|მუხლ|ჩავსვ|დავაკავ|რა ვქნ)/i.test(s)) {
        s = s.replace(/დავიჯერე/gi, "დავიჭირე");
      }
      // Spoken filler words at the start are common in voice queries (keep greetings intact).
      const beforeFillers = s;
      s = s.replace(/^(?:(?:კაროჩე|მოკლედ|ანუ|მეთქი|მოუსმინე|გისმენ|ბოტ|ბოტო)[\s,.:;\-]+)+/gi, "");
      if (!s) s = beforeFillers;
      return dedupeAdjacentRepeats(s.replace(/\s+/g, " ").trim());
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

    function micSessionText() {
      return micSessionPieces.filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    }

    function currentMicText() {
      return [micFinalText, micSessionText()].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    }

    function commitMicSession() {
      const sessionText = micSessionText();
      if (sessionText) {
        micFinalText = (micFinalText ? micFinalText + " " : "") + sessionText;
      }
      micSessionPieces = [];
    }

    function stopMediaRecorderIfAny(abort) {
      const mr = mediaRecorder;
      mediaRecorder = null;
      mediaRecActive = false;
      if (abort) mediaRecCancel = true;
      if (mr && mr.state && mr.state !== "inactive") {
        try { mr.stop(); } catch (_) {}
      }
      if (abort) {
        mediaRecChunks = [];
        releaseMicCustomStream();
      }
    }

    function resetMicInternalState() {
      clearTimeout(micStopTimer);
      micStopTimer = null;
      clearTimeout(micRestartTimer);
      micRestartTimer = null;
      clearTimeout(micSilenceTimer);
      micSilenceTimer = null;
      stopAutoSendCountdown();
      stopMicVad();
      micLastSpeechSnapshot = "";
      micAnySpeech = false;
      micStopping = false;
      manualMicActive = false;
      micStopSend = false;
      micFinalText = "";
      micSessionPieces = [];
      micConsecutiveQuickEnds = 0;
      micNetworkRetries = 0;
      mediaRecActive = false;
      releaseMicCustomStream();
      if (micTargetInput && micOrigPlaceholder) {
        micTargetInput.placeholder = micOrigPlaceholder;
      }
      micTargetInput = null;
      micOrigPlaceholder = "";
      setMicButtonsState(null);
    }

    function detachRecognition(abort) {
      const oldRec = recognition;
      recognition = null;
      if (!oldRec) return;
      oldRec.onend = null;
      oldRec.onerror = null;
      oldRec.onresult = null;
      oldRec.onspeechstart = null;
      try {
        if (abort && typeof oldRec.abort === "function") oldRec.abort();
        else oldRec.stop();
      } catch (_) {}
    }

    function failMicrophone(reason) {
      const target = activeMicTarget || micLastTarget;
      const collected = currentMicText();
      detachRecognition(true);
      stopMediaRecorderIfAny(true);
      stopHybridWhisperDiscard();
      micSessionWindow = [];
      resetMicInternalState();
      if (collected && target) {
        // Speech was already captured before the error (e.g. network dropped between sessions) — send it.
        hideMicToast();
        dispatchSpoken(target, collected);
        return;
      }
      hideMicToast();
      openMicDiagnostics(reason, target);
    }

    async function finishStop() {
      const hadSession = manualMicActive || micStopping || !!recognition || mediaRecActive || !!hybridRecorder || activeMicTarget !== null || !!micRestartTimer || !!micStopTimer;
      if (!hadSession) return;
      const target = activeMicTarget;
      const send = micStopSend;
      const webSpeechText = currentMicText();
      const inputEl = micTargetInput;
      detachRecognition(false);
      stopMediaRecorderIfAny(true);
      const hybridBlobPromise = send && hybridRecorder
        ? stopHybridWhisperAndGetBlob()
        : (stopHybridWhisperDiscard(), Promise.resolve(null));
      // Keep micCustomStream alive until MediaRecorder finishes flushing its final chunk!
      const savedStreamRef = micCustomStream;
      micCustomStream = null;
      resetMicInternalState();

      let finalText = webSpeechText;
      if (send && serverSTTAvailable) {
        const blob = await hybridBlobPromise;
        if (savedStreamRef && typeof savedStreamRef.getTracks === "function") {
          try { savedStreamRef.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} }); } catch (_) {}
        }
        if (blob && blob.size >= 400) {
          showMicToast("✨ Whisper აზუსტებს ქართულ ტექსტს...", { sticky: true });
          const whisperText = await transcribeBlobWithWhisper(blob);
          if (whisperText) {
            finalText = whisperText;
            if (inputEl) inputEl.value = cleanGeorgianSTT(whisperText);
          }
        }
      } else if (savedStreamRef && typeof savedStreamRef.getTracks === "function") {
        try { savedStreamRef.getTracks().forEach((tr) => { try { tr.stop(); } catch (_) {} }); } catch (_) {}
      }

      hideMicToast();
      if (send && finalText && target) {
        dispatchSpoken(target, finalText);
      } else if (send && !finalText && target) {
        openMicDiagnostics("no-speech", target);
      }
    }

    function cancelMicrophone() {
      if (!manualMicActive && !micStopping && !recognition && !mediaRecActive && !hybridRecorder && activeMicTarget === null) return;
      micStopSend = false;
      detachRecognition(true);
      stopMediaRecorderIfAny(true);
      stopHybridWhisperDiscard();
      resetMicInternalState();
      hideMicToast();
    }

    function stopMicrophone(sendCollected = true) {
      if (mediaRecActive && mediaRecorder) {
        micStopSend = !!sendCollected;
        mediaRecCancel = !sendCollected;
        manualMicActive = false;
        micStopping = true;
        clearTimeout(micSilenceTimer);
        micSilenceTimer = null;
        stopAutoSendCountdown();
        stopMicVad();
        if (sendCollected) showMicToast("⏳ ვამუშავებ ხმას...", { sticky: true });
        else hideMicToast();
        try {
          if (mediaRecorder.state !== "inactive") mediaRecorder.stop();
        } catch (_) {
          finishStop();
        }
        return;
      }
      if (micStopping) {
        micStopSend = !!sendCollected;
        return;
      }
      if (!manualMicActive && !recognition) {
        micStopSend = false;
        finishStop();
        return;
      }
      micStopping = true;
      micStopSend = !!sendCollected;
      manualMicActive = false;
      clearTimeout(micRestartTimer);
      micRestartTimer = null;
      clearTimeout(micSilenceTimer);
      micSilenceTimer = null;
      stopAutoSendCountdown();
      stopMicVad();
      const rec = recognition;
      if (rec) {
        if (sendCollected) showMicToast("⏳ ვამუშავებ...", { sticky: true });
        try {
          rec.stop(); // graceful: capture final transcript in onresult/onend before dispatching
        } catch (_) {
          if (micStopping) finishStop();
          return;
        }
        if (!micStopping) return; // onend already completed synchronously
        clearTimeout(micStopTimer);
        micStopTimer = setTimeout(() => {
          micStopTimer = null;
          if (micStopping) finishStop();
        }, 1100);
      } else {
        finishStop();
      }
    }

    function blobToBase64(blob) {
      return new Promise((resolve, reject) => {
        try {
          const reader = new FileReader();
          reader.onloadend = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("FileReader failed"));
          reader.readAsDataURL(blob);
        } catch (e) {
          reject(e);
        }
      });
    }

    async function startServerSTTRecording(target) {
      if (typeof global.MediaRecorder === "undefined") {
        failMicrophone("unsupported");
        return;
      }
      clearTimeout(micSilenceTimer);
      micSilenceTimer = null;
      const stream = await acquireMicStream(true);
      if (!manualMicActive) {
        releaseMicCustomStream();
        return;
      }
      if (!stream) {
        failMicrophone("audio-capture");
        return;
      }
      let mime = "";
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
      if (typeof global.MediaRecorder.isTypeSupported === "function") {
        for (const c of candidates) {
          if (global.MediaRecorder.isTypeSupported(c)) { mime = c; break; }
        }
      }
      let mr;
      try {
        mr = mime ? new global.MediaRecorder(stream, { mimeType: mime }) : new global.MediaRecorder(stream);
      } catch (_) {
        try { mr = new global.MediaRecorder(stream); } catch (e) {
          failMicrophone("unsupported");
          return;
        }
      }
      mediaRecorder = mr;
      mediaRecChunks = [];
      mediaRecActive = true;
      mediaRecCancel = false;
      const saved = loadSavedMicDevice();
      const micTag = saved.label ? ` (${saved.label.slice(0, 26)})` : "";
      showMicToast(`🎙️ გისმენ${micTag}... ილაპარაკე (5 წმ სიჩუმეზე თავისით გაიგზავნება)`, { sticky: true });
      startMicVadOnStream(stream);

      mr.ondataavailable = (ev) => {
        if (ev && ev.data && ev.data.size > 0) mediaRecChunks.push(ev.data);
      };
      mr.onerror = () => {
        failMicrophone("audio-capture");
      };
      mr.onstop = async () => {
        const shouldCancel = mediaRecCancel;
        const chunks = mediaRecChunks.slice();
        const usedMime = mr.mimeType || mime || "audio/webm";
        mediaRecorder = null;
        mediaRecActive = false;
        mediaRecChunks = [];
        const sendTarget = activeMicTarget || target;
        resetMicInternalState();
        if (shouldCancel) {
          hideMicToast();
          return;
        }
        const blob = new Blob(chunks, { type: usedMime });
        if (!blob.size || blob.size < 400) {
          hideMicToast();
          openMicDiagnostics("no-speech", sendTarget);
          return;
        }
        showMicToast("⏳ ვამუშავებ ქართულ ხმას...", { sticky: true });
        try {
          const b64 = await blobToBase64(blob);
          const resp = await fetch("/api/stt", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ audioBase64: b64, mimeType: usedMime, lang: "ka" })
          });
          const data = await resp.json().catch(() => ({}));
          hideMicToast();
          if (resp.ok && data && data.ok && data.text) {
            dispatchSpoken(sendTarget, data.text);
          } else if (resp.ok && data && data.ok && !data.text) {
            openMicDiagnostics("no-speech", sendTarget);
          } else {
            openMicDiagnostics("network", sendTarget);
          }
        } catch (_) {
          hideMicToast();
          openMicDiagnostics("network", sendTarget);
        }
      };

      try {
        mr.start(250);
      } catch (_) {
        failMicrophone("audio-capture");
      }
    }

    async function startRecognitionSession(target) {
      if (!manualMicActive) return;
      const Ctor = getSpeechRecCtor();
      if (!Ctor) {
        if (await checkServerSTTAvailable()) {
          startServerSTTRecording(target);
          return;
        }
        failMicrophone("stalled");
        return;
      }
      const now = Date.now();
      micSessionWindow = micSessionWindow.filter((t) => now - t < 20000);
      micSessionWindow.push(now);
      if (micSessionWindow.length > 14) {
        failMicrophone("voice-loop");
        return;
      }

      // If the user explicitly saved a specific microphone, capture its live MediaStreamTrack
      // and pass it to SpeechRecognition.start(track) (supported natively in Chrome/Edge 135+).
      let customTrack = null;
      const savedMic = loadSavedMicDevice();
      if (savedMic.deviceId || savedMic.label) {
        const st = await acquireMicStream(false);
        if (!manualMicActive) {
          releaseMicCustomStream();
          return;
        }
        if (st && typeof st.getAudioTracks === "function") {
          const tr = st.getAudioTracks()[0];
          if (tr && tr.readyState === "live") customTrack = tr;
        }
      }

      const rec = new Ctor();
      rec.lang = "ka-GE";
      rec.interimResults = true;
      rec.continuous = true;
      rec.maxAlternatives = 1;
      recognition = rec;
      micSessionStartedAt = now;
      let sessionHadSpeech = false;
      let sessionEnded = false;

      rec.onspeechstart = () => {
        if (recognition !== rec || !manualMicActive) return;
        if (micAnySpeech) resetAutoSendCountdown();
      };

      rec.onresult = (ev) => {
        if (recognition !== rec) return;
        micNetworkRetries = 0;
        const results = (ev && ev.results) || [];
        // Keep results in their original index order and overwrite each slot, so
        // repeated/duplicate final events or out-of-order finalization never duplicate or scramble text.
        for (let i = 0; i < results.length; i++) {
          const res = results[i];
          const piece = (res && res[0] && res[0].transcript) ? String(res[0].transcript).trim() : "";
          if (!piece) continue;
          micSessionPieces[i] = piece;
          sessionHadSpeech = true;
          micAnySpeech = true;
          clearTimeout(micSilenceTimer);
          micSilenceTimer = null;
        }
        const preview = currentMicText();
        if (preview) {
          if (micTargetInput) micTargetInput.value = preview;
          if (preview !== micLastSpeechSnapshot) {
            micLastSpeechSnapshot = preview;
            resetAutoSendCountdown();
          }
        }
      };

      rec.onerror = (ev) => {
        if (recognition !== rec) return;
        const err = ev && ev.error ? String(ev.error) : "unknown";
        if (err === "not-allowed" || err === "service-not-allowed") {
          failMicrophone("permission");
        } else if (err === "audio-capture") {
          failMicrophone("audio-capture");
        } else if (err === "network") {
          // 1) Try one quick retry in case of a transient socket blip.
          if (micNetworkRetries < 1 && !micAnySpeech) {
            micNetworkRetries++;
            detachRecognition(true);
            clearTimeout(micRestartTimer);
            micRestartTimer = setTimeout(() => {
              micRestartTimer = null;
              if (manualMicActive) startRecognitionSession(target);
            }, 320);
            return;
          }
          // 2) If server STT (/api/stt) is configured, seamlessly switch to MediaRecorder + saved mic!
          detachRecognition(true);
          checkServerSTTAvailable().then((hasServerStt) => {
            if (!manualMicActive) return;
            if (hasServerStt) {
              preferServerSTT = true;
              startServerSTTRecording(target);
            } else {
              failMicrophone("network");
            }
          });
        } else if (err === "language-not-supported") {
          detachRecognition(true);
          checkServerSTTAvailable().then((hasServerStt) => {
            if (!manualMicActive) return;
            if (hasServerStt) {
              preferServerSTT = true;
              startServerSTTRecording(target);
            } else {
              failMicrophone("language");
            }
          });
        }
        // "no-speech" / "aborted" are transient while the user is still listening: onend restarts.
      };

      rec.onend = () => {
        if (sessionEnded) return;
        sessionEnded = true;
        if (recognition === rec) recognition = null;
        commitMicSession();
        if (micStopping) {
          finishStop();
          return;
        }
        if (!manualMicActive) return;
        const lasted = Date.now() - micSessionStartedAt;
        if (!sessionHadSpeech && lasted < 400) {
          micConsecutiveQuickEnds++;
        } else {
          micConsecutiveQuickEnds = 0;
        }
        if (micConsecutiveQuickEnds >= 4) {
          failMicrophone("stalled");
          return;
        }
        const delay = Math.min(1200, 140 * Math.pow(1.7, Math.min(3, micConsecutiveQuickEnds)));
        micRestartTimer = setTimeout(() => {
          micRestartTimer = null;
          if (manualMicActive) startRecognitionSession(target);
        }, delay);
      };

      try {
        if (customTrack) {
          try {
            rec.start(customTrack);
          } catch (trackErr) {
            // Older browsers reject a MediaStreamTrack argument — fall back cleanly to default start()
            if (trackErr && trackErr.name === "InvalidStateError") throw trackErr;
            rec.start();
          }
        } else {
          rec.start();
        }
      } catch (_) {
        if (recognition === rec) recognition = null;
        if (micStopping) {
          finishStop();
          return;
        }
        if (!manualMicActive) return;
        micConsecutiveQuickEnds++;
        if (micConsecutiveQuickEnds >= 4) {
          failMicrophone("stalled");
          return;
        }
        micRestartTimer = setTimeout(() => {
          micRestartTimer = null;
          if (manualMicActive) startRecognitionSession(target);
        }, Math.min(1000, 200 * micConsecutiveQuickEnds));
      }
    }

    async function toggleMicrophone(target = "main") {
      if (micStopping) {
        const samePending = activeMicTarget === target;
        micStopSend = !!samePending;
        finishStop();
        if (samePending) return;
      }
      if (manualMicActive || mediaRecActive) {
        if (activeMicTarget === target) {
          // Clicking the active red mic finishes gracefully and sends the spoken question.
          stopMicrophone(true);
          return;
        }
        micStopSend = false;
        finishStop();
      }
      micLastTarget = target;
      if (global.isSecureContext === false) {
        openMicDiagnostics("insecure", target);
        return;
      }
      const Ctor = getSpeechRecCtor();
      const useServerDirect = preferServerSTT || !Ctor;
      if (useServerDirect) {
        const hasServerStt = await checkServerSTTAvailable();
        if (!hasServerStt && !Ctor) {
          openMicDiagnostics("unsupported", target);
          return;
        }
      }
      // Pause bot audio before listening so mic never captures bot's own voice
      if (onStopAudio) {
        try { onStopAudio(); } catch (_) {}
      }

      micFinalText = "";
      micSessionPieces = [];
      micConsecutiveQuickEnds = 0;
      micNetworkRetries = 0;
      micSessionWindow = [];
      micAnySpeech = false;
      micStopping = false;
      micStopSend = false;
      micTargetInput =
        target === "followup"
          ? document.getElementById("followupInput")
          : target === "mini"
            ? (miniRefs && miniRefs.input)
            : document.getElementById("askInput");
      micOrigPlaceholder = micTargetInput ? micTargetInput.placeholder : "";
      if (micTargetInput) {
        micTargetInput.value = "";
        micTargetInput.placeholder = "🔴 ისაუბრე... 5 წმ სიჩუმეზე თავისით გაიგზავნება (ან 🔴 / Enter)";
      }

      manualMicActive = true;
      setMicButtonsState(target);
      if (preferServerSTT || (!Ctor && serverSTTAvailable)) {
        startServerSTTRecording(target);
        return;
      }
      const savedMic = loadSavedMicDevice();
      const micTag = savedMic.label ? ` (${savedMic.label.slice(0, 26)})` : "";
      showMicToast(`🎙️ გისმენ${micTag}... ილაპარაკე (5 წმ სიჩუმეზე თავისით გაიგზავნება)`, { sticky: true });
      startRecognitionSession(target);
      // Launch lightweight parallel Whisper audio capture when server /api/stt is configured (0 PC load!)
      startHybridWhisperCapture();
      clearTimeout(micSilenceTimer);
      micSilenceTimer = setTimeout(() => {
        micSilenceTimer = null;
        if (!manualMicActive || micAnySpeech || mediaRecActive) return;
        const t = activeMicTarget || target || micLastTarget;
        micStopSend = false;
        finishStop();
        openMicDiagnostics("silence", t);
      }, 7000);
    }

    // ---------------------------------------------------------
    // 5. Open / Close Always-on-Top Mini-Bot Window (PiP + Fallback)
    // ---------------------------------------------------------
    function updateMiniButtonsActive(open) {
      if (topMiniBtn) topMiniBtn.classList.toggle("active", open);
      if (dockMiniBtn) dockMiniBtn.classList.toggle("active", open);
    }

    function closeMiniBot() {
      if (micDiag && pipWindow && micDiag.doc === pipWindow.document) closeMicDiagnostics();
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
            if (micDiag && micDiag.doc === win.document) closeMicDiagnostics();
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
      mainMicBtn.className = "jmr-mic-btn" + (isSpeechRecSupported() ? "" : " unsupported");
      mainMicBtn.textContent = "🎙️";
      mainMicBtn.title = isSpeechRecSupported()
        ? "კითხვა მიკროფონით (ქართული)"
        : "ხმით კითხვა: გახსენი Chrome/Edge-ში";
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
      followupMicBtn.className = "jmr-mic-btn" + (isSpeechRecSupported() ? "" : " unsupported");
      followupMicBtn.textContent = "🎙️";
      followupMicBtn.title = isSpeechRecSupported()
        ? "ჩაკითხვა მიკროფონით (ქართული)"
        : "ხმით ჩაკითხვა: გახსენი Chrome/Edge-ში";
      followupMicBtn.addEventListener("click", () => toggleMicrophone("followup"));
      followupInput.insertAdjacentElement("afterend", followupMicBtn);
    }

    // Enter/submit while the mic is listening stops recording and sends the spoken question
    // (the normal form handler would otherwise send the unfinished interim preview).
    function interceptMicFormSubmit(form) {
      if (!form || form.dataset.jmrMicBound === "1") return;
      form.dataset.jmrMicBound = "1";
      form.addEventListener("submit", (e) => {
        if (!manualMicActive && !micStopping) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        stopMicrophone(true);
      }, true);
    }
    interceptMicFormSubmit(askForm);
    interceptMicFormSubmit(followupForm);

    // Esc cancels the active microphone session immediately without sending.
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && (manualMicActive || micStopping)) {
        e.preventDefault();
        cancelMicrophone();
      }
    }, true);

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
