"""Checks every screen: no horizontal overflow at 390px, no broken local links. Usage: python3 tools/check.py"""
import glob, json, os, re, subprocess, sys, time
root = os.path.join(os.path.dirname(__file__), '..')
os.chdir(root)
pages = sorted(os.path.basename(p) for p in glob.glob('screens/*.html')) + ['../index.html', '../prototype.html']
# broken link check
bad = []
for p in [x for x in pages if not x.startswith('..')]:
    html = open('screens/' + p, encoding='utf-8').read()
    for href in re.findall(r'href="([^"#?]+\.html)', html) + re.findall(r"location\.href='([^'?#]+\.html)", html):
        if not os.path.exists('screens/' + href): bad.append((p, href))
print('broken links:', bad or 'none')
js = '''<!doctype html><body><iframe id="f" style="width:390px;height:800px;border:0"></iframe><script>
const pages=%s;const out=[];let i=0;
function next(){ if(i>=pages.length){document.title='RESULT '+JSON.stringify(out);return;}
 f.onload=()=>{const st=f.contentDocument.createElement('style');st.textContent='*{animation:none!important}';f.contentDocument.head.appendChild(st);setTimeout(()=>{const d=f.contentDocument.documentElement;if(d.scrollWidth>d.clientWidth+1)out.push([pages[i-1],d.scrollWidth]);next();},60)};
 f.src='../screens/'+pages[i++];}
next();</script>''' % json.dumps(pages)
open('tools/_mobile.html', 'w').write(js)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8766'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(1)
try:
    ch = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    r = subprocess.run([ch, '--headless=new', '--disable-gpu', '--virtual-time-budget=20000', '--dump-dom', 'http://localhost:8766/tools/_mobile.html'], capture_output=True, text=True, timeout=120)
    m = re.search(r'<title>RESULT (.*?)</title>', r.stdout)
    res = json.loads(m.group(1).replace('&quot;', '"')) if m else 'no result'
    print('pages checked:', len(pages)); print('overflow at 390px:', res or 'none')
finally:
    srv.terminate(); os.remove('tools/_mobile.html')
