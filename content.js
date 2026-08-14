/**
 * Content Script for Inline Define & Pronounce Extension
 * Manages Shadow DOM creation, Dictionary API fetching, Web Speech API audio, positioning, and draggable card.
 */

(function () {
  // Prevent multiple injections
  if (window.__idp_extension_injected) return;
  window.__idp_extension_injected = true;

  let shadowHost = null;
  let shadowRoot = null;
  let cardElement = null;
  let activeAudio = null;
  let speechRate = 1.0;
  let isDragging = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;

  // Fetch saved settings on load
  chrome.storage.local.get(["speechRate"], (res) => {
    if (res.speechRate) speechRate = parseFloat(res.speechRate);
  });

  // Listen for messages from background script
  chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "DEFINE_PRONOUNCE" || request.action === "PRONOUNCE_ONLY") {
      const selectedText = request.text ? request.text.trim() : "";
      if (!selectedText) return;

      const rect = getSelectionBoundingRect();
      showCard(selectedText, rect, request.action === "PRONOUNCE_ONLY");
    }
  });

  /**
   * Calculate selection rectangle in screen coordinates
   */
  function getSelectionBoundingRect() {
    const selection = window.getSelection();
    if (selection && selection.rangeCount > 0) {
      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width > 0 || rect.height > 0) {
        return {
          left: rect.left + window.scrollX,
          top: rect.top + window.scrollY,
          bottom: rect.bottom + window.scrollY,
          width: rect.width,
          height: rect.height
        };
      }
    }
    // Fallback to center of viewport
    return {
      left: window.innerWidth / 2 + window.scrollX - 180,
      top: window.innerHeight / 3 + window.scrollY,
      bottom: window.innerHeight / 3 + window.scrollY + 40,
      width: 360,
      height: 40
    };
  }

  /**
   * Create or return the Shadow DOM Host
   */
  function initShadowDOM() {
    if (shadowHost) return shadowRoot;

    shadowHost = document.createElement('inline-define-pronounce-host');
    shadowHost.style.position = 'absolute';
    shadowHost.style.top = '0';
    shadowHost.style.left = '0';
    shadowHost.style.width = '100%';
    shadowHost.style.height = '0';
    shadowHost.style.zIndex = '2147483647';
    shadowHost.style.pointerEvents = 'none';

    document.body.appendChild(shadowHost);

    shadowRoot = shadowHost.attachShadow({ mode: 'open' });

    // Inject styles into Shadow DOM
    const styleElem = document.createElement('style');
    fetchStyleContent().then(cssText => {
      styleElem.textContent = cssText;
      shadowRoot.appendChild(styleElem);
    });

    // Close card when clicking outside
    document.addEventListener('mousedown', (e) => {
      if (cardElement && !shadowHost.contains(e.target)) {
        closeCard();
      }
    });

    // Close on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && cardElement) {
        closeCard();
      }
    });

    return shadowRoot;
  }

  let cachedCSSText = null;

  /**
   * Fetch CSS rules for Shadow DOM
   */
  async function fetchStyleContent() {
    if (cachedCSSText) return cachedCSSText;
    try {
      const url = chrome.runtime.getURL('content.css');
      const res = await fetch(url);
      cachedCSSText = await res.text();
      return cachedCSSText;
    } catch (e) {
      console.warn("Using fallback styles for Inline Define & Pronounce", e);
      return getFallbackCSS();
    }
  }

  /**
   * Show Card Container positioned smartly relative to selection
   */
  function showCard(text, rect, pronounceOnly = false) {
    const root = initShadowDOM();

    // Clean up existing card if open
    closeCard();

    // Stop active audio
    stopAudio();

    cardElement = document.createElement('div');
    cardElement.className = 'idp-card';
    cardElement.style.pointerEvents = 'auto';

    // Initial position calculation
    let cardWidth = 360;
    let cardLeft = rect.left + (rect.width / 2) - (cardWidth / 2);
    let cardTop = rect.bottom + 8;

    // Viewport bound safety check
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    const viewWidth = window.innerWidth;
    const viewHeight = window.innerHeight;

    if (cardLeft < scrollX + 16) cardLeft = scrollX + 16;
    if (cardLeft + cardWidth > scrollX + viewWidth - 16) {
      cardLeft = scrollX + viewWidth - cardWidth - 16;
    }

    // Place above if close to bottom
    if (cardTop + 300 > scrollY + viewHeight) {
      cardTop = rect.top - 320;
      if (cardTop < scrollY + 16) cardTop = scrollY + 16;
    }

    cardElement.style.left = `${cardLeft}px`;
    cardElement.style.top = `${cardTop}px`;

    // Render loading state initially
    cardElement.innerHTML = `
      <div class="idp-header" id="idp-header">
        <div class="idp-header-title">
          <div class="idp-header-icon">🔊</div>
          <span>Define & Pronounce</span>
        </div>
        <div class="idp-header-actions">
          <button class="idp-icon-btn" id="idp-copy-btn" title="Copy Text">📋</button>
          <button class="idp-icon-btn" id="idp-close-btn" title="Close (Esc)">✕</button>
        </div>
      </div>
      <div class="idp-body">
        <div class="idp-loading">
          <div class="idp-spinner"></div>
          <span>Fetching definition...</span>
        </div>
      </div>
      <div class="idp-toast" id="idp-toast">Copied to clipboard!</div>
    `;

    root.appendChild(cardElement);

    // Setup Header Dragging & Action Listeners
    setupHeaderDrag(cardElement.querySelector('#idp-header'));
    cardElement.querySelector('#idp-close-btn').addEventListener('click', closeCard);
    cardElement.querySelector('#idp-copy-btn').addEventListener('click', () => copyToClipboard(text));

    // Determine single word vs phrase lookup
    const isSingleWord = text.trim().split(/\s+/).length === 1;

    if (pronounceOnly || !isSingleWord) {
      renderPhraseMode(text);
    } else {
      fetchDefinition(text);
    }
  }

  /**
   * Fetch definition from Free Dictionary API
   */
  async function fetchDefinition(word) {
    const cleanWord = word.replace(/[^a-zA-Z0-9'-]/g, '').toLowerCase();

    try {
      const response = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord)}`);

      if (!response.ok) {
        throw new Error("Word definition not found");
      }

      const data = await response.json();
      renderDefinitionData(data[0], word);
    } catch (err) {
      console.warn("Dictionary API query failed, falling back to TTS phrase mode:", err);
      renderPhraseMode(word, true);
    }
  }

  /**
   * Render definition UI inside the card body
   */
  function renderDefinitionData(entry, originalWord) {
    if (!cardElement) return;
    const body = cardElement.querySelector('.idp-body');
    if (!body) return;

    // Find audio URL if available
    let audioUrl = null;
    let phoneticText = entry.phonetic || "";

    if (entry.phonetics && entry.phonetics.length > 0) {
      for (const p of entry.phonetics) {
        if (p.text && !phoneticText) phoneticText = p.text;
        if (p.audio && p.audio.trim().length > 0) {
          audioUrl = p.audio.startsWith('//') ? 'https:' + p.audio : p.audio;
          break;
        }
      }
    }

    let meaningsHTML = "";
    if (entry.meanings && entry.meanings.length > 0) {
      meaningsHTML = entry.meanings.map(m => {
        const defs = m.definitions.slice(0, 3).map(d => `
          <li class="idp-def-item">
            <div>${escapeHTML(d.definition)}</div>
            ${d.example ? `<div class="idp-example">"${escapeHTML(d.example)}"</div>` : ''}
          </li>
        `).join('');

        const synonyms = (m.synonyms || []).slice(0, 5);
        const synHTML = synonyms.length > 0 ? `
          <div class="idp-synonyms">
            ${synonyms.map(s => `<span class="idp-synonym-tag" data-word="${escapeHTML(s)}">${escapeHTML(s)}</span>`).join('')}
          </div>
        ` : '';

        return `
          <div class="idp-pos-block">
            <div class="idp-pos-header">
              <span class="idp-pos-badge">${escapeHTML(m.partOfSpeech)}</span>
            </div>
            <ul class="idp-def-list">${defs}</ul>
            ${synHTML}
          </div>
        `;
      }).join('');
    }

    body.innerHTML = `
      <div class="idp-word-row">
        <div class="idp-word">${escapeHTML(entry.word || originalWord)}</div>
        <button class="idp-play-audio-btn" id="idp-play-audio">
          <span>🔊</span> Pronounce
        </button>
      </div>

      ${phoneticText ? `
        <div class="idp-phonetic-group">
          <span>Phonetic:</span>
          <span class="idp-phonetic-text">${escapeHTML(phoneticText)}</span>
        </div>
      ` : ''}

      ${meaningsHTML}

      <div class="idp-audio-controls">
        <span style="font-size: 11px; color: #94a3b8;">Speed:</span>
        <div class="idp-speed-selector">
          <button class="idp-speed-btn ${speechRate === 0.75 ? 'active' : ''}" data-rate="0.75">0.75x</button>
          <button class="idp-speed-btn ${speechRate === 1.0 ? 'active' : ''}" data-rate="1.0">1.0x</button>
          <button class="idp-speed-btn ${speechRate === 1.25 ? 'active' : ''}" data-rate="1.25">1.25x</button>
          <button class="idp-speed-btn ${speechRate === 1.5 ? 'active' : ''}" data-rate="1.5">1.5x</button>
        </div>
      </div>
    `;

    // Attach play button listener
    const playBtn = body.querySelector('#idp-play-audio');
    playBtn.addEventListener('click', () => {
      playAudio(entry.word || originalWord, audioUrl, playBtn);
    });

    // Auto-play audio on open
    playAudio(entry.word || originalWord, audioUrl, playBtn);

    // Speed selector listeners
    body.querySelectorAll('.idp-speed-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        body.querySelectorAll('.idp-speed-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        speechRate = parseFloat(btn.getAttribute('data-rate'));
        chrome.storage.local.set({ speechRate });
        // Replay audio with new speed
        playAudio(entry.word || originalWord, audioUrl, playBtn);
      });
    });

    // Synonym click listeners
    body.querySelectorAll('.idp-synonym-tag').forEach(tag => {
      tag.addEventListener('click', () => {
        const synWord = tag.getAttribute('data-word');
        if (synWord) {
          fetchDefinition(synWord);
        }
      });
    });
  }

  /**
   * Render Phrase / Text-To-Speech Mode for sentences or unlisted words
   */
  function renderPhraseMode(text, isNotFound = false) {
    if (!cardElement) return;
    const body = cardElement.querySelector('.idp-body');
    if (!body) return;

    const words = text.split(/\s+/).filter(w => w.length > 0);

    const wordChipsHTML = words.map(w => {
      const clean = w.replace(/[^a-zA-Z0-9'-]/g, '');
      return clean ? `<span class="idp-word-chip" data-word="${escapeHTML(clean)}">${escapeHTML(w)}</span>` : `<span>${escapeHTML(w)}</span>`;
    }).join(' ');

    body.innerHTML = `
      ${isNotFound ? `
        <div class="idp-error-box">
          <div class="idp-error-icon">🔍</div>
          <div class="idp-error-title">No direct dictionary match</div>
          <div class="idp-error-msg">Definition not found in dictionary, but you can listen to Text-to-Speech below.</div>
        </div>
      ` : ''}

      <div class="idp-word-row">
        <div class="idp-word" style="font-size: 18px;">${words.length > 1 ? 'Phrase Pronunciation' : escapeHTML(text)}</div>
        <button class="idp-play-audio-btn" id="idp-play-audio">
          <span>🔊</span> Play Audio
        </button>
      </div>

      <div class="idp-sentence-box">
        <div class="idp-sentence-text">${escapeHTML(text)}</div>
        ${words.length > 1 ? `
          <div style="font-size: 11px; color: #94a3b8; margin-top: 8px;">Click any word below to define it:</div>
          <div class="idp-word-chips">${wordChipsHTML}</div>
        ` : ''}
      </div>

      <div class="idp-audio-controls">
        <span style="font-size: 11px; color: #94a3b8;">Speed:</span>
        <div class="idp-speed-selector">
          <button class="idp-speed-btn ${speechRate === 0.75 ? 'active' : ''}" data-rate="0.75">0.75x</button>
          <button class="idp-speed-btn ${speechRate === 1.0 ? 'active' : ''}" data-rate="1.0">1.0x</button>
          <button class="idp-speed-btn ${speechRate === 1.25 ? 'active' : ''}" data-rate="1.25">1.25x</button>
          <button class="idp-speed-btn ${speechRate === 1.5 ? 'active' : ''}" data-rate="1.5">1.5x</button>
        </div>
      </div>
    `;

    const playBtn = body.querySelector('#idp-play-audio');
    playBtn.addEventListener('click', () => {
      playAudio(text, null, playBtn);
    });

    // Auto-play TTS
    playAudio(text, null, playBtn);

    // Speed selector listeners
    body.querySelectorAll('.idp-speed-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        body.querySelectorAll('.idp-speed-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        speechRate = parseFloat(btn.getAttribute('data-rate'));
        chrome.storage.local.set({ speechRate });
        playAudio(text, null, playBtn);
      });
    });

    // Word chips click listeners
    body.querySelectorAll('.idp-word-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        const word = chip.getAttribute('data-word');
        if (word) {
          fetchDefinition(word);
        }
      });
    });
  }

  /**
   * Play audio using API audio file or fallback Web Speech API
   */
  function playAudio(text, audioUrl, buttonElem) {
    stopAudio();

    if (buttonElem) buttonElem.classList.add('playing');

    if (audioUrl) {
      activeAudio = new Audio(audioUrl);
      activeAudio.playbackRate = speechRate;
      activeAudio.play().then(() => {
        activeAudio.onended = () => {
          if (buttonElem) buttonElem.classList.remove('playing');
        };
      }).catch(err => {
        console.warn("Audio element playback failed, falling back to Web Speech API", err);
        playSpeechSynthesis(text, buttonElem);
      });
    } else {
      playSpeechSynthesis(text, buttonElem);
    }
  }

  /**
   * Web Speech API TTS Fallback
   */
  function playSpeechSynthesis(text, buttonElem) {
    if (!('speechSynthesis' in window)) {
      if (buttonElem) buttonElem.classList.remove('playing');
      return;
    }

    window.speechSynthesis.cancel(); // Stop any pending speech

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = speechRate;
    utterance.lang = 'en-US';

    utterance.onend = () => {
      if (buttonElem) buttonElem.classList.remove('playing');
    };

    utterance.onerror = () => {
      if (buttonElem) buttonElem.classList.remove('playing');
    };

    window.speechSynthesis.speak(utterance);
  }

  /**
   * Stop active audio or speech synthesis
   */
  function stopAudio() {
    if (activeAudio) {
      activeAudio.pause();
      activeAudio = null;
    }
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  /**
   * Make Header Draggable
   */
  function setupHeaderDrag(headerElem) {
    if (!headerElem || !cardElement) return;

    headerElem.addEventListener('mousedown', (e) => {
      if (e.target.closest('.idp-header-actions')) return; // Ignore drag on close/copy buttons
      isDragging = true;
      const rect = cardElement.getBoundingClientRect();
      dragOffsetX = e.clientX - rect.left;
      dragOffsetY = e.clientY - rect.top;

      const onMouseMove = (moveEvt) => {
        if (!isDragging || !cardElement) return;
        let newLeft = moveEvt.clientX - dragOffsetX + window.scrollX;
        let newTop = moveEvt.clientY - dragOffsetY + window.scrollY;

        cardElement.style.left = `${newLeft}px`;
        cardElement.style.top = `${newTop}px`;
      };

      const onMouseUp = () => {
        isDragging = false;
        document.removeEventListener('mousemove', onMouseMove);
        document.removeEventListener('mouseup', onMouseUp);
      };

      document.addEventListener('mousemove', onMouseMove);
      document.addEventListener('mouseup', onMouseUp);
    });
  }

  /**
   * Copy Text to Clipboard
   */
  function copyToClipboard(text) {
    navigator.clipboard.writeText(text).then(() => {
      showToast("Copied to clipboard!");
    }).catch(err => {
      showToast("Copy failed");
    });
  }

  /**
   * Show quick Toast notification inside card
   */
  function showToast(msg) {
    if (!cardElement) return;
    const toast = cardElement.querySelector('#idp-toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.classList.add('show');
    setTimeout(() => {
      toast.classList.remove('show');
    }, 2000);
  }

  /**
   * Close Card
   */
  function closeCard() {
    stopAudio();
    if (cardElement && cardElement.parentNode) {
      cardElement.parentNode.removeChild(cardElement);
      cardElement = null;
    }
  }

  /**
   * Utility to escape HTML
   */
  function escapeHTML(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  /**
   * Fallback CSS string in case content.css URL fetch is blocked
   */
  function getFallbackCSS() {
    return `
      :host { all: initial; font-family: sans-serif; box-sizing: border-box; }
      .idp-card { position: absolute; width: 340px; background: #1e293b; color: #fff; border-radius: 12px; padding: 16px; box-shadow: 0 10px 25px rgba(0,0,0,0.5); z-index: 2147483647; }
      .idp-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; }
      .idp-word { font-size: 20px; font-weight: bold; }
    `;
  }

})();
