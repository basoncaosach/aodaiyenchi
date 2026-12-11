# Kho Áo Dài

Phần mềm quản lý kho áo dài cho shop nhỏ: xuất/nhập kho, giá mua, giá bán, vị trí
lưu trữ theo kệ–tầng–ô, mã sản phẩm + tem QR để quét là trừ kho, nhập hàng bằng
giọng nói tiếng Việt, ảnh mẫu áo, báo cáo doanh thu/lãi và sao lưu CSV.

App chạy trọn bộ trên **Cloudflare** (Workers + D1, R2 tùy chọn) dưới dạng **PWA**:
mở bằng link trên điện thoại, thêm vào màn hình chính là dùng như app, không cần
App Store/Google Play. Cloudflare không tự tạm dừng khi lâu không dùng, nên shop
nghỉ cả tháng mở lại dữ liệu vẫn nguyên vẹn và không tốn phí duy trì.

## Tính năng

- **Tổng quan:** doanh thu/lãi hôm nay, tồn kho, giá trị kho, cảnh báo sắp hết, mẫu bán chạy.
- **Kho:** tìm kiếm theo tên/màu/mã/vị trí, lọc theo size, chi tiết từng mẫu kèm ảnh,
  giá mua/bán, vị trí kệ (ví dụ `K02-T3-O05`), mã QR.
- **Quét & Bán:** quét QR bằng camera, nhập mã tay hoặc bấm chọn mẫu → giỏ bán →
  bấm xác nhận mới trừ tồn (trừ nguyên tử, không bán âm kho), hoàn tác lần bán
  gần nhất, khách trả hàng cộng lại tồn.
- **Nhập hàng bằng giọng nói:** nói một câu như
  *“áo dài lụa sen màu đen, size S 10, size M 20, L 30, mua 300, bán 500, kệ 2, tầng 3 ô 5”*
  — app tự phân loại tên mẫu, màu vải (tự do, không giới hạn bảng màu), từng size
  kèm số lượng, giá mua/bán viết tắt (“mua 300” = 300.000₫, “1 triệu 2”, số đọc
  bằng chữ) và vị trí kệ/tầng/ô. Sau đó hiện màn **xem lại** với nút
  **“Duyệt & lưu vào kho”** — chưa duyệt thì chưa lưu. Cũng nhập tay bằng form,
  thêm ảnh mẫu (chụp/chọn từ thư viện, tự nén), nhiều size chung một ảnh.
- **In tem QR:** in toàn kho, theo mẫu hoặc ngay sau nhập hàng; khổ tem nhiệt
  40×30mm, 50×30mm và tờ A4 nhiều tem; tải file in (mở rồi Ctrl+P) hoặc ảnh PNG
  gửi sang app máy in tem. Tem có tên mẫu, màu/size, giá bán, vị trí, QR chứa mã
  sản phẩm — không có giá mua.
- **Báo cáo:** doanh thu 7 ngày, mẫu bán chạy 30 ngày, tồn lâu trên 60 ngày, sắp
  hết, giá trị theo kệ, lịch sử xuất nhập (ai, lúc nào, số lượng, giá tại thời điểm đó).
- **Tài khoản & phân quyền:** lần đầu mở app tạo tài khoản chủ shop; chủ tạo thêm
  tài khoản nhân viên. Nhân viên bán/nhập hàng được nhưng **không thấy giá mua và
  lãi** (máy chủ cắt các trường này khỏi dữ liệu trả về, không chỉ ẩn trên giao diện).
- **Sao lưu:** xuất CSV tồn kho + lịch sử mở bằng Excel (chỉ chủ shop).

## Kiến trúc

```
public/          Giao diện PWA (HTML/CSS/vanilla JS, không cần build)
  index.html     Khung app 5 tab kiểu iOS, sáng/tối theo máy
  app.js         Toàn bộ logic giao diện
  parser.js      Bộ phân loại câu nói tiếng Việt (có test riêng)
  manifest.webmanifest, sw.js, icon-*   PWA: thêm vào màn hình chính
src/index.js     Cloudflare Worker: API /api/* + phục vụ giao diện tĩnh
schema.sql       Schema D1 (tham khảo — app tự tạo bảng khi chạy lần đầu)
test/            Test parser + test API (node --test)
wrangler.toml    Cấu hình Worker, binding D1 (DB) và R2 (IMAGES, tùy chọn)
```

- Dữ liệu kho lưu ở **D1** (SQLite của Cloudflare). App tự tạo bảng nếu chưa có,
  nên deploy xong mở link là dùng, không phải chạy lệnh tạo bảng.
- Ảnh mẫu: nếu có binding **R2** thì lưu trên R2; nếu chưa bật R2 thì tự lưu ảnh
  đã nén vào D1. Xem mục “Ảnh mẫu và R2” bên dưới.
- Mật khẩu được băm PBKDF2, phiên đăng nhập dùng cookie HttpOnly.

## Chạy thử trên máy tính (local)

Cần cài [Node.js](https://nodejs.org) bản LTS.

```bash
npm install
npm test          # chạy test parser + API
npm run dev       # mở http://localhost:8787, D1 giả lập trên máy
```

Lần đầu mở sẽ hiện màn tạo tài khoản chủ shop.

## Đưa lên Cloudflare (deploy thật)

### Bước 1 — Tạo tài khoản Cloudflare miễn phí

Vào <https://dash.cloudflare.com/sign-up>, đăng ký bằng email, xác nhận email.
Gói miễn phí đủ dùng cho shop nhỏ, không cần thẻ cho Workers + D1.

### Bước 2 — Cài công cụ và đăng nhập

Trên máy tính có Node.js, trong thư mục code này:

```bash
npm install
npx wrangler login     # mở trình duyệt để đăng nhập Cloudflare, bấm Allow
```

### Bước 3 — Tạo cơ sở dữ liệu D1

```bash
npx wrangler d1 create khoaodai-db
```

Lệnh in ra một đoạn cấu hình có `database_id = "xxxxxxxx-..."`. Mở file
`wrangler.toml`, thay dòng:

```toml
database_id = "REPLACE_WITH_D1_DATABASE_ID"
```

bằng mã thật vừa nhận. (`database_id` không phải mật khẩu, để trong code/GitHub
được.) Không cần tạo bảng — app tự tạo khi chạy lần đầu. Muốn xem schema thì
mở `schema.sql`.

### Bước 4 — Deploy

```bash
npm run deploy
```

Xong sẽ có link dạng `https://khoaodai.<tên-tài-khoản>.workers.dev`.
Mở link trên điện thoại:

1. **Tạo tài khoản chủ shop** ở màn thiết lập lần đầu (chỉ hiện một lần).
2. Thêm vào màn hình chính: Android/Chrome bấm menu ⋮ → “Thêm vào màn hình chính”;
   iPhone/Safari bấm Chia sẻ → “Thêm vào MH chính”. Sau đó mở như app thường.
3. Vào biểu tượng tài khoản góc trên để tạo thêm tài khoản nhân viên nếu cần.

### Bước 5 (khuyên dùng) — Nối GitHub để push code là tự deploy

Code ở repo `basoncaosach/khoaodai`. Sau lần deploy đầu bằng lệnh ở Bước 4:

1. Vào Cloudflare Dashboard → **Workers & Pages** → chọn Worker `khoaodai`
   → **Settings** → **Builds** → **Connect** → chọn GitHub và repo `khoaodai`.
2. Build command để trống, deploy command: `npx wrangler deploy`, thư mục gốc `/`.
3. Từ đó mỗi lần đẩy code lên nhánh chính, Cloudflare tự deploy bản mới.
   Nhớ commit `wrangler.toml` đã điền `database_id` thật.

## Ảnh mẫu và R2 (lưu ý thẻ thanh toán)

Mặc định app **không cần R2**: ảnh mẫu được nén nhỏ ngay trên điện thoại rồi lưu
vào D1, deploy được ngay không cần thẻ. D1 miễn phí 5GB, ảnh nén khoảng
100–300KB/ảnh nên chứa được hàng nghìn mẫu — đủ cho shop nhỏ trong thời gian dài.

Khi muốn chuyển ảnh sang **R2** (miễn phí 10GB, hợp khi kho ảnh lớn): bật R2
trong Cloudflare Dashboard có thể yêu cầu thêm phương thức thanh toán để hoàn
tất bước checkout, dù mức dùng của shop nhỏ thường vẫn nằm trong hạn mức miễn
phí. Nếu chấp nhận:

```bash
npx wrangler r2 bucket create khoaodai-images
```

rồi bỏ dấu `#` ở 3 dòng `[[r2_buckets]]` trong `wrangler.toml` và deploy lại.
Ảnh mới sẽ lưu trên R2; ảnh cũ trong D1 vẫn xem bình thường.

## Sử dụng hằng ngày

- **Nhập hàng:** tab Nhập hàng → bấm mic nói một câu → kiểm tra màn xem lại →
  **Duyệt & lưu vào kho** → in tem dán lên áo. Nút mic trực tiếp chạy tốt trên
  Chrome/Android; trên Firefox hãy dùng mic của bàn phím đọc vào ô nhập rồi bấm
  “Phân loại & xem duyệt”.
- **Bán hàng:** tab Quét & Bán → mở camera quét tem (cần cho phép quyền camera;
  app chạy HTTPS nên điện thoại mới cho dùng camera/micro) → kiểm tra giỏ →
  **Xác nhận bán**. Quét nhầm thì bấm − trong giỏ, bán nhầm thì “Hoàn tác lần
  bán gần nhất”.
- **In tem:** tab Kho → “In tem QR toàn kho”, hoặc bấm vào từng mẫu → “In tem”.
  Chọn khổ tem đúng với máy in, tải file in, mở file bấm Ctrl+P (điện thoại:
  Chia sẻ → In), chọn đúng khổ giấy, tỉ lệ 100%.
- **Sao lưu:** tab Báo cáo → tải CSV tồn kho + lịch sử, giữ một bản ngoài app
  (Google Drive, máy tính…). Nên làm định kỳ, ví dụ cuối mỗi tháng bán hàng.
  Sao lưu toàn bộ D1 bằng lệnh:
  `npx wrangler d1 export khoaodai-db --remote --output=sao-luu.sql`

## Chi phí và hạn mức miễn phí

Ở quy mô một shop, gói miễn phí của Cloudflare là đủ: Workers 100.000
request/ngày, D1 5GB lưu trữ, R2 (nếu bật) 10GB ảnh. Không dùng cả tháng cũng
không bị tạm dừng hay xóa dữ liệu, không phát sinh phí duy trì. Chỉ khi vượt xa
hạn mức mới cần nâng gói Workers Paid (khoảng 5 USD/tháng).

## Xử lý sự cố thường gặp

- **Deploy báo lỗi `database_id`:** chưa thay `REPLACE_WITH_D1_DATABASE_ID` trong
  `wrangler.toml` bằng mã thật từ Bước 3.
- **Camera/micro không mở:** kiểm tra đã cấp quyền cho trình duyệt và đang mở
  link `https://...workers.dev` (không phải file tải về). Firefox không hỗ trợ
  nói trực tiếp trong app — dùng mic bàn phím như hướng dẫn ở trên.
- **Quên mật khẩu chủ shop:** nhân viên thì chủ đặt lại trong phần tài khoản.
  Chủ shop quên thì cần sửa trực tiếp D1 bằng lệnh wrangler (liên hệ người hỗ
  trợ kỹ thuật), vì app không có chức năng gửi email đặt lại mật khẩu.
- **Tem in lệch khổ:** trong hộp thoại in chọn đúng khổ giấy 40×30/50×30mm và
  tỉ lệ 100% (không chọn “Vừa trang”).

## Kiểm thử

```bash
npm test
```

- `test/parser.test.mjs`: câu mẫu nhập bằng giọng nói và các biến thể (màu tự do,
  giá “1 triệu 2”, số đọc bằng chữ, size đọc kiểu “em/el”, mã vị trí K01-T3-O01…).
- `test/api.test.mjs`: luồng API thật trên SQLite giả lập D1 — thiết lập chủ shop,
  nhập nhiều size, gộp mã cũ, bán/trừ tồn/hoàn tác/trả hàng, nhân viên không
  thấy giá mua/lãi, báo cáo và xuất CSV.

Camera quét QR, micro và máy in tem cần kiểm tra trên điện thoại/máy in thật sau
khi deploy.
