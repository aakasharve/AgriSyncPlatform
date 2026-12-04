css=open('v3.css',encoding='utf-8').read()
js='(()=>{\n'+open('v3-data.js',encoding='utf-8').read()+'\n'+open('v3-app.js',encoding='utf-8').read()+'\n'+open('v3-act.js',encoding='utf-8').read()+'\n})();'
shell='''<title>प्रयोग साथी</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;500;600;700;800;900&display=swap">
<style>'''+css+'''</style>
<div class="wrap">
  <div class="devbar"><span>प्रयोग साथी · नमुना v3, खरा ॲप नाही</span><button id="openPanel" type="button">टिपणी व पानं</button></div>
  <div class="phone"><div id="screen"></div><div id="notif"></div><div id="toast"></div></div>
  <aside class="panel" id="panel"></aside>
</div>
<script>
'''+js+'''
</script>
'''
open('prayog-sathi.html','w',encoding='utf-8').write(shell)
open('test.html','w',encoding='utf-8').write('<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>body{margin:0}[hidden]{display:none!important}</style></head><body>'+shell+'</body></html>')
print('built',len(shell))
