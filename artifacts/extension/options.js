const FREE_TRANSLATIONS_LIMIT = 150;
const DEFAULT_API_BASE = 'https://promt-translate.ru';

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

// ── Provider tabs ─────────────────────────────────────────────────────────

let activeProvider = 'google';

document.querySelectorAll('.provider-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    activeProvider = tab.dataset.provider;
    document.querySelectorAll('.provider-tab').forEach((t) => t.classList.remove('active'));
    document.querySelectorAll('.provider-panel').forEach((p) => p.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById(`panel-${activeProvider}`).classList.add('active');
  });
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

  const isPaid = user.subscriptionStatus === 'active';
  const badge = document.getElementById('acctSubBadge');
  badge.classList.toggle('hidden', !isPaid);
  if (isPaid) {
    const exp = user.subscriptionExpiresAt;
    if (exp) {
      const d = new Date(exp);
      const label = d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
      badge.textContent = `Подписка активна до ${label}`;
    } else {
      badge.textContent = 'Подписка активна';
    }
  }

  const quotaWrap = document.getElementById('acctQuotaWrap');

  if (isPaid) {
    quotaWrap.classList.add('hidden');
  } else {
    quotaWrap.classList.remove('hidden');
    const used = quota?.translationsUsed ?? user.translationsUsed ?? 0;
    const limit = quota?.translationsLimit ?? user.translationsLimit ?? FREE_TRANSLATIONS_LIMIT;
    const remaining = Math.max(0, limit - used);
    const pct = Math.min(100, (used / limit) * 100);

    document.getElementById('acctQuotaLabel').textContent = `Осталось ${remaining} из ${limit}`;
    document.getElementById('acctQuotaCount').textContent = `${used} / ${limit}`;
    const fill = document.getElementById('acctQuotaFill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('warning', pct >= 80);
  }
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

// Login/register tabs
document.getElementById('tabLogin').addEventListener('click', () => {
  document.getElementById('tabLogin').classList.add('active');
  document.getElementById('tabRegister').classList.remove('active');
  document.getElementById('panelLogin').classList.remove('hidden');
  document.getElementById('panelRegister').classList.add('hidden');
});

document.getElementById('tabRegister').addEventListener('click', () => {
  document.getElementById('tabRegister').classList.add('active');
  document.getElementById('tabLogin').classList.remove('active');
  document.getElementById('panelRegister').classList.remove('hidden');
  document.getElementById('panelLogin').classList.add('hidden');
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

// Register
document.getElementById('registerBtn').addEventListener('click', async () => {
  const firstName = document.getElementById('regName').value.trim();
  const email = document.getElementById('regEmail').value.trim();
  const password = document.getElementById('regPassword').value;
  const errorEl = document.getElementById('regError');
  const btn = document.getElementById('registerBtn');

  if (!email || !password) { errorEl.textContent = 'Введите email и пароль'; return; }
  if (password.length < 8) { errorEl.textContent = 'Пароль слишком короткий (минимум 8 символов)'; return; }

  btn.disabled = true;
  btn.textContent = 'Создаём аккаунт...';
  errorEl.textContent = '';

  const result = await chrome.runtime.sendMessage({ action: 'register', email, password, firstName });

  if (result.success) {
    const quota = await chrome.runtime.sendMessage({ action: 'getQuota' });
    renderAccountSection(result.user, quota);
  } else {
    errorEl.textContent = result.error || 'Ошибка регистрации';
    btn.disabled = false;
    btn.textContent = 'Создать аккаунт';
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

// ── Load settings ─────────────────────────────────────────────────────────

chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
  document.getElementById('enabled').checked = settings.enabled;
  document.getElementById('autoSubmit').checked = settings.autoSubmit;
  document.getElementById('respondInSourceLang').checked = settings.respondInSourceLang;
  document.getElementById('respondBriefly').checked = settings.respondBriefly;
  document.getElementById('customAppendText').value = settings.customAppendText;
  document.getElementById('modCtrl').checked = settings.shortcutCtrl;
  document.getElementById('modAlt').checked = settings.shortcutAlt;
  document.getElementById('modShift').checked = settings.shortcutShift;
  document.getElementById('mainKey').value = settings.shortcutKey;
  document.getElementById('deeplApiKey').value = settings.deeplApiKey;
  document.getElementById('openaiApiKey').value = settings.openaiApiKey;
  document.getElementById('openaiModel').value = settings.openaiModel;
  document.getElementById('googleApiKey').value = settings.googleApiKey;
  document.getElementById('claudeApiKey').value = settings.claudeApiKey;
  document.getElementById('claudeModel').value = settings.claudeModel;
  document.getElementById('qwenApiKey').value = settings.qwenApiKey;
  document.getElementById('qwenModel').value = settings.qwenModel;
  document.getElementById('customApiUrl').value = settings.customApiUrl;
  document.getElementById('customApiKey').value = settings.customApiKey;
  document.getElementById('customModel').value = settings.customModel;

  activeProvider = settings.translationProvider || 'google';
  document.querySelectorAll('.provider-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.provider === activeProvider);
  });
  document.querySelectorAll('.provider-panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${activeProvider}`);
  });

  updatePreview();
});

// ── Save ──────────────────────────────────────────────────────────────────

document.getElementById('saveBtn').addEventListener('click', () => {
  const newSettings = {
    enabled: document.getElementById('enabled').checked,
    autoSubmit: document.getElementById('autoSubmit').checked,
    respondInSourceLang: document.getElementById('respondInSourceLang').checked,
    respondBriefly: document.getElementById('respondBriefly').checked,
    customAppendText: document.getElementById('customAppendText').value.trim(),
    shortcutCtrl: document.getElementById('modCtrl').checked,
    shortcutAlt: document.getElementById('modAlt').checked,
    shortcutShift: document.getElementById('modShift').checked,
    shortcutKey: document.getElementById('mainKey').value,
    translationProvider: activeProvider,
    deeplApiKey: document.getElementById('deeplApiKey').value.trim(),
    openaiApiKey: document.getElementById('openaiApiKey').value.trim(),
    openaiModel: document.getElementById('openaiModel').value,
    googleApiKey: document.getElementById('googleApiKey').value.trim(),
    claudeApiKey: document.getElementById('claudeApiKey').value.trim(),
    claudeModel: document.getElementById('claudeModel').value,
    qwenApiKey: document.getElementById('qwenApiKey').value.trim(),
    qwenModel: document.getElementById('qwenModel').value,
    customApiUrl: document.getElementById('customApiUrl').value.trim(),
    customApiKey: document.getElementById('customApiKey').value.trim(),
    customModel: document.getElementById('customModel').value.trim(),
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
