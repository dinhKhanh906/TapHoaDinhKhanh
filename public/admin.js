import { $, esc, vnd, when, call } from "/common.js";
import { editor } from "/editor.js";
import { workbook, excelDay, TEXT, NUMBER, DATE, WRAP } from "/xlsx.js";
import { UNITS, kgOf } from "/units.js";

const STATUS = { new: "Mới", confirmed: "Đã xác nhận", delivered: "Đã nhận hàng", cancelled: "Đã huỷ" };
const PAY = { qr: "Chuyển khoản QR", later: "Thanh toán sau" };
const TITLE = document.title;
const app = $("app");
let data = null, user = "", tab = "orders", draft = null, unread = 0, held = false;
const filter = { q: "", status: "", paid: "" };

const money = n => (n === null ? "Chưa có giá" : vnd(n));
const total = o => (o.items.some(i => i.price === null) ? null : o.items.reduce((s, i) => s + i.price * i.qty, 0));
const options = (map, picked) => Object.entries(map).map(([k, v]) => `<option value="${esc(k)}" ${k === String(picked) ? "selected" : ""}>${esc(v)}</option>`).join("");

async function api(path, method = "GET", body) {
  try { return await call("/api/admin" + path, { method, body, retry: method === "GET" || method === "PUT" }); }
  catch (x) { if (x.status === 401 && data) { data = null; start(); } throw x; }
}
let timer;
function toast(text, bad) {
  const t = $("toast");
  t.textContent = text; t.className = bad ? "bad" : ""; t.hidden = false;
  clearTimeout(timer); timer = setTimeout(() => (t.hidden = true), bad ? 7000 : 3500);
}
function ask(text) {
  return new Promise(done => {
    const d = $("ask");
    $("askText").textContent = text; d.returnValue = "";
    $("yes").onclick = () => d.close("y"); $("no").onclick = () => d.close();
    d.onclose = () => done(d.returnValue === "y");
    d.showModal();
  });
}
const load = async () => { data = await api("/data"); };
async function act(job, ok) {
  try { await job(); await load(); shell(); toast(ok); } catch (x) { toast(x.message, true); }
}

// ---------- Đăng nhập ----------
// Kéo giãn mật khẩu ngay trên máy người dùng; mật khẩu gốc không rời khỏi trình duyệt.
async function stretch(name, pass) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: enc.encode("che-kho:" + name.trim().replace(/\s+/g, " ").toLowerCase()), iterations: 600000 }, key, 256);
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, "0")).join("");
}
function gate(setup) {
  app.innerHTML = `<div class="gate"><h1>${setup ? "Tạo tài khoản admin" : "Đăng nhập quản lý"}</h1><form id="f">
    ${setup ? '<label>Mã kích hoạt<input name="code" autocomplete="off" required></label>' : ""}
    <label>Tên đăng nhập<input name="username" autocomplete="username" maxlength="40" required></label>
    <label>Mật khẩu${setup ? " (từ 10 ký tự)" : ""}<input name="pass" type="password" autocomplete="${setup ? "new" : "current"}-password" ${setup ? 'minlength="10"' : ""} required></label>
    ${setup ? '<label>Nhập lại mật khẩu<input name="again" type="password" autocomplete="new-password" required></label>' : ""}
    <p class="err" id="e" role="alert"></p><button class="pri">${setup ? "Tạo tài khoản" : "Đăng nhập"}</button></form></div>`;
  $("f").onsubmit = async ev => {
    ev.preventDefault();
    const f = ev.target.elements, b = ev.target.querySelector("button");
    $("e").textContent = "";
    if (setup && f.pass.value !== f.again.value) return ($("e").textContent = "Hai lần nhập mật khẩu không khớp.");
    b.disabled = true;
    try {
      await call("/api/admin" + (setup ? "/setup" : "/login"), { method: "POST", body: { username: f.username.value, key: await stretch(f.username.value, f.pass.value), code: f.code?.value } });
      start();
    } catch (x) { $("e").textContent = x.message; b.disabled = false; }
  };
}
async function start() {
  try {
    const me = await api("/me");
    if (!me.loggedIn) return gate(me.needsSetup);
    user = me.username;
    await load(); shell();
  } catch (x) { app.innerHTML = `<div class="gate"><p class="err">${esc(x.message)}</p></div>`; }
}

// ---------- Khung ----------
const TABS = { orders: ["Đơn hàng", orders], products: ["Loại chè", products], comments: ["Bình luận", comments], about: ["Giới thiệu", about], settings: ["Cài đặt", settings] };
function shell() {
  const unseen = data.comments.filter(c => !c.checked).length;
  app.innerHTML = `<div class="top"><div><h1>${esc(data.shop.shop_name || "Cửa hàng chè")}</h1>${Object.entries(TABS).map(([k, [name]]) =>
    `<button data-t="${k}" ${k === tab ? 'aria-current="page"' : ""}>${name}${k === "comments" && unseen ? ` (${unseen})` : ""}</button>`).join("")}<button id="out">Đăng xuất</button></div></div><main id="m"></main>`;
  app.querySelectorAll("[data-t]").forEach(b => (b.onclick = () => { tab = b.dataset.t; shell(); }));
  $("out").onclick = async () => { try { await api("/logout", "POST"); data = null; start(); } catch (x) { toast(x.message, true); } };
  TABS[tab][1]();
}
async function watch() {
  if (!data) return;
  try {
    const topOrder = data.orders[0]?.id || 0, topComment = data.comments[0]?.id || 0;
    const now = await api("/latest");
    if (!data || (now.orderId <= topOrder && now.commentId <= topComment)) return;
    await load();
    const fresh = data.orders.filter(o => o.id > topOrder), talk = data.comments.filter(c => c.id > topComment);
    const typing = $("m")?.contains(document.activeElement);
    // Không vẽ lại khi đang nhập dở ở tab khác.
    if (tab === "orders" && $("tb")) { if ($("tb").contains(document.activeElement)) held = true; else rows(); }
    else if (tab === "comments" && !typing) shell();
    if (fresh.length) toast(fresh.length === 1 ? `Đơn mới: ${fresh[0].name}, tổng ${count(fresh[0])}` : `Có ${fresh.length} đơn mới`);
    else if (talk.length) toast(`Bình luận mới từ ${talk[0].name}`);
    if (document.hidden && fresh.length) { unread += fresh.length; document.title = `(${unread}) đơn mới`; }
  } catch {}
}
setInterval(watch, 10000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) { unread = 0; document.title = TITLE; watch(); } });

// ---------- Đơn hàng ----------
function shown() {
  const k = filter.q.trim().toLowerCase();
  return data.orders.filter(o => (!filter.status || o.status === filter.status) && (filter.paid === "" || o.paid === +filter.paid)
    && (!k || `${o.code} ${o.name} ${o.phone}`.toLowerCase().includes(k)));
}
function orders() {
  $("m").innerHTML = `<div class="bar"><input id="q" type="search" placeholder="Tìm tên, số điện thoại, mã đơn" aria-label="Tìm đơn" value="${esc(filter.q)}">
    <select id="st" aria-label="Lọc trạng thái">${options({ "": "Mọi trạng thái", ...STATUS }, filter.status)}</select>
    <select id="pd" aria-label="Lọc thanh toán"><option value="">Mọi thanh toán</option>${options({ 0: "Chưa thanh toán", 1: "Đã thanh toán" }, filter.paid)}</select>
    <button id="re">Tải lại</button><button id="x" class="pri">Xuất Excel</button></div><p class="facts" id="facts"></p>
    <div class="scroll"><table><thead><tr><th>Đơn</th><th>Khách</th><th>Chè</th><th>Ghi chú</th><th class="n">Tổng tiền</th><th>Thanh toán</th><th>Trạng thái</th><th></th></tr></thead><tbody id="tb"></tbody></table></div>`;
  $("q").oninput = e => { filter.q = e.target.value; rows(); };
  $("st").onchange = e => { filter.status = e.target.value; rows(); };
  $("pd").onchange = e => { filter.paid = e.target.value; rows(); };
  $("re").onclick = () => act(async () => {}, "Đã tải lại");
  $("x").onclick = () => exportOrders(shown());
  $("tb").addEventListener("focusout", () => setTimeout(() => { if (held && $("tb") && !$("tb").contains(document.activeElement)) rows(); }));
  $("tb").onchange = async e => {
    const tr = e.target.closest("tr"), o = data.orders.find(x => x.id === +tr.dataset.id);
    const v = { status: tr.querySelector("[data-f=status]").value, paid: tr.querySelector("[data-f=paid]").value === "1" };
    try { await api("/orders/" + o.id, "PUT", v); o.status = v.status; o.paid = +v.paid; toast("Đã lưu đơn " + o.code); } catch (x) { toast(x.message, true); }
    if (data) rows();
  };
  $("tb").onclick = async e => {
    if (!e.target.matches(".del")) return;
    const o = data.orders.find(x => x.id === +e.target.closest("tr").dataset.id);
    if (await ask(`Xoá vĩnh viễn đơn ${o.code} của ${o.name}? Dòng đã ghi trong Google Sheet vẫn còn. Nếu chỉ muốn dừng đơn, hãy chọn trạng thái "Đã huỷ".`))
      act(() => api("/orders/" + o.id, "DELETE"), "Đã xoá đơn " + o.code);
  };
  rows();
}
function rows() {
  held = false;
  const list = shown(), live = list.filter(o => o.status !== "cancelled"), sum = l => l.reduce((s, o) => s + (total(o) || 0), 0);
  const noPrice = live.filter(o => total(o) === null).length, behind = data.shop.sheet_url ? data.orders.filter(o => !o.synced).length : 0;
  $("facts").textContent = `${list.length} đơn. Không tính đơn huỷ: ${vnd(sum(live))}${noPrice ? ` (${noPrice} đơn chưa có giá)` : ""}, đã thanh toán ${vnd(sum(live.filter(o => o.paid)))}.${behind && data.shop.sheet_error ? ` ${behind} đơn chưa sang được Google Sheet, xem mục Cài đặt.` : ""}`;
  $("x").disabled = !list.length;
  $("tb").innerHTML = list.map(o => `<tr class="${o.status}" data-id="${o.id}"><td><b>${o.code}</b><small>${when(o.created_at)}</small></td>
    <td>${esc(o.name)}<small><a href="tel:${esc(o.phone)}">${esc(o.phone)}</a></small></td>
    <td>${o.items.map(i => `<div>${esc(i.name)} × ${i.qty} ${esc(i.unit)}</div>`).join("")}</td><td class="note">${esc(o.note)}</td><td class="n">${money(total(o))}</td>
    <td class="${o.paid ? "" : "unpaid"}"><select data-f="paid" aria-label="Thanh toán đơn ${o.code}">${options({ 0: "Chưa thanh toán", 1: "Đã thanh toán" }, o.paid)}</select><small>Khách chọn: ${PAY[o.pay]}</small></td>
    <td><select data-f="status" aria-label="Trạng thái đơn ${o.code}">${options(STATUS, o.status)}</select></td><td><button class="del">Xoá</button></td></tr>`).join("")
    || `<tr><td colspan="8" class="quiet">${data.orders.length ? "Không có đơn nào khớp bộ lọc." : "Chưa có đơn nào. Gửi link trang cho khách để nhận đơn đầu tiên."}</td></tr>`;
}
function exportOrders(list) {
  const byTea = new Map();
  for (const o of list) if (o.status !== "cancelled") for (const i of o.items) {
    const byKg = Object.hasOwn(UNITS, i.unit), unit = byKg ? "kg" : i.unit; // lạng và kg gộp chung thành kg
    const key = i.name + "|" + unit, r = byTea.get(key) || [i.name, unit, 0, 0, 0];
    r[2] = byKg ? (r[2] * 10 + i.qty * UNITS[i.unit]) / 10 : r[2] + i.qty; r[3]++; r[4] = i.price === null || r[4] === null ? null : r[4] + i.price * i.qty;
    byTea.set(key, r);
  }
  const file = workbook([
    { name: "Đơn hàng", cols: [["Mã đơn", 14, TEXT], ["Thời gian", 18, DATE], ["Họ tên", 24, TEXT], ["Số điện thoại", 15, TEXT], ["Chè đặt", 38, WRAP], ["Tổng (kg)", 12, TEXT], ["Tổng tiền (đ)", 16, NUMBER], ["Thanh toán", 18, TEXT], ["Khách chọn", 18, TEXT], ["Trạng thái", 15, TEXT], ["Ghi chú", 32, WRAP]],
      rows: list.map(o => [o.code, excelDay(o.created_at), o.name, o.phone, o.items.map(i => `${i.name} × ${i.qty} ${i.unit}`).join("\n"), kgOf(o.items), total(o), o.paid ? "Đã thanh toán" : "Chưa thanh toán", PAY[o.pay], STATUS[o.status], o.note]) },
    { name: "Chi tiết", cols: [["Mã đơn", 14, TEXT], ["Họ tên", 24, TEXT], ["Số điện thoại", 15, TEXT], ["Loại chè", 34, TEXT], ["Đơn vị", 10, TEXT], ["Số lượng", 11, NUMBER], ["Đơn giá (đ)", 14, NUMBER], ["Thành tiền (đ)", 16, NUMBER], ["Trạng thái", 15, TEXT]],
      rows: list.flatMap(o => o.items.map(i => [o.code, o.name, o.phone, i.name, i.unit, i.qty, i.price, i.price === null ? null : i.price * i.qty, STATUS[o.status]])) },
    { name: "Tổng hợp", cols: [["Loại chè (không tính đơn huỷ)", 36, TEXT], ["Đơn vị", 10, TEXT], ["Số lượng", 11, TEXT], ["Số đơn", 10, NUMBER], ["Thành tiền (đ)", 16, NUMBER]],
      rows: [...byTea.values()].sort((a, b) => b[2] - a[2]) },
  ]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = `don-che-${new Date(Date.now() + 7 * 36e5).toISOString().slice(0, 10)}.xlsx`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`Đã xuất ${list.length} đơn`);
}

// ---------- Loại chè ----------
let moves = 0, saving = Promise.resolve();
const prods = () => [...document.querySelectorAll('.prod:not([data-id=""])')];
// Chỉ dời chỗ các dòng, không vẽ lại, để không mất nội dung đang sửa dở ở dòng khác.
function edges() {
  const list = prods();
  list.forEach((f, i) => { f.querySelector("[data-mv=up]").disabled = !i; f.querySelector("[data-mv=down]").disabled = i === list.length - 1; });
}
function place() {
  const forms = new Map(prods().map(f => [+f.dataset.id, f]));
  if ([...forms.keys()].join() === data.products.map(p => p.id).join()) return; // đúng thứ tự rồi thì khỏi động vào
  for (const p of data.products) { const f = forms.get(p.id); f?.parentNode.append(f); }
  edges();
}
function move(btn) {
  const f = btn.closest("form"), up = btn.dataset.mv === "up", list = prods(), other = list[list.indexOf(f) + (up ? -1 : 1)];
  if (!other) return;
  if (up) f.after(other); else f.before(other); // dời dòng bên cạnh để nút vừa bấm không mất focus
  edges();
  if (btn.disabled) f.querySelector("[data-mv]:not(:disabled)")?.focus();
  const ids = prods().map(x => +x.dataset.id), turn = ++moves;
  saving = saving.then(async () => {
    if (turn !== moves || !data) return; // bấm liên tiếp thì chỉ lưu thứ tự cuối
    try {
      await api("/products", "PUT", { ids });
      data?.products.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      toast("Đã lưu thứ tự");
    } catch (x) { toast(x.message, true); }
    if (data && turn === moves) place();
  });
}
function products() {
  const row = p => `<form class="prod" data-id="${p.id || ""}">${p.id ? `<div class="mv"><button type="button" data-mv="up" title="Đưa lên" aria-label="Đưa ${esc(p.name)} lên">↑</button><button type="button" data-mv="down" title="Đưa xuống" aria-label="Đưa ${esc(p.name)} xuống">↓</button></div>` : ""}<label>Tên chè<input name="name" value="${esc(p.name)}" maxlength="80" required></label>
    <label>Mô tả<input name="description" value="${esc(p.description)}" maxlength="200"></label>
    <label>Đơn giá 1 kg (đồng)<input name="price" type="number" min="0" step="10" value="${p.price ?? ""}" placeholder="Báo sau"></label>
    <label class="ck"><input name="active" type="checkbox" ${p.active ? "checked" : ""}>Đang bán</label><button class="pri">${p.id ? "Lưu" : "Thêm chè"}</button>${p.id ? '<button type="button" class="del">Xoá</button>' : "<span></span>"}
    ${p.unit !== "kg" && p.price !== null ? `<p class="old">Giá này nhập theo ${esc(p.unit)}, khách đang thấy "Báo giá sau". Sửa thành giá 1 kg rồi bấm Lưu.</p>` : ""}</form>`;
  $("m").innerHTML = `<div class="panel"><h2>Các loại chè</h2><p class="quiet" style="margin-bottom:14px">Nhập giá của 1 kg. Khách chọn mua theo lạng (100g) hoặc kg, trang tự quy đổi giá. Để trống giá thì khách thấy "Báo giá sau". Khi bạn nhập giá, các đơn chưa có giá sẽ nhận giá đó; đơn đã có giá giữ nguyên. Bấm ↑ ↓ để đổi thứ tự hiện trên trang khách, thứ tự được lưu ngay.</p><div>${data.products.map(row).join("")}</div></div>
    <div class="panel"><h2>Thêm loại mới</h2>${row({ active: 1, unit: "kg", price: null })}</div>`;
  edges();
  $("m").onsubmit = e => {
    e.preventDefault();
    const f = e.target.elements, id = e.target.dataset.id;
    const b = { name: f.name.value, description: f.description.value, price: f.price.value === "" ? null : +f.price.value, active: f.active.checked };
    act(() => api("/products" + (id ? "/" + id : ""), id ? "PUT" : "POST", b), id ? "Đã lưu" : "Đã thêm chè");
  };
  $("m").onclick = async e => {
    if (e.target.dataset.mv) return move(e.target);
    if (!e.target.matches(".del")) return;
    const f = e.target.closest("form");
    if (await ask(`Xoá "${f.elements.name.value}"? Các đơn đã đặt vẫn giữ nguyên.`)) act(() => api("/products/" + f.dataset.id, "DELETE"), "Đã xoá");
  };
}

// ---------- Bình luận ----------
function comments() {
  const row = c => `<div class="cm" data-id="${c.id}"><div><b>${esc(c.name)}</b><small>${when(c.created_at)}${!c.checked && !c.visible ? " · Đang ẩn" : ""}</small><p>${esc(c.text)}</p></div>${c.checked ? "" : `<button data-v="${c.visible}" data-ok class="pri">Đã xem</button>`}<button data-v="${c.visible ? 0 : 1}">${c.visible ? "Ẩn" : "Cho hiện"}</button><button class="del">Xoá</button></div>`;
  const fresh = data.comments.filter(c => !c.checked), live = data.comments.filter(c => c.checked && c.visible), hidden = data.comments.filter(c => c.checked && !c.visible);
  $("m").innerHTML = `<div class="panel mid"><h2>Bình luận mới${fresh.length ? ` (${fresh.length})` : ""}</h2><p class="quiet">Bình luận hiện ngay trên trang khách. Xem qua rồi bấm Đã xem, hoặc ẩn, xoá nếu không phù hợp.</p>
      ${fresh.length > 1 ? '<div class="bar" style="margin:12px 0"><button id="seenAll">Đánh dấu đã xem hết</button></div>' : ""}${fresh.map(row).join("") || '<p class="quiet" style="margin-top:12px">Không có bình luận mới.</p>'}</div>
    <div class="panel mid"><h2>Đang hiện trên trang</h2>${live.map(row).join("") || '<p class="quiet">Chưa có bình luận nào ở đây.</p>'}</div>
    ${hidden.length ? `<div class="panel mid"><h2>Đang ẩn</h2>${hidden.map(row).join("")}</div>` : ""}`;
  $("m").onclick = async e => {
    if (e.target.id === "seenAll") return act(() => api("/comments", "PUT", { last: fresh[0].id }), "Đã đánh dấu xem hết");
    const id = e.target.closest(".cm")?.dataset.id, { v, ok } = e.target.dataset;
    if (!id) return;
    if (v) act(() => api("/comments/" + id, "PUT", { visible: v === "1" }), ok !== undefined ? "Đã xem bình luận" : v === "1" ? "Bình luận đã hiện trên trang" : "Đã ẩn bình luận");
    else if (e.target.matches(".del") && (await ask("Xoá vĩnh viễn bình luận này?"))) act(() => api("/comments/" + id, "DELETE"), "Đã xoá bình luận");
  };
}

// ---------- Giới thiệu ----------
function about() {
  let saved = [];
  try { saved = JSON.parse(data.shop.about); } catch {}
  $("m").innerHTML = `<div class="panel mid"><h2>Đoạn giới thiệu trên trang đặt hàng</h2><p class="quiet" style="margin-bottom:14px">Bôi đen chữ rồi chọn kiểu. Khách chỉ thấy thay đổi sau khi bạn bấm Lưu.</p><div id="box"></div>
    <div class="bar" style="margin:16px 0 0"><button id="sv" class="pri">Lưu giới thiệu</button><button id="rs">Bỏ thay đổi</button><span class="quiet" id="cn"></span></div></div>`;
  const size = v => { $("cn").textContent = `${v.reduce((s, p) => s + p.t.reduce((a, r) => a + r.s.length, 0), 0).toLocaleString("vi-VN")} / 5.000 ký tự${draft ? ". Chưa lưu." : ""}`; };
  editor($("box"), draft || saved, v => { draft = v; size(v); });
  size(draft || saved);
  $("sv").onclick = () => act(async () => { await api("/about", "PUT", { about: draft || saved }); draft = null; }, "Đã lưu giới thiệu");
  $("rs").onclick = () => { draft = null; about(); };
}
addEventListener("beforeunload", e => { if (draft && data) e.preventDefault(); });

// ---------- Cài đặt ----------
async function settings() {
  const s = data.shop, behind = data.orders.filter(o => !o.synced).length;
  $("m").innerHTML = `<div class="panel narrow"><h2>Trang đặt hàng</h2><form id="s" class="stack">
      <label>Tên cửa hàng<input name="shop_name" value="${esc(s.shop_name)}" maxlength="60"></label>
      <label>Liên hệ (hiện ở cuối trang)<input name="contact" value="${esc(s.contact)}" maxlength="100" placeholder="Số điện thoại hoặc Zalo"></label>
      <label>Số cho nút Gọi điện (để trống thì ẩn nút)<input name="call_phone" type="tel" value="${esc(s.call_phone)}" maxlength="20" placeholder="0912 345 678"></label>
      <label>Số cho nút Zalo (để trống thì ẩn nút)<input name="zalo_phone" type="tel" value="${esc(s.zalo_phone)}" maxlength="20" placeholder="0912 345 678"></label>
      <label>Cách nhận hàng<input name="pickup" value="${esc(s.pickup)}" maxlength="100"></label>
      <label>Link giới thiệu trên menu (không bắt buộc)<input name="about_url" type="url" value="${esc(s.about_url)}" maxlength="200" placeholder="https://"></label>
      <label>Ngân hàng nhận chuyển khoản<select name="bank_bin"><option value="">Chưa nhận chuyển khoản</option>${options(data.banks, s.bank_bin)}</select></label>
      <label>Số tài khoản<input name="bank_account" value="${esc(s.bank_account)}" maxlength="30" autocomplete="off"></label>
      <label>Tên chủ tài khoản<input name="bank_holder" value="${esc(s.bank_holder)}" maxlength="60" autocomplete="off"></label>
      <label><input type="checkbox" name="open" ${s.open === "1" ? "checked" : ""}>Đang nhận đơn</label>
      <div><button class="pri">Lưu cài đặt</button></div></form></div>
    <div class="panel narrow"><h2>Chuyển đơn về Google Sheet</h2>
      <p class="${s.sheet_error ? "err" : s.sheet_url ? "good" : "quiet"}" style="margin-bottom:14px">${s.sheet_error ? "Lỗi lần gửi gần nhất: " + esc(s.sheet_error) : s.sheet_url ? "Đang bật." : "Chưa nối. Làm một lần theo các bước dưới đây."}${s.sheet_url && behind ? ` Còn ${behind} đơn chờ gửi.` : ""}</p>
      <ol><li>Mở <a href="${esc(s.sheet_link)}" target="_blank" rel="noopener">Google Sheet nhận đơn</a>, chọn Tiện ích mở rộng, Apps Script.</li>
        <li>Xoá hết mã có sẵn, dán đoạn này vào rồi lưu:<textarea id="code" readonly aria-label="Mã Apps Script"></textarea><button type="button" id="cp">Sao chép mã</button></li>
        <li>Bấm Triển khai, Tuỳ chọn triển khai mới, loại Ứng dụng web. Mục "Thực thi dưới dạng" chọn Tôi, mục "Ai có quyền truy cập" chọn Bất kỳ ai. Bấm Triển khai và cấp quyền.</li>
        <li>Dán URL ứng dụng web (kết thúc bằng /exec) vào đây:</li></ol>
      <form id="g" class="stack" style="margin-top:10px"><label>URL ứng dụng web<input name="url" type="url" value="${esc(s.sheet_url)}" placeholder="https://script.google.com/macros/s/.../exec"></label>
      <div class="bar" style="margin:0"><button class="pri">Lưu và thử kết nối</button>${s.sheet_url ? '<button type="button" id="sy">Gửi lại đơn còn chờ</button>' : ""}</div></form></div>
    <div class="panel narrow"><h2>Đổi mật khẩu</h2><form id="p" class="stack"><input name="u" autocomplete="username" value="${esc(user)}" hidden>
      <label>Mật khẩu hiện tại<input name="a" type="password" autocomplete="current-password" required></label>
      <label>Mật khẩu mới (từ 10 ký tự)<input name="b" type="password" minlength="10" autocomplete="new-password" required></label><div><button class="pri">Đổi mật khẩu</button></div></form></div>`;
  $("s").onsubmit = e => {
    e.preventDefault();
    const f = e.target.elements, b = { open: f.open.checked };
    for (const k of ["shop_name", "contact", "call_phone", "zalo_phone", "pickup", "about_url", "bank_bin", "bank_account", "bank_holder"]) b[k] = f[k].value;
    act(() => api("/shop", "PUT", b), "Đã lưu cài đặt");
  };
  $("g").onsubmit = e => { e.preventDefault(); const url = e.target.elements.url.value.trim(); toast("Đang thử kết nối…"); act(() => api("/sheet", "PUT", { url }), url ? "Đã nối Google Sheet" : "Đã ngắt Google Sheet"); };
  if ($("sy")) $("sy").onclick = () => act(() => api("/sync", "POST", {}), "Đã gửi sang Google Sheet");
  $("p").onsubmit = e => {
    e.preventDefault();
    const f = e.target.elements;
    act(async () => api("/password", "POST", { oldKey: await stretch(user, f.a.value), newKey: await stretch(user, f.b.value) }), "Đã đổi mật khẩu");
  };
  $("cp").onclick = async () => { try { await navigator.clipboard.writeText($("code").value); toast("Đã sao chép mã"); } catch { $("code").select(); toast("Bấm Ctrl+C để sao chép"); } };
  const script = await (await fetch("/sheet-script.txt")).text();
  if ($("code")) $("code").value = script.replace("__TOKEN__", s.sheet_token);
}
start();
