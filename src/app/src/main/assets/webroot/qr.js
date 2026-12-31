// VPN by Anh Du: thêm máy chủ bằng mã QR (camera hoặc ảnh có sẵn) và tạo mã QR từ một máy chủ.
// Mọi thứ chạy trong máy: jsqr.js (Apache-2.0) đọc mã, qrcode.js (MIT) vẽ mã, chỉ nạp khi cần tới.
(function () {
    'use strict';
    var $ = function (id) { return document.getElementById(id); };
    function lib(file, name) {
        if (window[name]) return Promise.resolve(window[name]);
        return new Promise(function (ok, bad) {
            var s = document.createElement('script');
            s.src = file; s.onload = function () { ok(window[name]); }; s.onerror = function () { s.remove(); bad(new Error('không nạp được ' + file)); };
            document.head.appendChild(s);
        });
    }
    function say(m) { $('ad-scan-msg').textContent = m; }

    // ---- quét
    var stream = null, timer = 0, session = 0, busy = false;
    function stopCam() {
        session++; clearTimeout(timer);
        if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
        $('ad-scan-video').srcObject = null; $('ad-scan').classList.remove('live');
    }
    function close() { stopCam(); $('ad-scan').style.display = 'none'; }
    window.adScan = function () { $('ad-scan').style.display = 'flex'; startCam(); };

    async function startCam() {
        stopCam();
        var my = session;
        $('ad-scan-retry').hidden = true;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { say('Máy này không mở được camera ở đây. Hãy chọn ảnh mã QR.'); return; }
        say('Đang mở camera…');
        var s;
        try {
            s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
        } catch (e) {
            if (my !== session) return;
            say(e && e.name === 'NotAllowedError' ? 'App chưa được phép dùng camera. Bấm Thử lại rồi cho phép. Không thấy hỏi thì mở Cài đặt điện thoại, Ứng dụng, VPN by Anh Du, Quyền.' : 'Không mở được camera. Bấm Thử lại, hoặc chọn ảnh mã QR.');
            $('ad-scan-retry').hidden = false;
            return;
        }
        if (my !== session) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
        stream = s;
        var v = $('ad-scan-video'); v.srcObject = s;
        try { await v.play(); await lib('jsqr.js', 'jsQR'); } catch (e) { if (my === session) say('Không mở được camera. Hãy chọn ảnh mã QR.'); return; }
        if (my !== session) return;
        $('ad-scan').classList.add('live');
        say('Đưa mã QR vào giữa khung');
        try { await s.getVideoTracks()[0].applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch (e) { /* camera không chỉnh nét được */ }
        var c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
        (function look() {
            if (my !== session) return;
            var w = v.videoWidth, h = v.videoHeight, d = Math.min(w, h);
            if (d) {
                var n = Math.min(d, 800); c.width = c.height = n;
                g.drawImage(v, (w - d) / 2, (h - d) / 2, d, d, 0, 0, n, n);
                var r = window.jsQR(g.getImageData(0, 0, n, n).data, n, n);
                if (r && r.data) { found(r.data); return; }
            }
            timer = setTimeout(look, 120);
        })();
    }

    async function readImage(file) {
        if (busy) return;
        busy = true; stopCam(); say('Đang đọc ảnh…');
        var url = URL.createObjectURL(file), text = '';
        try {
            await lib('jsqr.js', 'jsQR');
            var im = await new Promise(function (ok, bad) { var i = new Image(); i.onload = function () { ok(i); }; i.onerror = bad; i.src = url; });
            var c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true }), big = Math.max(im.naturalWidth, im.naturalHeight), done = {};
            [1000, 1600, 600, 2400].some(function (m) {
                var k = Math.min(1, m / big), w = Math.max(1, Math.round(im.naturalWidth * k)), h = Math.max(1, Math.round(im.naturalHeight * k));
                if (done[w]) return false;
                done[w] = 1; c.width = w; c.height = h; g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(im, 0, 0, w, h);
                var r = window.jsQR(g.getImageData(0, 0, w, h).data, w, h);
                text = r ? r.data : ''; return !!text;
            });
        } catch (e) { /* báo lỗi bên dưới */ }
        URL.revokeObjectURL(url); busy = false;
        if (text) return found(text);
        say('Không thấy mã QR trong ảnh này. Hãy chọn ảnh rõ hơn hoặc cắt sát mã.');
        $('ad-scan-retry').hidden = false;
    }

    function found(text) {
        text = String(text).trim();
        if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
            stopCam(); say('Mã này không chứa link VPN.'); $('ad-scan-retry').hidden = false; return;
        }
        close();
        setTimeout(async function () {       // để nút Quay lại đóng xong bảng quét trước khi mở bảng hỏi
            if (/^https?:/i.test(text)) {
                var host = ''; try { host = new URL(text).host; } catch (e) { /* link hỏng, bộ nhập sẽ báo */ }
                if (!await showConfirm('Tải danh sách máy chủ từ ' + host + '? Chỉ đồng ý khi bạn tin nguồn của mã này.')) return;
            }
            adAddText(text);
        }, 150);
    }

    // ---- tạo mã
    window.adShowQr = async function (cat, id) {
        var c = profiles[cat], n = c && c.nodes ? c.nodes.find(function (x) { return x.id === id; }) : null;
        if (!n || cat === window.adShared || !n.rawUri || /^(pgroup|chain):/i.test(n.rawUri)) { showToast('Máy chủ này không chia sẻ bằng mã QR được', 'error'); return; }
        try {
            var make = await lib('qrcode.js', 'qrcode');
            make.stringToBytes = make.stringToBytesFuncs['UTF-8'];
            var q = null;
            ['M', 'L'].some(function (lv) { try { q = make(0, lv); q.addData(n.rawUri, 'Byte'); q.make(); return true; } catch (e) { q = null; return false; } });
            if (!q) throw new Error('link quá dài');
            var m = q.getModuleCount(), k = Math.max(4, Math.ceil(900 / (m + 8))), s = (m + 8) * k, cv = $('ad-qr-canvas'), g = cv.getContext('2d');
            cv.modules = m + 8; cv.width = cv.height = s; g.fillStyle = '#fff'; g.fillRect(0, 0, s, s); g.fillStyle = '#000';
            for (var y = 0; y < m; y++) for (var x = 0; x < m; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * k, (y + 4) * k, k, k);
        } catch (e) { showToast('Không tạo được mã QR: ' + (e && e.message || e), 'error'); return; }
        $('ad-qr-name').textContent = n.name || n.address;
        $('ad-qr-save').onclick = function () { savePic(n, cv); };
        $('ad-qr-copy').onclick = async function () {
            try { await navigator.clipboard.writeText(n.rawUri); showToast('Đã sao chép link', 'success'); } catch (e) { showToast('Không sao chép được', 'error'); }
        };
        $('ad-qr').style.display = 'flex';
    };

    // Ảnh tải về: khung có tên máy chủ và hướng dẫn, để gửi cho người khác là hiểu ngay
    function card(name, qr) {
        var W = 1080, H = 1440, c = document.createElement('canvas'), g = c.getContext('2d'), font = getComputedStyle(document.body).fontFamily;
        c.width = W; c.height = H;
        function round(x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
        function text(t, y, size, weight, color, max) {
            g.font = weight + ' ' + size + 'px ' + font; g.fillStyle = color; g.textAlign = 'center';
            if (g.measureText(t).width > max) { while (t && g.measureText(t + '…').width > max) t = t.slice(0, -1); t += '…'; }
            g.fillText(t, W / 2, y);
        }
        var bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#0ea5e9'); bg.addColorStop(.5, '#4f5be8'); bg.addColorStop(1, '#7c3aed');
        g.fillStyle = bg; g.fillRect(0, 0, W, H);
        text('VPN by Anh Du', 138, 64, 800, '#fff', 900);
        g.fillStyle = '#fff'; round(110, 200, 860, 1000, 64); g.fill();
        var k = Math.max(1, Math.floor(760 / qr.modules)), s = k * qr.modules;     // số nguyên lần để nét không nhòe
        g.imageSmoothingEnabled = false; g.drawImage(qr, 540 - s / 2, 625 - s / 2, s, s); g.imageSmoothingEnabled = true;
        text(name, 1112, 46, 700, '#111a35', 760);
        text('Mở app, vào Máy chủ, bấm Quét mã QR', 1284, 42, 600, '#fff', 960);
        text('Mã riêng, không đăng công khai', 1348, 36, 400, 'rgba(255,255,255,.88)', 960);
        return c;
    }
    window.adQrCard = card;
    function savePic(n, qr) {
        var name = n.name || n.address, url = card(name, qr).toDataURL('image/png'), b = $('ad-qr-save');
        var file = 'VPN-QR-' + (name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'may-chu');
        if (window.ksu && typeof ksu.saveImage === 'function') {
            b.disabled = true;
            window.adQrSaved = function (code) {
                b.disabled = false;
                if (code === 0) showToast('Đã lưu vào Thư viện ảnh, mục VPN by Anh Du', 'success');
                else if (code === 2) showToast('Cho phép lưu ảnh rồi bấm Tải ảnh QR lần nữa', 'info');
                else showToast('Không lưu được ảnh', 'error');
            };
            ksu.saveImage(file, url.split(',')[1], 'adQrSaved');
        } else {
            var a = document.createElement('a'); a.href = url; a.download = file + '.png'; document.body.append(a); a.click(); a.remove();
        }
    }

    function init() {
        $('ad-scan-x').onclick = close;
        $('ad-scan-retry').onclick = startCam;
        $('ad-scan-pick').onclick = function () { $('ad-scan-file').click(); };
        $('ad-scan-file').onchange = function () { var f = this.files && this.files[0]; this.value = ''; if (f) readImage(f); };
        $('ad-qr-x').onclick = function () { $('ad-qr').style.display = 'none'; };
        document.addEventListener('visibilitychange', function () {
            if ($('ad-scan').style.display !== 'flex') return;
            if (document.hidden) { if (stream) { stopCam(); say('Camera đã tắt.'); $('ad-scan-retry').hidden = false; } }
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
