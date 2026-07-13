import { useEffect, useState, useCallback } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiFetch } from "@/lib/api";
import { Zap, LogOut, CheckCircle, ShieldCheck, MailWarning, RefreshCw, MessageCircle, Copy, Users, Gift, X } from "lucide-react";

interface PointsData {
  balance: number;
  totalEarned: number;
  referralCount: number;
}

const PLAN_COST: Record<"monthly" | "annual", number> = {
  monthly: 290,
  annual: 2900,
};

export default function Dashboard() {
  const { user, isLoading, isAuthenticated, logout } = useAuth();
  const [, setLocation] = useLocation();
  const [resendStatus, setResendStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [payingPlan, setPayingPlan] = useState<"monthly" | "annual" | null>(null);
  const [activating, setActivating] = useState(false);
  const [payError, setPayError] = useState("");
  const [payUnavailable, setPayUnavailable] = useState(false);
  const [autoRenew, setAutoRenew] = useState(false);
  const [togglingAutoRenew, setTogglingAutoRenew] = useState(false);
  const [pointsData, setPointsData] = useState<PointsData | null>(null);
  const [copied, setCopied] = useState(false);

  // Points popup state
  const [popup, setPopup] = useState<{ open: boolean; plan: "monthly" | "annual" } | null>(null);

  useEffect(() => {
    if (user) setAutoRenew(user.autoRenew ?? false);
  }, [user]);

  const fetchPoints = useCallback(async () => {
    try {
      const res = await apiFetch("/payments/points");
      if (res.ok) {
        const data = await res.json();
        setPointsData(data);
      }
    } catch {
      // non-critical
    }
  }, []);

  useEffect(() => {
    if (isAuthenticated) fetchPoints();
  }, [isAuthenticated, fetchPoints]);

  async function handleResendVerification() {
    setResendStatus("sending");
    try {
      const res = await apiFetch("/auth/resend-verification", { method: "POST" });
      setResendStatus(res.ok ? "sent" : "error");
    } catch {
      setResendStatus("error");
    }
  }

  // Called when user clicks "Оплатить" on a plan card
  function openPayFlow(plan: "monthly" | "annual") {
    setPayError("");
    if (pointsData && pointsData.balance > 0) {
      setPopup({ open: true, plan });
    } else {
      void handlePay(plan, 0);
    }
  }

  async function handlePay(plan: "monthly" | "annual", pointsToUse: number) {
    setPayingPlan(plan);
    setPayError("");
    try {
      const base = window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, "");
      const res = await apiFetch("/payments/init", {
        method: "POST",
        body: JSON.stringify({
          plan,
          pointsToUse,
          successUrl: `${base}/payment/success`,
          failUrl: `${base}/payment/fail`,
        }),
      });
      if (res.status === 503) {
        setPayUnavailable(true);
        setPayingPlan(null);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setPayError(data.error ?? "Ошибка инициализации платежа");
        setPayingPlan(null);
        return;
      }
      window.location.href = data.paymentUrl;
    } catch {
      setPayError("Ошибка соединения. Попробуйте позже.");
      setPayingPlan(null);
    }
  }

  async function handleActivateWithPoints(plan: "monthly" | "annual") {
    setActivating(true);
    setPayError("");
    try {
      const res = await apiFetch("/payments/activate-with-points", {
        method: "POST",
        body: JSON.stringify({ plan }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPayError(data.error ?? "Ошибка активации подписки");
        return;
      }
      setPopup(null);
      // Refresh page to reflect new subscription status and updated balance
      window.location.reload();
    } catch {
      setPayError("Ошибка соединения. Попробуйте позже.");
    } finally {
      setActivating(false);
    }
  }

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      setLocation("/login");
    }
  }, [isLoading, isAuthenticated, setLocation]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) return null;

  const used = user.translationsUsed;
  const limit = user.translationsLimit;
  const remaining = limit - used;
  const percent = Math.min((used / limit) * 100, 100);
  const isUnlimited = user.subscriptionStatus === "active";

  async function toggleAutoRenew(value: boolean) {
    setTogglingAutoRenew(true);
    try {
      const res = await apiFetch("/auth/auto-renew", {
        method: "PATCH",
        body: JSON.stringify({ autoRenew: value }),
      });
      if (res.ok) setAutoRenew(value);
    } finally {
      setTogglingAutoRenew(false);
    }
  }

  function handleLogout() {
    logout();
    setLocation("/");
  }

  const referralUrl = user.referralCode
    ? `https://zipromt.ru/register?ref=${user.referralCode}`
    : null;

  function copyReferralLink() {
    if (!referralUrl) return;
    navigator.clipboard.writeText(referralUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  // Popup calculations
  const popupPlan = popup?.plan ?? "monthly";
  const planCost = PLAN_COST[popupPlan];
  const availablePoints = pointsData?.balance ?? 0;
  const pointsToApply = Math.min(availablePoints, planCost);
  const toPay = planCost - pointsToApply;
  const isFreeWithPoints = toPay === 0;

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Points popup */}
      {popup?.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4 bg-black/60 backdrop-blur-sm">
          <div className="w-full max-w-sm bg-[#0D0D14] border border-white/10 rounded-2xl p-6 shadow-xl">
            <div className="flex items-center justify-between mb-5">
              <h3 className="font-semibold text-base">Использовать баллы</h3>
              <button
                onClick={() => setPopup(null)}
                className="w-7 h-7 rounded-full bg-white/5 hover:bg-white/10 flex items-center justify-center transition-colors"
              >
                <X className="w-3.5 h-3.5 text-muted-foreground" />
              </button>
            </div>

            <div className="space-y-3 mb-6">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Тариф</span>
                <span className="font-medium">{popupPlan === "annual" ? "На год" : "На месяц"}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Стоимость</span>
                <span className="font-medium">{planCost} ₽</span>
              </div>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Баллов к списанию</span>
                <span className="font-medium text-primary">-{pointsToApply} ₽</span>
              </div>
              <div className="border-t border-white/10 pt-3 flex justify-between text-sm font-semibold">
                <span>К оплате</span>
                <span>{toPay} ₽</span>
              </div>
            </div>

            {payError && (
              <p className="text-xs text-red-400 mb-4 text-center">{payError}</p>
            )}

            <div className="space-y-2">
              {isFreeWithPoints ? (
                <button
                  onClick={() => handleActivateWithPoints(popupPlan)}
                  disabled={activating}
                  className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                >
                  {activating ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : `Активировать бесплатно (${pointsToApply} ₽ баллами)`}
                </button>
              ) : (
                <button
                  onClick={() => { setPopup(null); void handlePay(popupPlan, pointsToApply); }}
                  disabled={payingPlan !== null}
                  className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                >
                  {payingPlan === popupPlan ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : `Оплатить ${toPay} ₽ (-${pointsToApply} ₽ баллами)`}
                </button>
              )}
              <button
                onClick={() => { setPopup(null); void handlePay(popupPlan, 0); }}
                disabled={payingPlan !== null || activating}
                className="w-full h-9 text-sm text-muted-foreground hover:text-foreground transition-colors disabled:opacity-50"
              >
                Оплатить без баллов ({planCost} ₽)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Nav */}
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">ZiPromt</span>
          </a>
          <div className="flex items-center gap-4">
            <a
              href="https://t.me/zipromt?direct"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              Поддержка
            </a>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Выйти
            </button>
          </div>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-6 py-10 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">
            {user.firstName ? `Привет, ${user.firstName}` : "Личный кабинет"}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">{user.email}</p>
        </div>

        {/* Email verification banner */}
        {!user.emailVerified && (
          <div className="flex items-start gap-3 bg-yellow-400/5 border border-yellow-400/20 rounded-2xl p-5">
            <MailWarning className="w-5 h-5 text-yellow-400 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm text-yellow-300 mb-1">Подтвердите email</div>
              <div className="text-xs text-muted-foreground mb-3">
                Мы отправили письмо на <span className="text-foreground font-medium">{user.email}</span>. Перейдите по ссылке в письме, чтобы активировать переводы.
              </div>
              {resendStatus === "sent" ? (
                <span className="text-xs text-green-400">Письмо отправлено — проверьте почту</span>
              ) : resendStatus === "error" ? (
                <span className="text-xs text-red-400">Не удалось отправить. Попробуйте позже.</span>
              ) : (
                <button
                  onClick={handleResendVerification}
                  disabled={resendStatus === "sending"}
                  className="text-xs text-yellow-400 hover:text-yellow-300 transition-colors disabled:opacity-50"
                >
                  {resendStatus === "sending" ? "Отправляем..." : "Отправить письмо повторно"}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Translation quota */}
        <div className="bg-card border border-white/5 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Переводы</h2>
            <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${
              isUnlimited
                ? "bg-primary/10 text-primary border border-primary/20"
                : "bg-white/5 text-muted-foreground border border-white/10"
            }`}>
              {isUnlimited ? "Подписка активна" : "Бесплатный тариф"}
            </span>
          </div>

          {isUnlimited ? (
            <div className="space-y-4">
              <div className="space-y-1">
                <div className="flex items-center gap-3 text-primary">
                  <CheckCircle className="w-5 h-5" />
                  <span className="font-medium">Неограниченное количество переводов</span>
                </div>
                {user.subscriptionExpiresAt && (
                  <p className="text-xs text-muted-foreground pl-8">
                    Активна до{" "}
                    <span className="text-foreground font-medium">
                      {new Date(user.subscriptionExpiresAt).toLocaleDateString("ru-RU", {
                        day: "2-digit", month: "2-digit", year: "2-digit",
                      })}
                    </span>
                  </p>
                )}
              </div>

              <div className="border-t border-white/5 pt-4">
                <label className="flex items-center justify-between gap-4 cursor-pointer select-none">
                  <div className="flex items-center gap-2.5">
                    <RefreshCw className={`w-4 h-4 shrink-0 ${autoRenew ? "text-primary" : "text-muted-foreground"}`} />
                    <div>
                      <div className="text-sm font-medium">Автопродление</div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {autoRenew
                          ? "Подписка продлится автоматически. Отключите, чтобы не списывать деньги."
                          : "Включите, чтобы подписка продлялась автоматически каждый месяц."}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => !togglingAutoRenew && toggleAutoRenew(!autoRenew)}
                    disabled={togglingAutoRenew}
                    className={`relative w-11 h-6 rounded-full transition-colors shrink-0 disabled:opacity-50 ${
                      autoRenew ? "bg-primary" : "bg-white/10"
                    }`}
                    aria-label="Переключить автопродление"
                  >
                    <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${
                      autoRenew ? "left-6" : "left-1"
                    }`} />
                  </button>
                </label>
              </div>
            </div>
          ) : (
            <>
              <div>
                <div className="flex justify-between text-sm mb-2">
                  <span className="text-muted-foreground">Использовано</span>
                  <span className="font-medium">{used} / {limit}</span>
                </div>
                <div className="h-2 bg-white/5 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${
                      percent >= 90 ? "bg-red-400" : percent >= 70 ? "bg-yellow-400" : "bg-primary"
                    }`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                {remaining > 0
                  ? <>Осталось <span className="text-foreground font-medium">{remaining}</span> бесплатных переводов</>
                  : <span className="text-red-400">Лимит бесплатных переводов исчерпан</span>
                }
              </p>
            </>
          )}
        </div>

        {/* Referral program */}
        <div className="bg-card border border-white/5 rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Gift className="w-4.5 h-4.5 text-primary" />
              <h2 className="font-semibold">Реферальная программа</h2>
            </div>
            {pointsData && pointsData.balance > 0 && (
              <span className="text-sm font-semibold text-primary">
                {pointsData.balance} ₽ баллами
              </span>
            )}
          </div>

          {/* Referral link */}
          {referralUrl && (
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">Ваша ссылка приглашения</div>
              <div className="flex gap-2">
                <div className="flex-1 h-9 px-3 rounded-lg bg-background border border-white/10 text-xs flex items-center text-muted-foreground font-mono truncate select-all">
                  {referralUrl}
                </div>
                <button
                  onClick={copyReferralLink}
                  className="h-9 px-3 rounded-lg bg-white/8 border border-white/10 hover:bg-white/12 transition-colors flex items-center gap-1.5 text-xs font-medium shrink-0"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {copied ? "Скопировано" : "Копировать"}
                </button>
              </div>
            </div>
          )}

          {/* Stats */}
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-background rounded-xl p-3 text-center border border-white/5">
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <Users className="w-3.5 h-3.5 text-muted-foreground" />
              </div>
              <div className="text-xl font-bold">{pointsData?.referralCount ?? 0}</div>
              <div className="text-xs text-muted-foreground mt-0.5">Приглашено</div>
            </div>
            <div className="bg-background rounded-xl p-3 text-center border border-white/5">
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <span className="text-xs text-muted-foreground">всего</span>
              </div>
              <div className="text-xl font-bold">{pointsData?.totalEarned ?? 0}</div>
              <div className="text-xs text-muted-foreground mt-0.5">Заработано ₽</div>
            </div>
            <div className="bg-background rounded-xl p-3 text-center border border-white/5">
              <div className="flex items-center justify-center gap-1.5 mb-1">
                <span className="text-xs text-primary">доступно</span>
              </div>
              <div className="text-xl font-bold text-primary">{pointsData?.balance ?? 0}</div>
              <div className="text-xs text-muted-foreground mt-0.5">Баланс ₽</div>
            </div>
          </div>

          <p className="text-xs text-muted-foreground">
            Приглашайте друзей — за каждый их платёж вы получаете 20% баллами. 1 балл = 1 ₽, тратите на подписку.
          </p>
        </div>

        {/* Subscription plans */}
        <div className="space-y-3">
          <h2 className="font-semibold">{isUnlimited ? "Продлить подписку сейчас" : "Выберите тариф"}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

            {/* Monthly */}
            <div className="bg-[#0A0A0F] border border-white/10 rounded-2xl p-5 flex flex-col gap-4">
              <div>
                <div className="text-sm text-muted-foreground mb-1">На месяц</div>
                <div className="text-2xl font-bold">290 <span className="text-base font-normal text-muted-foreground">₽</span></div>
                <div className="text-xs text-muted-foreground mt-0.5">290 ₽/мес · без обязательств</div>
              </div>
              {payUnavailable ? (
                <button disabled className="h-10 rounded-lg bg-white/5 text-sm font-medium opacity-60 cursor-not-allowed">
                  Скоро
                </button>
              ) : (
                <button
                  onClick={() => openPayFlow("monthly")}
                  disabled={payingPlan !== null || activating}
                  className="h-10 rounded-lg bg-white/10 border border-white/15 text-sm font-semibold hover:bg-white/15 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                >
                  {payingPlan === "monthly" ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : "Оплатить"}
                </button>
              )}
            </div>

            {/* Annual */}
            <div className="bg-[#0A0A0F] border border-primary/40 rounded-2xl p-5 flex flex-col gap-4 shadow-[0_0_30px_-10px_rgba(0,240,255,0.12)]">
              <div>
                <div className="flex items-center gap-2 mb-1">
                  <div className="text-sm text-muted-foreground">На год</div>
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/25">
                    2 месяца бесплатно
                  </span>
                </div>
                <div className="text-2xl font-bold">2 900 <span className="text-base font-normal text-muted-foreground">₽</span></div>
                <div className="text-xs text-muted-foreground mt-0.5">241 ₽/мес · вместо 3 480 ₽</div>
              </div>
              {payUnavailable ? (
                <button disabled className="h-10 rounded-lg bg-primary/40 text-primary-foreground text-sm font-medium opacity-60 cursor-not-allowed">
                  Скоро
                </button>
              ) : (
                <button
                  onClick={() => openPayFlow("annual")}
                  disabled={payingPlan !== null || activating}
                  className="h-10 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center"
                >
                  {payingPlan === "annual" ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : "Оплатить"}
                </button>
              )}
            </div>
          </div>

          {payError && (
            <p className="text-center text-xs text-red-400">{payError}</p>
          )}
          {!payUnavailable && !payError && (
            <p className="text-center text-xs text-muted-foreground">
              Безопасная оплата через Т-Банк Эквайринг
            </p>
          )}
          {payUnavailable && (
            <p className="text-center text-xs text-muted-foreground">
              Подключаем Т-Банк Эквайринг — скоро откроем оплату
            </p>
          )}
        </div>

        {/* Admin panel link */}
        {user.isAdmin && (
          <a
            href="/admin"
            className="flex items-center gap-3 bg-card border border-primary/20 rounded-2xl p-5 hover:border-primary/50 transition-colors group"
          >
            <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5 text-primary" />
            </div>
            <div className="flex-1">
              <div className="font-semibold text-sm">Админка</div>
              <div className="text-xs text-muted-foreground mt-0.5">Пользователи, статистика, управление</div>
            </div>
            <span className="text-muted-foreground text-sm group-hover:text-foreground transition-colors">→</span>
          </a>
        )}

        {/* Support */}
        <a
          href="https://t.me/zipromt?direct"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-3 bg-card border border-white/5 rounded-2xl p-5 hover:border-white/15 transition-colors group"
        >
          <div className="w-9 h-9 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
            <MessageCircle className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
          </div>
          <div className="flex-1">
            <div className="font-semibold text-sm">Поддержка</div>
            <div className="text-xs text-muted-foreground mt-0.5">Написать в Telegram — ответим быстро</div>
          </div>
          <span className="text-muted-foreground text-sm group-hover:text-foreground transition-colors">→</span>
        </a>

        {/* Extension install hint */}
        <div className="bg-card border border-white/5 rounded-2xl p-6">
          <h2 className="font-semibold mb-2">Установить расширение</h2>
          <p className="text-sm text-muted-foreground mb-4">
            Скачайте расширение для браузера и войдите в аккаунт, чтобы начать переводить промты.
          </p>
          <button
            disabled
            className="h-10 px-5 rounded-lg bg-white/5 border border-white/10 text-sm font-medium opacity-60 cursor-not-allowed"
          >
            Скоро в Chrome Web Store
          </button>
        </div>
      </main>
    </div>
  );
}
