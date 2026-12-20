const assert=require('node:assert/strict');
const P=require('../palette.js'),E=require('../engine.js');require('../renderer.js');
const R=global.LiquifyRenderer;
function rgba(w,h,fn){let d=new Uint8ClampedArray(w*h*4);for(let y=0;y<h;y++)for(let x=0;x<w;x++)d.set(fn(x,y),4*(y*w+x));return d}
const red=[204,60,55,255],blue=[30,80,170,255],green=[60,110,65,255],white=[220,220,220,255];
const w=320,h=240;
const fixture=rgba(w,h,(x,y)=>x<135?red:x<240?blue:green);
const colors=P.extract(fixture);
assert.equal(colors.length,3);assert.equal(P.extract(rgba(40,40,()=>red)).length,1);
assert.deepEqual(P.extract(rgba(40,40,()=>[0,0,0,0])),[]);
const alpha=rgba(80,80,(x,y)=>x<40?[0,0,0,0]:[60,120,190,120]);
assert.equal(P.extract(alpha)[0].hex,'#3C78BE');
const mono=P.extract(rgba(256,20,x=>[x,x,x,255]));
assert(mono.length<=8&&mono.every(c=>c.rgb[0]===c.rgb[1]&&c.rgb[1]===c.rgb[2]));
const accent=rgba(100,100,(x,y)=>x<9&&y<9?[220,10,90,255]:[90+(x%12),120+(y%15),90,255]);
assert(P.extract(accent).some(c=>c.rgb[0]===220&&c.rgb[1]===10));
const labs=P.makeLab(fixture),mask=P.makeMask(labs,fixture,[P.lab(...red)],35),all=P.makeMask(labs,fixture,[],35,true);
assert(mask[60]>0.99&&mask[200]===0&&all.every(x=>x===1));
const empty=P.makeMask(labs,fixture,[],35);assert(empty.every(x=>x===0));
const shades=rgba(120,1,x=>[204-x,60+x,55+x,255]),sl=P.makeLab(shades);
const narrow=P.makeMask(sl,shades,[P.lab(...red)],0),wide=P.makeMask(sl,shades,[P.lab(...red)],100);
assert(wide.reduce((a,b)=>a+b)>narrow.reduce((a,b)=>a+b));
const defaults={size:60,strength:78,softness:70,tolerance:35};
const sum=a=>a.reduce((s,v)=>s+Math.abs(v),0);
function stroke(f,p=defaults,m=null,steps=10,start=[100,110],end=[192,110]){
 f.start(p,...start,m);for(let i=1;i<=steps;i++)f.move(start[0]+(end[0]-start[0])*i/steps,start[1]+(end[1]-start[1])*i/steps);return f.end()
}
const F=new E.Field(w,h);
assert(stroke(F,defaults,mask));assert(F.dirty);
const first=F.data.slice();assert(sum(first)>1);assert.equal(F.data[(220*w+300)*2],0);
const protectedValue=F.data[(110*w+235)*2];assert(Math.abs(protectedValue)<1);
stroke(F,defaults,mask,12,[151,110],[210,145]);const second=F.data.slice();assert.notDeepEqual(first,second);
assert(F.back());assert.deepEqual(F.data,first);assert(F.forward());assert.deepEqual(F.data,second);
F.reset();assert(!F.dirty&&sum(F.data)===0);
assert(!stroke(F,{...defaults,strength:0}));assert(!stroke(F,defaults,empty));
const a=new E.Field(w,h),b=new E.Field(w,h);stroke(a,defaults,null,1);stroke(b,defaults,null,50);
assert(a.data.every((v,i)=>Math.abs(v-b.data[i])<0.0001),'straight-line event subdivision independence');
function energy(p){const f=new E.Field(w,h);stroke(f,p);return sum(f.data)}
assert(energy({...defaults,strength:95})>energy({...defaults,strength:20}));
assert(energy({...defaults,size:80})>energy({...defaults,size:25}));
assert(energy({...defaults,softness:5})>energy({...defaults,softness:95}));
const out=new Uint8ClampedArray(fixture.length);R.cpuPixels(fixture,w,h,a,w,h,false,null,0,h,out);assert.notDeepEqual(out,fixture);
const original=new Uint8ClampedArray(fixture.length);R.cpuPixels(fixture,w,h,a,w,h,true,null,0,h,original);assert.deepEqual(original,fixture);
const af=new E.Field(80,80),ao=new Uint8ClampedArray(alpha.length);R.cpuPixels(alpha,80,80,af,80,80,false,null,0,80,ao);
assert(ao[3]===0&&ao[4*79+3]===120);
assert.deepEqual(E.dimensions(9000,6000,8192,32e6),[6928,4618]);
console.log('PASS: palette, actual colors, neutral/transparent/accents, tolerance, soft masks, repeated deformation, protected region, deterministic path, independent brush controls, history, CPU render and alpha.');
const vm=require('node:vm');let workerResult;
const scope={self:{postMessage:r=>workerResult=r},Uint8ClampedArray,Float64Array,Float32Array};
vm.createContext(scope);vm.runInContext(P.workerSource,scope);
scope.self.onmessage({data:{id:123,pixels:fixture.buffer}});
assert.equal(workerResult.id,123);assert.equal(workerResult.colors.length,3);
const feathered=P.feather(mask,w,h);assert(feathered[80]>.99&&feathered[280]===0);
console.log('PASS: standalone worker program and spatial feathering.');
