// VPN by Anh Du: tài khoản để giữ link VPN, thiết lập và thống kê khi gỡ app hoặc đổi máy.
// Mật khẩu không rời khỏi máy: từ nó sinh ra hai khóa riêng, một để đăng nhập, một để mã hóa (AES-GCM).
// Kho Supabase chỉ nhận khóa đăng nhập và dữ liệu đã mã hóa, nên chủ kho cũng không đọc được link.
(function () {
    'use strict';
    var URL_ = 'https://xmtdoumpqxrjoiatniuj.supabase.co', KEY = 'sb_publishable_kPHWHMyzVNJXBlOuMLw03w_Jdjs6OKb';
    var $ = function (id) { return document.getElementById(id); }, SK = 'ad_acct_v1', ROUNDS = 600000;
    var acc = null, token = null, refreshing = null, busy = false, isNew = false;
    try { acc = JSON.parse(localStorage.getItem(SK)); } catch (e) { /* chưa đăng nhập */ }
    function keep() { try { if (acc) localStorage.setItem(SK, JSON.stringify(acc)); else localStorage.removeItem(SK); } catch (e) { /* bộ nhớ đầy */ } }

    // ---- mã hóa
    var enc = new TextEncoder(), dec = new TextDecoder();
    function b64(u) { var s = ''; for (var i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return btoa(s); }
    function un64(s) { var b = atob(s), u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
    async function derive(email, pass) {
        var base = await crypto.subtle.importKey('raw', enc.encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
        var root = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('vpn-by-anh-du/v1/' + email), iterations: ROUNDS }, base, 256);
        var hk = await crypto.subtle.importKey('raw', root, 'HKDF', false, ['deriveBits']);
        async function part(label) { return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(label) }, hk, 256)); }
        return { login: b64(await part('login')), box: b64(await part('box')) };
    }
    async function pipe(u, how, Kind) { return new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new Kind(how))).arrayBuffer()); }
    async function seal(text) {
        var u = enc.encode(text), z = 0;
        if (window.CompressionStream) { u = await pipe(u, 'gzip', CompressionStream); z = 1; }
        var k = await crypto.subtle.importKey('raw', un64(acc.box), 'AES-GCM', false, ['encrypt']), iv = crypto.getRandomValues(new Uint8Array(12));
        var c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, k, u)), out = new Uint8Array(12 + c.length);
        out.set(iv); out.set(c, 12);
        return '1.' + z + '.' + b64(out);
    }
    async function open_(s) {
        var p = String(s).split('.'); if (p[0] !== '1') throw err('Bản lưu này do bản app mới hơn tạo. Hãy cập nhật app.');
        var u = un64(p[2]), k = await crypto.subtle.importKey('raw', un64(acc.box), 'AES-GCM', false, ['decrypt']);
        var r = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, k, u.subarray(12)));
        if (p[1] === '1') r = await pipe(r, 'gzip', DecompressionStream);
        return dec.decode(r);
    }

    // ---- mạng (qua cầu HTTP của app, vì trang trong app không được tự ra mạng)
    function err(m, code) { var e = new Error(m); e.code = code; e.nice = true; return e; }
    async function call(method, path, body, bearer, extra, again) {
        var h = Object.assign({ apikey: KEY, Accept: 'application/json' }, extra || {});
        if (body !== undefined) h['Content-Type'] = 'application/json';
        if (bearer) h.Authorization = 'Bearer ' + bearer;
        var o = { url: URL_ + path, method: method, headers: h, failOnError: false, timeoutMs: 20000, maxBytes: 2097152 };
        if (body !== undefined) o.body = JSON.stringify(body);
        var socks = ''; try { socks = await _socksIfRunning(); } catch (e) { /* đi thẳng */ }
        var r = await httpRequest(socks ? Object.assign({}, o, { socks: socks }) : o);
        if (socks && !r.status) r = await httpRequest(o);
        if (!r.status) throw err('Không kết nối được máy chủ tài khoản. Kiểm tra mạng rồi thử lại.', 'net');
        var j = null; try { j = r.body ? JSON.parse(r.body) : null; } catch (e) { /* không phải JSON */ }
        if (r.status === 401 && bearer && !again) { token = null; return call(method, path, body, await auth(), extra, true); }
        if (r.status >= 400) throw nice(r.status, j || {});
        return j;
    }
    function nice(st, j) {
        var c = String(j.error_code || j.code || j.error || ''), m = String(j.msg || j.message || j.error_description || '');
        if (/invalid_credentials|invalid_grant|Invalid login/i.test(c + m)) return err('Sai email hoặc mật khẩu.', 'cred');
        if (/user_already_exists|email_exists|already registered/i.test(c + m)) return err('Email này đã có tài khoản. Hãy bấm Đăng nhập.', 'exists');
        if (/email_address_invalid|validation_failed|invalid.*email/i.test(c + m)) return err('Email không hợp lệ.', 'email');
        if (/email_not_confirmed/i.test(c)) return err('Tài khoản chưa được xác nhận.', 'confirm');
        if (st === 429) return err('Thử quá nhiều lần. Chờ vài phút rồi thử lại.', 'rate');
        if (st === 540 || st >= 500) return err('Máy chủ tài khoản đang tạm dừng. VPN vẫn dùng bình thường.', 'down');
        return err('Lỗi máy chủ tài khoản (' + st + ').', 'http' + st);
    }
    function took(s) { token = { t: s.access_token, end: Date.now() + (s.expires_in || 3600) * 1000 - 60000 }; acc.refresh = s.refresh_token; keep(); }
    async function auth() {
        if (token && Date.now() < token.end) return token.t;
        if (!refreshing) refreshing = call('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: acc.refresh }).then(took, function (e) {
            if (e.code && !/^(net|rate|down)$/.test(e.code)) { acc = null; token = null; keep(); draw(); throw err('Phiên đăng nhập đã hết. Hãy đăng nhập lại.', 'out'); }
            throw e;
        }).finally(function () { refreshing = null; });
        await refreshing;
        return token.t;
    }

    // ---- bản lưu
    function count() { return Object.keys(profiles).reduce(function (a, c) { return a + ((profiles[c].nodes || []).length); }, 0); }
    async function pack() {
        var s = JSON.parse(await sioExportAll()); delete s.exported;
        return { v: 1, settings: s, usage: adUsage.get() };
    }
    async function digest(x) { return b64(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(JSON.stringify(x))))); }
    async function row(cols) { var r = await call('GET', '/rest/v1/sao_luu?select=' + cols, undefined, await auth()); return r && r[0] || null; }
    async function push(p) {
        var data = await seal(JSON.stringify(p));
        if (data.length > 480000) throw err('Dữ liệu quá lớn để lưu lên tài khoản.');
        var at = new Date().toISOString();
        var r = await call('POST', '/rest/v1/sao_luu?on_conflict=user_id&select=updated_at', { data: data, updated_at: at }, await auth(), { Prefer: 'resolution=merge-duplicates,return=representation' });
        acc.at = r && r[0] ? r[0].updated_at : at; acc.hash = await digest(p.settings); acc.nodes = count(); acc.use = Object.keys(p.usage).reduce(function (n, k) { return n + p.usage[k].d + p.usage[k].u; }, 0); acc.use = Math.round(acc.use); acc.linked = true; acc.when = Date.now(); keep(); draw();
    }
    async function pull() {
        var r = await row('data,updated_at');
        if (!r) throw err('Tài khoản này chưa có bản lưu nào.');
        var p;
        try { p = JSON.parse(await open_(r.data)); } catch (e) { if (e.nice) throw e; throw err('Không mở được bản lưu.'); }
        acc.at = r.updated_at; acc.linked = true; acc.when = Date.now(); acc.hash = ''; keep();
        adUsage.merge(p.usage);
        if (!await sioRestore(JSON.stringify(p.settings))) throw err('Bản lưu bị hỏng.');     // nạp xong thì trang tự mở lại
    }
    // Tự lưu khi có thay đổi. Không bao giờ tự ghi đè: bản của máy khác mới hơn, hoặc danh sách đang trống mà bản lưu thì không.
    // Nhịp: đổi link hay thiết lập thì gửi sau 0,8 giây; lưu lượng gửi mỗi 20 giây khi có số mới; ẩn app thì gửi ngay.
    // Chưa gửi được (mất mạng) thì cứ 5 giây thử lại, và ô tài khoản báo là còn thay đổi chưa lưu.
    var warned = false, lastUse = 0, lastFull = 0, checked = 0, tm = 0, change = 0, sent = 0, failed = 0;
    function useSum() { var u = adUsage.get(), n = 0; Object.keys(u).forEach(function (k) { n += u[k].d + u[k].u; }); return Math.round(n); }
    function touch() { change++; clearTimeout(tm); tm = setTimeout(auto, 800); if (acc && acc.linked && !acc.other) draw(); }
    async function auto(quick) {
        if (!acc || !acc.linked || acc.other || !URL_) return;
        if (busy) { clearTimeout(tm); tm = setTimeout(auto, 700); return; }
        busy = true;
        var mark = change;
        try {
            var p = await pack(), h = await digest(p.settings), use = useSum();
            lastFull = Date.now();
            if (h === acc.hash && use === acc.use) { sent = mark; return; }
            if (!count() && acc.nodes) { sent = mark; return; }
            if (quick !== true || Date.now() - checked > 120000) {       // lúc ẩn app: vừa kiểm tra xong thì gửi thẳng cho kịp
                var r = await row('updated_at');
                if (r && acc.at && Date.parse(r.updated_at) !== Date.parse(acc.at)) { acc.other = true; keep(); return; }
            }
            await push(p); checked = lastUse = Date.now(); sent = mark; failed = 0; warned = false;
        } catch (e) { failed++; if (e.code === 'out' && !warned) { warned = true; showToast(e.message, 'error'); } }
        finally { busy = false; draw(); if (change !== mark && !failed) { clearTimeout(tm); tm = setTimeout(auto, 800); } }
    }
    function beat() {
        if (document.hidden || busy || !acc || !acc.linked) return;
        var now = Date.now(), wait = failed ? Math.min(60000, 5000 * failed) : 0;
        if (now - lastFull < wait) return;
        if (change !== sent || now - lastFull > 30000 || (now - lastUse > 20000 && useSum() !== acc.use)) auto();
    }

    // ---- giao diện
    function msg(m, bad) { var e = $('ad-acc-msg'); e.textContent = m || ''; e.className = bad ? 'bad' : ''; }
    function when(t) { var d = new Date(t), p = function (n) { return String(n).padStart(2, '0'); }; return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + ' ngày ' + d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear(); }
    function draw() {
        var row = $('ad-acc-row'); if (!row) return;
        row.querySelector('b').textContent = acc ? acc.email : 'Đăng nhập để giữ dữ liệu';
        row.querySelector('small').textContent = !acc ? 'Gỡ app hay đổi máy vẫn lấy lại được link VPN' : acc.other ? 'Có bản lưu mới hơn từ máy khác. Bấm để chọn' : change !== sent ? (failed ? 'Chưa gửi được thay đổi mới, đang thử lại' : 'Đang lưu…') : acc.when ? 'Đã lưu lúc ' + when(acc.when) : 'Chưa lưu dữ liệu';
        $('ad-acc-out').hidden = !!acc; $('ad-acc-in').hidden = !acc;
        $('ad-acc-title').textContent = acc ? 'Tài khoản' : isNew ? 'Tạo tài khoản' : 'Đăng nhập';
        $('ad-acc-go').textContent = isNew ? 'Tạo tài khoản' : 'Đăng nhập';
        $('ad-acc-swap').textContent = isNew ? 'Đã có tài khoản? Đăng nhập' : 'Chưa có tài khoản? Tạo mới';
        $('ad-acc-pass2').hidden = !isNew; $('ad-acc-pass').autocomplete = isNew ? 'new-password' : 'current-password';
        $('ad-acc-warn').hidden = !isNew;
        if (acc) { $('ad-acc-mail').textContent = acc.email; $('ad-acc-when').textContent = row.querySelector('small').textContent; }
    }
    window.adAccount = function () { isNew = false; msg(''); draw(); $('ad-acc').style.display = 'flex'; };
    function hide() { $('ad-acc').style.display = 'none'; $('ad-acc-pass').value = $('ad-acc-pass2').value = ''; }
    async function run(text, f) {
        if (busy) return;
        busy = true; msg(text); var bs = $('ad-acc').querySelectorAll('button:not(#ad-acc-x)'); bs.forEach(function (b) { b.disabled = true; });
        try { await f(); } catch (e) { msg(e.nice ? e.message : 'Có lỗi: ' + (e && e.message || e), true); }
        finally { busy = false; bs.forEach(function (b) { b.disabled = false; }); }
    }
    function submit(ev) {
        ev.preventDefault();
        var email = $('ad-acc-email').value.trim().toLowerCase(), pass = $('ad-acc-pass').value;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return msg('Hãy nhập đúng email.', true);
        if (pass.length < 8) return msg('Mật khẩu cần ít nhất 8 ký tự.', true);
        if (isNew && pass !== $('ad-acc-pass2').value) return msg('Hai lần nhập mật khẩu chưa giống nhau.', true);
        var fresh = isNew;
        run(fresh ? 'Đang tạo tài khoản…' : 'Đang đăng nhập…', async function () {
            var k = await derive(email, pass), s;
            s = await call('POST', fresh ? '/auth/v1/signup' : '/auth/v1/token?grant_type=password', { email: email, password: k.login });
            if (!s || !s.access_token) throw err('Tài khoản cần xác nhận qua email. Hãy báo người phát hành app.');
            acc = { email: email, box: k.box }; took(s); isNew = false;
            var r = fresh ? null : await row('updated_at');
            draw();
            if (!r) {
                if (count()) { msg('Đang lưu dữ liệu…'); await push(await pack()); } else { acc.linked = true; keep(); }
                hide(); showToast(fresh ? 'Đã tạo tài khoản' : 'Đã đăng nhập', 'success'); return;
            }
            var local = count();
            hide();
            if (await showConfirm('Tài khoản có bản lưu lúc ' + when(r.updated_at) + '. ' + (local ? 'Lấy về sẽ thay toàn bộ ' + local + ' máy chủ và thiết lập đang có trên máy này.' : 'Lấy về máy này?'), { okText: 'Lấy về' })) { showToast('Đang lấy dữ liệu về…', 'info'); try { await pull(); } catch (e) { showToast(e.nice ? e.message : 'Không lấy được dữ liệu', 'error'); } }
            else { acc.other = true; keep(); draw(); showToast('Đã đăng nhập, dữ liệu máy này giữ nguyên', 'info'); }
        });
    }
    function init() {
        if (!$('ad-acc')) return;
        if (!/^https:/.test(URL_) || !window.crypto || !crypto.subtle || typeof httpRequest !== 'function') { $('ad-acc-card').hidden = true; return; }
        $('ad-acc-x').onclick = hide;
        $('ad-acc-out').onsubmit = submit;
        $('ad-acc-swap').onclick = function () { isNew = !isNew; msg(''); draw(); };
        $('ad-acc-eye').onclick = function () { var on = $('ad-acc-pass').type === 'password'; ['ad-acc-pass', 'ad-acc-pass2'].forEach(function (i) { $(i).type = on ? 'text' : 'password'; }); this.textContent = on ? 'Ẩn' : 'Hiện'; };
        $('ad-acc-save').onclick = async function () {
            if (acc.other || (!count() && acc.nodes)) if (!await showConfirm('Ghi đè bản lưu trên tài khoản bằng dữ liệu của máy này (' + count() + ' máy chủ)?', { okText: 'Ghi đè' })) return;
            run('Đang lưu…', async function () { await push(await pack()); delete acc.other; sent = change; failed = 0; keep(); draw(); msg('Đã lưu.'); });
        };
        $('ad-acc-load').onclick = async function () {
            if (!await showConfirm('Lấy bản lưu về sẽ thay toàn bộ máy chủ và thiết lập trên máy này. Tiếp tục?', { okText: 'Lấy về' })) return;
            run('Đang lấy về…', async function () { delete acc.other; await pull(); });
        };
        $('ad-acc-logout').onclick = async function () {
            if (!await showConfirm('Đăng xuất? Dữ liệu trên máy này vẫn còn, nhưng sẽ không tự lưu nữa.')) return;
            run('', async function () { try { await call('POST', '/auth/v1/logout?scope=local', {}, await auth()); } catch (e) { /* vẫn đăng xuất trên máy */ } acc = null; token = null; keep(); draw(); hide(); showToast('Đã đăng xuất', 'info'); });
        };
        $('ad-acc-del').onclick = async function () {
            if (!await showConfirm('Xóa tài khoản và bản lưu trên mạng? Không khôi phục được. Dữ liệu trên máy này vẫn còn.', { okText: 'Xóa' })) return;
            run('Đang xóa…', async function () { await call('POST', '/rest/v1/rpc/xoa_tai_khoan', {}, await auth()); acc = null; token = null; keep(); draw(); hide(); showToast('Đã xóa tài khoản', 'info'); });
        };
        draw();
        setTimeout(auto, 4000); setInterval(beat, 5000);
        document.addEventListener('visibilitychange', function () { if (document.hidden) { clearTimeout(tm); auto(true); } else beat(); });
        window.addEventListener('online', function () { failed = 0; auto(); });
        var old = window.writeFileB64;          // mọi thay đổi của app đều ghi file qua hàm này
        if (typeof old === 'function') window.writeFileB64 = function (path) {
            if (path === SETTINGS_FILE || path === HOSTS_FILE || path === EXCLUDE_LIST_FILE || /profiles|active/i.test(path)) touch();
            return old.apply(this, arguments);
        };
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
