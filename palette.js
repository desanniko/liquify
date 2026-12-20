/* Original local palette extraction. RGB histogram, weighted OKLab clusters,
   actual sampled medoids and optional small chromatic accents. */
(function(root){
  function paletteModule(){
    const linear = Float64Array.from({length:256},(_,i)=>{const v=i/255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4});
    function lab(r,g,b){
      r=linear[r];g=linear[g];b=linear[b];
      const l=Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b);
      const m=Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b);
      const s=Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
      return [.2104542553*l+.793617785*m-.0040720468*s,1.9779984951*l-2.428592205*m+.4505937099*s,.0259040371*l+.7827717662*m-.808675766*s];
    }
    const dist2=(a,b)=>(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2;
    const hex=rgb=>'#'+rgb.map(v=>v.toString(16).padStart(2,'0')).join('').toUpperCase();
    const key=(r,g,b)=>((r>>3)<<10)|((g>>3)<<5)|(b>>3);
    function extract(data){
      const hist=new Map();let total=0;
      for(let i=0;i<data.length;i+=4){
        const w=data[i+3]/255;if(!w)continue;
        const r=data[i],g=data[i+1],b=data[i+2],k=key(r,g,b);
        let bin=hist.get(k);if(!bin){bin={k,r:0,g:0,b:0,w:0};hist.set(k,bin)}
        bin.r+=r*w;bin.g+=g*w;bin.b+=b*w;bin.w+=w;total+=w;
      }
      if(!total)return [];
      const bins=[...hist.values()].sort((a,b)=>b.w-a.w||a.k-b.k),groups=[];
      for(const b of bins){
        b.lab=lab(Math.round(b.r/b.w),Math.round(b.g/b.w),Math.round(b.b/b.w));
        let best=null,dd=.058**2;
        for(const c of groups){const d=dist2(b.lab,c.center);if(d<dd){best=c;dd=d}}
        if(!best){best={center:b.lab.slice(),w:0,bins:[],bestDist:Infinity,rgb:null};groups.push(best)}
        const w=best.w+b.w;
        best.center=best.center.map((v,j)=>(v*best.w+b.lab[j]*b.w)/w);
        best.w=w;best.bins.push(b);b.group=best;
      }
      // Consolidate clusters whose weighted centers converge.
      groups.sort((a,b)=>b.w-a.w);
      for(let i=0;i<groups.length;i++){
        const a=groups[i];
        for(let j=i+1;j<groups.length;){
          const b=groups[j];
          if(dist2(a.center,b.center)<.052**2){
            const w=a.w+b.w;a.center=a.center.map((v,k)=>(v*a.w+b.center[k]*b.w)/w);a.w=w;
            for(const bin of b.bins){bin.group=a;a.bins.push(bin)}groups.splice(j,1);
          }else j++;
        }
      }
      // Select a real RGB sample nearest to each weighted center, not a synthesized color.
      const seen=new Set();
      for(let i=0;i<data.length;i+=4){
        if(!data[i+3])continue;
        const r=data[i],g=data[i+1],b=data[i+2],packed=(r<<16)|(g<<8)|b;
        if(seen.has(packed))continue;seen.add(packed);
        const c=hist.get(key(r,g,b)).group,v=lab(r,g,b),d=dist2(v,c.center);
        if(d<c.bestDist){c.bestDist=d;c.rgb=[r,g,b];c.lab=v}
      }
      groups.sort((a,b)=>b.w-a.w);
      const significant=groups.filter(c=>c.w/total>=.005);
      if(!significant.length)significant.push(groups[0]);
      const selected=significant.slice(0,6);
      // Reserve up to two slots for distinct, chromatic, small-area accents.
      const accentScore=c=>{
        const chroma=Math.hypot(c.lab[1],c.lab[2]);
        const separation=Math.sqrt(Math.min(...selected.map(s=>dist2(c.lab,s.lab))));
        return c.w/total<=.12&&chroma>=.085&&separation>=.08
          ? chroma*separation*Math.sqrt(c.w/total):0;
      };
      for(let i=0;i<2&&selected.length<8;i++){
        const choices=significant.filter(c=>!selected.includes(c)).map(c=>[c,accentScore(c)]).sort((a,b)=>b[1]-a[1]);
        if(!choices.length||!choices[0][1])break;selected.push(choices[0][0]);
      }
      for(const c of significant){if(selected.length>=8)break;if(!selected.includes(c)&&selected.every(s=>dist2(c.lab,s.lab)>=.04**2))selected.push(c)}
      return selected.sort((a,b)=>b.w-a.w).map(c=>({rgb:c.rgb,lab:c.lab,hex:hex(c.rgb),area:c.w/total}));
    }
    function makeLab(data){
      const out=new Float32Array(data.length/4*3),cache=new Map();
      for(let i=0,j=0;i<data.length;i+=4,j+=3){
        if(!data[i+3])continue;
        const k=(data[i]<<16)|(data[i+1]<<8)|data[i+2];let v=cache.get(k);
        if(!v){v=lab(data[i],data[i+1],data[i+2]);if(cache.size<100000)cache.set(k,v)}
        out[j]=v[0];out[j+1]=v[1];out[j+2]=v[2];
      }
      return out;
    }
    function makeMask(labs,rgba,colors,tolerance,all=false){
      const mask=new Float32Array(rgba.length/4);
      if(all){for(let i=0;i<mask.length;i++)mask[i]=rgba[4*i+3]?1:0;return mask}
      if(!colors.length)return mask;
      const t=tolerance/100,lo=.012+.16*t*t,hi=lo+.025+.105*t;
      for(let i=0;i<mask.length;i++){
        if(!rgba[i*4+3])continue;
        let d=Infinity;const p=i*3;
        for(const c of colors){const q=(labs[p]-c[0])**2+(labs[p+1]-c[1])**2+(labs[p+2]-c[2])**2;if(q<d)d=q}
        const x=Math.max(0,Math.min(1,(Math.sqrt(d)-lo)/(hi-lo)));
        mask[i]=1-x*x*(3-2*x);
      }
      return mask;
    }
    // Tiny spatial feathering suppresses single-pixel mask jitter in textured photos.
    // Two separable box passes approximate a Gaussian without new color selection.
    function feather(mask,w,h,r=Math.max(1,Math.round(Math.max(w,h)/240))){
      let src=mask,dst=new Float32Array(mask.length),tmp=new Float32Array(mask.length);
      const n=2*r+1;
      for(let pass=0;pass<2;pass++){
        for(let y=0;y<h;y++){
          const base=y*w;let sum=0;
          for(let k=-r;k<=r;k++)sum+=src[base+Math.max(0,Math.min(w-1,k))];
          for(let x=0;x<w;x++){
            tmp[base+x]=sum/n;
            sum+=src[base+Math.min(w-1,x+r+1)]-src[base+Math.max(0,x-r)];
          }
        }
        for(let x=0;x<w;x++){
          let sum=0;
          for(let k=-r;k<=r;k++)sum+=tmp[Math.max(0,Math.min(h-1,k))*w+x];
          for(let y=0;y<h;y++){
            dst[y*w+x]=Math.max(0,Math.min(1,sum/n));
            sum+=tmp[Math.min(h-1,y+r+1)*w+x]-tmp[Math.max(0,y-r)*w+x];
          }
        }
        src=dst;
      }
      return dst;
    }
    return {extract,lab,dist2,makeLab,makeMask,feather};
  }
  const api=paletteModule();
  api.workerSource='const P=('+paletteModule.toString()+')(); self.onmessage=e=>{try{self.postMessage({id:e.data.id,colors:P.extract(new Uint8ClampedArray(e.data.pixels))})}catch(err){self.postMessage({id:e.data.id,error:String(err)})}}';
  root.LiquifyPalette=api;
  if(typeof module!=='undefined')module.exports=api;
})(typeof globalThis!=='undefined'?globalThis:this);
