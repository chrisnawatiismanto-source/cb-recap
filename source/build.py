import re,sys
d='/tmp/claude-0/-home-user/219665f5-97de-5211-b27d-a54ea4ec5fc9/scratchpad/'
h=open(d+'app/app.html').read()
def lib(p): return open(p).read().replace('</script','<\\/script')
for k,p in [('XLSX',d+'js/node_modules/xlsx/dist/xlsx.full.min.js'),('SUPABASE',d+'js/node_modules/@supabase/supabase-js/dist/umd/supabase.js'),('EXCELJS',d+'js/node_modules/exceljs/dist/exceljs.min.js'),('CORE',d+'app/core.js')]:
    h=h.replace('/*%s*/'%k, lib(p),1)
open(d+'app/index.html','w').write(h); print(len(h))
