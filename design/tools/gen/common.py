import os
OUT = os.path.join(os.path.dirname(__file__), '..', '..', 'screens')

def head(title, extra=''):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{title} · Barakah Suite</title>
<link rel="stylesheet" href="../assets/tokens.css">
<link rel="stylesheet" href="../assets/components.css">
<link rel="stylesheet" href="../assets/app.css">
<script src="../assets/icons.js"></script>
{extra}</head>
'''

def page(name, title, body_attrs, content, script='', extra_head=''):
    """Writes screens/<name>.html. content goes inside <main id="content"> for app pages."""
    html = head(title, extra_head) + f'<body {body_attrs}>\n{content}\n'
    html += '<script src="../assets/shell.js"></script>\n' if 'data-app' in body_attrs else ''
    html += f'<script>\n{script}\n</script>\n' if script else ''
    html += '</body>\n</html>\n'
    with open(os.path.join(OUT, name + '.html'), 'w', encoding='utf-8') as f:
        f.write(html)

def app(name, title, active, content, script='', admin=False):
    attrs = f'data-app="{"admin" if admin else "business"}" data-active="{active}"'
    page(name, title, attrs, f'<main id="content">\n{content}\n</main>', script)

def auth(name, title, content, quote='Run your business. Build <b>financial credibility.</b> Access ethical finance.', script='', points=True):
    pts = '''<ul class="auth-points"><li><i data-icon="receipt"></i>Books that balance, automatically</li><li><i data-icon="moon"></i>Zakah and ethical finance built in</li><li><i data-icon="shield-check"></i>Your data, kept separate and safe</li></ul>''' if points else ''
    side = f'''<aside class="auth-side pattern"><div class="logo"><span data-logo></span><span>Barakah <span>Suite</span></span></div><div><blockquote>{quote}</blockquote>{pts}</div><small>© 2026 MTECH Noble Hub International Ltd.</small></aside>'''
    page(name, title, '', f'<div class="auth">{side}<main class="auth-main"><div class="auth-card">{content}</div></main></div>', script)
