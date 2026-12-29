// Bình luận dạng bong bóng chat, trôi từ dưới lên ở bên trái như livestream.
import { $ } from "/common.js";

const KEY = "chat-off";
const SPEED = 32; // điểm ảnh mỗi giây
const MIN_GAP = 14;
const EDGE = 24; // vùng mờ ở mép dưới
const root = document.documentElement;
const box = $("chat"), toggle = $("chatToggle");
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const flying = new Map(); // id bình luận -> { el, run }
let pool = [], fresh = [], cursor = 0, last = null;
let height = 0, gap = MIN_GAP, hover = false, open = true;

function bubble(c) {
  const p = document.createElement("p"), b = document.createElement("b");
  b.textContent = c.name;
  p.append(b, c.text);
  box.append(p);
  return p;
}
function pick() {
  while (fresh.length) {
    const c = fresh.shift();
    if (!flying.has(c.id)) return c;
  }
  for (let i = 0; i < pool.length; i++) {
    const c = pool[cursor++ % pool.length];
    if (!flying.has(c.id)) return c;
  }
}
const paused = () => still || hover || document.hidden;
// Thả một bong bóng, y(size) là vị trí mép trên lúc bắt đầu.
function launch(y) {
  const c = pick();
  if (!c) return null;
  const el = bubble(c), size = el.offsetHeight;
  const run = el.animate([{ transform: `translateY(${height}px)` }, { transform: `translateY(${-size}px)` }],
    { duration: ((height + size) / SPEED) * 1000, fill: "both" });
  run.currentTime = ((height - y(size)) / SPEED) * 1000;
  if (paused()) run.pause();
  run.onfinish = () => { el.remove(); flying.delete(c.id); };
  flying.set(c.id, { el, run });
  return { run, size, top: y(size) };
}
function clear() {
  flying.forEach(f => f.run.cancel());
  flying.clear();
  box.replaceChildren();
  last = null;
}
// Ít bình luận thì giãn khoảng cách để chúng chia đều cả cột.
function measure() {
  const all = pool.map(bubble), sizes = all.map(el => el.offsetHeight);
  all.forEach(el => el.remove());
  const total = sizes.reduce((a, b) => a + b, 0);
  gap = Math.max(MIN_GAP, (height + Math.max(0, ...sizes) - total) / (sizes.length || 1));
}
// Xếp sẵn từ dưới lên, mới nhất ở dưới cùng, để vừa mở trang đã có bình luận.
function fill() {
  clear();
  height = box.clientHeight;
  if (!open || !height || !pool.length) return;
  measure();
  fresh = []; cursor = 0;
  let bottom = height - EDGE;
  while (bottom > 0) {
    const f = launch(size => bottom - size);
    if (!f) break;
    last ??= f;
    bottom = f.top - (still ? MIN_GAP : gap);
  }
}
const apply = () => flying.forEach(({ run }) => (paused() ? run.pause() : run.play()));

setInterval(() => {
  if (!open || paused() || !height) return;
  if (!last || last.run.playState === "finished" || last.run.currentTime >= ((last.size + gap) / SPEED) * 1000) last = launch(() => height) || last;
}, 100);
box.addEventListener("pointerover", e => { if (e.pointerType === "mouse") { hover = true; apply(); } });
box.addEventListener("pointerout", e => { if (hover && !box.contains(e.relatedTarget)) { hover = false; apply(); } });
document.addEventListener("visibilitychange", apply);
let timer;
addEventListener("resize", () => {
  clearTimeout(timer);
  timer = setTimeout(() => { if (box.clientHeight !== height) fill(); }, 200);
});

function setOpen(on) {
  open = on; hover = false;
  root.classList.toggle("chat-off", !on);
  toggle.textContent = on ? "Ẩn bình luận" : "Hiện bình luận";
  fill();
}
toggle.onclick = () => {
  setOpen(!open);
  try { localStorage.setItem(KEY, open ? "0" : "1"); } catch {}
};
let saved = null;
try { saved = localStorage.getItem(KEY); } catch {}
// Khách đã tự chọn thì giữ nguyên, chưa chọn thì điện thoại (cả khi xoay ngang) ẩn, máy tính hiện.
setOpen(saved ? saved === "0" : !matchMedia("(max-width:900px),(max-height:500px)").matches);

// list: mới nhất đứng đầu, đúng thứ tự API trả về.
export function showChat(list) {
  const known = new Set(pool.map(c => c.id)), live = new Set(list.map(c => c.id));
  const started = pool.length > 0;
  pool = list;
  toggle.hidden = !list.length;
  if (!started || still) return fill();
  fresh = [...fresh, ...list.filter(c => !known.has(c.id)).reverse()].filter(c => live.has(c.id)); // bình luận mới được chạy trước
  flying.forEach(({ el, run }, id) => { if (!live.has(id)) { run.cancel(); el.remove(); flying.delete(id); } });
  if (last && !last.run.currentTime) last = null;
  if (open && height) measure();
}
