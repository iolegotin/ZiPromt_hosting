import { Router } from "express";
import { db } from "@workspace/db";
import { blogPostsTable } from "@workspace/db";
import { eq, desc, and } from "drizzle-orm";
import { requireAuth, requireAdmin } from "../middlewares/jwtMiddleware.js";

const router = Router();

// ── Public: list published posts ──────────────────────────────────────────
router.get("/blog/posts", async (_req, res) => {
  const posts = await db
    .select({
      id: blogPostsTable.id,
      slug: blogPostsTable.slug,
      title: blogPostsTable.title,
      excerpt: blogPostsTable.excerpt,
      coverImage: blogPostsTable.coverImage,
      publishedAt: blogPostsTable.publishedAt,
      createdAt: blogPostsTable.createdAt,
    })
    .from(blogPostsTable)
    .where(and(eq(blogPostsTable.published, true)))
    .orderBy(desc(blogPostsTable.publishedAt));
  res.json({ posts });
});

// ── Public: single post by slug ───────────────────────────────────────────
router.get("/blog/posts/:slug", async (req, res) => {
  const [post] = await db
    .select()
    .from(blogPostsTable)
    .where(eq(blogPostsTable.slug, req.params.slug))
    .limit(1);

  if (!post || (!post.published)) {
    res.status(404).json({ error: "Не найдено" });
    return;
  }
  res.json({ post });
});

// ── Admin: list all posts (including drafts) ──────────────────────────────
router.get("/admin/blog/posts", requireAuth, requireAdmin, async (_req, res) => {
  const posts = await db
    .select()
    .from(blogPostsTable)
    .orderBy(desc(blogPostsTable.createdAt));
  res.json({ posts });
});

// ── Admin: create post ────────────────────────────────────────────────────
router.post("/admin/blog/posts", requireAuth, requireAdmin, async (req, res) => {
  const { title, slug, excerpt, content, coverImage, published } = req.body ?? {};
  if (!title || !slug) {
    res.status(400).json({ error: "title и slug обязательны" });
    return;
  }
  const cleanSlug = String(slug).toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  try {
    const [post] = await db
      .insert(blogPostsTable)
      .values({
        title: String(title).slice(0, 500),
        slug: cleanSlug,
        excerpt: excerpt ? String(excerpt).slice(0, 500) : null,
        content: content ? String(content) : "",
        coverImage: coverImage ? String(coverImage).slice(0, 1000) : null,
        published: Boolean(published),
        publishedAt: published ? new Date() : null,
      })
      .returning();
    res.json({ post });
  } catch (e: any) {
    if (e?.code === "23505") {
      res.status(409).json({ error: "Slug уже занят" });
    } else {
      throw e;
    }
  }
});

// ── Admin: update post ────────────────────────────────────────────────────
router.put("/admin/blog/posts/:id", requireAuth, requireAdmin, async (req, res) => {
  const { title, slug, excerpt, content, coverImage, published } = req.body ?? {};
  const existing = await db
    .select({ id: blogPostsTable.id, published: blogPostsTable.published, publishedAt: blogPostsTable.publishedAt })
    .from(blogPostsTable)
    .where(eq(blogPostsTable.id, req.params.id))
    .limit(1);
  if (!existing.length) {
    res.status(404).json({ error: "Не найдено" });
    return;
  }
  const wasPublished = existing[0].published;
  const willPublish = Boolean(published);
  const cleanSlug = slug
    ? String(slug).toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "")
    : undefined;
  try {
    const [post] = await db
      .update(blogPostsTable)
      .set({
        ...(title !== undefined && { title: String(title).slice(0, 500) }),
        ...(cleanSlug && { slug: cleanSlug }),
        ...(excerpt !== undefined && { excerpt: excerpt ? String(excerpt).slice(0, 500) : null }),
        ...(content !== undefined && { content: String(content) }),
        ...(coverImage !== undefined && { coverImage: coverImage ? String(coverImage).slice(0, 1000) : null }),
        published: willPublish,
        publishedAt: willPublish && !wasPublished ? new Date() : existing[0].publishedAt,
        updatedAt: new Date(),
      })
      .where(eq(blogPostsTable.id, req.params.id))
      .returning();
    res.json({ post });
  } catch (e: any) {
    if (e?.code === "23505") {
      res.status(409).json({ error: "Slug уже занят" });
    } else {
      throw e;
    }
  }
});

// ── Admin: delete post ────────────────────────────────────────────────────
router.delete("/admin/blog/posts/:id", requireAuth, requireAdmin, async (req, res) => {
  await db.delete(blogPostsTable).where(eq(blogPostsTable.id, req.params.id));
  res.json({ ok: true });
});

export default router;
