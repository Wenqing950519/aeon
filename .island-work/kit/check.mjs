import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
const html=fs.readFileSync('AEON-Islands.html','utf8')
assert(!/__LOGO__|__WEBP__/.test(html))
assert(!/https?:\/\/(?!www.w3.org\/2000\/svg)|\b(fetch|XMLHttpRequest|WebSocket)\b/.test(html))
const nodes={},events={}
function el(){return {style:{setProperty(){}},children:[],scrollIntoView(){},focus(){},showModal(){this.open=true},close(){this.open=false},classList:{toggle(){},remove(){}},appendChild(e){this.children.push(e)},setAttribute(k,v){this[k]=v}}}
const document={querySelector:s=>nodes[s]??=el(),querySelectorAll:()=>[],createElement:el,addEventListener:(k,f)=>events[k]=f}
const ctx=vm.createContext({document,matchMedia:()=>({matches:true}),requestAnimationFrame:f=>{nodes.frame=f},cancelAnimationFrame(){},performance:{now:()=>0}})
const run=s=>vm.runInContext(s,ctx)
run(html.split('<script>')[1].split('</script>')[0])
assert.equal(run('bots.length'),12)
assert.equal(run('zones.length'),3)
assert.equal(run('agents.length'),new Set(run('agents.map(a=>a[0])')).size)
for(let i=0;i<12;i++){run('bots['+i+'].onclick()');assert(nodes['#sheet'].open);assert(nodes['#title'].textContent.includes('AE-'))}
for(let k=0;k<3;k++){run('zone('+k+')');assert.equal(nodes['#info'].innerHTML.match(/data-agent=/g).length,4)}
for(let i=0;i<=400;i++){
 run('draw('+i/10+')')
 assert(!nodes['#trail'].d.includes('NaN'))
 assert.equal(nodes['#caption'].textContent,run('events.filter(e=>e[0]<=t).at(-1)[3]'))
}
nodes['#play'].onclick()
assert.equal(run('t'),0)
for(let j=1;j<=402;j++)nodes.frame(100*j)
assert.equal(run('t'),40);assert.equal(run('run'),false)
nodes['#history'].onclick();assert.equal(nodes['#info'].innerHTML.match(/data-time=/g).length,6)
events.click({target:{closest:()=>({dataset:{time:'20'}})}})
assert.equal(nodes['#now'].textContent,'00:20');assert(!nodes['#sheet'].open)
nodes['#seek'].value=12;nodes['#seek'].oninput()
assert.equal(run('t'),12)
console.log('PASS • DOM stub / offline / 3 zones / 12 residents / 401 playback positions / 6 events / seek / restart')
