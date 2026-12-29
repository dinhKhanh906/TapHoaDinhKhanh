import { BANKS, payload, qrSvg } from "./vietqr.js";
import { SHEET_URL, send, sync } from "./sheet.js";
import { UNITS, priceIn, kgOf } from "../public/units.js";

const DAY = 864e5;
const MINUTE = 6e4;
const STATUSES = ["new", "confirmed", "delivered", "cancelled"];

class Fail extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const json = (data, status = 200, headers = {}) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store", ...headers } });

const str = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const line = (v, max) => str(v, max).replace(/\s+/g, " ");
// Giữ xuống dòng, gộp khoảng trắng thừa và chỉ cho tối đa một dòng trống liền nhau.
const lines = (v, max) => str(v, max).replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n");
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
const sha = async text => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const random = n => hex(crypto.getRandomValues(new Uint8Array(n)));

function same(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function phoneOf(v) {
  const p = str(v, 30).replace(/[\s.\-()]/g, "").replace(/^\+?84(?=\d{9,10}$)/, "0");
  if (!/^0\d{9,10}$/.test(p)) throw new Fail(400, "Số điện thoại chưa đúng. Ví dụ: 0912 345 678.");
  return p;
}

async function body(req) {
  if (!(req.headers.get("Content-Type") || "").startsWith("application/json")) throw new Fail(415, "Yêu cầu không hợp lệ.");
  const text = await req.text();
  if (text.length > 60000) throw new Fail(413, "Nội dung quá dài.");
  try {
    const data = JSON.parse(text);
    if (data && typeof data === "object") return data;
  } catch {}
  throw new Fail(400, "Yêu cầu không hợp lệ.");
}

// Giới hạn rộng tay vì nhiều người trong một công ty dùng chung một địa chỉ mạng.
async function limit(db, req, name, max, minutes) {
  const key = name + ":" + (await sha(req.headers.get("CF-Connecting-IP") || "local")).slice(0, 24);
  const now = Date.now();
  const { n } = await db.prepare("SELECT COUNT(*) n FROM hits WHERE key=? AND at>?").bind(key, now - minutes * MINUTE).first();
  if (n >= max) throw new Fail(429, "Bạn thao tác hơi nhanh. Chờ vài phút rồi thử lại.");
  await db.batch([
    db.prepare("INSERT INTO hits (key, at) VALUES (?, ?)").bind(key, now),
    db.prepare("DELETE FROM hits WHERE at<?").bind(now - DAY),
  ]);
  return key;
}

async function settings(db) {
  const { results } = await db.prepare("SELECT key, value FROM settings").all();
  return Object.fromEntries(results.map(r => [r.key, r.value]));
}
const save = (db, values) =>
  db.batch(Object.entries(values).map(([k, v]) =>
    db.prepare("INSERT INTO settings (key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value=?2").bind(k, v)));

const hasBank = s => !!(BANKS[s.bank_bin] && s.bank_account);
const totalOf = items => (items.some(i => i.price === null) ? null : items.reduce((sum, i) => sum + i.price * i.qty, 0));

async function withItems(db, orders, itemsQuery) {
  const { results } = await itemsQuery.all();
  const map = new Map(orders.map(o => [o.code, { ...o, items: [] }]));
  for (const { order_code, ...item } of results) map.get(order_code)?.items.push(item);
  return [...map.values()];
}

// ---------- Trang khách ----------

// Giá nhập từ trước khi bán theo cân (đơn vị chưa phải kg) coi như chưa có, đến khi admin xem lại và bấm Lưu.
const KG_PRICE = "CASE WHEN unit='kg' THEN price END price";

async function getShop({ db }) {
  const [s, products] = await Promise.all([
    settings(db),
    db.prepare(`SELECT id, name, description, ${KG_PRICE} FROM products WHERE active=1 ORDER BY sort, id`).all(),
  ]);
  const { shop_name, contact, call_phone, zalo_phone, about_url, pickup, about } = s;
  return json({ shop: { shop_name, contact, call_phone, zalo_phone, about_url, pickup, about, open: s.open === "1", qr: hasBank(s) }, products: products.results });
}

const receipt = (o, items) => ({ code: o.code, name: o.name, phone: o.phone, pay: o.pay, total: totalOf(items) });
async function orderByRid(db, rid) {
  const o = await db.prepare("SELECT * FROM orders WHERE rid=?").bind(rid).first();
  if (!o) return null;
  const { results } = await db.prepare("SELECT qty, price FROM order_items WHERE order_code=?").bind(o.code).all();
  return receipt(o, results);
}
function newCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // 32 ký tự, bỏ I O 0 1 cho dễ đọc
  return "CHE" + [...crypto.getRandomValues(new Uint8Array(6))].map(b => letters[b & 31]).join("");
}

async function postOrder({ db, req, later }) {
  const b = await body(req);
  if (b.website) throw new Fail(400, "Yêu cầu không hợp lệ.");
  const rid = str(b.rid, 40);
  if (!/^[0-9a-f-]{36}$/.test(rid)) throw new Fail(400, "Yêu cầu không hợp lệ.");
  const again = await orderByRid(db, rid); // khách gửi lại do mạng rớt: trả đơn cũ, không tạo đơn đôi
  if (again) return json(again);

  const name = line(b.name, 80);
  if (!name) throw new Fail(400, "Nhập họ tên.");
  const phone = phoneOf(b.phone);
  const s = await settings(db);
  if (s.open !== "1") throw new Fail(403, "Cửa hàng đang tạm ngừng nhận đơn.");
  const pay = b.pay === "qr" && hasBank(s) ? "qr" : "later";

  const { results } = await db.prepare(`SELECT id, name, ${KG_PRICE} FROM products WHERE active=1`).all();
  const stock = new Map(results.map(p => [p.id, p]));
  const wanted = new Map();
  for (const i of Array.isArray(b.items) ? b.items.slice(0, 100) : []) {
    if (!stock.has(i?.id)) throw new Fail(409, "Có loại chè vừa ngừng bán. Tải lại trang rồi đặt lại.");
    if (!Number.isInteger(i.qty) || i.qty < 1 || i.qty > 500) throw new Fail(400, "Số lượng phải từ 1 đến 500.");
    if (typeof i.unit !== "string" || !Object.hasOwn(UNITS, i.unit)) throw new Fail(400, "Chưa chọn đơn vị lạng hoặc kg. Tải lại trang rồi đặt lại.");
    wanted.set(i.id, { qty: i.qty, unit: i.unit });
  }
  if (!wanted.size) throw new Fail(400, "Chọn ít nhất một loại chè.");
  await limit(db, req, "order", 60, 10);

  const items = [...wanted].map(([id, { qty, unit }]) => ({ id, name: stock.get(id).name, qty, unit, price: priceIn(stock.get(id).price, unit) }));
  const order = { code: newCode(), name, phone, pay };
  try {
    await db.batch([
      db.prepare("INSERT INTO orders (code, rid, name, phone, note, pay, hide_name, created_at) VALUES (?,?,?,?,?,?,?,?)")
        .bind(order.code, rid, name, phone, str(b.note, 500), pay, b.hideName ? 1 : 0, Date.now()),
      ...items.map(i => db.prepare("INSERT INTO order_items (order_code, product_id, name, unit, qty, price) VALUES (?,?,?,?,?,?)")
        .bind(order.code, i.id, i.name, i.unit, i.qty, i.price)),
    ]);
  } catch (e) {
    const dup = await orderByRid(db, rid);
    if (dup) return json(dup);
    throw e;
  }
  later(sync(db));
  return json(receipt(order, items), 201);
}

async function getRecent({ db }) {
  const { results } = await db.prepare(
    `SELECT o.id, o.name, o.phone, o.hide_name, o.created_at at, json_group_array(json_object('qty', i.qty, 'unit', i.unit)) items
     FROM orders o JOIN order_items i ON i.order_code=o.code
     WHERE o.created_at>? AND o.status<>'cancelled' GROUP BY o.id ORDER BY o.id DESC LIMIT 20`).bind(Date.now() - DAY).all();
  return json(results.map(o => {
    const items = JSON.parse(o.items), kg = kgOf(items), count = items.reduce((s, i) => s + i.qty, 0);
    const [qty, unit] = items.every(i => i.unit === items[0].unit) ? [count, items[0].unit] : kg === null ? [count, "món"] : [kg, "kg"];
    return {
      id: o.id, at: o.at, qty, unit,
      name: o.hide_name ? "Một khách hàng" : o.name,
      phone: o.phone.slice(0, 2) + "*****" + o.phone.slice(-3),
    };
  }));
}

async function postLookup({ db, req }) {
  const phone = phoneOf((await body(req)).phone);
  await limit(db, req, "lookup", 60, 10);
  const { results } = await db.prepare("SELECT code, status, paid, created_at at FROM orders WHERE phone=? ORDER BY id DESC LIMIT 30").bind(phone).all();
  const full = await withItems(db, results, db.prepare(
    "SELECT i.order_code, i.name, i.unit, i.qty, i.price FROM order_items i JOIN orders o ON o.code=i.order_code WHERE o.phone=?").bind(phone));
  return json(full.map(o => ({ ...o, total: totalOf(o.items) })));
}

async function postPay({ db, req }) {
  const code = str((await body(req)).code, 20);
  const s = await settings(db);
  if (!hasBank(s)) throw new Fail(409, "Cửa hàng chưa bật chuyển khoản.");
  const o = await db.prepare("SELECT paid, status FROM orders WHERE code=?").bind(code).first();
  if (!o) throw new Fail(404, "Không tìm thấy đơn.");
  if (o.paid) throw new Fail(409, "Đơn này đã thanh toán.");
  if (o.status === "cancelled") throw new Fail(409, "Đơn này đã huỷ.");
  const { results } = await db.prepare("SELECT qty, price FROM order_items WHERE order_code=?").bind(code).all();
  const total = totalOf(results);
  if (!total) throw new Fail(409, "Đơn chưa có giá. Cửa hàng sẽ báo giá khi gọi xác nhận.");
  return json({
    code, total, bank: BANKS[s.bank_bin], account: s.bank_account, holder: s.bank_holder,
    svg: qrSvg(payload({ bin: s.bank_bin, account: s.bank_account, amount: total, content: code })),
  });
}

async function getComments({ db }) {
  const { results } = await db.prepare("SELECT id, name, text, created_at at FROM comments WHERE visible=1 ORDER BY id DESC LIMIT 60").all();
  return json(results);
}

async function postComment({ db, req }) {
  const b = await body(req);
  if (b.website) throw new Fail(400, "Yêu cầu không hợp lệ.");
  const name = line(b.name, 40), text = lines(b.text, 200);
  if (!name) throw new Fail(400, "Nhập tên của bạn.");
  if (text.length < 2) throw new Fail(400, "Viết vài chữ về chè nhé.");
  await limit(db, req, "comment", 20, 10);
  const at = Date.now();
  const r = await db.prepare("INSERT INTO comments (name, text, visible, created_at) VALUES (?,?,1,?)").bind(name, text, at).run();
  return json({ id: r.meta.last_row_id, name, text, at }, 201);
}

// ---------- Quản lý ----------

const cookie = (token, seconds) => `sid=${token}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${seconds}`;
const tokenOf = req => /(?:^|;\s*)sid=([0-9a-f]{64})/.exec(req.headers.get("Cookie") || "")?.[1];

async function loggedIn(db, req) {
  const token = tokenOf(req);
  if (!token) return false;
  return !!(await db.prepare("SELECT 1 FROM sessions WHERE token=? AND expires_at>?").bind(await sha(token), Date.now()).first());
}
async function openSession(db) {
  const token = random(32);
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at<?").bind(Date.now()),
    db.prepare("INSERT INTO sessions (token, expires_at) VALUES (?,?)").bind(await sha(token), Date.now() + 14 * DAY),
  ]);
  return json({ ok: true }, 200, { "Set-Cookie": cookie(token, 14 * 86400) });
}
// Trình duyệt đã chạy PBKDF2 600.000 vòng, nên máy chủ chỉ nhận khoá 256 bit, không nhận mật khẩu.
function keyOf(v) {
  if (typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v)) throw new Fail(400, "Yêu cầu không hợp lệ.");
  return v;
}

async function getMe({ db, req }) {
  const admin = await db.prepare("SELECT username FROM admins").first();
  const ok = !!admin && (await loggedIn(db, req));
  return json({ loggedIn: ok, needsSetup: !admin, username: ok ? admin.username : undefined });
}
async function postSetup({ db, req, env }) {
  const b = await body(req);
  const username = line(b.username, 40).toLowerCase(), key = keyOf(b.key);
  if (!username) throw new Fail(400, "Nhập tên đăng nhập.");
  await limit(db, req, "login", 10, 15);
  if (!env.SETUP_CODE) throw new Fail(503, "Chưa đặt SETUP_CODE cho trang. Xem README.");
  if (!same(await sha(str(b.code, 100)), await sha(env.SETUP_CODE))) throw new Fail(403, "Mã kích hoạt không đúng.");
  const salt = random(16);
  const r = await db.prepare("INSERT OR IGNORE INTO admins (id, username, salt, hash) VALUES (1,?,?,?)").bind(username, salt, await sha(salt + key)).run();
  if (!r.meta.changes) throw new Fail(409, "Tài khoản admin đã được tạo. Hãy đăng nhập.");
  return openSession(db);
}
async function postLogin({ db, req }) {
  const b = await body(req);
  const key = keyOf(b.key);
  const hit = await limit(db, req, "login", 10, 15);
  const a = await db.prepare("SELECT * FROM admins").first();
  if (!a || a.username !== line(b.username, 40).toLowerCase() || !same(await sha(a.salt + key), a.hash))
    throw new Fail(403, "Tên đăng nhập hoặc mật khẩu không đúng.");
  await db.prepare("DELETE FROM hits WHERE key=?").bind(hit).run();
  return openSession(db);
}
async function postLogout({ db, req }) {
  const token = tokenOf(req);
  if (token) await db.prepare("DELETE FROM sessions WHERE token=?").bind(await sha(token)).run();
  return json({ ok: true }, 200, { "Set-Cookie": cookie("", 0) });
}
async function postPassword({ db, req }) {
  const b = await body(req);
  const oldKey = keyOf(b.oldKey), newKey = keyOf(b.newKey);
  await limit(db, req, "login", 10, 15);
  const a = await db.prepare("SELECT * FROM admins").first();
  if (!same(await sha(a.salt + oldKey), a.hash)) throw new Fail(403, "Mật khẩu hiện tại không đúng.");
  const salt = random(16);
  await db.batch([
    db.prepare("UPDATE admins SET salt=?, hash=?").bind(salt, await sha(salt + newKey)),
    db.prepare("DELETE FROM sessions WHERE token<>?").bind(await sha(tokenOf(req))),
  ]);
  return json({ ok: true });
}

async function getData({ db }) {
  const [shop, products, orders, comments] = await Promise.all([
    settings(db),
    db.prepare("SELECT * FROM products ORDER BY sort, id").all(),
    db.prepare("SELECT id, code, name, phone, note, pay, status, paid, created_at, synced_rev>=rev synced FROM orders ORDER BY id DESC").all(),
    db.prepare("SELECT * FROM comments ORDER BY id DESC LIMIT 500").all(),
  ]);
  return json({
    shop, banks: BANKS, products: products.results, comments: comments.results,
    orders: await withItems(db, orders.results, db.prepare("SELECT order_code, name, unit, qty, price FROM order_items")),
  });
}
async function getLatest({ db }) {
  return json(await db.prepare("SELECT (SELECT COALESCE(MAX(id),0) FROM orders) orderId, (SELECT COALESCE(MAX(id),0) FROM comments) commentId").first());
}

const changed = r => { if (!r.meta.changes) throw new Fail(404, "Mục này không còn nữa. Tải lại trang."); return json({ ok: true }); };

async function putOrder({ db, req, id, later }) {
  const b = await body(req);
  if (!STATUSES.includes(b.status)) throw new Fail(400, "Trạng thái không hợp lệ.");
  const r = await db.prepare("UPDATE orders SET status=?, paid=?, rev=rev+1 WHERE id=?").bind(b.status, b.paid ? 1 : 0, id).run();
  later(sync(db));
  return changed(r);
}
async function deleteOrder({ db, id }) {
  await db.batch([
    db.prepare("DELETE FROM order_items WHERE order_code=(SELECT code FROM orders WHERE id=?)").bind(id),
    db.prepare("DELETE FROM orders WHERE id=?").bind(id),
  ]);
  return json({ ok: true });
}

function productOf(b) {
  const name = line(b.name, 80);
  if (!name) throw new Fail(400, "Nhập tên chè.");
  const price = b.price ?? null;
  if (price !== null && (!Number.isInteger(price) || price < 0 || price > 1e9)) throw new Fail(400, "Giá không hợp lệ.");
  if (price % 10) throw new Fail(400, "Giá 1 kg phải chia hết cho 10 để quy ra giá 1 lạng."); // giá lưu bằng số nguyên
  return [name, line(b.description, 200), "kg", price, b.active ? 1 : 0];
}
async function postProduct({ db, req }) {
  await db.prepare("INSERT INTO products (name, description, unit, price, active, sort) SELECT ?,?,?,?,?, COALESCE(MAX(sort),0)+1 FROM products").bind(...productOf(await body(req))).run();
  return json({ ok: true }, 201);
}
async function putProductOrder({ db, req }) {
  const { ids } = await body(req);
  if (!Array.isArray(ids) || !ids.length || ids.length > 1000 || !ids.every(Number.isInteger)) throw new Fail(400, "Thứ tự không hợp lệ.");
  return changed(await db.prepare(
    "UPDATE products SET sort=(SELECT key+1 FROM json_each(?1) WHERE value=products.id) WHERE id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(ids)).run());
}
async function putProduct({ db, req, id, later }) {
  const p = productOf(await body(req));
  const [r] = await db.batch([
    db.prepare("UPDATE products SET name=?, description=?, unit=?, price=?, active=? WHERE id=?").bind(...p, id),
    db.prepare("UPDATE orders SET rev=rev+1 WHERE ? IS NOT NULL AND code IN (SELECT order_code FROM order_items WHERE product_id=? AND price IS NULL AND unit IN ('lạng','kg'))").bind(p[3], id),
    // Đơn đặt lúc chưa có giá sẽ nhận giá vừa nhập; đơn đã có giá giữ nguyên. Đơn cũ theo gói không áp giá kg được.
    ...Object.keys(UNITS).map(unit => db.prepare("UPDATE order_items SET price=? WHERE product_id=? AND price IS NULL AND unit=?").bind(priceIn(p[3], unit), id, unit)),
  ]);
  later(sync(db));
  return changed(r);
}
const deleteProduct = async ({ db, id }) => changed(await db.prepare("DELETE FROM products WHERE id=?").bind(id).run());

async function putComment({ db, req, id }) {
  const { visible } = await body(req);
  return changed(await db.prepare("UPDATE comments SET visible=?, checked=1 WHERE id=?").bind(visible ? 1 : 0, id).run());
}
// Chỉ đánh dấu tới bình luận admin đang thấy, để cái vừa gửi thêm không bị bỏ sót.
async function putCommentsChecked({ db, req }) {
  const { last } = await body(req);
  if (!Number.isInteger(last)) throw new Fail(400, "Yêu cầu không hợp lệ.");
  await db.prepare("UPDATE comments SET checked=1 WHERE checked=0 AND id<=?").bind(last).run();
  return json({ ok: true });
}
const deleteComment = async ({ db, id }) => changed(await db.prepare("DELETE FROM comments WHERE id=?").bind(id).run());

async function putAbout({ db, req }) {
  const { about } = await body(req);
  if (!Array.isArray(about) || about.length > 200) throw new Fail(400, "Nội dung không hợp lệ.");
  const pick = (v, list) => (list.includes(v) ? v : undefined);
  let size = 0;
  const clean = about.map(p => ({
    a: pick(p?.a, ["center", "right", "justify"]),
    t: (Array.isArray(p?.t) ? p.t : []).filter(r => typeof r?.s === "string").map(r => {
      size += r.s.length;
      return {
        s: r.s, b: r.b ? 1 : undefined, i: r.i ? 1 : undefined, u: r.u ? 1 : undefined,
        f: pick(r.f, ["serif", "hand"]), z: pick(r.z, ["sm", "lg", "xl"]), c: pick(r.c, ["red", "green", "gold"]),
      };
    }),
  }));
  if (size > 5000) throw new Fail(400, "Giới thiệu dài quá 5.000 ký tự.");
  await save(db, { about: JSON.stringify(clean) });
  return json({ ok: true });
}

async function putShop({ db, req }) {
  const b = await body(req);
  const about_url = str(b.about_url, 200), bank_bin = str(b.bank_bin, 6), bank_account = str(b.bank_account, 30).replace(/\s/g, "");
  if (about_url && !/^https?:\/\/[^\s]+$/i.test(about_url)) throw new Fail(400, "Link giới thiệu phải bắt đầu bằng https://");
  if (bank_bin && !BANKS[bank_bin]) throw new Fail(400, "Ngân hàng không hợp lệ.");
  if (!!bank_bin !== !!bank_account) throw new Fail(400, "Chọn ngân hàng và nhập số tài khoản, hoặc để trống cả hai.");
  if (bank_account && !/^[0-9A-Za-z]{4,19}$/.test(bank_account)) throw new Fail(400, "Số tài khoản không hợp lệ.");
  const call_phone = b.call_phone ? phoneOf(b.call_phone) : "", zalo_phone = b.zalo_phone ? phoneOf(b.zalo_phone) : "";
  await save(db, {
    call_phone, zalo_phone,
    shop_name: line(b.shop_name, 60), contact: line(b.contact, 100), pickup: line(b.pickup, 100) || "Nhận tại công ty",
    about_url, bank_bin, bank_account, bank_holder: line(b.bank_holder, 60),
    open: b.open ? "1" : "0",
  });
  return json({ ok: true });
}

async function putSheet({ db, req, later }) {
  const url = str((await body(req)).url, 300);
  if (url) {
    if (!SHEET_URL.test(url)) throw new Fail(400, "Link phải có dạng https://script.google.com/macros/s/.../exec");
    try { await send(url, (await settings(db)).sheet_token, []); } catch (e) { throw new Fail(400, e.message); }
  }
  await save(db, { sheet_url: url, sheet_error: "" });
  later(sync(db));
  return json({ ok: true });
}
async function postSync({ db }) {
  await sync(db);
  const { sheet_error } = await settings(db);
  if (sheet_error) throw new Fail(502, sheet_error);
  return json({ ok: true });
}

const ROUTES = {
  "GET /api/shop": getShop, "POST /api/orders": postOrder, "GET /api/recent": getRecent, "POST /api/lookup": postLookup,
  "POST /api/pay": postPay, "GET /api/comments": getComments, "POST /api/comments": postComment,
  "GET /api/admin/me": getMe, "POST /api/admin/setup": postSetup, "POST /api/admin/login": postLogin, "POST /api/admin/logout": postLogout,
};
const ADMIN = {
  "GET /data": getData, "GET /latest": getLatest, "POST /password": postPassword, "PUT /about": putAbout, "PUT /shop": putShop,
  "PUT /sheet": putSheet, "POST /sync": postSync,
  "PUT /orders/:id": putOrder, "DELETE /orders/:id": deleteOrder,
  "POST /products": postProduct, "PUT /products": putProductOrder, "PUT /products/:id": putProduct, "DELETE /products/:id": deleteProduct,
  "PUT /comments": putCommentsChecked, "PUT /comments/:id": putComment, "DELETE /comments/:id": deleteComment,
};

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(sync(env.DB));
  },
  async fetch(req, env, worker) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    try {
      const origin = req.headers.get("Origin");
      if (req.method !== "GET" && origin && new URL(origin).host !== url.host) throw new Fail(403, "Yêu cầu không hợp lệ.");
      const later = job => worker.waitUntil(job.catch(e => console.error(e)));
      const ctx = { req, env, db: env.DB, later };
      const open = ROUTES[`${req.method} ${url.pathname}`];
      if (open) return await open(ctx);
      if (url.pathname.startsWith("/api/admin/")) {
        if (!(await loggedIn(env.DB, req))) throw new Fail(401, "Hết phiên đăng nhập. Hãy đăng nhập lại.");
        const [, path, id] = /^\/api\/admin(\/[a-z]+)(?:\/(\d+))?$/.exec(url.pathname) || [];
        const fn = ADMIN[`${req.method} ${path}${id ? "/:id" : ""}`];
        if (fn) return await fn({ ...ctx, id: Number(id) });
      }
      throw new Fail(404, "Không tìm thấy.");
    } catch (e) {
      if (e instanceof Fail) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: "Máy chủ gặp lỗi. Thử lại sau ít phút." }, 500);
    }
  },
};
