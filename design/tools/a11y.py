"""WCAG 2.1 A/AA scan of every screen with axe-core (vendored). Usage: python3 tools/a11y.py
Automated checks find roughly a third of accessibility problems. Keyboard and screen reader checks are still manual."""
import glob, html as H, json, os, re, subprocess, sys, time
os.chdir(os.path.join(os.path.dirname(__file__), '..'))
pages = sorted(os.path.basename(p) for p in glob.glob('screens/*.html')) + ['../index.html', '../prototype.html']
page = '''<!doctype html><body><iframe id="f" style="width:1280px;height:900px;border:0"></iframe><script>
const pages=%s;const out={};let i=0;
function next(){if(i>=pages.length){document.title='RESULT '+JSON.stringify(out);return}
const p=pages[i++];f.onload=()=>{const st=f.contentDocument.createElement('style');st.textContent='*{animation:none!important;transition:none!important}';f.contentDocument.head.appendChild(st);const s=f.contentDocument.createElement('script');s.src='../tools/vendor/axe.min.js';
s.onload=async()=>{try{const r=await f.contentWindow.axe.run(f.contentDocument,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}});
out[p]=r.violations.map(v=>v.id+' x'+v.nodes.length+' ['+v.impact+'] '+(v.nodes[0]?v.nodes[0].target.join(' '):''))}catch(e){out[p]=['ERR '+e.message]}next()};f.contentDocument.head.appendChild(s)};f.src='../screens/'+p}
next()</script>''' % json.dumps(pages)
open('tools/_a11y.html', 'w').write(page)
srv = subprocess.Popen([sys.executable, '-m', 'http.server', '8770'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL); time.sleep(1)
code = 0
try:
    r = subprocess.run(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '--headless=new', '--disable-gpu', '--virtual-time-budget=120000', '--dump-dom', 'http://localhost:8770/tools/_a11y.html'], capture_output=True, text=True, timeout=300)
    m = re.search(r'<title>RESULT (.*?)</title>', r.stdout, re.S)
    res = json.loads(H.unescape(m.group(1))) if m else None
    if not res: print('no result'); code = 2
    else:
        bad = {k: v for k, v in res.items() if v}
        print('pages scanned:', len(res), '| pages with violations:', len(bad))
        for k, v in bad.items():
            for x in v: print(' ', k, '->', x[:160])
        code = 1 if bad else 0
finally:
    srv.terminate(); os.remove('tools/_a11y.html')
sys.exit(code)
