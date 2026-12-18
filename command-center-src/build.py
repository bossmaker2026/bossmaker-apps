import os
src='src/'
head=open(src+'head.html').read(); body=open(src+'body.html').read()
order=['shim','params','loaders','calcs','new','ads','more','tiles','tables','payday','form','charts','charts2','tabs','dm','desk','app']
def rd(n):
    fn = src+n+'.js' if os.path.exists(src+n+'.js') else src+'part_'+n+'.js'
    return open(fn).read().strip()
scripts=''.join(f'\n<script>\n{rd(n)}\n</script>\n' for n in order)
out=head+body+'\n</div>\n'+scripts+'</body>\n</html>\n'
os.makedirs('dist',exist_ok=True)
open('dist/index.html','w').write(out)
import shutil; shutil.copy('_worker.js','dist/_worker.js')
print(len(out))
