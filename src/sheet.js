// Đẩy đơn sang Google Sheet qua Apps Script. Đơn nào lỗi vẫn nằm chờ (synced_rev < rev) và được gửi lại.
import { kgOf } from "../public/units.js";

const STATUS = { new: "Mới", confirmed: "Đã xác nhận", delivered: "Đã nhận hàng", cancelled: "Đã huỷ" };
export const SHEET_URL = /^https:\/\/script\.google\.com\/(?:a\/macros\/[\w.-]+|macros)\/s\/[\w-]+\/exec$/;

export async function send(url, token, orders) {
  let data;
  try {
    const r = await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, orders }), signal: AbortSignal.timeout(25000),
    });
    data = JSON.parse(await r.text());
  } catch {
    throw new Error("Google không trả lời đúng. Kiểm tra mục \"Ai có quyền truy cập\" đã chọn \"Bất kỳ ai\" chưa.");
  }
  if (!data.ok) throw new Error(data.error || "Google Sheet báo lỗi.");
}

export async function sync(db) {
  const { results: cfg } = await db.prepare("SELECT key, value FROM settings WHERE key IN ('sheet_url','sheet_token')").all();
  const { sheet_url, sheet_token } = Object.fromEntries(cfg.map(r => [r.key, r.value]));
  if (!sheet_url) return;
  const { results: orders } = await db.prepare("SELECT * FROM orders WHERE synced_rev<rev ORDER BY id LIMIT 40").all();
  if (!orders.length) return;
  const marks = orders.map(() => "?").join(",");
  const { results: items } = await db.prepare(`SELECT * FROM order_items WHERE order_code IN (${marks})`).bind(...orders.map(o => o.code)).all();
  let error = "";
  try {
    await send(sheet_url, sheet_token, orders.map(o => {
      const own = items.filter(i => i.order_code === o.code);
      return {
        code: o.code, at: o.created_at, name: o.name, phone: o.phone, note: o.note,
        items: own.map(i => `${i.name} × ${i.qty} ${i.unit}`).join("\n"),
        qty: kgOf(own) ?? own.reduce((s, i) => s + i.qty, 0), // kg; đơn cũ theo gói thì là số gói
        total: own.some(i => i.price === null) ? null : own.reduce((s, i) => s + i.price * i.qty, 0),
        pay: o.pay === "qr" ? "Chuyển khoản QR" : "Thanh toán sau",
        paid: o.paid ? "Đã thanh toán" : "Chưa thanh toán", status: STATUS[o.status],
      };
    }));
  } catch (e) { error = e.message; }
  await db.batch([
    db.prepare("INSERT INTO settings (key, value) VALUES ('sheet_error', ?1) ON CONFLICT(key) DO UPDATE SET value=?1").bind(error),
    ...(error ? [] : orders.map(o => db.prepare("UPDATE orders SET synced_rev=MAX(synced_rev, ?) WHERE id=?").bind(o.rev, o.id))),
  ]);
}
