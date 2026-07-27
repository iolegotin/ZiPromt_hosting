import { useEffect, useState } from "react";
import { Link, useParams } from "wouter";
import { apiFetch } from "@/lib/api";
import { Calendar, ArrowLeft, Zap } from "lucide-react";

interface Post {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  content: string;
  coverImage: string | null;
  publishedAt: string | null;
  createdAt: string;
}

function formatDate(iso: string | null) {
  if (!iso) return "";
  return new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });
}

// Minimal markdown renderer (bold, italic, headings, links, images, code, lists, paragraphs)
function renderMarkdown(md: string): string {
  let html = md
    // Escape HTML
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    // Code blocks ```
    .replace(/```[\s\S]*?```/g, (m) => `<pre class="md-code"><code>${m.slice(3, -3).trim()}</code></pre>`)
    // Headings
    .replace(/^#{4} (.+)$/gm, "<h4>$1</h4>")
    .replace(/^#{3} (.+)$/gm, "<h3>$1</h3>")
    .replace(/^#{2} (.+)$/gm, "<h2>$1</h2>")
    .replace(/^# (.+)$/gm, "<h1>$1</h1>")
    // HR
    .replace(/^---$/gm, "<hr/>")
    // Images (before links)
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img src="$2" alt="$1" class="md-img" />')
    // Links
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" class="md-link" target="_blank" rel="noopener">$1</a>')
    // Bold
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    // Italic
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    // Inline code
    .replace(/`([^`]+)`/g, '<code class="md-inline-code">$1</code>')
    // Unordered list items
    .replace(/^\s*[-*+] (.+)$/gm, "<li>$1</li>")
    // Ordered list items
    .replace(/^\s*\d+\. (.+)$/gm, "<li>$1</li>")
    // Wrap consecutive <li> in <ul>
    .replace(/(<li>[\s\S]*?<\/li>)(\n<li>[\s\S]*?<\/li>)*/g, (m) => `<ul>${m}</ul>`)
    // Paragraphs: blank-line-separated blocks not already wrapped
    .split(/\n\n+/)
    .map(block => {
      const t = block.trim();
      if (!t) return "";
      if (/^<(h[1-4]|ul|ol|pre|hr|img)/.test(t)) return t;
      return `<p>${t.replace(/\n/g, "<br/>")}</p>`;
    })
    .join("\n");
  return html;
}

export default function BlogPost() {
  const params = useParams<{ slug: string }>();
  const [post, setPost] = useState<Post | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    setLoading(true);
    setNotFound(false);
    apiFetch(`/blog/posts/${params.slug}`)
      .then(async r => {
        if (r.status === 404) { setNotFound(true); return; }
        const d = await r.json();
        if (d.post) setPost(d.post);
      })
      .catch(() => setNotFound(true))
      .finally(() => setLoading(false));
  }, [params.slug]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Nav */}
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">ZiPromt</span>
          </Link>
          <Link href="/blog" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="w-3.5 h-3.5" /> Все статьи
          </Link>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-6 py-12">
        {loading && (
          <div className="space-y-6 animate-pulse">
            <div className="h-8 bg-white/5 rounded w-2/3" />
            <div className="aspect-[16/9] bg-white/5 rounded-2xl" />
            <div className="space-y-3">
              {[...Array(6)].map((_, i) => <div key={i} className="h-4 bg-white/5 rounded" style={{ width: `${70 + Math.random() * 30}%` }} />)}
            </div>
          </div>
        )}

        {notFound && !loading && (
          <div className="text-center py-24 text-muted-foreground">
            <p className="text-lg mb-4">Статья не найдена</p>
            <Link href="/blog" className="text-primary hover:underline">← Все статьи</Link>
          </div>
        )}

        {post && !loading && (
          <article>
            {/* Meta */}
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-4">
              <Calendar className="w-3 h-3" />
              {formatDate(post.publishedAt ?? post.createdAt)}
            </div>

            {/* Title */}
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight leading-snug mb-4">
              {post.title}
            </h1>

            {/* Excerpt */}
            {post.excerpt && (
              <p className="text-lg text-muted-foreground border-l-2 border-primary/40 pl-4 mb-8 leading-relaxed">
                {post.excerpt}
              </p>
            )}

            {/* Cover */}
            {post.coverImage && (
              <div className="rounded-2xl overflow-hidden mb-10">
                <img src={post.coverImage} alt={post.title} className="w-full object-cover" />
              </div>
            )}

            {/* Content */}
            <div
              className="prose-blog"
              dangerouslySetInnerHTML={{ __html: renderMarkdown(post.content) }}
            />
          </article>
        )}
      </main>

      <footer className="border-t border-white/5 py-8 px-6 mt-16">
        <div className="max-w-3xl mx-auto flex flex-wrap gap-4 items-center justify-between text-xs text-muted-foreground">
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
