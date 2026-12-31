# VPN by Anh Du (Android)

App VPN cho Android, tùy biến tên, icon và giao diện từ [Magic V2Ray](https://github.com/vincentng295/magic_v2ray) của HuskyDG.
Modified version of Magic V2Ray by HuskyDG (changes made 2026-12-31).

## Mã nguồn
Toàn bộ mã nguồn sau khi sửa nằm trong thư mục [`src`](src), gồm cả các thành phần phụ (Xray-core, curl, busybox, bpf2socks).
Gốc: Magic V2Ray tại commit `62f129c7d2fab2ee94280adfbc24f87895fb93fa`.

| Muốn sửa | File |
|---|---|
| Bố cục 5 tab, chữ | `src/app/src/main/assets/webroot/index.html` |
| Nút bật, thống kê, danh sách máy chủ | `src/app/src/main/assets/webroot/anhdu.js` |
| Màu, kiểu dáng | cuối file `src/app/src/main/assets/webroot/style.css` (từ dòng "VPN by Anh Du") |
| Bản dịch | `src/app/src/main/assets/webroot/i18n.js` |
| Icon | `src/app/src/main/res/drawable/ic_launcher_*.xml` |
| Mã định danh app | `src/app/build.gradle` |

## Build APK
Vào **Actions → Build APK → Run workflow**, khoảng 8 phút. Xong thì tải **VPN-by-Anh-Du-APK** ở cuối trang.

Chưa có khóa ký riêng thì mỗi lần build dùng một khóa khác nhau, muốn cài bản mới phải gỡ bản cũ.
Đặt secret `MV2R_KEYSTORE_ENV` (mẫu: `src/MV2R_KEYSTORE.env.example`) để dùng khóa cố định.

**Repo này công khai: không đưa link VPN, token, mật khẩu hay khóa ký lên đây.**

## Giấy phép
GPL-3.0 (xem `LICENSE`). Khi chia sẻ APK, hãy gửi kèm link repo này.
