const FREE_TRANSLATIONS_LIMIT = 150;

chrome.runtime.sendMessage({ action: 'getAuthState' }, ({ isAuthenticated, user }) => {
  chrome.runtime.sendMessage({ action: 'getQuota' }, (quota) => {
    const badge = document.getElementById('trialBadge');
    const countEl = document.getElementById('trialCount');
    const labelEl = document.getElementById('trialLabel');
    const continueBtn = document.getElementById('continueBtn');

    let used = 0;
    if (quota) {
      used = quota.translationsUsed ?? 0;
    } else if (user) {
      used = user.translationsUsed ?? 0;
    }

    const remaining = Math.max(0, FREE_TRANSLATIONS_LIMIT - used);
    const expired = used >= FREE_TRANSLATIONS_LIMIT;
    const isPaid = user?.subscriptionStatus === 'active';

    if (isPaid) {
      badge.style.borderColor = '#1a4a2a';
      badge.style.background = '#0d2a1a';
      countEl.style.color = '#4ade80';
      countEl.textContent = '';
      const txt = document.createElement('div');
      txt.className = 'expired-text';
      txt.style.color = '#4ade80';
      txt.textContent = 'Подписка активна';
      badge.appendChild(txt);
      labelEl.style.display = 'none';
    } else if (expired) {
      badge.classList.add('expired');
      countEl.style.display = 'none';
      labelEl.style.display = 'none';
      const txt = document.createElement('div');
      txt.className = 'expired-text';
      txt.textContent = 'Бесплатный лимит исчерпан';
      badge.appendChild(txt);
      continueBtn.style.display = 'none';
    } else {
      countEl.textContent = remaining;
      continueBtn.textContent = `Продолжить (осталось ${remaining})`;
    }

    continueBtn.addEventListener('click', () => window.close());
  });
});

document.getElementById('dashboardBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'openDashboard' });
  window.close();
});

document.getElementById('optionsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
