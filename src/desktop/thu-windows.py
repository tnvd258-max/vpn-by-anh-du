# Chay app that tren Windows: mo cua so, them link, bat VPN toi mot may chu thu ngay tren may nay, do luu luong, tat.
import json, os, socket, subprocess, sys, threading, time, urllib.request
from playwright.sync_api import sync_playwright

D = os.path.join(os.environ['ProgramFiles'], 'VPN by Anh Du')
os.makedirs('shots', exist_ok=True)
UID = '00000000-0000-4000-8000-000000000001'
procs = []

def kill():
    subprocess.run(['taskkill', '/F', '/T', '/IM', 'VPN-by-Anh-Du.exe'], capture_output=True)
    for p in procs: p.kill()

# VPN hong thi may ao mat mang: luon tu tat sau 4 phut
threading.Timer(240, lambda: (print('watchdog', flush=True), kill(), os._exit(3))).start()

def ps(c): return subprocess.run(['powershell', '-NoProfile', '-Command', c], capture_output=True, text=True).stdout.strip()

def ip(proxy=None):
    try: return urllib.request.urlopen('https://api.ipify.org', timeout=10).read().decode()
    except Exception as e: return 'ERR ' + str(e)[:120]

route = json.loads(ps("Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1 InterfaceAlias,InterfaceIndex | ConvertTo-Json"))
alias = route['InterfaceAlias']
s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); s.connect(('8.8.8.8', 53)); lan = s.getsockname()[0]; s.close()
print('interface', alias, '| ip truoc khi bat', 'OK' if not ip().startswith('ERR') else 'loi')
json.dump({'log': {'access': os.path.abspath('server.log'), 'loglevel': 'warning'},
           'inbounds': [{'listen': '0.0.0.0', 'port': 24443, 'protocol': 'vless', 'settings': {'clients': [{'id': UID}], 'decryption': 'none'}}],
           'outbounds': [{'protocol': 'freedom', 'streamSettings': {'sockopt': {'interface': alias}}}]}, open('server.json', 'w'))
ps('New-NetFirewallRule -DisplayName vt -Direction Inbound -LocalPort 24443 -Protocol TCP -Action Allow')
procs.append(subprocess.Popen([os.path.join(D, 'xray.exe'), 'run', '-c', 'server.json']))

env = dict(os.environ, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS='--remote-debugging-port=9222')
procs.append(subprocess.Popen([os.path.join(D, 'VPN-by-Anh-Du.exe')], env=env))
fail = []
def check(name, ok, extra=''):
    print('PASS' if ok else 'FAIL', name, extra, flush=True)
    if not ok: fail.append(name)

with sync_playwright() as p:
    b = None
    for _ in range(40):
        try: b = p.chromium.connect_over_cdp('http://127.0.0.1:9222'); break
        except Exception: time.sleep(1)
    check('mo cua so app', b is not None)
    if not b: kill(); os._exit(1)
    g = b.contexts[0].pages[0]; errs = []
    g.on('pageerror', lambda e: errs.append(str(e)[:200]))
    g.wait_for_selector('#ad-power', timeout=30000); g.wait_for_timeout(3000)
    check('tieu de cua so', 'VPN by Anh Du' in ps("(Get-Process VPN-by-Anh-Du).MainWindowTitle"))
    check('giao dien may tinh', g.evaluate("document.body.classList.contains('ad-pc')"))
    g.evaluate("changeLanguage('vi')"); g.screenshot(path='shots/1-trang-chu.png')
    g.evaluate("switchTab('tab-servers')"); g.click('#ad-manual summary')
    g.fill('#ad-link', f'vless://{UID}@{lan}:24443?type=tcp&security=none&encryption=none#May-chu-thu')
    g.click('#ad-manual button'); g.wait_for_timeout(1500); g.screenshot(path='shots/2-hoi-ket-noi.png')
    g.locator('.confirm-window button', has_text='Đồng ý').click(); g.wait_for_timeout(2500)
    check('chon may chu', g.evaluate('!!activeConfig'))
    g.evaluate("switchTab('tab-dashboard')"); g.wait_for_timeout(500)
    if g.inner_text('#ad-state') != 'Đã kết nối': g.click('#ad-power')
    try: g.wait_for_function("document.getElementById('ad-state').textContent==='Đã kết nối'", timeout=30000)
    except Exception: pass
    g.wait_for_timeout(5000)
    check('bat VPN', g.inner_text('#ad-state') == 'Đã kết nối', g.inner_text('#ad-state'))
    print(ps("Get-NetAdapter -IncludeHidden | Where-Object Name -like 'xraytun*' | Format-Table Name,Status -HideTableHeaders"))
    n0 = os.path.getsize('server.log') if os.path.exists('server.log') else 0
    r = ip(); g.wait_for_timeout(1500)
    try: urllib.request.urlopen('https://speed.cloudflare.com/__down?bytes=5000000', timeout=30).read()
    except Exception as e: print('tai thu:', str(e)[:120])
    g.wait_for_timeout(2000)
    log = open('server.log', errors='replace').read() if os.path.exists('server.log') else ''
    check('vao mang khi bat VPN', not r.startswith('ERR'), r if r.startswith('ERR') else '')
    check('luu luong di qua may chu', len(log) > n0 and 'accepted' in log, f'{log.count("accepted")} ket noi')
    print('toc do', g.inner_text('#ad-down'), g.inner_text('#ad-up'), '| do tre', g.inner_text('#ad-ping')); g.screenshot(path='shots/3-da-ket-noi.png')
    g.evaluate("switchTab('tab-stats')"); g.wait_for_timeout(1500)
    print('thong ke', g.inner_text('#ad-st-total')); g.screenshot(path='shots/4-thong-ke.png')
    if fail:
        print(g.evaluate("(()=>{var x=new XMLHttpRequest();x.open('GET','/api/log',false);x.send();return x.responseText.slice(-5000)})()"))
    g.evaluate("switchTab('tab-dashboard')"); g.wait_for_timeout(300); g.click('#ad-power')
    try: g.wait_for_function("document.getElementById('ad-state').textContent==='Chưa kết nối'", timeout=20000)
    except Exception: pass
    g.wait_for_timeout(3000)
    check('tat VPN', g.inner_text('#ad-state') == 'Chưa kết nối')
    r = ip(); check('mang binh thuong sau khi tat', not r.startswith('ERR'), r if r.startswith('ERR') else '')
    check('khong loi giao dien', not errs, str(errs[:3]))
kill(); print('KET QUA:', 'DAT' if not fail else 'LOI ' + ', '.join(fail), flush=True)
os._exit(1 if fail else 0)
