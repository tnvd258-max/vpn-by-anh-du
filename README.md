# VPN by Anh Du (Android)

Bản tùy biến tên, icon và giao diện từ [Magic V2Ray](https://github.com/vincentng295/magic_v2ray) của HuskyDG.
Modified version of Magic V2Ray by HuskyDG (changes made 2026-12-31).

- Mã nguồn = Magic V2Ray tại commit `62f129c7d2fab2ee94280adfbc24f87895fb93fa` + file `vpn-anh-du.patch` trong repo này.
- Giấy phép: GPL-3.0 (xem `LICENSE`). Khi chia sẻ APK, hãy gửi kèm link repo này.

## Build APK
Vào **Actions → Build APK → Run workflow**. Xong thì tải mục **VPN-by-Anh-Du-APK** ở cuối trang.

Không có khóa ký riêng thì mỗi lần build dùng một khóa khác nhau, muốn cài bản mới phải gỡ bản cũ.
Đặt secret `MV2R_KEYSTORE_ENV` (mẫu: `MV2R_KEYSTORE.env.example` của bản gốc) để dùng khóa cố định.
