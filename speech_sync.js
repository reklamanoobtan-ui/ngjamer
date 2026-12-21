// Shared 3-Word Synchronized Text Highlighting & Screenshot Spotlight Engine
// Works seamlessly for both pre-recorded static audio (Cartesia MP3s) and live /api/tts streams.
(function (global) {
  "use strict";

  const STYLE_ID = "jamer-speech-sync-style";
  const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "BUTTON", "A", "SVG", "INPUT", "TEXTAREA", "SELECT"]);

  function injectStyles(doc) {
    const d = doc || document;
    if (!d || !d.head || d.getElementById(STYLE_ID)) return;
    const style = d.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .tts-wg {
        display: inline;
        border-radius: 5px;
        padding: 0 2px;
        margin: 0 -2px;
        transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease, text-shadow 0.16s ease;
      }
      .tts-wg-active {
        background: linear-gradient(120deg, rgba(46, 230, 214, 0.30), rgba(251, 191, 36, 0.22));
        color: #ffffff !important;
        box-shadow: 0 0 12px rgba(46, 230, 214, 0.34), inset 0 0 0 1px rgba(46, 230, 214, 0.45);
        text-shadow: 0 0 10px rgba(46, 230, 214, 0.45);
      }
      .tts-wg-done {
        color: rgba(240, 250, 255, 0.95);
      }
      @keyframes tourScreenSpotlight {
        0% {
          transform: scale(1) translateY(0);
          border-color: rgba(46, 230, 214, 0.32);
          box-shadow: 0 0 0 rgba(46, 230, 214, 0);
        }
        18% {
          transform: scale(1.036) translateY(-5px);
          border-color: rgba(46, 230, 214, 0.96);
          box-shadow: 0 20px 48px rgba(0, 0, 0, 0.65), 0 0 38px rgba(46, 230, 214, 0.56), 0 0 16px rgba(251, 191, 36, 0.42);
        }
        68% {
          transform: scale(1.030) translateY(-4px);
          border-color: rgba(251, 191, 36, 0.9);
          box-shadow: 0 16px 40px rgba(0, 0, 0, 0.58), 0 0 30px rgba(46, 230, 214, 0.44), 0 0 14px rgba(251, 191, 36, 0.34);
        }
        100% {
          transform: scale(1) translateY(0);
          border-color: rgba(46, 230, 214, 0.32);
          box-shadow: 0 0 0 rgba(46, 230, 214, 0);
        }
      }
      .tour-media-box.tour-screen-spotlight {
        position: relative;
        z-index: 4;
        animation: tourScreenSpotlight 2.35s cubic-bezier(0.22, 1, 0.36, 1) both;
      }
      .tour-media-box.tour-screen-spotlight img {
        transform: scale(1.028);
      }
      .tour-media-box.tour-screen-spotlight .tour-img-badge {
        background: rgba(8, 22, 30, 0.95);
        border-color: rgba(251, 191, 36, 0.85);
        color: #fde68a;
        box-shadow: 0 0 18px rgba(251, 191, 36, 0.42);
      }
      @media (prefers-reduced-motion: reduce) {
        .tour-media-box.tour-screen-spotlight {
          animation: none;
          border-color: rgba(46, 230, 214, 0.95);
          box-shadow: 0 0 26px rgba(46, 230, 214, 0.5);
        }
      }
    `;
    d.head.appendChild(style);
  }

  function calcTextWeight(str, isBlockEnd) {
    const s = String(str || "");
    const nonSpace = s.replace(/\s+/g, "");
    let w = Math.max(2, nonSpace.length);
    const strongPunct = (s.match(/[.!?…]/g) || []).length;
    const softPunct = (s.match(/[,;:\u2014\u2013]/g) || []).length;
    w += strongPunct * 7 + softPunct * 3.5;
    if (isBlockEnd) w += 5;
    return w;
  }

  function isSkippedNode(node, root) {
    let cur = node.parentNode;
    while (cur && cur !== root) {
      if (cur.nodeType === 1) {
        if (SKIP_TAGS.has(cur.tagName)) return true;
        if (cur.classList && cur.classList.contains("no-tts-sync")) return true;
      }
      cur = cur.parentNode;
    }
    return false;
  }

  function unwrapExistingSpans(el) {
    const existing = el.querySelectorAll("span.tts-wg");
    for (const sp of existing) {
      sp.classList.remove("tts-wg-active", "tts-wg-done");
    }
    return existing.length > 0;
  }

  function wrapContainerIntoWordGroups(root, groupSize) {
    const doc = root.ownerDocument || document;
    const existing = root.querySelectorAll("span.tts-wg");
    if (existing.length > 0) {
      for (const sp of existing) sp.classList.remove("tts-wg-active", "tts-wg-done");
      return Array.from(existing);
    }

    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
    const textNodes = [];
    let n;
    while ((n = walker.nextNode())) {
      if (!n.nodeValue || !n.nodeValue.trim()) continue;
      if (isSkippedNode(n, root)) continue;
      textNodes.push(n);
    }

    const createdSpans = [];
    for (const tn of textNodes) {
      const tokens = tn.nodeValue.match(/\S+|\s+/g);
      if (!tokens || !tokens.length) continue;

      const frag = doc.createDocumentFragment();
      let buf = [];
      let wordCount = 0;

      const flushGroup = () => {
        if (!buf.length) return;
        // Keep trailing whitespace outside the highlight span for clean pill edges
        let trailingSpace = "";
        while (buf.length && /^\s+$/.test(buf[buf.length - 1])) {
          trailingSpace = buf.pop() + trailingSpace;
        }
        if (buf.length) {
          const sp = doc.createElement("span");
          sp.className = "tts-wg";
          sp.textContent = buf.join("");
          frag.appendChild(sp);
          createdSpans.push(sp);
        }
        if (trailingSpace) {
          frag.appendChild(doc.createTextNode(trailingSpace));
        }
        buf = [];
        wordCount = 0;
      };

      for (const tok of tokens) {
        if (/^\s+$/.test(tok)) {
          if (wordCount === 0) {
            frag.appendChild(doc.createTextNode(tok));
          } else {
            buf.push(tok);
          }
        } else {
          buf.push(tok);
          wordCount++;
          if (wordCount >= groupSize) {
            flushGroup();
          }
        }
      }
      flushGroup();

      if (tn.parentNode) {
        tn.parentNode.replaceChild(frag, tn);
      }
    }

    return createdSpans;
  }

  let activeGroups = [];
  let activeIndex = -1;
  let rafId = null;
  let attachedAudio = null;
  let attachedListeners = [];
  let activeSpotlightEls = new Set();

  function detachAudio() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (attachedAudio && attachedListeners.length) {
      for (const [evt, fn] of attachedListeners) {
        try { attachedAudio.removeEventListener(evt, fn); } catch (_) {}
      }
    }
    attachedAudio = null;
    attachedListeners = [];
  }

  function clearHighlights() {
    detachAudio();
    for (const g of activeGroups) {
      if (g && g.el) {
        g.el.classList.remove("tts-wg-active", "tts-wg-done");
      }
    }
    activeIndex = -1;
    for (const el of activeSpotlightEls) {
      try { el.classList.remove("tour-screen-spotlight"); } catch (_) {}
    }
    activeSpotlightEls.clear();
  }

  function clear() {
    clearHighlights();
    activeGroups = [];
  }

  function prepare(targets, opts) {
    clear();
    const groupSize = Math.max(1, Number((opts && opts.groupSize) || 3));
    const list = (Array.isArray(targets) ? targets : [targets]).filter((el) => {
      if (!el || el.nodeType !== 1) return false;
      if (el.style && el.style.display === "none") return false;
      return !!(el.textContent && el.textContent.trim());
    });
    if (!list.length) return [];

    injectStyles(list[0].ownerDocument || document);

    const allSpans = [];
    for (const el of list) {
      const spans = wrapContainerIntoWordGroups(el, groupSize);
      for (let i = 0; i < spans.length; i++) {
        const sp = spans[i];
        const nextLi = sp.closest ? sp.closest("li") : null;
        const nextSpanLi = (i + 1 < spans.length && spans[i + 1].closest) ? spans[i + 1].closest("li") : null;
        const isBlockEnd = i === spans.length - 1 || (nextLi && nextLi !== nextSpanLi);
        allSpans.push({
          el: sp,
          weight: calcTextWeight(sp.textContent, isBlockEnd)
        });
      }
    }

    const totalWeight = allSpans.reduce((acc, g) => acc + g.weight, 0) || 1;
    let cursor = 0;
    activeGroups = allSpans.map((g) => {
      const start = cursor / totalWeight;
      cursor += g.weight;
      const end = cursor / totalWeight;
      return { el: g.el, start, end };
    });
    activeIndex = -1;
    return activeGroups;
  }

  function setProgress(frac) {
    if (!activeGroups.length) return -1;
    const f = Math.max(0, Math.min(0.999999, Number(frac) || 0));
    let idx = activeGroups.length - 1;
    for (let i = 0; i < activeGroups.length; i++) {
      if (f < activeGroups[i].end) {
        idx = i;
        break;
      }
    }
    if (idx === activeIndex) return idx;

    for (let i = 0; i < activeGroups.length; i++) {
      const el = activeGroups[i].el;
      if (!el) continue;
      if (i === idx) {
        el.classList.add("tts-wg-active");
        el.classList.remove("tts-wg-done");
      } else if (i < idx) {
        el.classList.remove("tts-wg-active");
        el.classList.add("tts-wg-done");
      } else {
        el.classList.remove("tts-wg-active", "tts-wg-done");
      }
    }
    activeIndex = idx;
    return idx;
  }

  function triggerSpotlight(el) {
    if (!el || el.nodeType !== 1) return;
    injectStyles(el.ownerDocument || document);
    el.classList.remove("tour-screen-spotlight");
    void el.offsetWidth;
    el.classList.add("tour-screen-spotlight");
    activeSpotlightEls.add(el);
    const onEnd = () => {
      el.classList.remove("tour-screen-spotlight");
      activeSpotlightEls.delete(el);
    };
    el.addEventListener("animationend", onEnd, { once: true });
    setTimeout(onEnd, 2600);
  }

  function computeCueFraction(speechText, patterns) {
    const s = String(speechText || "").trim();
    if (!s) return null;
    const pats = Array.isArray(patterns) ? patterns : [patterns];
    let matchIdx = -1;
    for (const p of pats) {
      if (!p) continue;
      if (p instanceof RegExp || Object.prototype.toString.call(p) === "[object RegExp]") {
        const m = s.match(p);
        if (m && typeof m.index === "number") {
          matchIdx = m.index;
          break;
        }
      } else {
        const idx = s.toLowerCase().indexOf(String(p).toLowerCase());
        if (idx >= 0) {
          matchIdx = idx;
          break;
        }
      }
    }
    if (matchIdx < 0) return null;
    const beforeW = calcTextWeight(s.slice(0, matchIdx), false);
    const totalW = calcTextWeight(s, false) || 1;
    return Math.max(0.04, Math.min(0.92, beforeW / totalW));
  }

  function computeChunkRanges(chunks) {
    const list = Array.isArray(chunks) ? chunks : [];
    const weights = list.map((c) => calcTextWeight(c, true));
    const total = weights.reduce((a, b) => a + b, 0) || 1;
    let acc = 0;
    return weights.map((w) => {
      const start = acc / total;
      acc += w;
      return { start, end: acc / total };
    });
  }

  function attachAudio(audio, opts) {
    detachAudio();
    if (!audio) return;

    const rangeStart = opts && typeof opts.rangeStart === "number" ? opts.rangeStart : 0;
    const rangeEnd = opts && typeof opts.rangeEnd === "number" ? opts.rangeEnd : 1;
    const cues = (opts && Array.isArray(opts.cues))
      ? opts.cues.map((c) => ({ frac: Number(c.frac) || 0, fired: false, onTrigger: c.onTrigger }))
      : [];
    const clearOnEnd = opts && opts.clearOnEnd !== undefined ? !!opts.clearOnEnd : true;

    attachedAudio = audio;

    const tick = () => {
      if (attachedAudio !== audio) return;
      const dur = audio.duration;
      let localFrac = 0;
      if (dur && Number.isFinite(dur) && dur > 0) {
        localFrac = Math.max(0, Math.min(1, audio.currentTime / dur));
      }
      const globalFrac = rangeStart + localFrac * (rangeEnd - rangeStart);
      if (activeGroups.length) {
        setProgress(globalFrac);
      }
      for (const cue of cues) {
        if (!cue.fired && localFrac >= cue.frac) {
          cue.fired = true;
          try { if (typeof cue.onTrigger === "function") cue.onTrigger(localFrac); } catch (_) {}
        }
      }
      if (!audio.paused && !audio.ended) {
        rafId = requestAnimationFrame(tick);
      } else {
        rafId = null;
      }
    };

    const startLoop = () => {
      if (attachedAudio !== audio) return;
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(tick);
    };

    const stopLoop = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const handleEnded = () => {
      stopLoop();
      if (clearOnEnd) {
        clearHighlights();
      } else if (activeGroups.length) {
        setProgress(Math.min(0.9999, rangeEnd));
      }
    };

    const bind = (evt, fn) => {
      audio.addEventListener(evt, fn);
      attachedListeners.push([evt, fn]);
    };

    bind("play", startLoop);
    bind("playing", startLoop);
    bind("pause", stopLoop);
    bind("ended", handleEnded);
    bind("error", stopLoop);

    if (!audio.paused && !audio.ended) {
      startLoop();
    } else if (activeGroups.length && rangeStart === 0) {
      setProgress(0);
    }
  }

  global.JamerSpeechSync = {
    injectStyles,
    prepare,
    setProgress,
    attachAudio,
    detachAudio,
    clearHighlights,
    clear,
    triggerSpotlight,
    computeCueFraction,
    computeChunkRanges,
    getGroupCount: () => activeGroups.length,
    getActiveIndex: () => activeIndex
  };
})(window);
