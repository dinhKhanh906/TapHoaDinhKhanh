import qrcode from "qrcode-generator";

export const BANKS = {
  970436: "Vietcombank", 970415: "VietinBank", 970418: "BIDV", 970405: "Agribank", 970407: "Techcombank",
  970422: "MBBank", 970416: "ACB", 970432: "VPBank", 970423: "TPBank", 970403: "Sacombank", 970437: "HDBank",
  970441: "VIB", 970443: "SHB", 970426: "MSB", 970448: "OCB", 970440: "SeABank", 970431: "Eximbank",
  970449: "LPBank", 970428: "Nam A Bank", 970412: "PVcomBank",
};

const field = (id, value) => id + String(value.length).padStart(2, "0") + value;

function crc16(text) {
  let crc = 0xffff;
  for (const ch of text) {
    crc ^= ch.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) crc = (crc & 0x8000 ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

// Chuỗi VietQR (chuẩn EMVCo của NAPAS), đã kèm số tiền và nội dung chuyển khoản.
export function payload({ bin, account, amount, content }) {
  const receiver = field("00", bin) + field("01", account);
  const body =
    field("00", "01") + field("01", "12") +
    field("38", field("00", "A000000727") + field("01", receiver) + field("02", "QRIBFTTA")) +
    field("53", "704") + field("54", String(amount)) + field("58", "VN") +
    field("62", field("08", content)) + "6304";
  return body + crc16(body);
}

export function qrSvg(text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
}
