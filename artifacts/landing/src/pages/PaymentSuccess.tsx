import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { CheckCircle, Zap } from "lucide-react";

export default function PaymentSuccess() {
  const { user, refetch } = useAuth();
  const [, setLocation] = useLocation();
  const [refreshed, setRefreshed] = useState(false);

  useEffect(() => {
    refetch().then(() => setRefreshed(true));
  }, [refetch]);

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center">
          <a href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">OneClickGPT</span>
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

          {refreshed && user?.subscriptionExpiresAt && (
            <div className="bg-card border border-white/5 rounded-xl px-5 py-4 text-sm">
              <span className="text-muted-foreground">Подписка активна до </span>
              <span className="font-semibold text-foreground">
                {new Date(user.subscriptionExpiresAt).toLocaleDateString("ru-RU", {
                  day: "2-digit",
                  month: "long",
                  year: "numeric",
                })}
              </span>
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
