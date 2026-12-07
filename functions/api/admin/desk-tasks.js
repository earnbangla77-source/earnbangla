// functions/api/admin/desk-tasks.js
// Office Desk tasks: list, create/edit, pause/resume, delete.
import { requireAdmin } from "../../_lib/admin-auth.js";
import { newId } from "../../_lib/auth.js";
import { deskJson, deskError, readBody } from "../../_lib/desk.js";

const STATUSES = ["active", "paused"];

function mapRow(r) {
  return {
    id: r.id,
    title: r.title,
    description: r.description || "",
    linkTemplate: r.link_template,
    rewardCoins: r.reward_coins,
    status: r.status,
    sortOrder: r.sort_order,
    createdAt: r.created_at,
  };
}

export async function onRequestGet(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    const { results } = await context.env.DB
      .prepare("SELECT * FROM desk_tasks ORDER BY sort_order ASC, created_at DESC")
      .all();
    return deskJson({ tasks: (results || []).map(mapRow) });
  } catch (err) {
    console.error("admin/desk-tasks GET error:", err);
    return deskError("Server error", 500);
  }
}

export async function onRequestPost(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    const db = context.env.DB;
    const b = await readBody(context.request);
    const action = b.action;

    if (action === "delete" || action === "status") {
      if (typeof b.id !== "string" || !b.id) return deskError("Missing task id.");
      if (action === "delete") {
        await db.prepare("DELETE FROM desk_tasks WHERE id = ?").bind(b.id).run();
        return deskJson({ ok: true });
      }
      if (!STATUSES.includes(b.status)) return deskError("Invalid status.");
      const r = await db.prepare("UPDATE desk_tasks SET status = ? WHERE id = ?").bind(b.status, b.id).run();
      if (!r.meta || r.meta.changes === 0) return deskError("Task not found.", 404);
      return deskJson({ ok: true });
    }

    if (action !== "save") return deskError("Unknown action.");

    // ---- validate (create or edit) ----
    const title = typeof b.title === "string" ? b.title.trim() : "";
    if (!title || title.length > 120) return deskError("Title is required (max 120 characters).");

    const description = typeof b.description === "string" ? b.description.trim() : "";
    if (description.length > 500) return deskError("Description is too long (max 500 characters).");

    const link = typeof b.linkTemplate === "string" ? b.linkTemplate.trim() : "";
    if (!link.startsWith("https://") || !link.includes("{user_id}") || link.length > 1000) {
      return deskError("Link must start with https:// and contain {user_id}.");
    }

    let reward = null;
    if (b.rewardCoins !== "" && b.rewardCoins != null) {
      reward = Number(b.rewardCoins);
      if (!Number.isInteger(reward) || reward < 0 || reward > 100000000) {
        return deskError("Reward must be a whole number of coins (0 or more).");
      }
    }

    const status = STATUSES.includes(b.status) ? b.status : "active";
    let sortOrder = parseInt(b.sortOrder, 10);
    if (!Number.isFinite(sortOrder)) sortOrder = 0;

    if (typeof b.id === "string" && b.id) {
      const r = await db
        .prepare(
          `UPDATE desk_tasks
           SET title = ?, description = ?, link_template = ?, reward_coins = ?, status = ?, sort_order = ?
           WHERE id = ?`
        )
        .bind(title, description, link, reward, status, sortOrder, b.id)
        .run();
      if (!r.meta || r.meta.changes === 0) return deskError("Task not found.", 404);
      return deskJson({ ok: true, id: b.id });
    }

    const id = newId();
    await db
      .prepare(
        `INSERT INTO desk_tasks (id, title, description, link_template, reward_coins, status, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(id, title, description, link, reward, status, sortOrder, Date.now())
      .run();
    return deskJson({ ok: true, id });
  } catch (err) {
    console.error("admin/desk-tasks POST error:", err);
    return deskError("Server error", 500);
  }
}
