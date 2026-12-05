# Ôn tập OOP Java (IT3101E)

Next.js (App Router, TypeScript) static site: tóm tắt 16 bài, thuật ngữ, flashcards, gần 470 câu trắc nghiệm, gần 200 diagram.

```bash
npm install
npm run dev      # http://localhost:3000
npm run build    # xuất site tĩnh vào ./out
node scripts/validate.mjs [id ...]   # kiểm tra data trước khi build
```

Nội dung nằm trong `data/*.json` (một file mỗi bài). Sửa JSON, chạy validate, rồi build lại.
Tiến độ (bài đã ôn, điểm quiz, câu sai) lưu bằng localStorage trên trình duyệt của bạn.

## Cấu trúc một section

`heading`, `points[]`, `table` / `tables[]` (`{title, head[], rows[][]}`), `code`, `mermaid`,
`diagrams[]` (`{title, src, caption}`), `examples[]` (`{title, code, lang, explain}`), `pitfalls[]`, `note`.
Xem kiểu đầy đủ ở `lib/data.ts`.

## Quy ước viết text

Áp dụng cho mọi trường text (summary, points, note, caption, terms, quiz...):

- Không viết đoạn dài: mỗi ý một dòng `- `; ý con thụt thêm 2 space.
  - Mỗi dòng tối đa 200 ký tự (validator kiểm tra).
- Code ngắn trong câu: `` `backtick` ``. Code nhiều dòng: fence ```` ```java ```` (cả trong câu hỏi quiz).
- Số và công thức: LaTeX giữa hai dấu `$`, ví dụ `$2^{31}-1$`. Dấu `$` thường phải nằm trong backtick.
- `**đậm**` cho từ khoá cần nhấn.
- Section vượt ngoài slide thêm hậu tố ` (mở rộng)` vào heading.

`scripts/validate.mjs` kiểm tra JSON, đáp án quiz, cú pháp mermaid, KaTeX, code fence, dấu `$` lạc và độ dài dòng.
