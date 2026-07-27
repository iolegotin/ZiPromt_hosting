import { useEffect, useState } from "react";
import { Link } from "wouter";
import { apiFetch } from "@/lib/api";
import { Calendar, ArrowRight, Zap } from "lucide-react";

interface PostCard {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImage: string | null;
  publishedAt: string | null;
  createdAt: string;
}

function formatDate(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
}

export default function Blog() {
  const [posts, setPosts] = useState<PostCard[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch("/blog/posts")
      .then(r => r.json())
      .then(d => { if (Array.isArray(d.posts)) setPosts(d.posts); })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Nav */}
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">ZiPromt</span>
          </Link>
          <Link href="/dashboard" className="text-sm text-muted-foreground hover:text-foreground transition-colors">
            Личный кабинет
          </Link>
        </div>
      </nav>

      <main className="max-w-4xl mx-auto px-6 py-14">
        <div className="mb-12">
          <h1 className="text-3xl font-bold tracking-tight mb-3">Блог</h1>
          <p className="text-muted-foreground">Советы по работе с AI, обновления ZiPromt и всё об оптимизации промтов</p>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="rounded-2xl bg-white/[0.03] border border-white/5 overflow-hidden animate-pulse">
                <div className="aspect-[16/9] bg-white/5" />
                <div className="p-5 space-y-3">
                  <div className="h-4 bg-white/5 rounded w-1/3" />
                  <div className="h-5 bg-white/5 rounded w-3/4" />
                  <div className="h-4 bg-white/5 rounded w-full" />
                  <div className="h-4 bg-white/5 rounded w-2/3" />
                </div>
              </div>
            ))}
          </div>
        ) : posts.length === 0 ? (
          <div className="text-center py-24 text-muted-foreground">
            <p className="text-lg mb-2">Статьи скоро появятся</p>
            <p className="text-sm">Следите за обновлениями</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {posts.map((post, idx) => (
              <Link key={post.id} href={`/blog/${post.slug}`}>
                <article className={`group rounded-2xl bg-white/[0.03] border border-white/5 overflow-hidden hover:border-white/10 hover:bg-white/[0.05] transition-all cursor-pointer ${idx === 0 ? "md:col-span-2" : ""}`}>
                  {post.coverImage && (
                    <div className={`overflow-hidden ${idx === 0 ? "aspect-[21/9]" : "aspect-[16/9]"}`}>
                      <img
                        src={post.coverImage}
                        alt={post.title}
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-500"
                      />
                    </div>
                  )}
                  <div className={`p-5 ${idx === 0 ? "md:p-7" : ""}`}>
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-3">
                      <Calendar className="w-3 h-3" />
                      {formatDate(post.publishedAt ?? post.createdAt)}
                    </div>
                    <h2 className={`font-bold tracking-tight mb-2 group-hover:text-primary transition-colors ${idx === 0 ? "text-xl md:text-2xl" : "text-base"}`}>
                      {post.title}
                    </h2>
                    {post.excerpt && (
                      <p className="text-sm text-muted-foreground line-clamp-3 mb-4">{post.excerpt}</p>
                    )}
                    <span className="inline-flex items-center gap-1 text-xs text-primary font-medium">
                      Читать <ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </article>
              </Link>
            ))}
          </div>
        )}
      </main>

      <footer className="border-t border-white/5 py-8 px-6 mt-16">
        <div className="max-w-4xl mx-auto flex flex-wrap gap-4 items-center justify-between text-xs text-muted-foreground">
          <span>© {new Date().getFullYear()} ZiPromt</span>
          <div className="flex gap-4">
            <Link href="/privacy" className="hover:text-foreground transition-colors">Политика</Link>
            <Link href="/terms" className="hover:text-foreground transition-colors">Условия</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
