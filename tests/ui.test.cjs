/* UI protocol smoke test in Node: browser APIs are stubbed. Rendering math is
   tested separately in engine.test.cjs; this is not a real browser test. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const P=require('../palette.js'),E=require('../engine.js');
const ids={},state={draws:[],download:null,confirm:true};
function element(id){
 const events={};return {id,events,value:String(({size:25,strength:40,softness:70,tolerance:35})[id]??''),min:id==='size'?'1':'0',max:'100',checked:false,disabled:false,hidden:false,textContent:'',children:[],dataset:{},style:{setProperty(){}},classList:{add(){},remove(){},toggle(){}},
  setAttribute(k,v){this[k]=v},addEventListener(k,f){events[k]=f},async fire(k,e={}){await events[k]?.({preventDefault(){},...e})},append(...a){this.children.push(...a)},replaceChildren(){this.children=[]},querySelectorAll(){return this.children.filter(c=>c.id==='button')},matches(){return false},getBoundingClientRect(){return {width:400,height:300,left:0,top:0}},setPointerCapture(){},hasPointerCapture(){return false},releasePointerCapture(){},remove(){},click(){state.download=this.download}
 };
}
function pixels(w,h){let data=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)data.set(x<w/2?[200,40,30,255]:[45,60,180,255],(y*w+x)*4);return data}
function canvas(){
 const e=element('canvas');e.width=e.height=1;
 e.getContext=()=>({drawImage(){},getImageData(){return {data:pixels(e.width,e.height)}}});
 e.toDataURL=()=> 'data:image/png;base64,test';return e
}
const doc={activeElement:null,getElementById(id){return ids[id]??=id==='canvas'?canvas():element(id)},createElement(tag){return tag==='canvas'?canvas():element(tag)},body:{append(){}}};
class WorkerMock{
 terminate(){}
 postMessage(m){setImmediate(()=>this.onmessage({data:{id:m.id,colors:P.extract(new Uint8ClampedArray(m.pixels))}}))}
}
const renderer={canvas:doc.getElementById('canvas'),kind:'WebGL2',maxSide:8192,maxPixels:32e6,load(source,f){this.field=f},draw(w,h,before,mask){state.draws.push({w,h,before,mask})},async export(w,h){state.export=[w,h];return new Blob(['png'],{type:'image/png'})}};
const globals={document:doc,window:{addEventListener(){}},devicePixelRatio:1,ResizeObserver:class{observe(){}},Worker:WorkerMock,Blob,URL:{createObjectURL:()=> 'blob:test',revokeObjectURL(){}},createImageBitmap:async f=>({width:f.width,height:f.height,close(){}}),requestAnimationFrame:setImmediate,setTimeout:(f,n)=>setTimeout(f,Math.min(n,30)),console,Uint8ClampedArray,confirm:()=>state.confirm,LiquifyPalette:P,LiquifyEngine:E,LiquifyRenderer:{create:()=>renderer}};
vm.createContext(globals);vm.runInContext(fs.readFileSync(path.join(__dirname,'../app.js'),'utf8'),globals);
const wait=()=>new Promise(r=>setTimeout(r,60));
const upload=async(f)=>{ids.file.files=[f];await ids.file.fire('change');await wait()};
const point=(x,y)=>({clientX:x,clientY:y,pointerId:1,pointerType:'mouse',button:0});
(async()=>{
 assert(ids.export.disabled);
 await upload({name:'invalid.txt',type:'text/plain'});assert.match(ids.status.textContent,/Choose a JPG/);
 await upload({name:'test.png',type:'image/png',width:320,height:240});
 assert(!ids.export.disabled);assert.equal(ids['meta-dim'].textContent,'320 × 240 PX');assert.equal(ids.palette.children.length,2);
 assert(ids.tolerance.disabled);await ids.palette.children[0].fire('click');await wait();assert(!ids.tolerance.disabled);
 assert.equal(ids['all-colors']['aria-pressed'],'false');await ids.palette.children[1].fire('click');assert.equal(ids.palette.children.filter(c=>c['aria-pressed']==='true').length,2);
 await ids.palette.children[1].fire('click');await ids['all-colors'].fire('click');assert(ids.tolerance.disabled);
 ids.size.value='60';await ids.size.fire('input');
 await ids.artboard.fire('pointerdown',point(130,100));await ids.artboard.fire('pointermove',point(205,145));await ids.artboard.fire('pointerup',point(205,145));await wait();
 assert(renderer.field.dirty);assert(!ids.undo.disabled);
 const saved=renderer.field.data.slice();await ids.undo.fire('click');assert(!renderer.field.dirty);await ids.redo.fire('click');assert.deepEqual(renderer.field.data,saved);
 await ids.before.fire('click');await wait();assert(state.draws.at(-1).before);
 await ids.after.fire('click');await wait();assert(!state.draws.at(-1).before);
 await ids.palette.children[0].fire('click');ids['show-mask'].checked=true;await ids['show-mask'].fire('change');await wait();assert(state.draws.at(-1).mask);
 await ids.export.fire('click');await wait();assert.equal(state.download,'liquify_test.png');assert.deepEqual(state.export,[320,240]);
 state.confirm=false;await ids.reset.fire('click');assert(renderer.field.dirty);
 state.confirm=true;await ids.reset.fire('click');assert(!renderer.field.dirty);assert.equal(ids.palette.children.length,2);
 await upload({name:'new.webp',type:'image/webp',width:90,height:50});assert.equal(ids['meta-dim'].textContent,'90 × 50 PX');
 console.log('PASS: mocked upload validation, worker palette, multi-selection, tolerance state, pointer stroke, mask, undo/redo, comparison, PNG export intent, reset confirmation, replacement.');
})().catch(err=>{console.error(err);process.exitCode=1});
