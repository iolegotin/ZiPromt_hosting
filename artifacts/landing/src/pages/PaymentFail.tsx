import { useEffect } from "react";
import { useLocation } from "wouter";
import { XCircle, Zap } from "lucide-react";

export default function PaymentFail() {
  const [, setLocation] = useLocation();

  useEffect(() => {
    // Payment failed — discard the predicted expiry stored before the redirect so
    // it doesn't show as a stale date if the user retries and lands on PaymentSuccess.
    sessionStorage.removeItem("pendingSubscriptionExpiresAt");
  }, []);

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
            <div className="w-20 h-20 rounded-full bg-red-400/10 border border-red-400/30 flex items-center justify-center">
              <XCircle className="w-10 h-10 text-red-400" />
            </div>
          </div>

          <div className="space-y-2">
            <h1 className="text-2xl font-bold">Платёж не прошёл</h1>
            <p className="text-muted-foreground">
              Что-то пошло не так. Попробуйте ещё раз или обратитесь в поддержку.
            </p>
          </div>

          <div className="flex flex-col gap-3">
            <button
              onClick={() => setLocation("/dashboard")}
              className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:bg-primary/90 transition-colors"
            >
              Попробовать снова
            </button>
            <button
              onClick={() => setLocation("/")}
              className="w-full h-11 rounded-lg bg-white/5 border border-white/10 text-sm font-medium hover:bg-white/10 transition-colors"
            >
              На главную
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
