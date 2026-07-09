import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { Zap, CheckCircle, XCircle, Loader } from "lucide-react";
import { apiFetch } from "@/lib/api";

type Status = "loading" | "success" | "already" | "error";

export default function VerifyEmail() {
  const [status, setStatus] = useState<Status>("loading");
  const [errorMsg, setErrorMsg] = useState("");
  const [, setLocation] = useLocation();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token");
    if (!token) {
      setStatus("error");
      setErrorMsg("Токен не найден в ссылке.");
      return;
    }
    apiFetch(`/auth/verify-email?token=${token}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) {
          setStatus("error");
          setErrorMsg(data.error ?? "Ошибка верификации");
        } else if (data.alreadyVerified) {
          setStatus("already");
        } else {
          setStatus("success");
        }
      })
      .catch(() => {
        setStatus("error");
        setErrorMsg("Не удалось подключиться к серверу.");
      });
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center px-4">
      <div className="w-full max-w-md">
        <a href="/" className="flex items-center gap-2 justify-center mb-8">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
            <Zap className="w-4 h-4 text-primary" />
          </div>
          <span className="font-bold tracking-tight text-lg">PromptTranslate</span>
        </a>

        <div className="bg-card border border-white/5 rounded-2xl p-8 text-center">
          {status === "loading" && (
            <>
              <Loader className="w-10 h-10 text-primary mx-auto mb-4 animate-spin" />
              <h1 className="text-xl font-bold mb-2">Проверяем ссылку...</h1>
              <p className="text-muted-foreground text-sm">Пожалуйста, подождите</p>
            </>
          )}

          {status === "success" && (
            <>
              <CheckCircle className="w-12 h-12 text-green-400 mx-auto mb-4" />
              <h1 className="text-xl font-bold mb-2">Email подтверждён</h1>
              <p className="text-muted-foreground text-sm mb-6">
                Аккаунт активирован. Теперь вы можете использовать все 150 бесплатных переводов.
              </p>
              <button
                onClick={() => setLocation("/dashboard")}
                className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all"
              >
                Перейти в личный кабинет
              </button>
            </>
          )}

          {status === "already" && (
            <>
              <CheckCircle className="w-12 h-12 text-primary mx-auto mb-4" />
              <h1 className="text-xl font-bold mb-2">Email уже подтверждён</h1>
              <p className="text-muted-foreground text-sm mb-6">
                Ваш аккаунт уже активирован.
              </p>
              <button
                onClick={() => setLocation("/dashboard")}
                className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all"
              >
                Перейти в личный кабинет
              </button>
            </>
          )}

          {status === "error" && (
            <>
              <XCircle className="w-12 h-12 text-red-400 mx-auto mb-4" />
              <h1 className="text-xl font-bold mb-2">Ссылка недействительна</h1>
              <p className="text-muted-foreground text-sm mb-6">
                {errorMsg || "Ссылка устарела или уже была использована."}
              </p>
              <button
                onClick={() => setLocation("/dashboard")}
                className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all"
              >
                В личный кабинет
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
