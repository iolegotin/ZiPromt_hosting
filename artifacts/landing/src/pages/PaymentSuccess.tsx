import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { CheckCircle, Zap } from "lucide-react";

/** Poll /auth/me up to this many times after the initial fetch, waiting for the
 *  webhook-driven subscription update to propagate. 5 × 3 s = 15 s max. */
const MAX_EXTRA_POLLS = 5;
const POLL_INTERVAL_MS = 3_000;

export default function PaymentSuccess() {
  const { user, refetch } = useAuth();
  const [, setLocation] = useLocation();

  // Read the predicted expiry date stored by Dashboard before the payment redirect.
  // It is computed as trial_end + plan_days (not now + plan_days) so trial users
  // see the correct date immediately, before the webhook updates /auth/me.
  const [predictedExpiresAt] = useState<string | null>(() =>
    sessionStorage.getItem("pendingSubscriptionExpiresAt"),
  );

  // Read the promo discount price stored by Dashboard when a promo code was active.
  // We keep it in sessionStorage so Dashboard can also show a banner when the user
  // clicks "Перейти в личный кабинет". We do NOT clear it here.
  const [promoDiscountPrice] = useState<string | null>(() =>
    sessionStorage.getItem("pendingPromoDiscountPrice"),
  );

  // Track how many extra polls we have fired after the initial fetch.
  const [pollCount, setPollCount] = useState(0);

  // Server has converged once its reported expiresAt is at or beyond the predicted date.
  // If there is no predicted date (direct navigation, not coming from a payment), treat
  // the server as already converged whenever it has any subscriptionExpiresAt.
  const serverConverged =
    !!user?.subscriptionExpiresAt &&
    (!predictedExpiresAt ||
      new Date(user.subscriptionExpiresAt) >= new Date(predictedExpiresAt));

  // Initial fetch on mount — useAuth starts with whatever the JWT cached.
  useEffect(() => {
    refetch();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep polling until the subscription is confirmed updated on the server, or until
  // we hit the retry limit (after which we fall through to whatever the server returned).
  useEffect(() => {
    if (serverConverged) return;
    if (!predictedExpiresAt) return; // no pending prediction — no need to poll
    if (pollCount >= MAX_EXTRA_POLLS) return;

    const timer = setTimeout(() => {
      refetch().then(() => setPollCount((n) => n + 1));
    }, POLL_INTERVAL_MS);
    return () => clearTimeout(timer);
  }, [serverConverged, pollCount, predictedExpiresAt, refetch]);

  // Clear sessionStorage only after the server confirms a date >= predictedExpiresAt.
  // Clearing unconditionally after the first refetch would erase the fallback too early,
  // before the webhook has had time to update the subscription.
  useEffect(() => {
    if (serverConverged && predictedExpiresAt) {
      sessionStorage.removeItem("pendingSubscriptionExpiresAt");
    }
  }, [serverConverged, predictedExpiresAt]);

  // Prefer the server-confirmed date once it reflects the new subscription;
  // otherwise show the predicted date (trial_end + days) so trial users see the
  // correct expiry immediately, without waiting for the webhook.
  const displayDate = serverConverged
    ? user!.subscriptionExpiresAt!
    : predictedExpiresAt;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center">
          <a href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">ZiPromt</span>
          </a>
        </div>
      </nav>

      <main className="flex-1 flex items-center justify-center px-6 py-16">
        <div className="max-w-md w-full text-center space-y-6">
          <div className="flex justify-center">
            <div className="w-20 h-20 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center">
              <CheckCircle className="w-10 h-10 text-primary" />
            </div>
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-bold">Оплата прошла успешно</h1>
            <p className="text-muted-foreground">
              Подписка активирована. Теперь вам доступны неограниченные переводы.
            </p>
          </div>

          {displayDate && (
            <div className="bg-card border border-white/5 rounded-xl px-5 py-4 text-sm space-y-2">
              <div>
                <span className="text-muted-foreground">Подписка активна до </span>
                <span className="font-semibold text-foreground">
                  {new Date(displayDate).toLocaleDateString("ru-RU", {
                    day: "2-digit",
                    month: "long",
                    year: "numeric",
                  })}
                </span>
              </div>
              {promoDiscountPrice && (
                <div className="border-t border-white/5 pt-2">
                  <span className="text-muted-foreground">Оплачено по промо-цене </span>
                  <span className="font-semibold text-emerald-400">{promoDiscountPrice} ₽</span>
                </div>
              )}
            </div>
          )}

          {!displayDate && promoDiscountPrice && (
            <div className="bg-card border border-white/5 rounded-xl px-5 py-4 text-sm">
              <span className="text-muted-foreground">Оплачено по промо-цене </span>
              <span className="font-semibold text-emerald-400">{promoDiscountPrice} ₽</span>
            </div>
          )}

          <button
            onClick={() => setLocation("/dashboard")}
            className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors"
          >
            Перейти в личный кабинет
          </button>
        </div>
      </main>
    </div>
  );
}
