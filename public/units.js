// Đơn vị bán, tính theo số lạng. Giá trong admin luôn là giá 1 kg. Trang khách, admin và máy chủ dùng chung file này.
export const UNITS = { "lạng": 1, kg: 10 };
export const LABELS = { "lạng": "Lạng (100g)", kg: "Kg" };

export const priceIn = (kgPrice, unit) => (kgPrice === null ? null : (kgPrice * UNITS[unit]) / 10);
// Tổng khối lượng theo kg. Đơn cũ đặt theo gói thì không quy đổi được, trả về null.
export const kgOf = items => (items.every(i => Object.hasOwn(UNITS, i.unit)) ? items.reduce((s, i) => s + i.qty * UNITS[i.unit], 0) / 10 : null);
