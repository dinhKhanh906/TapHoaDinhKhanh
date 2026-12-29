export const $ = id => document.getElementById(id);
export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
export const vnd = n => n.toLocaleString("vi-VN") + " đ";
export const when = t => new Date(t).toLocaleString("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric",
});

// Gọi API. retry chỉ bật cho yêu cầu gửi hai lần vẫn an toàn.
export async function call(path, { method = "GET", body, retry = method === "GET" } = {}) {
  let res, data;
  for (let i = 0; ; i++) {
    try {
      res = await fetch(path, body === undefined ? { method } : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      data = await res.json();
      break;
    } catch {
      if (!retry || i >= 4) throw new Error("Không kết nối được. Kiểm tra mạng rồi thử lại.");
      await new Promise(r => setTimeout(r, 300 * 2 ** i));
    }
  }
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}
