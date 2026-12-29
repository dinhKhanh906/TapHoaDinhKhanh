import { $, esc, vnd, when, call } from "/common.js";
import { showChat } from "/chat.js";
import { UNITS, LABELS, priceIn } from "/units.js";

const STATUS = { new: "Chờ xác nhận", confirmed: "Đã xác nhận", delivered: "Đã nhận hàng", cancelled: "Đã huỷ" };
const form = $("form");
const qty = {}, unit = {};
let products = [], open = false, qrOn = false;

// ---------- Cửa hàng và số lượng ----------
function showAbout(raw) {
  let list = [];
  try { list = JSON.parse(raw); } catch {}
  $("about").replaceChildren(...list.map(p => {
    const el = document.createElement("p");
    if (p.a) el.style.textAlign = p.a;
    for (const r of p.t) {
      let n = document.createElement("span");
      n.textContent = r.s;
      n.className = [r.f && "f-" + r.f, r.z && "z-" + r.z, r.c && "c-" + r.c].filter(Boolean).join(" ");
      for (const k of ["b", "i", "u"]) if (r[k]) { const w = document.createElement(k); w.append(n); n = w; }
      el.append(n);
    }
    return el;
  }));
}
function draw() {
  let sum = 0, unknown = false;
  for (const p of products) if (qty[p.id]) p.price === null ? (unknown = true) : (sum += priceIn(p.price, unit[p.id]) * qty[p.id]);
  $("total").textContent = unknown ? "Báo giá sau" : vnd(sum);
  $("hint").textContent = unknown ? "Cửa hàng sẽ báo giá khi gọi xác nhận." : form.elements.pay.value === "qr" ? "Mã QR hiện ngay sau khi bạn đặt." : "";
}
function setQty(id, n) {
  qty[id] = Math.max(0, Math.min(500, Math.floor(+n) || 0));
  document.querySelector(`[data-q="${id}"]`).value = qty[id];
  draw();
}
function setUnit(id, u) {
  unit[id] = u;
  const { price } = products.find(p => p.id === +id);
  document.querySelector(`[data-price="${id}"]`).textContent = price === null ? "Báo giá sau" : `${vnd(priceIn(price, u))} / ${u}`;
  draw();
}
async function load() {
  try {
    const { shop, products: list } = await call("/api/shop");
    products = list; open = shop.open;
    $("shop").textContent = shop.shop_name;
    if (shop.shop_name) document.title += " | " + shop.shop_name;
    $("contact").textContent = shop.contact ? "Liên hệ: " + shop.contact : "";
    if (shop.zalo_phone) { $("zaloBtn").href = "https://zalo.me/" + shop.zalo_phone; $("zaloBtn").hidden = false; }
    if (shop.call_phone) { $("callBtn").href = "tel:" + shop.call_phone; $("callBtn").hidden = false; }
    $("pickup").textContent = shop.pickup;
    $("closed").hidden = open;
    qrOn = shop.qr;
    $("qrOpt").hidden = !qrOn;
    if (shop.about_url) { $("aboutLink").href = shop.about_url; $("aboutLink").hidden = false; }
    showAbout(shop.about);
    $("items").innerHTML = products.map(p => `<div class="item"><div><strong>${esc(p.name)}</strong><small>${esc(p.description)}</small>
      <span class="price" data-price="${p.id}"></span></div>
      <div class="amount"><div class="units" role="radiogroup" aria-label="Đơn vị ${esc(p.name)}">${Object.keys(UNITS).map((u, i) => `<label><input type="radio" name="unit-${p.id}" value="${u}" data-u="${p.id}" ${i ? "" : "checked"}>${LABELS[u]}</label>`).join("")}</div>
      <div class="step"><button type="button" data-d="-1" data-id="${p.id}" aria-label="Bớt ${esc(p.name)}">−</button><input type="number" min="0" max="500" value="0" data-q="${p.id}" aria-label="Số lượng ${esc(p.name)}"><button type="button" data-d="1" data-id="${p.id}" aria-label="Thêm ${esc(p.name)}">+</button></div></div></div>`).join("")
      || '<p class="quiet">Hiện chưa có loại chè nào đang bán.</p>';
    for (const p of products) setUnit(p.id, Object.keys(UNITS)[0]);
    if (products.length === 1) setQty(products[0].id, 1);
    $("go").disabled = !open || !products.length;
  } catch {
    $("items").innerHTML = '<p class="err">Không tải được các loại chè. Tải lại trang để thử lại.</p>';
  }
  draw();
}
$("items").onclick = e => { const b = e.target.closest("[data-d]"); if (b) setQty(b.dataset.id, (qty[b.dataset.id] || 0) + +b.dataset.d); };
$("items").onchange = e => { const { q, u } = e.target.dataset; if (q) setQty(q, e.target.value); if (u) setUnit(u, e.target.value); };
form.onchange = draw;

// ---------- Đặt hàng ----------
async function payBox(code) {
  try {
    const p = await call("/api/pay", { method: "POST", body: { code }, retry: true });
    const src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(p.svg);
    return `<div class="pay"><strong>Quét mã bằng ứng dụng ngân hàng</strong><img src="${src}" alt="Mã QR chuyển khoản ${esc(p.bank)}"><a href="${src}" download="${esc(p.code)}.svg">Lưu mã QR</a>
      <div class="pair"><span>Ngân hàng</span><span>${esc(p.bank)}</span></div><div class="pair"><span>Số tài khoản</span><b>${esc(p.account)}</b></div>
      ${p.holder ? `<div class="pair"><span>Chủ tài khoản</span><span>${esc(p.holder)}</span></div>` : ""}
      <div class="pair"><span>Số tiền</span><b>${vnd(p.total)}</b></div><div class="pair"><span>Nội dung</span><b>${esc(p.code)}</b></div>
      <p class="quiet">Mã đã có sẵn số tiền và nội dung. Cửa hàng kiểm tra rồi xác nhận đã thanh toán.</p></div>`;
  } catch (x) { return `<p class="err">${esc(x.message)}</p>`; }
}
let rid = "", ridFor = "";
const mine = new Set();
form.onsubmit = async e => {
  e.preventDefault();
  const err = $("err"), go = $("go"), f = form.elements;
  const bad = (m, name) => { err.textContent = m; if (name) f[name].focus(); };
  err.textContent = "";
  const items = products.filter(p => qty[p.id]).map(p => ({ id: p.id, qty: qty[p.id], unit: unit[p.id] }));
  if (!items.length) return bad("Chọn ít nhất một loại chè.");
  if (!f.name.value.trim()) return bad("Nhập họ tên.", "name");
  if (!/^(\+?84|0)\d{9,10}$/.test(f.phone.value.replace(/[\s.\-()]/g, ""))) return bad("Số điện thoại chưa đúng. Ví dụ: 0912 345 678.", "phone");
  const order = { name: f.name.value, phone: f.phone.value, note: f.note.value, pay: f.pay.value, website: f.website.value, hideName: f.hideName.checked, items };
  const key = JSON.stringify(order);
  if (key !== ridFor) { ridFor = key; rid = crypto.randomUUID(); } // cùng nội dung thì cùng mã, gửi lại không tạo đơn đôi
  go.disabled = true; go.textContent = "Đang gửi…";
  try {
    const d = await call("/api/orders", { method: "POST", body: { ...order, rid }, retry: true });
    mine.add(d.phone.slice(0, 2) + "*****" + d.phone.slice(-3));
    $("sheet").innerHTML = `<div class="done" tabindex="-1" id="done"><h2>Đã nhận đơn của bạn</h2><p class="code">${esc(d.code)}</p>
      <p><strong>${esc(d.name)}</strong>, số điện thoại ${esc(d.phone)}</p><p>Lưu lại mã đơn này. Cửa hàng sẽ gọi điện để xác nhận. ${esc($("pickup").textContent)}.</p>
      <div id="donePay"></div><button type="button" class="go" id="again">Đặt đơn khác</button></div>`;
    $("again").onclick = () => location.reload();
    $("done").focus({ preventScroll: true });
    $("sheet").scrollIntoView({ block: "start" });
    if (d.pay === "qr") $("donePay").innerHTML = d.total ? await payBox(d.code) : '<p class="quiet">Đơn chưa có giá. Khi có giá, bấm Kiểm tra đơn để lấy mã QR.</p>';
  } catch (x) { bad(x.message); go.disabled = false; go.textContent = "Đặt chè"; }
};

// ---------- Kiểm tra đơn ----------
$("openFind").onclick = () => $("find").showModal();
$("closeFind").onclick = () => $("find").close();
$("findForm").onsubmit = async e => {
  e.preventDefault();
  const f = e.target, b = f.querySelector("button"), out = $("findOut");
  $("findErr").textContent = ""; out.innerHTML = ""; b.disabled = true;
  try {
    const list = await call("/api/lookup", { method: "POST", body: { phone: f.elements.phone.value }, retry: true });
    out.innerHTML = list.map(o => {
      const due = !o.paid && o.status !== "cancelled";
      return `<div class="found"><div class="pair"><strong>${esc(o.code)}</strong><span>${STATUS[o.status]}</span></div><p class="quiet">${when(o.at)}</p>
        ${o.items.map(i => `<div class="pair"><span>${esc(i.name)}</span><span>${i.qty} ${esc(i.unit)}</span></div>`).join("")}
        <div class="pair"><span>Tổng tiền</span><strong>${o.total === null ? "Báo giá sau" : vnd(o.total)}</strong></div>
        ${o.paid ? '<div class="pair"><span>Thanh toán</span><span class="ok">Đã thanh toán</span></div>' : due ? '<div class="pair"><span>Thanh toán</span><span class="due">Chưa thanh toán</span></div>' : ""}
        ${due && o.total && qrOn ? `<button type="button" class="second" data-code="${esc(o.code)}">Thanh toán bằng mã QR</button>` : ""}</div>`;
    }).join("") || '<p class="quiet" style="margin-top:18px">Chưa có đơn nào đặt bằng số này.</p>';
  } catch (x) { $("findErr").textContent = x.message; }
  b.disabled = false;
};
$("findOut").onclick = async e => {
  const b = e.target.closest("[data-code]");
  if (b) { b.disabled = true; b.outerHTML = await payBox(b.dataset.code); }
};

// ---------- Bình luận ----------
let comments = [], shownCount = 6;
function drawComments() {
  showChat(comments);
  $("cmList").innerHTML = (comments.slice(0, shownCount).map(c => `<article class="cm"><b>${esc(c.name)}</b><small>${when(c.at)}</small><p>${esc(c.text)}</p></article>`).join("")
    || '<p class="quiet">Chưa có bình luận nào. Bạn viết bình luận đầu tiên nhé.</p>')
    + (comments.length > shownCount ? '<button type="button" class="second" id="cmMore">Xem thêm bình luận</button>' : "");
}
$("cmList").onclick = e => { if (e.target.id === "cmMore") { shownCount += 12; drawComments(); } };
async function loadComments() {
  try {
    const list = await call("/api/comments");
    if (!comments.length || JSON.stringify(list) !== JSON.stringify(comments)) { comments = list; drawComments(); }
  } catch {}
}
const cm = $("cmForm");
cm.elements.text.oninput = () => { $("cmCount").textContent = `Còn ${200 - cm.elements.text.value.length} ký tự`; };
// Bảng emoji: chèn vào đúng vị trí con trỏ trong ô bình luận.
const EMOJI = [["🍵", "Chén trà"], ["🌿", "Lá chè"], ["🍃", "Lá bay"], ["😊", "Mỉm cười"], ["😄", "Cười tươi"], ["😂", "Cười ra nước mắt"], ["😍", "Mê tít"], ["🥰", "Yêu thích"], ["😋", "Ngon"], ["😌", "Thư thái"], ["🤔", "Suy nghĩ"], ["😢", "Buồn"], ["👍", "Thích"], ["👏", "Vỗ tay"], ["🙏", "Cảm ơn"], ["💪", "Khoẻ"], ["🤝", "Bắt tay"], ["❤️", "Trái tim"], ["💚", "Tim xanh"], ["🌹", "Hoa hồng"], ["🎁", "Quà"], ["🎉", "Chúc mừng"], ["🔥", "Tuyệt đỉnh"], ["⭐", "Ngôi sao"]];
$("emoList").innerHTML = EMOJI.map(([e, name]) => `<button type="button" data-e="${e}" aria-label="${name}" title="${name}">${e}</button>`).join("");
$("emoBtn").onclick = () => $("emoBtn").setAttribute("aria-expanded", !($("emoList").hidden = !$("emoList").hidden));
$("emoList").onpointerdown = e => e.preventDefault(); // giữ con trỏ trong ô, không làm bàn phím điện thoại bật tắt
$("emoList").onclick = e => {
  const icon = e.target.closest("button")?.dataset.e, t = cm.elements.text;
  if (!icon || t.value.length - (t.selectionEnd - t.selectionStart) + icon.length > t.maxLength) return;
  t.setRangeText(icon, t.selectionStart, t.selectionEnd, "end");
  t.oninput();
};
cm.onsubmit = async e => {
  e.preventDefault();
  const f = cm.elements, b = cm.querySelector("button.second");
  $("cmErr").textContent = $("cmOk").textContent = "";
  if (!f.name.value.trim()) { $("cmErr").textContent = "Nhập tên của bạn."; return f.name.focus(); }
  if (f.text.value.trim().length < 2) { $("cmErr").textContent = "Viết vài chữ về chè nhé."; return f.text.focus(); }
  b.disabled = true;
  try {
    await call("/api/comments", { method: "POST", body: { name: f.name.value, text: f.text.value, website: f.website.value } });
    f.text.value = ""; f.text.oninput();
    $("cmOk").textContent = "Đã đăng bình luận của bạn.";
    loadComments();
  } catch (x) { $("cmErr").textContent = x.message; }
  b.disabled = false;
};

// ---------- Thông báo đơn mới (đơn thật trong 24 giờ qua) ----------
const seen = new Set(), queue = [];
let busy = false, first = true, closeNews = () => {};
const wait = ms => new Promise(r => setTimeout(r, ms));
const ago = t => { const m = Math.floor((Date.now() - t) / 6e4); return m < 1 ? "Vừa xong" : m < 60 ? m + " phút trước" : Math.floor(m / 60) + " giờ trước"; };
$("newsClose").onclick = () => closeNews();
async function showNews() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const o = queue.shift();
    if (mine.has(o.phone)) continue;
    $("newsText").innerHTML = `<b>${esc(o.name)}</b> (${esc(o.phone)}) đã đặt ${o.qty.toLocaleString("vi-VN")} ${esc(o.unit)}<small>${ago(o.at)}</small>`;
    $("news").classList.add("on");
    await Promise.race([wait(6000), new Promise(r => (closeNews = r))]);
    $("news").classList.remove("on");
    await wait(1500);
  }
  busy = false;
}
async function poll() {
  if (document.hidden) return;
  loadComments();
  try {
    const list = (await call("/api/recent", { retry: false })).filter(o => !seen.has(o.id));
    list.forEach(o => seen.add(o.id));
    queue.push(...(first ? list.slice(0, 3) : list.reverse()));
    first = false;
    showNews();
  } catch {}
}
load();
loadComments();
setTimeout(poll, 1500);
setInterval(poll, 20000);
document.addEventListener("visibilitychange", poll);
