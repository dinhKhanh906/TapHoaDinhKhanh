// Khung soạn giới thiệu. Lưu thành danh sách đoạn { a: căn lề, t: [{ s, b, i, u, f, z, c }] }, không lưu HTML.
import { esc } from "/common.js";

const FONT = { serif: "Lora", hand: "Dancing Script" };
const SIZE = { sm: "2", lg: "5", xl: "6" };
const COLOR = { red: "#b3302b", green: "#2f6b3c", gold: "#7a6200" };
const PLAIN = { face: "Be Vietnam Pro", size: "3", color: "#1d2723" };
const MARKS = ["b", "i", "u"], STYLES = ["f", "z", "c"];
const nameOf = (map, v) => Object.keys(map).find(k => map[k].toLowerCase() === String(v || "").replace(/["']/g, "").toLowerCase());

function toHtml(list) {
  const run = r => {
    const attrs = (r.f ? ` face="${FONT[r.f]}"` : "") + (r.z ? ` size="${SIZE[r.z]}"` : "") + (r.c ? ` color="${COLOR[r.c]}"` : "");
    let h = esc(r.s).replace(/\n/g, "<br>");
    if (attrs) h = `<font${attrs}>${h}</font>`;
    return MARKS.reduce((x, k) => (r[k] ? `<${k}>${x}</${k}>` : x), h);
  };
  return list.map(p => `<p${p.a ? ` style="text-align:${p.a}"` : ""}>${p.t.map(run).join("") || "<br>"}</p>`).join("") || "<p><br></p>";
}
function read(root) {
  const out = [];
  let para = null;
  const add = (node, s) => {
    if (!para) out.push((para = { t: [] }));
    const up = sel => { const e = node.parentElement.closest(sel); return e && e !== root && root.contains(e) ? e : null; };
    const font = a => up(`font[${a}]`)?.getAttribute(a);
    const r = {
      s, b: up("b,strong") ? 1 : undefined, i: up("i,em") ? 1 : undefined, u: up("u") ? 1 : undefined,
      f: nameOf(FONT, font("face")), z: nameOf(SIZE, font("size")), c: nameOf(COLOR, font("color")),
    };
    const last = para.t.at(-1);
    if (last && [...MARKS, ...STYLES].every(k => last[k] === r[k])) last.s += s; else para.t.push(r);
  };
  (function walk(node) {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { const s = n.data.replace(/\u00a0/g, " "); if (s) add(n, s); }
      else if (n.nodeName === "BR") add(n, "\n");
      else if (n.nodeName === "P" || n.nodeName === "DIV") {
        const a = n.style.textAlign || n.getAttribute("align");
        out.push((para = { a: ["center", "right", "justify"].includes(a) ? a : undefined, t: [] }));
        walk(n); para = null;
      } else if (n.nodeType === 1) walk(n);
    }
  })(root);
  for (const p of out) { // trình duyệt tự thêm <br> cuối đoạn
    const last = p.t.at(-1);
    if (last?.s.endsWith("\n")) { last.s = last.s.slice(0, -1); if (!last.s) p.t.pop(); }
  }
  return out;
}

export function editor(box, value, onChange) {
  const select = (cmd, label, options) => `<select data-c="${cmd}" aria-label="${label}">${options.map(([v, t]) => `<option value="${v}">${t}</option>`).join("")}</select>`;
  const button = (cmd, face, label) => `<button type="button" data-c="${cmd}" title="${label}" aria-label="${label}">${face}</button>`;
  box.innerHTML = `<div class="tools" role="toolbar" aria-label="Định dạng chữ">
    ${select("fontName", "Kiểu chữ", [[PLAIN.face, "Chữ thường"], [FONT.serif, "Chữ có chân"], [FONT.hand, "Chữ viết tay"]])}
    ${select("fontSize", "Cỡ chữ", [["2", "Nhỏ"], ["3", "Vừa"], ["5", "Lớn"], ["6", "Rất lớn"]])}
    ${select("foreColor", "Màu chữ", [[PLAIN.color, "Màu thường"], [COLOR.red, "Đỏ"], [COLOR.green, "Xanh"], [COLOR.gold, "Vàng đậm"]])}
    ${button("bold", "<b>B</b>", "In đậm")}${button("italic", "<i>I</i>", "In nghiêng")}${button("underline", "<u>U</u>", "Gạch chân")}${button("upper", "AA", "In hoa hoặc viết thường")}
    ${button("justifyLeft", "Trái", "Căn trái")}${button("justifyCenter", "Giữa", "Căn giữa")}${button("justifyRight", "Phải", "Căn phải")}${button("justifyFull", "Đều", "Căn đều hai bên")}
    ${button("removeFormat", "Xoá định dạng", "Xoá định dạng")}${button("undo", "Hoàn tác", "Hoàn tác")}</div>
    <div id="ed" contenteditable="true" role="textbox" aria-multiline="true" aria-label="Nội dung giới thiệu">${toHtml(value)}</div>`;
  const ed = box.querySelector("#ed"), bar = box.querySelector(".tools");
  const history = [ed.innerHTML];
  let range = null;
  bar.querySelector('[data-c=fontSize]').value = PLAIN.size;
  document.execCommand("defaultParagraphSeparator", false, "p");

  const emit = () => onChange(read(ed));
  const changed = () => { if (history.at(-1) !== ed.innerHTML) history.push(ed.innerHTML); if (history.length > 100) history.shift(); emit(); };
  const undo = () => { if (history.length < 2) return; history.pop(); ed.innerHTML = history.at(-1); range = null; emit(); };
  const restore = () => { ed.focus(); if (range) { const s = getSelection(); s.removeAllRanges(); s.addRange(range); } };
  const exec = (c, v) => { document.execCommand("styleWithCSS", false, false); document.execCommand(c, false, v); };

  function swapCase() {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed) return;
    const text = sel.toString(), upper = text !== text.toLocaleUpperCase("vi"), r = sel.getRangeAt(0);
    const { startContainer: a, startOffset: ao, endContainer: z, endOffset: zo } = r;
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode()); ) {
      if (!r.intersectsNode(n)) continue;
      const from = n === a ? ao : 0, to = n === z ? zo : n.length, part = n.data.slice(from, to);
      n.data = n.data.slice(0, from) + (upper ? part.toLocaleUpperCase("vi") : part.toLocaleLowerCase("vi")) + n.data.slice(to);
    }
    const back = document.createRange();
    back.setStart(a, ao); back.setEnd(z, zo);
    sel.removeAllRanges(); sel.addRange(back);
  }
  function reflect() {
    if (!ed.isConnected) return document.removeEventListener("selectionchange", reflect);
    const s = getSelection();
    if (!s.rangeCount || !ed.contains(s.anchorNode)) return;
    range = s.getRangeAt(0).cloneRange();
    for (const b of bar.querySelectorAll("button")) if (!["upper", "undo", "removeFormat"].includes(b.dataset.c)) b.setAttribute("aria-pressed", document.queryCommandState(b.dataset.c));
    const at = a => { const n = s.focusNode, e = (n.nodeType === 3 ? n.parentElement : n).closest(`font[${a}]`); return e && ed.contains(e) ? e.getAttribute(a) : ""; };
    const [face, size, color] = bar.querySelectorAll("select");
    face.value = FONT[nameOf(FONT, at("face"))] || PLAIN.face;
    size.value = SIZE[nameOf(SIZE, at("size"))] || PLAIN.size;
    color.value = COLOR[nameOf(COLOR, at("color"))] || PLAIN.color;
  }
  document.addEventListener("selectionchange", reflect);
  bar.onmousedown = e => { if (e.target.closest("button")) e.preventDefault(); };
  bar.onclick = e => {
    const c = e.target.closest("button")?.dataset.c;
    if (!c) return;
    if (c === "undo") return undo();
    restore(); c === "upper" ? swapCase() : exec(c); changed(); reflect();
  };
  bar.onchange = e => { restore(); exec(e.target.dataset.c, e.target.value); changed(); reflect(); };
  ed.oninput = changed;
  ed.onkeydown = e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); } };
  ed.ondrop = e => e.preventDefault();
  ed.onpaste = e => { // chỉ nhận chữ, bỏ định dạng lạ
    e.preventDefault();
    const t = e.clipboardData.getData("text/plain").replace(/\r/g, "").trimEnd();
    if (t.includes("\n")) document.execCommand("insertHTML", false, t.split(/\n+/).map(x => `<p>${esc(x)}</p>`).join(""));
    else document.execCommand("insertText", false, t);
    changed();
  };
}
