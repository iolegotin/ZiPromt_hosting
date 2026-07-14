(() => {
  'use strict';

  const FREE_TRANSLATIONS_LIMIT = 150;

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
  };

  let settings = { ...DEFAULT_SETTINGS };
  let optimizeMode = 'fast';

  function loadSettings() {
    chrome.storage.sync.get(DEFAULT_SETTINGS, (s) => { settings = s; });
  }
  loadSettings();

  chrome.storage.local.get(['pt_optimize_mode'], (d) => {
    optimizeMode = d.pt_optimize_mode || 'fast';
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') loadSettings();
    if (area === 'local' && changes.pt_optimize_mode) {
      optimizeMode = changes.pt_optimize_mode.newValue || 'fast';
    }
  });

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

  const LIMIT_MSG = 'Упс! Бесплатные переводы закончились. Если вам нравится расширение, оформите подписку в личном кабинете и получите безлимитный доступ к переводам ваших промтов! Переходите: https://zipromt.ru/dashboard';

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
          'border-radius:8px;font-size:12px;font-weight:700;text-decoration:none">Личный кабинет →</a>' +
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
      '<div style="font-size:13px;font-weight:700;color:#c084fc;margin-bottom:6px">Переводы закончились</div>' +
      '<div style="font-size:12px;color:#c0b8d8;line-height:1.55;margin-bottom:14px">' +
        'Бесплатный лимит исчерпан. Оформите подписку и получите безлимитный доступ к переводам ваших промтов.' +
      '</div>' +
      '<div style="display:flex;gap:8px;align-items:center">' +
        '<a id="ai-pt-limit-link" href="https://zipromt.ru/dashboard" target="_blank" ' +
          'style="flex:1;display:block;text-align:center;padding:8px;' +
          'background:linear-gradient(135deg,#6366f1,#8b5cf6);color:#fff;' +
          'border-radius:8px;font-size:12px;font-weight:700;text-decoration:none">Личный кабинет →</a>' +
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
          'AI-оптимизация недоступна — использован быстрый режим' +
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

  function showIndicator(state) {
    const existing = document.getElementById('ai-translator-indicator');
    if (existing) {
      notifStack.unregister(existing);
      existing.remove();
    }

    const el = document.createElement('div');
    el.id = 'ai-translator-indicator';
    el.style.cssText = `position:fixed;bottom:24px;right:24px;padding:10px 16px;border-radius:8px;
      font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;font-weight:500;
      z-index:2147483647;pointer-events:none;transition:opacity 0.3s ease;box-shadow:0 4px 12px rgba(0,0,0,0.15)`;

    const styles = {
      loading: ['#1a1a2e', '#e0e0ff', 'Переводим...'],
      done:    ['#0f3460', '#a8d8ea', 'Переведено'],
      error:   ['#3d0000', '#ff8080', 'Ошибка перевода'],
    };
    const [bg, color, text] = styles[state] || styles.loading;
    el.style.background = bg;
    el.style.color = color;
    el.textContent = text;

    document.body.appendChild(el);
    notifStack.register(el);
    const delay = state === 'loading' ? 999999 : 2000;
    setTimeout(() => {
      el.style.opacity = '0';
      setTimeout(() => { notifStack.unregister(el); el.remove(); }, 300);
    }, delay);
  }

  function removeIndicator() {
    const el = document.getElementById('ai-translator-indicator');
    if (el) {
      notifStack.unregister(el);
      el.remove();
    }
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
          Первые <strong style="color:#e0e0ff">${FREE_TRANSLATIONS_LIMIT} переводов бесплатно</strong>.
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
          Вы использовали все ${FREE_TRANSLATIONS_LIMIT} бесплатных переводов.<br>
          Оформите подписку <strong style="color:#e0e0ff">299 ₽ / месяц</strong>
          для снятия ограничений.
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

    if (await isEffectivelyEnglish(text)) return;

    e.preventDefault();
    e.stopImmediatePropagation();

    // Optimize + check quota in one server call
    const optResult = await chrome.runtime.sendMessage({ action: 'optimizeText', text, mode: optimizeMode });

    if (optResult.error === 'not_authenticated') {
      showPaywall('not_authenticated');
      return;
    }

    if (optResult.error === 'email_not_verified') {
      showEmailNotVerifiedToast();
      return;
    }

    if (optResult.error === 'limit_reached') {
      const targetEl = getActiveInputElement() || el;
      setTextInElement(targetEl, LIMIT_MSG);
      showLimitToast();
      return;
    }

    if (optResult.error === 'network_error') {
      // Offline fallback: use local counter + translate directly
      const local = await new Promise((r) => chrome.storage.local.get(['pt_local_count'], r));
      const localCount = local.pt_local_count || 0;
      if (localCount >= FREE_TRANSLATIONS_LIMIT) {
        showPaywall('limit_reached');
        return;
      }
      chrome.storage.local.set({ pt_local_count: localCount + 1 });
      showIndicator('loading');
      try {
        const [translated, detectedLangCode] = await Promise.all([
          translateText(text),
          settings.respondInSourceLang ? detectSourceLanguage(text) : Promise.resolve(null),
        ]);
        const suffixParts = [];
        if (settings.respondInSourceLang) {
          const langName = detectedLangCode ? (LANG_NAMES[detectedLangCode] || null) : null;
          suffixParts.push(langName ? `Respond in ${langName}` : 'Respond in the same language as the original message');
        }
        if (settings.respondBriefly) suffixParts.push('Be as concise as possible');
        if (settings.customAppendText) suffixParts.push(settings.customAppendText);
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
      showIndicator('error');
      return;
    }

    showIndicator('loading');

    try {
      const optimizedText = optResult.result || text;

      // If DeepSeek already translated to English — use directly.
      // Otherwise, pass the optimized (but still Russian) text through the local provider.
      let finalTranslated;
      if (optResult.alreadyTranslated) {
        finalTranslated = optimizedText;
      } else {
        finalTranslated = await translateText(optimizedText);
      }

      // Language detection always from the original text so the suffix is correct
      const detectedLangCode = settings.respondInSourceLang
        ? await detectSourceLanguage(text)
        : null;

      const suffixParts = [];
      if (settings.respondInSourceLang) {
        const langName = detectedLangCode ? (LANG_NAMES[detectedLangCode] || null) : null;
        suffixParts.push(langName ? `Respond in ${langName}` : 'Respond in the same language as the original message');
      }
      if (settings.respondBriefly) suffixParts.push('Be as concise as possible');
      if (settings.customAppendText) suffixParts.push(settings.customAppendText);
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

  document.addEventListener('keydown', handleTranslation, true);
})();
