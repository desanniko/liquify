"""Bundle the static app and OFL fonts into an independent offline HTML."""
from pathlib import Path
import base64, re, sys
root=Path(__file__).resolve().parent
out=Path(sys.argv[1]) if len(sys.argv)>1 else root/'liquify-offline.html'
html=(root/'index.html').read_text()
css=(root/'styles.css').read_text()
def embed(m):
    p=root/m.group(1)
    mime='font/woff2' if p.suffix=='.woff2' else 'font/ttf'
    return 'url("data:'+mime+';base64,'+base64.b64encode(p.read_bytes()).decode()+'")'
css=re.sub(r'url\("(\./assets/fonts/[^"]+)"\)',embed,css)
licenses='\n\n'.join(p.read_text() for p in (root/'assets/fonts').glob('*-OFL.txt')).replace('-->','—>')
html=html.replace('<link rel="stylesheet" href="./styles.css">','<style>\n'+css+'\n</style>\n<!-- Font licenses\n'+licenses+'\n-->')
def inline(m):
    return '<script>\n'+(root/m.group(1)).read_text().replace('</script','<\\/script')+'\n</script>'
html=re.sub(r'<script src="\./([^"]+)" defer></script>',inline,html)
out.write_text(html)
print(out.resolve())
