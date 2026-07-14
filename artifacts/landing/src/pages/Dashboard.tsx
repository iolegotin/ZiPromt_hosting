import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiFetch } from "@/lib/api";
import { Zap, LogOut, CheckCircle, ShieldCheck, MailWarning, RefreshCw, MessageCircle, Gauge } from "lucide-react";

export default function Dashboard() {
  const { user, isLoading, isAuthenticated, logout } = useAuth();
  const [, setLocation] = useLocation();
  const [resendStatus, setResendStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [payingPlan, setPayingPlan] = useState<"monthly" | "annual" | null>(null);
  const [payError, setPayError] = useState("");
  const [payUnavailable, setPayUnavailable] = useState(false);
  const [autoRenew, setAutoRenew] = useState(false);
  const [togglingAutoRenew, setTogglingAutoRenew] = useState(false);
  const [priceMonthly, setPriceMonthly] = useState("290");
  const [priceAnnual, setPriceAnnual] = useState("2900");
  const [pricePerMonthAnnual, setPricePerMonthAnnual] = useState("241");

  useEffect(() => {
    if (user) setAutoRenew(user.autoRenew ?? false);
  }, [user]);

  useEffect(() => {
    apiFetch("/settings/public")
      .then((r) => r.json())
      .then((d) => {
        if (d.subscriptionPriceRub) setPriceMonthly(d.subscriptionPriceRub);
        if (d.subscriptionPriceAnnualRub) setPriceAnnual(d.subscriptionPriceAnnualRub);
        if (d.subscriptionPricePerMonthAnnualRub) setPricePerMonthAnnual(d.subscriptionPricePerMonthAnnualRub);
      })
      .catch(() => {});
  }, []);

  async function handleResendVerification() {
    setResendStatus("sending");
    try {
      const res = await apiFetch("/auth/resend-verification", { method: "POST" });
      setResendStatus(res.ok ? "sent" : "error");
    } catch {
      setResendStatus("error");
    }
  }

  async function handlePay(plan: "monthly" | "annual") {
    setPayingPlan(plan);
    setPayError("");
    try {
      const base = window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, "");
      const res = await apiFetch("/payments/init", {
        method: "POST",
        body: JSON.stringify({
          plan,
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

  return (
    <div className="min-h-screen bg-background text-foreground">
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
              href="https://telegram.me/zipromt?direct"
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

        {/* Subscription plans */}
        <div className="space-y-3">
            <h2 className="font-semibold">{isUnlimited ? "Продлить подписку сейчас" : "Выберите тариф"}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

              {/* Monthly */}
              <div className="bg-[#0A0A0F] border border-white/10 rounded-2xl p-5 flex flex-col gap-4">
                <div>
                  <div className="text-sm text-muted-foreground mb-1">На месяц</div>
                  <div className="text-2xl font-bold">{priceMonthly} <span className="text-base font-normal text-muted-foreground">₽</span></div>
                  <div className="text-xs text-muted-foreground mt-0.5">{priceMonthly} ₽/мес</div>
                </div>
                {payUnavailable ? (
                  <button disabled className="h-10 rounded-lg bg-white/5 text-sm font-medium opacity-60 cursor-not-allowed">
                    Скоро
                  </button>
                ) : (
                  <button
                    onClick={() => handlePay("monthly")}
                    disabled={payingPlan !== null}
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
                  <div className="text-2xl font-bold">{Number(priceAnnual).toLocaleString("ru-RU")} <span className="text-base font-normal text-muted-foreground">₽</span></div>
                  <div className="text-xs text-muted-foreground mt-0.5">{pricePerMonthAnnual} ₽/мес</div>
                </div>
                {payUnavailable ? (
                  <button disabled className="h-10 rounded-lg bg-primary/40 text-primary-foreground text-sm font-medium opacity-60 cursor-not-allowed">
                    Скоро
                  </button>
                ) : (
                  <button
                    onClick={() => handlePay("annual")}
                    disabled={payingPlan !== null}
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
          href="https://telegram.me/zipromt?direct"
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

        {/* Optimize modes info */}
        <div className="bg-card border border-white/5 rounded-2xl p-6">
          <div className="flex items-center gap-2 mb-4">
            <Gauge className="w-4 h-4 text-primary" />
            <h2 className="font-semibold">Режимы оптимизации промтов</h2>
          </div>
          <div className="space-y-3">
            <div className="flex items-start gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/5">
              <div className="w-14 shrink-0 pt-0.5">
                <span className="text-xs font-bold px-2 py-0.5 rounded bg-white/10 text-muted-foreground">Fast</span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Локальная очистка: убирает слова-паразиты, нормализует пробелы и кавычки. Работает мгновенно и не расходует лимит AI.
              </p>
            </div>
            <div className="flex items-start gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/5">
              <div className="w-14 shrink-0 pt-0.5">
                <span className="text-xs font-bold px-2 py-0.5 rounded bg-primary/15 text-primary border border-primary/20">Smart</span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Умный режим: для коротких промтов — быстрая очистка, для длинных и сложных (от 100 слов или 3+ абзацев) — DeepSeek оптимизирует и переводит за один вызов.
              </p>
            </div>
            <div className="flex items-start gap-3 p-3 rounded-xl bg-white/[0.03] border border-white/5">
              <div className="w-14 shrink-0 pt-0.5">
                <span className="text-xs font-bold px-2 py-0.5 rounded bg-violet-500/15 text-violet-400 border border-violet-500/20">Max</span>
              </div>
              <p className="text-xs text-muted-foreground leading-relaxed">
                Максимум: DeepSeek глубоко оптимизирует любой промт — убирает повторы и размытые формулировки, переводит на английский за один запрос.
              </p>
            </div>
          </div>
          <p className="text-xs text-muted-foreground mt-3">
            Режим выбирается в попапе расширения. Smart и Max требуют активного аккаунта.
          </p>
        </div>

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
