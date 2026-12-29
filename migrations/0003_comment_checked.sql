-- Bình luận hiện ngay, không chờ duyệt. checked=0 là admin chưa xem, nằm ở vùng "Bình luận mới".
-- Bình luận đang ẩn từ trước vẫn ẩn, nằm ở vùng đó để admin quyết định.
ALTER TABLE comments ADD COLUMN checked INTEGER NOT NULL DEFAULT 0;
UPDATE comments SET checked=1 WHERE visible=1;
DELETE FROM settings WHERE key='moderate';
