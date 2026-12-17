// functions/api/withdraw/request.js
import { getUserFromRequest, publicUser, json, errorJson, newId } from "../../_lib/auth.js";

const VALID_METHODS = ["litecoin", "binance"];
const COINS_PER_DOLLAR = 1667; // payout rate: 1667 coins = $1 (user gets 60%, platform keeps 40%)
const MIN_CENTS = 100;         // $1.00 minimum (1667 coins)

export async function onRequestPost({ request, env }) {
  try {
    const db = env.DB;
    const user = await getUserFromRequest(request, db);
    if (!user) {
      return errorJson("Not signed in.", 401);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return errorJson("Invalid request body.");
    }

    const { method, address, amountUsd: requested } = body || {};

    if (!VALID_METHODS.includes(method)) {
      return errorJson("Invalid withdrawal method.");
    }

    const addressTrimmed = typeof address === "string" ? address.trim() : "";
    if (addressTrimmed.length < 4 || addressTrimmed.length > 200) {
      return errorJson("Please enter a valid withdrawal address.");
    }

    // The client only says how many dollars it wants. Coins are computed here;
    // body.coinsUsed is ignored completely.
    const cents = typeof requested === "number" ? Math.round(requested * 100) : NaN;
    if (!Number.isSafeInteger(cents) || Math.abs(requested * 100 - cents) > 1e-6) {
      return errorJson("Please enter a valid amount.");
    }
    if (cents < MIN_CENTS) {
      return errorJson("Minimum withdrawal is $1.00.");
    }

    const amountUsd = cents / 100;
    const coinsNeeded = Math.ceil((cents * COINS_PER_DOLLAR) / 100); // whole coins, rounded up

    const id = newId();
    const now = Date.now();

    // One transaction: the row is created and the coins are deducted together,
    // and only if the balance is still enough.
    const [, updateResult] = await db.batch([
      db
        .prepare(
          "INSERT INTO withdrawals (id, user_id, method, address, amount_usd, coins_used, status, created_at) SELECT ?, id, ?, ?, ?, ?, 'pending', ? FROM users WHERE id = ? AND coins >= ?"
        )
        .bind(id, method, addressTrimmed, amountUsd, coinsNeeded, now, user.id, coinsNeeded),
      db
        .prepare("UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?")
        .bind(coinsNeeded, user.id, coinsNeeded),
    ]);

    if (!updateResult.meta || updateResult.meta.changes === 0) {
      return errorJson("You don't have enough coins for this withdrawal.");
    }

    const updatedUser = await db
      .prepare("SELECT * FROM users WHERE id = ?")
      .bind(user.id)
      .first();

    return json({
      user: publicUser(updatedUser),
      withdrawal: {
        id,
        method,
        address: addressTrimmed,
        amountUsd,
        coinsUsed: coinsNeeded,
        status: "pending",
        createdAt: now,
      },
    });
  } catch (err) {
    console.error("withdraw/request POST error:", err);
    return errorJson("Server error. Please try again.", 500);
  }
}

// Lets a signed-in user list their own withdrawal history
// (handy for a future "My withdrawals" page / the profile Withdrawals tab).
export async function onRequestGet({ request, env }) {
  try {
    const db = env.DB;
    const user = await getUserFromRequest(request, db);
    if (!user) {
      return errorJson("Not signed in.", 401);
    }

    const { results } = await db
      .prepare(
        "SELECT id, method, address, amount_usd, coins_used, status, created_at FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
      )
      .bind(user.id)
      .all();

    const withdrawals = results.map((row) => ({
      id: row.id,
      method: row.method,
      address: row.address,
      amountUsd: row.amount_usd,
      coinsUsed: row.coins_used,
      status: row.status,
      createdAt: row.created_at,
    }));

    return json({ withdrawals });
  } catch (err) {
    console.error("withdraw/request GET error:", err);
    return errorJson("Server error. Please try again.", 500);
  }
}
