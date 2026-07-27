(() => {
  'use strict';

  const FREE_DAILY_LIMIT = 10;

  const DEFAULT_SETTINGS = {
    shortcutKey: 'Enter',
    shortcutCtrl: true,
    shortcutShift: false,
    shortcutAlt: false,
    respondInSourceLang: true,
    respondBriefly: false,
    customAppendText: '',
    autoSubmit: false,
    enabled: true,
    translationProvider: 'google',
    deeplApiKey: '',
    openaiApiKey: '',
    openaiModel: 'gpt-4o-mini',
    googleApiKey: '',
    claudeApiKey: '',
    claudeModel: 'claude-3-5-haiku-20241022',
    qwenApiKey: '',
    qwenModel: 'qwen-turbo',
    customApiUrl: '',
    customApiKey: '',
    customModel: '',
    customSnippets: [],
  };

  let settings = { ...DEFAULT_SETTINGS };
  function loadSettings() {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (s) => { settings = s; });
  }
  loadSettings();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') loadSettings();
  });

  // Script-based language detection — no network request needed.
  // Returns a BCP-47 code for scripts that are unambiguously non-English,
  // or null for pure ASCII text that needs a fetch to determine the language.
  function getFastLangCode(text) {
    if (/[\u0400-\u04FF]/.test(text)) return 'ru';   // Cyrillic (Russian, Ukrainian, etc.)
    if (/[\u4E00-\u9FFF\u3400-\u4DBF]/.test(text)) return 'zh'; // CJK
    if (/[\u3040-\u30FF]/.test(text)) return 'ja';   // Hiragana / Katakana
    if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';   // Hangul
    if (/[\u0600-\u06FF]/.test(text)) return 'ar';   // Arabic
    if (/[\u0900-\u097F]/.test(text)) return 'hi';   // Devanagari (Hindi)
    if (/[\u0E00-\u0E7F]/.test(text)) return 'th';   // Thai
    if (/[\u0370-\u03FF]/.test(text)) return 'el';   // Greek
    if (/[\u0590-\u05FF]/.test(text)) return 'he';   // Hebrew
    return null; // Pure ASCII — language unknown without a network request
  }

  async function isEffectivelyEnglish(text) {
    // Fast path: any non-ASCII character (Cyrillic, umlauts, CJK, Arabic, etc.)
    // means the text is definitely not English — translate immediately.
    if (/[^\x00-\x7F]/.test(text)) return false;
    // For pure ASCII text we can't tell English from German/French/Spanish/etc.
    // by characters alone, so we ask Google Translate's free detection endpoint.
    try {
      const lang = await detectSourceLanguage(text);
      return lang === 'en';
    } catch {
      // If detection fails, assume non-English so we don't silently skip translation.
      return false;
    }
  }

  function getActiveInputElement() {
    const active = document.activeElement;
    if (!active) return null;
    if (
      active.tagName === 'TEXTAREA' ||
      (active.tagName === 'INPUT' && active.type === 'text') ||
      active.isContentEditable
    ) return active;
    return null;
  }

  function getTextFromElement(el) {
    return el.isContentEditable ? (el.innerText || el.textContent || '') : (el.value || '');
  }

  function setTextInElement(el, text) {
    if (el.isContentEditable) {
      el.focus();
      const sel = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(el);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand('insertText', false, text);
      if (getTextFromElement(el).trim() !== text.trim()) {
        el.innerText = text;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
    } else {
      const proto = el.tagName === 'TEXTAREA'
        ? window.HTMLTextAreaElement.prototype
        : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(el, text); else el.value = text;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }

  // ── Language detection ────────────────────────────────────────────────────

  const LANG_NAMES = {
    ru: 'Russian', uk: 'Ukrainian', be: 'Belarusian', bg: 'Bulgarian',
    sr: 'Serbian', mk: 'Macedonian', cs: 'Czech', sk: 'Slovak',
    pl: 'Polish', hr: 'Croatian', sl: 'Slovenian',
    zh: 'Chinese', 'zh-CN': 'Chinese', 'zh-TW': 'Chinese',
    ja: 'Japanese', ko: 'Korean',
    ar: 'Arabic', he: 'Hebrew', fa: 'Persian', ur: 'Urdu',
    hi: 'Hindi', bn: 'Bengali', ta: 'Tamil', te: 'Telugu', mr: 'Marathi',
    th: 'Thai', vi: 'Vietnamese', id: 'Indonesian', ms: 'Malay',
    de: 'German', fr: 'French', es: 'Spanish', it: 'Italian',
    pt: 'Portuguese', ro: 'Romanian', hu: 'Hungarian', nl: 'Dutch',
    sv: 'Swedish', no: 'Norwegian', da: 'Danish', fi: 'Finnish',
    tr: 'Turkish', el: 'Greek', lt: 'Lithuanian', lv: 'Latvian', et: 'Estonian',
    ka: 'Georgian', hy: 'Armenian', az: 'Azerbaijani', kk: 'Kazakh',
    uz: 'Uzbek', tk: 'Turkmen', ky: 'Kyrgyz',
  };

  async function detectSourceLanguage(text) {
    try {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(text.slice(0, 200))}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const data = await res.json();
      return data[2] || null;
    } catch {
      return null;
    }
  }

  // ── Translation providers ─────────────────────────────────────────────────

  const TRANSLATE_SYSTEM_PROMPT =
    'You are a professional translator. Translate the following text to English. Output only the translated text, no explanations.';

  async function translateGoogle(text) {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&q=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Google Translate error ${res.status}`);
    const data = await res.json();
    return data[0].map((c) => c[0]).filter(Boolean).join('');
  }

  async function translateGoogleApi(text, apiKey) {
    const url = `https://translation.googleapis.com/language/translate/v2?key=${apiKey}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ q: text, target: 'en', format: 'text' }),
    });
    if (!res.ok) throw new Error(`Google Cloud Translate error ${res.status}`);
    const data = await res.json();
    return data.data.translations[0].translatedText;
  }

  async function translateDeepl(text, apiKey) {
    const isFree = apiKey.endsWith(':fx');
    const url = isFree ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate';
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': `DeepL-Auth-Key ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: [text], target_lang: 'EN' }),
    });
    if (!res.ok) throw new Error(`DeepL error ${res.status}`);
    const data = await res.json();
    return data.translations[0].text;
  }

  async function translateOpenAI(text, apiKey, model) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        messages: [
          { role: 'system', content: TRANSLATE_SYSTEM_PROMPT },
          { role: 'user', content: text },
        ],
        temperature: 0.2,
      }),
    });
    if (!res.ok) throw new Error(`OpenAI error ${res.status}`);
    const data = await res.json();
    return data.choices[0].message.content.trim();
  }

  async function translateClaude(text, apiKey, model) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: model || 'claude-3-5-haiku-20241022',
        max_tokens: 1024,
        system: TRANSLATE_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: text }],
      }),
    });
    if (!res.ok) throw new Error(`Claude error ${res.status}`);
    const data = await res.json();
    return (data.content?.[0]?.text || '').trim();
  }

  async function translateQwen(text, apiKey, model) {
    const res = await fetch('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model || 'qwen-turbo',
        messages: [
          { role: 'system', content: TRANSLATE_SYSTEM_PROMPT },
          { role: 'user', content: text },
        ],
        temperature: 0.2,
      }),
    });
    if (!res.ok) throw new Error(`Qwen error ${res.status}`);
    const data = await res.json();
    return data.choices[0].message.content.trim();
  }

  async function translateCustom(text, apiUrl, apiKey, model) {
    const res = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: model || undefined,
        messages: [
          { role: 'system', content: TRANSLATE_SYSTEM_PROMPT },
          { role: 'user', content: text },
        ],
        temperature: 0.2,
      }),
    });
    if (!res.ok) throw new Error(`Custom API error ${res.status}`);
    const data = await res.json();
    return data.choices[0].message.content.trim();
  }

  async function translateText(text) {
    const p = settings.translationProvider || 'google';
    if (p === 'deepl' && settings.deeplApiKey) return translateDeepl(text, settings.deeplApiKey);
    if (p === 'openai' && settings.openaiApiKey) return translateOpenAI(text, settings.openaiApiKey, settings.openaiModel);
    if (p === 'google_api' && settings.googleApiKey) return translateGoogleApi(text, settings.googleApiKey);
    if (p === 'claude' && settings.claudeApiKey) return translateClaude(text, settings.claudeApiKey, settings.claudeModel);
    if (p === 'qwen' && settings.qwenApiKey) return translateQwen(text, settings.qwenApiKey, settings.qwenModel);
    if (p === 'custom' && settings.customApiKey && settings.customApiUrl) {
      return translateCustom(text, settings.customApiUrl, settings.customApiKey, settings.customModel);
    }
    return translateGoogle(text);
  }

  // ── Limit-reached toast ───────────────────────────────────────────────────

  const LIMIT_MSG = 'Упс! Дневной лимит бесплатных переводов исчерпан (10/день). Если вам нравится расширение, оформите подписку в личном кабинете и получите безлимитный доступ к переводам ваших промтов! Переходите: https://zipromt.ru/dashboard';

  function showEmailNotVerifiedToast() {
    const existing = document.getElementById('ai-pt-verify-toast');
    if (existing) { existing.style.opacity = '1'; return; }
    const div = document.createElement('div');
    div.id = 'ai-pt-verify-toast';
    div.style.cssText =
      'position:fixed;bottom:24px;right:24px;z-index:2147483647;width:320px;' +
      'background:#1a1000;border:2px solid #b45309;border-radius:14px;padding:18px 18px 14px;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
      'box-shadow:0 8px 40px rgba(180,83,9,0.35);animation:pt-fadein 0.25s ease';
    div.innerHTML =
      '<style>@keyframes pt-fadein{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}</style>' +
      '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">' +
        '<div style="width:20px;height:20px;border-radius:50%;background:#b45309;color:#fff;' +
          'display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;flex-shrink:0">!</div>' +
        '<div style="font-size:14px;font-weight:700;color:#fbbf24">Подтвердите email</div>' +
      '</div>' +
      '<div style="font-size:12px;color:#c0a060;line-height:1.6;margin-bottom:14px">' +
        'Переводы заблокированы до подтверждения email.<br>' +
        'Проверьте почту и перейдите по ссылке из письма.' +
      '</div>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
        '<a id="ai-pt-verify-link" href="https://zipromt.ru/dashboard" target="_blank" ' +
          'style="flex:1;display:block;text-align:center;padding:9px;' +
          'background:linear-gradient(135deg,#b45309,#d97706);color:#fff;' +
          'border-radius:8px;font-size:12px;font-weight:700;text-decoration:none">Личный кабинет и подписка →</a>' +
        '<button id="ai-pt-verify-close" ' +
          'style="padding:9px 12px;background:#1e1035;border:1px solid #3a2060;border-radius:8px;' +
          'color:#8080b0;font-size:11px;cursor:pointer;white-space:nowrap">Закрыть</button>' +
      '</div>';
    document.body.appendChild(div);
    notifStack.register(div);
    div.querySelector('#ai-pt-verify-close').addEventListener('click', () => {
      notifStack.unregister(div);
      div.remove();
    });
    // No auto-dismiss — stays until user closes manually
  }

  function showLimitToast() {
    const existing = document.getElementById('ai-pt-limit-toast');
    if (existing) return;
    const div = document.createElement('div');
    div.id = 'ai-pt-limit-toast';
    div.style.cssText =
      'position:fixed;bottom:24px;right:24px;z-index:2147483647;width:300px;' +
      'background:#130822;border:1px solid #6d28d9;border-radius:14px;padding:18px 18px 14px;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
      'box-shadow:0 8px 32px rgba(0,0,0,0.5);animation:pt-fadein 0.25s ease';
    div.innerHTML =
      '<style>@keyframes pt-fadein{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}</style>' +
      '<div style="font-size:13px;font-weight:700;color:#c084fc;margin-bottom:6px">Дневной лимит исчерпан</div>' +
      '<div style="font-size:12px;color:#c0b8d8;line-height:1.55;margin-bottom:14px">' +
        'Использовано ' + FREE_DAILY_LIMIT + ' AI-переводов за сегодня. Лимит сбрасывается в полночь или оформите подписку для безлимитного доступа.' +
      '</div>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
        '<a id="ai-pt-limit-link" href="https://zipromt.ru/dashboard" target="_blank" ' +
          'style="flex:1;display:block;text-align:center;padding:8px;' +
          'background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;' +
          'border-radius:8px;font-size:12px;font-weight:700;text-decoration:none">Личный кабинет и подписка →</a>' +
        '<button id="ai-pt-limit-close" ' +
          'style="padding:8px 10px;background:#1e1035;border:1px solid #3a2060;border-radius:8px;' +
          'color:#8080b0;font-size:11px;cursor:pointer;white-space:nowrap">Закрыть</button>' +
      '</div>';
    document.body.appendChild(div);
    notifStack.register(div);
    div.querySelector('#ai-pt-limit-close').addEventListener('click', () => {
      notifStack.unregister(div);
      div.remove();
    });
    setTimeout(() => {
      div.style.transition = 'opacity 0.4s';
      div.style.opacity = '0';
      setTimeout(() => { notifStack.unregister(div); div.remove(); }, 400);
    }, 12000);
  }

  // ── Notification stack ────────────────────────────────────────────────────
  // Tracks all visible corner notifications and stacks them vertically so
  // no two elements overlap, regardless of viewport width.

  const notifStack = {
    items: [],
    BASE_BOTTOM: 24,
    GAP: 8,

    register(el) {
      if (!this.items.includes(el)) this.items.push(el);
      this._reposition();
    },

    unregister(el) {
      const idx = this.items.indexOf(el);
      if (idx !== -1) this.items.splice(idx, 1);
      this._reposition();
    },

    _reposition() {
      let bottom = this.BASE_BOTTOM;
      for (const el of this.items) {
        el.style.bottom = bottom + 'px';
        bottom += (el.offsetHeight || 0) + this.GAP;
      }
    },
  };

  // ── AI unavailable toast ──────────────────────────────────────────────────

  // Inject keyframes once into <head> so they survive strict style-src CSP
  // policies that block <style> elements created via innerHTML.
  function ensurePtKeyframes() {
    const styleId = 'ai-pt-keyframes';
    if (document.getElementById(styleId)) return;
    const s = document.createElement('style');
    s.id = styleId;
    s.textContent =
      '@keyframes pt-fadein{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}';
    (document.head || document.documentElement).appendChild(s);
  }

  function showAiUnavailableToast() {
    const id = 'ai-pt-ai-unavailable-toast';
    if (document.getElementById(id)) return;
    ensurePtKeyframes();
    const div = document.createElement('div');
    div.id = id;
    const dark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const bg      = dark ? '#1a1a2e' : '#ffffff';
    const border  = dark ? '#4a4a7a' : '#c0c0d0';
    const iconBg  = dark ? '#4a4a7a' : '#e0e0f0';
    const iconClr = dark ? '#a0a0d0' : '#3a3a6a';
    const textClr = dark ? '#a0a0d0' : '#2a2a4a';
    const shadow  = dark ? '0 4px 20px rgba(0,0,0,0.4)' : '0 4px 20px rgba(0,0,0,0.15)';
    div.style.cssText =
      'position:fixed;bottom:24px;right:24px;z-index:2147483647;max-width:300px;' +
      'background:' + bg + ';border:1px solid ' + border + ';border-radius:10px;padding:12px 14px;' +
      'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
      'box-shadow:' + shadow + ';animation:pt-fadein 0.25s ease;pointer-events:none';
    div.innerHTML =
      '<div style="display:flex;align-items:center;gap:8px">' +
        '<div style="width:18px;height:18px;border-radius:50%;background:' + iconBg + ';color:' + iconClr + ';' +
          'display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:900;flex-shrink:0">i</div>' +
        '<div style="font-size:12px;color:' + textClr + ';line-height:1.5">' +
          'AI-оптимизация недоступна — перевод выполнен без оптимизации' +
        '</div>' +
      '</div>';
    document.body.appendChild(div);
    notifStack.register(div);
    setTimeout(() => {
      div.style.transition = 'opacity 0.4s';
      div.style.opacity = '0';
      setTimeout(() => { notifStack.unregister(div); div.remove(); }, 400);
    }, 5000);
  }

  // ── UI helpers ────────────────────────────────────────────────────────────

  // Inject spin keyframe once per page
  function ensureSpinStyle() {
    if (document.getElementById('ai-pt-spin-style')) return;
    const s = document.createElement('style');
    s.id = 'ai-pt-spin-style';
    s.textContent = '@keyframes ai-pt-spin{to{transform:rotate(360deg)}}';
    (document.head || document.documentElement).appendChild(s);
  }

  // Classic CSS ring spinner element in the app's brand colour
  function makeRingSpinner(size) {
    ensureSpinStyle();
    const ring = document.createElement('div');
    const stroke = Math.max(2, Math.round(size * 0.12));
    ring.style.cssText =
      'width:' + size + 'px;height:' + size + 'px;' +
      'border-radius:50%;' +
      'border:' + stroke + 'px solid rgba(99,102,241,0.22);' +
      'border-top-color:#6366f1;' +
      'box-sizing:border-box;' +
      'animation:ai-pt-spin 0.75s linear infinite;';
    return ring;
  }

  // Rect captured when loading starts — reused for done/error badge placement
  let _indicatorRect = null;

  // state: 'loading' | 'done' | 'error'
  // inputEl: the textarea/contenteditable being translated (required for 'loading')
  function showIndicator(state, inputEl) {
    const prev = document.getElementById('ai-translator-indicator');
    if (prev) { notifStack.unregister(prev); prev.remove(); }
    // Hide dot while translation feedback occupies the same corner
    if (state === 'loading') setDotVisible(false);

    const badge = document.createElement('div');
    badge.id = 'ai-translator-indicator';
    badge.style.cssText =
      'position:fixed;z-index:2147483647;pointer-events:none;transition:opacity 0.25s ease;';

    const SIZE = 28;   // px — matches expanded dot size
    const PAD  = 5;    // px — matches dot PAD so all three overlap exactly

    if (state === 'loading') {
      // Capture position of the input element right now
      const rect = inputEl ? inputEl.getBoundingClientRect() : null;
      _indicatorRect = rect;

      if (rect) {
        ensureSpinStyle();
        const top  = Math.round(rect.top  + PAD);
        const left = Math.round(rect.right - SIZE - PAD);

        badge.style.top    = top  + 'px';
        badge.style.left   = left + 'px';
        badge.style.width  = SIZE + 'px';
        badge.style.height = SIZE + 'px';
        badge.style.display = 'flex';
        badge.style.alignItems = 'center';
        badge.style.justifyContent = 'center';

        badge.appendChild(makeRingSpinner(SIZE));
      } else {
        // Fallback: plain text toast when no element coordinates are available
        badge.style.cssText +=
          'bottom:24px;right:24px;padding:9px 15px;border-radius:8px;' +
          'background:#1a1a2e;color:#e0e0ff;' +
          'font:500 13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
          'box-shadow:0 4px 12px rgba(0,0,0,0.2)';
        badge.textContent = 'Переводим...';
      }

    } else {
      // done / error: small badge at the same corner as the spinner was
      const rect = _indicatorRect;
      const ok   = state === 'done';

      if (rect) {
        const top  = Math.round(rect.top  + PAD);
        const left = Math.round(rect.right - SIZE - PAD);

        badge.style.top    = top  + 'px';
        badge.style.left   = left + 'px';
        badge.style.width  = SIZE + 'px';
        badge.style.height = SIZE + 'px';
        badge.style.borderRadius = '50%';
        badge.style.display = 'flex';
        badge.style.alignItems = 'center';
        badge.style.justifyContent = 'center';
        badge.style.background = ok ? '#14532d' : '#7f1d1d';
        badge.style.color = ok ? '#86efac' : '#fca5a5';
        badge.style.fontSize = '15px';
        badge.style.fontWeight = 'bold';
        badge.style.boxShadow =
          '0 0 0 1.5px ' + (ok ? 'rgba(34,197,94,0.4)' : 'rgba(239,68,68,0.4)') +
          ',0 2px 10px rgba(0,0,0,0.45)';
        badge.textContent = ok ? '✓' : '✗';
      } else {
        // Fallback toast
        badge.style.cssText +=
          'bottom:24px;right:24px;padding:9px 15px;border-radius:8px;' +
          'font:500 13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
          'box-shadow:0 4px 12px rgba(0,0,0,0.2);' +
          'background:' + (ok ? '#0f3460' : '#3d0000') + ';' +
          'color:'       + (ok ? '#a8d8ea' : '#ff8080');
        badge.textContent = ok ? '✓ Переведено' : '✗ Ошибка';
      }
    }

    document.body.appendChild(badge);
    notifStack.register(badge);

    const delay = state === 'loading' ? 999999 : 1800;
    setTimeout(() => {
      badge.style.opacity = '0';
      setTimeout(() => { notifStack.unregister(badge); badge.remove(); }, 250);
    }, delay);
  }

  function removeIndicator() {
    const el = document.getElementById('ai-translator-indicator');
    if (el) { notifStack.unregister(el); el.remove(); }
    setDotVisible(true);
  }

  function showPaywall(reason) {
    const existing = document.getElementById('ai-translator-paywall');
    if (existing) { existing.style.display = 'flex'; return; }

    const overlay = document.createElement('div');
    overlay.id = 'ai-translator-paywall';
    overlay.style.cssText = `position:fixed;inset:0;z-index:2147483646;background:rgba(0,0,0,0.7);
      display:flex;align-items:center;justify-content:center;backdrop-filter:blur(4px)`;

    const card = document.createElement('div');
    card.style.cssText = `background:#0f0f1a;border:1px solid #2a2a4a;border-radius:16px;
      padding:32px;max-width:400px;width:90%;text-align:center;
      font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#e0e0ff;
      box-shadow:0 24px 64px rgba(0,0,0,0.5)`;

    if (reason === 'not_authenticated') {
      card.innerHTML = `
        <h2 style="font-size:20px;font-weight:700;margin-bottom:8px">Требуется вход в аккаунт</h2>
        <p style="color:#7070a0;font-size:13px;line-height:1.6;margin-bottom:20px">
          Войдите в аккаунт ZiPromt, чтобы использовать расширение.<br>
          <strong style="color:#e0e0ff">${FREE_DAILY_LIMIT} AI-переводов в день бесплатно</strong>.
        </p>
        <button id="ai-pw-login" style="width:100%;padding:12px;background:linear-gradient(135deg,#6366f1,#8b5cf6);
          color:white;border:none;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;margin-bottom:10px">
          Войти в аккаунт
        </button>
        <button id="ai-pw-close" style="width:100%;padding:10px;background:#1a1a2e;border:1px solid #2a2a4a;
          border-radius:10px;font-size:12px;color:#6060a0;cursor:pointer">
          Закрыть
        </button>`;
    } else {
      card.innerHTML = `
        <h2 style="font-size:20px;font-weight:700;margin-bottom:8px">Бесплатный лимит исчерпан</h2>
        <p style="color:#7070a0;font-size:13px;line-height:1.6;margin-bottom:20px">
          Достигнут дневной лимит: ${FREE_DAILY_LIMIT} AI-переводов в день.<br>
          Оформите подписку <strong style="color:#e0e0ff">299 ₽ / месяц</strong>
          и переводите без ограничений.
        </p>
        <button id="ai-pw-pay" style="width:100%;padding:12px;background:linear-gradient(135deg,#6366f1,#8b5cf6);
          color:white;border:none;border-radius:10px;font-size:14px;font-weight:700;cursor:pointer;margin-bottom:10px">
          Оформить подписку
        </button>
        <button id="ai-pw-close" style="width:100%;padding:10px;background:#1a1a2e;border:1px solid #2a2a4a;
          border-radius:10px;font-size:12px;color:#6060a0;cursor:pointer">
          Закрыть
        </button>`;
    }

    overlay.appendChild(card);
    document.body.appendChild(overlay);

    document.getElementById('ai-pw-close').addEventListener('click', () => {
      overlay.style.display = 'none';
    });

    const loginBtn = document.getElementById('ai-pw-login');
    if (loginBtn) {
      loginBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'openOptions' });
        overlay.style.display = 'none';
      });
    }

    const payBtn = document.getElementById('ai-pw-pay');
    if (payBtn) {
      payBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: 'openDashboard' });
        overlay.style.display = 'none';
      });
    }
  }

  // ── Auto-submit ───────────────────────────────────────────────────────────

  function simulateEnter(el) {
    const opts = {
      key: 'Enter', code: 'Enter', keyCode: 13, which: 13,
      bubbles: true, cancelable: true,
    };
    el.dispatchEvent(new KeyboardEvent('keydown',  opts));
    el.dispatchEvent(new KeyboardEvent('keypress', opts));
    el.dispatchEvent(new KeyboardEvent('keyup',    opts));
  }

  // ── Main handler ──────────────────────────────────────────────────────────

  function matchesShortcut(e) {
    const ctrlOk = settings.shortcutCtrl ? (e.ctrlKey || e.metaKey) : !(e.ctrlKey || e.metaKey);
    const shiftOk = settings.shortcutShift ? e.shiftKey : !e.shiftKey;
    const altOk = settings.shortcutAlt ? e.altKey : !e.altKey;
    return ctrlOk && shiftOk && altOk && e.key === settings.shortcutKey;
  }

  async function handleTranslation(e) {
    if (!settings.enabled) return;
    if (!matchesShortcut(e)) return;

    const el = getActiveInputElement();
    if (!el) return;

    const text = getTextFromElement(el).trim();
    if (!text) return;

    // ── Step 1: language detection (zero network requests for Cyrillic/CJK/etc.) ──
    // getFastLangCode returns a code for scripts that are unambiguously non-English,
    // or null for pure-ASCII text that needs a fetch to confirm.
    const fastLang = getFastLangCode(text);

    let knownLangCode = fastLang; // reused later for the suffix — no second fetch needed

    if (fastLang === null) {
      // Pure ASCII: must check whether it's already English before doing anything.
      // detectSourceLanguage result is cached in knownLangCode for the suffix.
      knownLangCode = await detectSourceLanguage(text);
      if (knownLangCode === 'en') return;
    }

    // Text is non-English — commit to translating.
    e.preventDefault();
    e.stopImmediatePropagation();

    // ── Step 2: show feedback immediately, then fire all requests in parallel ──
    showIndicator('loading', el);

    // Three things run simultaneously:
    //  a) Server optimize (quota check + DeepSeek) — the main bottleneck
    //  b) Eager local translate of the original text — ready for the aiUnavailable
    //     fallback without any extra wait; discarded when DeepSeek succeeds
    //  c) Lang detection (instant for Cyrillic/CJK from Step 1; fetch only for ASCII)
    const langPromise = settings.respondInSourceLang
      ? (knownLangCode ? Promise.resolve(knownLangCode) : detectSourceLanguage(text))
      : Promise.resolve(null);

    // Start eager local translate only for providers that don't hit third-party
    // paid APIs (google free is fine to call speculatively).
    const p = settings.translationProvider || 'google';
    const eagerLocalTranslate =
      (p === 'google' || p === 'google_api')
        ? translateText(text).catch(() => null)
        : null;

    const [optResult, detectedLangCode] = await Promise.all([
      chrome.runtime.sendMessage({ action: 'optimizeText', text }),
      langPromise,
    ]);

    if (optResult.error === 'not_authenticated') {
      removeIndicator();
      showPaywall('not_authenticated');
      return;
    }

    if (optResult.error === 'email_not_verified') {
      removeIndicator();
      showEmailNotVerifiedToast();
      return;
    }

    if (optResult.error === 'limit_reached') {
      removeIndicator();
      const targetEl = getActiveInputElement() || el;
      setTextInElement(targetEl, LIMIT_MSG);
      showLimitToast();
      return;
    }

    if (optResult.error === 'network_error') {
      // Offline fallback: local daily counter (resets at midnight)
      const today = new Date().toDateString();
      const local = await new Promise((r) => chrome.storage.local.get(['pt_local_count', 'pt_local_date'], r));
      const localCount = local.pt_local_date === today ? (local.pt_local_count || 0) : 0;
      if (localCount >= FREE_DAILY_LIMIT) {
        removeIndicator();
        showPaywall('limit_reached');
        return;
      }
      chrome.storage.local.set({ pt_local_count: localCount + 1, pt_local_date: today });
      try {
        // In offline mode lang was already detected above; reuse it.
        const [translated, offlineLang] = await Promise.all([
          translateText(text),
          detectedLangCode ? Promise.resolve(detectedLangCode) : detectSourceLanguage(text),
        ]);
        const suffixParts = buildSuffixParts(offlineLang);
        const suffix = suffixParts.join('\n');
        const targetEl = getActiveInputElement() || el;
        setTextInElement(targetEl, suffix ? `${translated}\n\n${suffix}` : translated);
        if (settings.autoSubmit) setTimeout(() => simulateEnter(targetEl), 80);
        removeIndicator();
        showIndicator('done');
      } catch (err) {
        console.error('[AI Translator]', err);
        removeIndicator();
        showIndicator('error');
      }
      return;
    }

    if (!optResult.success) {
      removeIndicator();
      showIndicator('error');
      return;
    }

    try {
      const optimizedText = optResult.result || text;

      // Pick the fastest available result:
      //  • alreadyTranslated  → DeepSeek did it; eager local result discarded
      //  • aiUnavailable      → DeepSeek was skipped; eager local translate ran in
      //                         parallel and is likely already done → await resolves
      //                         instantly instead of adding a sequential round-trip
      //  • else               → optimizedText differs from original; need fresh translate
      let finalTranslated;
      if (optResult.alreadyTranslated) {
        finalTranslated = optimizedText;
      } else if (optResult.aiUnavailable && eagerLocalTranslate) {
        finalTranslated = (await eagerLocalTranslate) ?? await translateText(optimizedText);
      } else {
        finalTranslated = await translateText(optimizedText);
      }

      // detectedLangCode came from Step 1 or the parallel langPromise — no extra fetch.
      const suffixParts = buildSuffixParts(detectedLangCode);
      const suffix = suffixParts.join('\n');
      const finalText = suffix ? `${finalTranslated}\n\n${suffix}` : finalTranslated;

      // Re-find element — React may have replaced the node during async gap
      const targetEl = getActiveInputElement() || el;
      setTextInElement(targetEl, finalText);
      if (settings.autoSubmit) setTimeout(() => simulateEnter(targetEl), 80);
      removeIndicator();
      showIndicator('done');
      if (optResult.aiUnavailable) showAiUnavailableToast();
    } catch (err) {
      console.error('[AI Translator]', err);
      removeIndicator();
      showIndicator('error');
    }
  }

  // Helper: build suffix parts from a detected language code.
  function buildSuffixParts(langCode) {
    const parts = [];
    if (settings.respondInSourceLang) {
      const langName = langCode ? (LANG_NAMES[langCode] || null) : null;
      parts.push(langName ? `Respond in ${langName}` : 'Respond in the same language as the original message');
    }
    if (settings.respondBriefly) parts.push('Be as concise as possible');
    // Custom snippet library (replaces legacy customAppendText)
    const snips = Array.isArray(settings.customSnippets) ? settings.customSnippets : [];
    // Только mode='auto' добавляется в промт автоматически; mode='on' — только по клику
    for (const s of snips) {
      const m = s.mode || (s.enabled ? 'on' : 'off');
      if (m === 'auto' && s.text) parts.push(s.text);
    }
    // Backward-compat fallback for users who haven't opened options yet
    if (!snips.length && settings.customAppendText) parts.push(settings.customAppendText);
    return parts;
  }

  // ── Persistent dot indicator + snippet launcher ───────────────────────────

  function ensureDotStyles() {
    if (document.getElementById('ai-pt-dot-styles')) return;
    const s = document.createElement('style');
    s.id = 'ai-pt-dot-styles';
    s.textContent =
      /* Outer: transparent hit-area, 50% larger than the 8px visual dot = 12px */
      '#ai-pt-dot{' +
        'position:fixed;z-index:2147483646;' +
        'width:12px;height:12px;' +
        'display:flex;align-items:center;justify-content:center;' +
        'cursor:pointer;' +
        'transition:width 0.2s ease,height 0.2s ease;' +
      '}' +
      /* On hover the outer grows to match the inner, so hovering the expanded circle stays active */
      '#ai-pt-dot:hover{width:28px;height:28px;}' +
      /* Inner: the actual visible circle */
      '#ai-pt-dot-inner{' +
        'width:8px;height:8px;border-radius:50%;' +
        'background:#6366f1;' +
        'box-shadow:0 0 0 2px rgba(99,102,241,0.25);' +
        'opacity:0.65;' +
        'display:flex;align-items:center;justify-content:center;' +
        'overflow:hidden;pointer-events:none;' +
        'transition:width 0.2s ease,height 0.2s ease,' +
          'box-shadow 0.2s ease,opacity 0.2s ease;' +
      '}' +
      '#ai-pt-dot:hover #ai-pt-dot-inner{' +
        'width:28px;height:28px;opacity:1;' +
        'box-shadow:0 0 0 3px rgba(99,102,241,0.3),0 2px 10px rgba(99,102,241,0.45);' +
      '}' +
      /* Logo image inside the inner circle */
      '#ai-pt-dot-logo{' +
        'width:16px;height:16px;object-fit:contain;' +
        'opacity:0;pointer-events:none;display:block;' +
        'transition:opacity 0.12s ease 0.06s;' +
      '}' +
      '#ai-pt-dot:hover #ai-pt-dot-logo{opacity:1;}' +
      '#ai-pt-snippets{' +
        'position:fixed;z-index:2147483647;' +
        'background:#13132a;' +
        'border:1px solid rgba(99,102,241,0.35);' +
        'border-radius:10px;padding:4px;' +
        'box-shadow:0 8px 30px rgba(0,0,0,0.5),0 0 0 1px rgba(99,102,241,0.08);' +
        'animation:pt-fadein 0.16s ease;' +
      '}' +
      '.ai-pt-snip-item{' +
        'display:block;width:100%;padding:7px 10px;' +
        'background:none;border:none;border-radius:7px;cursor:pointer;' +
        'text-align:left;box-sizing:border-box;' +
        'font:13px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;' +
        'color:#c0c0e8;' +
        'transition:background 0.12s;' +
      '}' +
      '.ai-pt-snip-item:hover{background:rgba(99,102,241,0.18);color:#fff;}' +
      '.ai-pt-snip-name{' +
        'display:block;font-weight:600;font-size:12px;color:#9898d8;margin-bottom:2px;' +
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' +
      '}' +
      '.ai-pt-snip-item:hover .ai-pt-snip-name{color:#c0c0ff;}' +
      '.ai-pt-snip-preview{' +
        'display:block;font-size:11px;color:#5858a0;' +
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;' +
      '}' +
      '.ai-pt-snip-item:hover .ai-pt-snip-preview{color:#8888c0;}';
    (document.head || document.documentElement).appendChild(s);
  }

  function escHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  let _dotEl = null;       // the dot DOM node
  let _dotInput = null;    // the input it's anchored to

  function showDot(inputEl) {
    if (!settings.enabled) return;
    ensureDotStyles();
    ensurePtKeyframes();

    if (!_dotEl) {
      _dotEl = document.createElement('div');
      _dotEl.id = 'ai-pt-dot';

      const inner = document.createElement('div');
      inner.id = 'ai-pt-dot-inner';

      const logo = document.createElement('img');
      logo.id = 'ai-pt-dot-logo';
      logo.src = chrome.runtime.getURL('icons/icon48.png');
      logo.alt = '';
      inner.appendChild(logo);
      _dotEl.appendChild(inner);

      _dotEl.addEventListener('mousedown', e => e.preventDefault()); // don't steal focus
      _dotEl.addEventListener('click', e => {
        e.stopPropagation();
        toggleSnippetMenu(_dotEl, _dotInput);
      });
      document.body.appendChild(_dotEl);
    }

    _dotEl.style.display = 'flex';
    _dotInput = inputEl;
    _repositionDot();
  }

  function _repositionDot() {
    if (!_dotEl || !_dotInput) return;
    const rect = _dotInput.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) { hideDot(); return; }
    // Anchor by right edge so the dot expands LEFT (and down) on hover.
    // PAD = inset from the input's top-right corner — same value used by showIndicator.
    const PAD = 5;
    _dotEl.style.top   = Math.round(rect.top + PAD) + 'px';
    _dotEl.style.right = Math.round(window.innerWidth - rect.right + PAD) + 'px';
    _dotEl.style.left  = ''; // clear in case it was set previously
  }

  function hideDot() {
    if (_dotEl) { _dotEl.style.display = 'none'; }
    closeSnippetMenu();
    _dotInput = null;
  }

  function setDotVisible(visible) {
    if (!_dotEl) return;
    _dotEl.style.opacity = visible ? '0.65' : '0';
    _dotEl.style.pointerEvents = visible ? 'auto' : 'none';
  }

  function closeSnippetMenu() {
    const m = document.getElementById('ai-pt-snippets');
    if (m) m.remove();
  }

  function toggleSnippetMenu(dotNode, inputEl) {
    if (document.getElementById('ai-pt-snippets')) { closeSnippetMenu(); return; }

    // В дропдауне — mode='on' и mode='auto' (оба доступны для ручной вставки)
    const snips = (Array.isArray(settings.customSnippets) ? settings.customSnippets : [])
      .filter(s => { const m = s.mode || (s.enabled ? 'on' : 'off'); return (m === 'on' || m === 'auto') && s.text; })
      .slice(0, 5);
    if (!snips.length) return;

    const menu = document.createElement('div');
    menu.id = 'ai-pt-snippets';

    snips.forEach(snip => {
      const btn = document.createElement('button');
      btn.className = 'ai-pt-snip-item';
      btn.innerHTML =
        '<span class="ai-pt-snip-name">' + escHtml(snip.name || 'Команда') + '</span>' +
        '<span class="ai-pt-snip-preview">' + escHtml(snip.text) + '</span>';
      btn.addEventListener('mousedown', e => e.preventDefault());
      btn.addEventListener('click', () => {
        const target = inputEl || _dotInput;
        if (target) {
          const cur = getTextFromElement(target).trim();
          setTextInElement(target, cur ? cur + '\n\n' + snip.text : snip.text);
          target.focus();
        }
        closeSnippetMenu();
      });
      menu.appendChild(btn);
    });

    document.body.appendChild(menu);

    // Position: below-left of the dot, clamped to viewport
    const dr = dotNode.getBoundingClientRect();
    const W = 230;
    let left = Math.round(dr.right - W);
    let top  = Math.round(dr.bottom + 6);
    if (left < 8) left = 8;
    if (top + 250 > window.innerHeight) top = Math.round(dr.top - 6) - Math.min(snips.length * 54 + 8, 250);
    menu.style.left  = left + 'px';
    menu.style.top   = top  + 'px';
    menu.style.width = W + 'px';
  }

  // ── Focus / blur tracking ─────────────────────────────────────────────────

  function _isEditableTarget(el) {
    if (!el) return false;
    return el.tagName === 'TEXTAREA' ||
      (el.tagName === 'INPUT' && el.type === 'text') ||
      el.isContentEditable;
  }

  document.addEventListener('focusin', e => {
    if (!settings.enabled) return;
    if (_isEditableTarget(e.target)) showDot(e.target);
  }, true);

  document.addEventListener('focusout', () => {
    // Small delay so clicks on the dot/menu register before we hide
    setTimeout(() => {
      const f = document.activeElement;
      if (_dotEl && f === _dotEl) return;
      const menu = document.getElementById('ai-pt-snippets');
      if (menu && (f === menu || menu.contains(f))) return;
      if (_isEditableTarget(f)) return; // focus moved to another input
      hideDot();
    }, 150);
  }, true);

  // Close menu when clicking outside dot+menu
  document.addEventListener('click', e => {
    const menu = document.getElementById('ai-pt-snippets');
    if (!menu) return;
    if (_dotEl && (_dotEl === e.target || _dotEl.contains(e.target))) return;
    if (!menu.contains(e.target)) closeSnippetMenu();
  }, true);

  // Keep dot in sync with scroll/resize
  window.addEventListener('scroll', _repositionDot, { passive: true, capture: true });
  window.addEventListener('resize', _repositionDot, { passive: true });

  document.addEventListener('keydown', handleTranslation, true);
})();
