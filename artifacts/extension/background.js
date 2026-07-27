// ── Config ────────────────────────────────────────────────────────────────
const DEFAULT_API_BASE = 'https://www.zipromt.ru';

// ── Storage helpers ───────────────────────────────────────────────────────
// In-memory auth cache — avoids a storage round-trip on every API call.
// Populated lazily on first read; invalidated on login/logout.
let _authCache = null;

function getAuthData() {
  if (_authCache !== null) return Promise.resolve(_authCache);
  return new Promise((resolve) => {
    chrome.storage.local.get(['pt_token', 'pt_user'], (data) => {
      _authCache = { token: data.pt_token || null, user: data.pt_user || null };
      resolve(_authCache);
    });
  });
}

function saveAuthData(token, user) {
  _authCache = { token, user };
  return new Promise((resolve) => {
    chrome.storage.local.set({ pt_token: token, pt_user: user }, resolve);
  });
}

function clearAuthData() {
  _authCache = { token: null, user: null };
  return new Promise((resolve) => {
    chrome.storage.local.remove(['pt_token', 'pt_user'], resolve);
  });
}

// ── API calls ─────────────────────────────────────────────────────────────
// Accepts an optional pre-fetched token to avoid a second getAuthData() call.
async function apiRequest(path, options = {}, _token) {
  const token = _token !== undefined ? _token : (await getAuthData()).token;
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${DEFAULT_API_BASE}/api${path}`, { ...options, headers });
  return res;
}

async function login(email, password) {
  const res = await apiRequest('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Ошибка входа');
  await saveAuthData(data.token, data.user);
  return data.user;
}

async function register(email, password, firstName) {
  const res = await apiRequest('/auth/register', {
    method: 'POST',
    body: JSON.stringify({ email, password, firstName }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || 'Ошибка регистрации');
  await saveAuthData(data.token, data.user);
  return data.user;
}

async function fetchMe() {
  const { token } = await getAuthData();
  if (!token) return null;
  try {
    const res = await apiRequest('/auth/me');
    if (res.status === 401) { await clearAuthData(); return null; }
    // 304 or other non-ok: return cached user
    if (res.status === 304 || !res.ok) {
      const { pt_user } = await new Promise((r) => chrome.storage.local.get(['pt_user'], r));
      return pt_user || null;
    }
    const data = await res.json();
    // Update cached user
    chrome.storage.local.set({ pt_user: data.user });
    return data.user;
  } catch {
    return null;
  }
}

async function useTranslation() {
  const { token } = await getAuthData();
  if (!token) return { error: 'not_authenticated' };
  try {
    const res = await apiRequest('/translations/use', { method: 'POST' });
    let data = {};
    try { data = await res.json(); } catch { /* ignore parse errors */ }
    if (res.status === 402) return { ...data, error: 'limit_reached' };
    if (res.status === 401) { await clearAuthData(); return { error: 'not_authenticated' }; }
    if (res.status === 403 && data.error === 'email_not_verified') return { error: 'email_not_verified' };
    if (!res.ok) return { error: data.error || 'server_error' };
    // Update cached user quota
    const { pt_user } = await new Promise((r) => chrome.storage.local.get(['pt_user'], r));
    if (pt_user) {
      chrome.storage.local.set({ pt_user: { ...pt_user } });
    }
    return { success: true, ...data };
  } catch (e) {
    console.error('[PT] useTranslation fetch error:', e && e.message);
    return { error: 'network_error', detail: e && e.message };
  }
}

async function optimizeText(text) {
  const { token } = await getAuthData();
  if (!token) return { error: 'not_authenticated' };
  try {
    // Pass token directly — avoids a second getAuthData() storage read inside apiRequest
    const res = await apiRequest('/optimize', {
      method: 'POST',
      body: JSON.stringify({ text }),
    }, token);
    let data = {};
    try { data = await res.json(); } catch { /* ignore parse errors */ }
    if (res.status === 402) return { ...data, error: 'limit_reached' };
    if (res.status === 401) { await clearAuthData(); return { error: 'not_authenticated' }; }
    if (res.status === 403 && data.error === 'email_not_verified') return { error: 'email_not_verified' };
    if (!res.ok) return { error: data.error || 'server_error' };
    // Update cache and storage in one shot (no extra get needed)
    if (_authCache && _authCache.user) {
      _authCache.user = { ..._authCache.user, dailyTranslationsUsed: data.dailyTranslationsUsed };
      chrome.storage.local.set({ pt_user: _authCache.user });
    }
    return { success: true, ...data };
  } catch (e) {
    console.error('[PT] optimizeText fetch error:', e && e.message);
    return { error: 'network_error', detail: e && e.message };
  }
}

async function getQuota() {
  const { token } = await getAuthData();
  if (!token) return null;
  try {
    const res = await apiRequest('/translations/quota');
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

// ── Message handler ───────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  const handle = async () => {
    switch (message.action) {
      case 'getAuthState': {
        const { token, user } = await getAuthData();
        return { isAuthenticated: !!token, user };
      }
      case 'login':
        try {
          const user = await login(message.email, message.password);
          return { success: true, user };
        } catch (e) {
          return { success: false, error: e.message };
        }
      case 'register':
        try {
          const user = await register(message.email, message.password, message.firstName);
          return { success: true, user };
        } catch (e) {
          return { success: false, error: e.message };
        }
      case 'logout':
        await clearAuthData();
        return { success: true };
      case 'fetchMe': {
        const user = await fetchMe();
        return { user };
      }
      case 'useTranslation':
        return await useTranslation();
      case 'optimizeText':
        return await optimizeText(message.text);
      case 'getQuota':
        return await getQuota();
      case 'openPaywall':
        chrome.tabs.create({ url: chrome.runtime.getURL('paywall.html') });
        return { success: true };
      case 'openOptions':
        chrome.runtime.openOptionsPage();
        return { success: true };
      case 'openDashboard': {
        chrome.tabs.create({ url: `${DEFAULT_API_BASE}/dashboard` });
        return { success: true };
      }
      case 'resendVerification': {
        const { token } = await getAuthData();
        if (!token) return { success: false, error: 'not_authenticated' };
        try {
          const res = await apiRequest('/auth/resend-verification', { method: 'POST' });
          const data = await res.json().catch(() => ({}));
          return res.ok ? { success: true } : { success: false, error: data.error || 'server_error' };
        } catch (e) {
          return { success: false, error: 'network_error' };
        }
      }
      case 'getSnippets': {
        try {
          const res = await apiRequest('/user/snippets');
          if (!res.ok) return { snippets: null };
          const data = await res.json();
          return { snippets: data.snippets ?? [] };
        } catch {
          return { snippets: null };
        }
      }
      case 'saveSnippets': {
        try {
          const res = await apiRequest('/user/snippets', {
            method: 'PUT',
            body: JSON.stringify({ snippets: message.snippets }),
          });
          return res.ok ? { success: true } : { success: false };
        } catch {
          return { success: false };
        }
      }
      default:
        return { error: 'unknown_action' };
    }
  };

  handle().then(sendResponse).catch((e) => sendResponse({ error: e.message }));
  return true; // keep channel open for async response
});

// ── Install handler ───────────────────────────────────────────────────────
chrome.runtime.onInstalled.addListener(() => {
  // Remove stale apiBase override — domain is now hardcoded
  chrome.storage.local.remove(['apiBase']);
  chrome.storage.local.get(['installDate'], (data) => {
    if (!data.installDate) {
      chrome.storage.local.set({ installDate: Date.now() });
    }
  });
});
