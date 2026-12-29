// Bình luận chạy từ phải sang trái trên hai làn, tốc độ khác nhau.
const GAP = 72;
const SPEED = [70, 52]; // điểm ảnh mỗi giây

export function startBand(band, toggle) {
  const box = band.querySelector(".lanes");
  const lanes = [...band.querySelectorAll(".lane")].map((el, i) => ({ el, speed: SPEED[i], last: null }));
  const flying = new Map(); // id bình luận -> animation đang chạy
  let pool = [], fresh = [], cursor = 0, hover = false;
  let stopped = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let width = box.clientWidth;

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
  // Thả một bình luận vào làn, mép trái bắt đầu ở x. Trả về mép phải của nó.
  function launch(lane, x) {
    const c = pick();
    if (!c) return Infinity;
    const p = document.createElement("p"), b = document.createElement("b");
    b.textContent = c.name;
    p.append(b, c.text);
    lane.el.append(p);
    const size = p.offsetWidth;
    const run = p.animate([{ transform: `translateX(${width}px)` }, { transform: `translateX(${-size}px)` }],
      { duration: ((width + size) / lane.speed) * 1000, fill: "both" });
    run.currentTime = ((width - x) / lane.speed) * 1000;
    if (stopped || hover) run.pause();
    run.onfinish = () => { p.remove(); flying.delete(c.id); };
    flying.set(c.id, run);
    lane.last = { run, clear: ((size + GAP) / lane.speed) * 1000 };
    return x + size;
  }
  // Lấp sẵn dải để vừa mở trang đã có chữ, không phải chờ.
  function fill() {
    flying.forEach(run => run.cancel());
    flying.clear();
    width = box.clientWidth;
    lanes.forEach(lane => { lane.el.replaceChildren(); lane.last = null; });
    const next = lanes.map((_, i) => 28 + i * 90);
    for (;;) { // luôn thả vào làn đang trống nhiều nhất để ít bình luận vẫn chia đều
      const i = next[0] <= next[1] ? 0 : 1;
      if (next[i] >= width) break;
      next[i] = launch(lanes[i], next[i]) + GAP;
    }
  }
  function apply() {
    flying.forEach(run => (stopped || hover ? run.pause() : run.play()));
    toggle.textContent = stopped ? "Chạy" : "Dừng";
  }
  setInterval(() => {
    if (stopped || hover || document.hidden) return;
    for (const lane of lanes)
      if (!lane.last || lane.last.run.playState === "finished" || lane.last.run.currentTime >= lane.last.clear) launch(lane, width);
  }, 200);
  box.onpointerenter = e => { if (e.pointerType === "mouse") { hover = true; apply(); } };
  box.onpointerleave = () => { if (hover) { hover = false; apply(); } };
  toggle.onclick = () => { stopped = !stopped; apply(); };
  let timer;
  addEventListener("resize", () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (box.clientWidth !== width) fill(); }, 200);
  });

  return list => {
    const known = new Set(pool.map(c => c.id)), first = !pool.length;
    if (!first) fresh.push(...list.filter(c => !known.has(c.id))); // bình luận mới được chạy trước
    pool = list;
    if (first && list.length) { fill(); apply(); }
  };
}
