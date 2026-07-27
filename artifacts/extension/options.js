const DEFAULT_API_BASE = 'https://www.zipromt.ru';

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
  openaiModel: 'gpt-4.1-mini',
  googleApiKey: '',
  claudeApiKey: '',
  claudeModel: 'claude-3-5-haiku-20241022',
  qwenApiKey: '',
  qwenModel: 'qwen-turbo',
  customApiUrl: '',
  customApiKey: '',
  customModel: '',
};

// ── Shortcut preview ──────────────────────────────────────────────────────

function updatePreview() {
  const parts = [];
  if (document.getElementById('modCtrl').checked) parts.push('Ctrl');
  if (document.getElementById('modAlt').checked) parts.push('Alt');
  if (document.getElementById('modShift').checked) parts.push('Shift');
  const key = document.getElementById('mainKey').value;
  parts.push(key === ' ' ? 'Space' : key);

  document.getElementById('shortcutPreview').innerHTML = parts
    .map((p, i) =>
      i < parts.length - 1
        ? `<span class="key-badge">${p}</span> <span style="color:#4a4a6a;font-size:10px">+</span> `
        : `<span class="key-badge">${p}</span>`
    ).join('');
}

['modCtrl', 'modAlt', 'modShift', 'mainKey'].forEach((id) =>
  document.getElementById(id).addEventListener('change', updatePreview)
);

// ── Paywall modal ──────────────────────────────────────────────────────────

let _currentUser = null;

async function loadPaywallPrices() {
  try {
    const data = await chrome.runtime.sendMessage({ action: 'getAuthState' });
    const apiBase = await new Promise((r) => chrome.storage.local.get(['apiBase'], (d) => r(d.apiBase || DEFAULT_API_BASE)));
    const res = await fetch(`${apiBase}/api/settings/public`);
    const json = await res.json();
    if (json.subscriptionPriceRub)
      document.getElementById('pwPriceMonthly').textContent = json.subscriptionPriceRub;
    if (json.subscriptionPriceAnnualRub)
      document.getElementById('pwPriceAnnual').textContent = Number(json.subscriptionPriceAnnualRub).toLocaleString('ru-RU');
    if (json.subscriptionPricePerMonthAnnualRub)
      document.getElementById('pwPricePerMonth').textContent = json.subscriptionPricePerMonthAnnualRub;
  } catch { /* keep defaults */ }
}

function openPaywall() {
  document.getElementById('paywallModal').classList.remove('hidden');
  loadPaywallPrices();
}

document.getElementById('closePaywall').addEventListener('click', () => {
  document.getElementById('paywallModal').classList.add('hidden');
});

document.getElementById('paywallModal').addEventListener('click', (e) => {
  if (e.target === document.getElementById('paywallModal'))
    document.getElementById('paywallModal').classList.add('hidden');
});

document.getElementById('paywallDashBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ action: 'openDashboard' });
});

// ── Account section ───────────────────────────────────────────────────────

async function renderAccountSection(user, quota) {
  const loading = document.getElementById('acctLoading');
  const loggedIn = document.getElementById('acctLoggedIn');
  const loggedOut = document.getElementById('acctLoggedOut');

  loading.classList.add('hidden');

  const settingsSections = document.getElementById('settingsSections');
  const benefitsBlock = document.getElementById('benefitsBlock');

  if (!user) {
    loggedIn.classList.add('hidden');
    loggedOut.classList.remove('hidden');
    settingsSections.classList.add('hidden');
    benefitsBlock.classList.remove('hidden');
    return;
  }

  loggedOut.classList.add('hidden');
  loggedIn.classList.remove('hidden');
  benefitsBlock.classList.add('hidden');
  settingsSections.classList.remove('hidden');

  const name = user.firstName || user.email.split('@')[0];
  document.getElementById('acctInitial').textContent = name[0].toUpperCase();
  document.getElementById('acctName').textContent = name;
  document.getElementById('acctEmail').textContent = user.email;

  const now = new Date();
  const isActiveSub = user.subscriptionStatus === 'active' &&
    (!user.subscriptionExpiresAt || new Date(user.subscriptionExpiresAt) > now);
  const isActiveTrial = user.subscriptionStatus === 'trial' &&
    user.subscriptionExpiresAt && new Date(user.subscriptionExpiresAt) > now;
  const isPro = isActiveSub || isActiveTrial;

  const badge = document.getElementById('acctSubBadge');
  badge.classList.toggle('hidden', !isPro);
  if (isPro && user.subscriptionExpiresAt) {
    const d = new Date(user.subscriptionExpiresAt);
    const label = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
    badge.textContent = isActiveTrial ? `Пробный период до ${label}` : `Pro до ${label}`;
  } else if (isPro) {
    badge.textContent = 'Pro активен';
  }

  const quotaWrap = document.getElementById('acctQuotaWrap');
  if (isPro) {
    quotaWrap.classList.add('hidden');
  } else {
    quotaWrap.classList.remove('hidden');
    const dailyUsed = user.dailyTranslationsUsed ?? 0;
    const remaining = Math.max(0, 10 - dailyUsed);
    const pct = Math.min(100, (dailyUsed / 10) * 100);
    document.getElementById('acctQuotaLabel').textContent = `Осталось ${remaining} из 10 сегодня`;
    document.getElementById('acctQuotaCount').textContent = `${dailyUsed} / 10`;
    const fill = document.getElementById('acctQuotaFill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('warning', pct >= 80);
  }

  _currentUser = user;
}

// Load account on open
async function initAccountSection() {
  document.getElementById('acctLoading').classList.remove('hidden');
  document.getElementById('acctLoggedIn').classList.add('hidden');
  document.getElementById('acctLoggedOut').classList.add('hidden');

  const { isAuthenticated, user } = await chrome.runtime.sendMessage({ action: 'getAuthState' });

  if (isAuthenticated && user) {
    // Fetch fresh data from server in parallel
    const [fresh, quota] = await Promise.all([
      chrome.runtime.sendMessage({ action: 'fetchMe' }),
      chrome.runtime.sendMessage({ action: 'getQuota' }),
    ]);
    await renderAccountSection(fresh?.user || user, quota);
  } else {
    await renderAccountSection(null, null);
  }
}

initAccountSection();

// Register link — open site
document.getElementById('registerLink').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'https://zipromt.ru/register' });
});

// Forgot password
document.getElementById('forgotPasswordBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: `${DEFAULT_API_BASE}/forgot-password` });
});

// Login
document.getElementById('loginBtn').addEventListener('click', async () => {
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errorEl = document.getElementById('loginError');
  const btn = document.getElementById('loginBtn');

  if (!email || !password) { errorEl.textContent = 'Введите email и пароль'; return; }

  btn.disabled = true;
  btn.textContent = 'Входим...';
  errorEl.textContent = '';

  const result = await chrome.runtime.sendMessage({ action: 'login', email, password });

  if (result.success) {
    const quota = await chrome.runtime.sendMessage({ action: 'getQuota' });
    renderAccountSection(result.user, quota);
  } else {
    errorEl.textContent = result.error || 'Неверный email или пароль';
    btn.disabled = false;
    btn.textContent = 'Войти';
  }
});

// Logout
document.getElementById('acctLogoutBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ action: 'logout' });
  document.getElementById('acctLoggedIn').classList.add('hidden');
  document.getElementById('acctLoggedOut').classList.remove('hidden');
  document.getElementById('settingsSections').classList.add('hidden');
  document.getElementById('benefitsBlock').classList.remove('hidden');
  document.getElementById('loginEmail').value = '';
  document.getElementById('loginPassword').value = '';
  document.getElementById('loginError').textContent = '';

});

// Dashboard
document.getElementById('acctDashboardBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ action: 'openDashboard' });
});


// ── Snippet library ───────────────────────────────────────────────────────

let snippets = [];

// ── 3-state mode helpers ──────────────────────────────────────────────────
function getMode(s) { return s.mode || (s.enabled ? 'on' : 'off'); }
function nextMode(m) { return m === 'off' ? 'on' : m === 'on' ? 'auto' : 'off'; }
const MODE_LABEL = { off: 'Откл', on: 'Вкл', auto: 'Авто' };

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function saveSnippets() {
  chrome.storage.sync.set({ customSnippets: snippets });
  // Push to server: only content (id/name/text), mode stays local
  const forServer = snippets.map(({ id, name, text }) => ({ id, name, text }));
  chrome.runtime.sendMessage({ action: 'saveSnippets', snippets: forServer }).catch(() => {});
}

async function syncSnippetsFromServer() {
  try {
    const resp = await chrome.runtime.sendMessage({ action: 'getSnippets' });
    if (Array.isArray(resp?.snippets)) {
      // Мёрж: обновляем контент (name/text) из сервера, mode берём из локальной копии
      const localById = Object.fromEntries(snippets.map(s => [s.id, s]));
      snippets = resp.snippets.map(srv => ({
        id: srv.id,
        name: srv.name,
        text: srv.text,
        mode: localById[srv.id] ? getMode(localById[srv.id]) : 'on',
      }));
      chrome.storage.sync.set({ customSnippets: snippets });
      renderSnippets();
    }
  } catch { /* offline — keep local copy */ }
}

function renderSnippets() {
  const list = document.getElementById('snippetList');
  if (!snippets.length) {
    list.innerHTML = '<div class="snippet-empty">Нет сохранённых инструкций</div>';
    return;
  }
  list.innerHTML = snippets.map((s) => {
    const m = getMode(s);
    return `
    <div class="snippet-card${m === 'off' ? ' disabled' : ''}" data-id="${s.id}">
      <button class="snip-mode-btn" data-id="${s.id}" data-mode="${m}" title="Откл → Вкл → Авто">${MODE_LABEL[m]}</button>
      <div class="snippet-body">
        <div class="snippet-name">${escHtml(s.name)}</div>
        <div class="snippet-preview">${escHtml(s.text)}</div>
      </div>
      <button class="snippet-del" data-id="${s.id}" title="Удалить">✕</button>
    </div>
  `;
  }).join('');

  list.querySelectorAll('.snip-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sn = snippets.find((x) => x.id === btn.dataset.id);
      if (!sn) return;
      sn.mode = nextMode(getMode(sn));
      delete sn.enabled; // убираем устаревшее поле
      saveSnippets();
      renderSnippets();
    });
  });
  list.querySelectorAll('.snippet-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      snippets = snippets.filter((x) => x.id !== btn.dataset.id);
      saveSnippets();
      renderSnippets();
    });
  });
}

document.getElementById('addSnippetBtn').addEventListener('click', () => {
  document.getElementById('snippetAddForm').classList.remove('hidden');
  document.getElementById('snippetName').focus();
});

function closeAddForm() {
  document.getElementById('snippetAddForm').classList.add('hidden');
  document.getElementById('snippetName').value = '';
  document.getElementById('snippetText').value = '';
}

document.getElementById('snippetCancelBtn').addEventListener('click', closeAddForm);

document.getElementById('snippetSaveBtn').addEventListener('click', () => {
  const text = document.getElementById('snippetText').value.trim();
  if (!text) return;
  const name = document.getElementById('snippetName').value.trim() || 'Инструкция';
  snippets.push({ id: Date.now().toString(), name, text, mode: 'on' });
  saveSnippets();
  renderSnippets();
  closeAddForm();
});

// ── Load settings ─────────────────────────────────────────────────────────

chrome.storage.sync.get({ ...DEFAULT_SETTINGS, customSnippets: null }, (settings) => {
  document.getElementById('enabled').checked = settings.enabled;
  document.getElementById('autoSubmit').checked = settings.autoSubmit;
  document.getElementById('respondInSourceLang').checked = settings.respondInSourceLang;
  document.getElementById('respondBriefly').checked = settings.respondBriefly;
  document.getElementById('modCtrl').checked = settings.shortcutCtrl;
  document.getElementById('modAlt').checked = settings.shortcutAlt;
  document.getElementById('modShift').checked = settings.shortcutShift;
  document.getElementById('mainKey').value = settings.shortcutKey;
  updatePreview();

  // Snippet init with legacy migration
  if (settings.customSnippets !== null) {
    snippets = settings.customSnippets;
  } else if (settings.customAppendText) {
    snippets = [{ id: Date.now().toString(), name: 'Мои инструкции', text: settings.customAppendText, mode: 'on' }];
    saveSnippets();
  }
  renderSnippets();
  // After local render, fetch server copy (may differ on another device)
  syncSnippetsFromServer();
});

// ── Save ──────────────────────────────────────────────────────────────────

document.getElementById('saveBtn').addEventListener('click', () => {
  const newSettings = {
    enabled: document.getElementById('enabled').checked,
    autoSubmit: document.getElementById('autoSubmit').checked,
    respondInSourceLang: document.getElementById('respondInSourceLang').checked,
    respondBriefly: document.getElementById('respondBriefly').checked,
    shortcutCtrl: document.getElementById('modCtrl').checked,
    shortcutAlt: document.getElementById('modAlt').checked,
    shortcutShift: document.getElementById('modShift').checked,
    shortcutKey: document.getElementById('mainKey').value,
  };

  chrome.storage.sync.set(newSettings, () => {
    const status = document.getElementById('saveStatus');
    status.classList.add('show');
    setTimeout(() => status.classList.remove('show'), 2500);
  });
});

// ── Legal links ───────────────────────────────────────────────────────────

async function openPage(path) {
  const data = await new Promise((r) => chrome.storage.local.get(['apiBase'], r));
  const apiBase = data.apiBase || DEFAULT_API_BASE;
  window.open(`${apiBase}${path}`, '_blank');
}

document.getElementById('privacyLink').addEventListener('click', (e) => {
  e.preventDefault();
  openPage('/privacy');
});

document.getElementById('requisitesLink').addEventListener('click', (e) => {
  e.preventDefault();
  openPage('/requisites');
});
