import { Link } from "wouter";
import { ArrowLeft, ArrowLeftRight } from "lucide-react";

export default function Requisites() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="border-b border-white/5 bg-background/80 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2" data-testid="link-home">
            <div className="w-8 h-8 rounded bg-primary/20 flex items-center justify-center border border-primary/30">
              <ArrowLeftRight className="w-4 h-4 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-lg">ZiPromt</span>
          </Link>
          <Link
            href="/"
            className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            data-testid="link-back"
          >
            <ArrowLeft className="w-4 h-4" />
            На главную
          </Link>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-6 py-16 md:py-24">
        <h1 className="text-3xl md:text-4xl font-bold mb-10 tracking-tight" data-testid="text-page-title">
          Реквизиты
        </h1>

        <div className="rounded-2xl border border-white/5 bg-card overflow-hidden">
          <dl>
            {[
              { label: "Название организации", value: "Индивидуальный предприниматель Леготин Илья Олегович" },
              { label: "Юридический адрес", value: "613050, Россия, Кировская обл., г. Кирово-Чепецк, пр-кт Россия, д. 32, кв. 131" },
              { label: "ИНН", value: "431209660057" },
              { label: "ОГРНИП", value: "326430000045414" },
              { label: "Расчётный счёт", value: "40802810900009859025" },
              { label: "Банк", value: "АО «ТБанк»" },
              { label: "ИНН банка", value: "7710140679" },
              { label: "БИК банка", value: "044525974" },
              { label: "Корреспондентский счёт", value: "30101810145250000974" },
              { label: "Юридический адрес банка", value: "127287, г. Москва, ул. Хуторская 2-я, д. 38А, стр. 26" },
            ].map((item, i) => (
              <div
                key={item.label}
                className={`grid grid-cols-1 sm:grid-cols-[240px_1fr] gap-1 sm:gap-6 px-6 py-5 ${
                  i !== 0 ? "border-t border-white/5" : ""
                }`}
              >
                <dt className="text-sm text-muted-foreground font-mono uppercase tracking-wide">{item.label}</dt>
                <dd className="text-base font-medium" data-testid={`text-requisite-${item.label.toLowerCase()}`}>
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <p className="text-sm text-muted-foreground mt-8 leading-relaxed">
          Индивидуальный предприниматель, зарегистрированный в соответствии с законодательством Российской Федерации.
        </p>
      </main>
    </div>
  );
}
