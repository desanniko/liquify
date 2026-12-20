/* Inverse displacement field, in grid-pixel units. Each local brush update
   composes the inverse map rather than resampling the photograph. */
(function(root){
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  function dimensions(w,h,maxSide,maxPixels=Infinity){
    const scale=Math.min(1,maxSide/Math.max(w,h),Math.sqrt(maxPixels/(w*h)));
    return [Math.max(1,Math.floor(w*scale)),Math.max(1,Math.floor(h*scale))];
  }
  function diameter(size,w,h){return Math.min(w,h)*(.013+.86*(size/100)**1.65)}
  function sample(array,w,h,x,y,stride=1,channel=0){
    x=clamp(x,0,w-1);y=clamp(y,0,h-1);
    const x0=Math.floor(x),y0=Math.floor(y),x1=Math.min(w-1,x0+1),y1=Math.min(h-1,y0+1),fx=x-x0,fy=y-y0;
    const a=array[(y0*w+x0)*stride+channel],b=array[(y0*w+x1)*stride+channel],c=array[(y1*w+x0)*stride+channel],d=array[(y1*w+x1)*stride+channel];
    return (a+(b-a)*fx)*(1-fy)+(c+(d-c)*fx)*fy;
  }
  const smooth=t=>{t=clamp(t,0,1);return t*t*(3-2*t)};
  class Field{
    constructor(w,h){this.w=w;this.h=h;this.data=new Float32Array(w*h*2);this.tmp=new Float32Array(w*h*2);this.undo=[];this.redo=[];this.historyBytes=0;this.baseDirty=false;this.stroke=null;this.revision=0}
    get dirty(){return this.baseDirty||this.undo.length>0}
    start(params,x,y,mask){
      this.stroke={params:{...params},mask,last:[x,y],previous:[x,y],left:0,rect:null,before:this.data.slice(),changed:false};
    }
    move(x,y){
      const s=this.stroke;if(!s)return false;
      const radius=diameter(s.params.size,this.w,this.h)/2;
      const spacing=Math.max(.65,Math.min(radius*.11,s.mask?5.0:Infinity));
      let [ax,ay]=s.previous,dx=x-ax,dy=y-ay,len=Math.hypot(dx,dy),changed=false;
      if(len<1e-6)return false;
      let next=spacing-s.left;
      // Fixed spatial resampling across pointer events: no frame-time gain.
      while(next<=len+1e-6){
        const nx=ax+dx*next/len,ny=ay+dy*next/len;
        changed=this._step(nx,ny)||changed;next+=spacing;
      }
      s.left=Math.max(0,len-(next-spacing));s.previous=[x,y];return changed;
    }
    _step(x,y){
      const s=this.stroke,[lx,ly]=s.last;s.last=[x,y];
      return this.dab((x+lx)/2,(y+ly)/2,x-lx,y-ly,s.params,s.mask);
    }
    dab(cx,cy,dx,dy,p,mask){
      const w=this.w,h=this.h,D=this.data,T=this.tmp,r=Math.max(.65,diameter(p.size,w,h)/2);
      if(!p.strength||Math.hypot(dx,dy)<1e-6)return false;
      const x0=Math.max(0,Math.floor(cx-r)),x1=Math.min(w-1,Math.ceil(cx+r)),y0=Math.max(0,Math.floor(cy-r)),y1=Math.min(h-1,Math.ceil(cy+r));
      if(x0>x1||y0>y1)return false;
      const gain=1.55*p.strength/100,soft=.19+.78*p.softness/100;
      let changed=false;
      for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){
        const i=(y*w+x)*2;T[i]=D[i];T[i+1]=D[i+1];
        const d=Math.hypot(x-cx,y-cy)/r;if(d>=1)continue;
        let f=smooth((1-d)/soft)*gain;
        // Hold texture borders gently to prevent edge smearing.
        f*=smooth((x+.1)/Math.max(1,r*.14))*smooth((w-1-x+.1)/Math.max(1,r*.14))*smooth((y+.1)/Math.max(1,r*.14))*smooth((h-1-y+.1)/Math.max(1,r*.14));
        if(mask){
          const m=sample(mask,w,h,x+D[i],y+D[i+1]);
          // Limited upstream transport lets selected material enter a neighbor
          // instead of trapping it permanently within the original outline.
          const qx=clamp(x-dx*f,0,w-1),qy=clamp(y-dy*f,0,h-1);
          const sx=qx+sample(D,w,h,qx,qy,2,0),sy=qy+sample(D,w,h,qx,qy,2,1);
          const incoming=sample(mask,w,h,sx,sy);
          f*=Math.max(m,incoming*.62);
        }
        if(f<.00001)continue;
        const qx=clamp(x-dx*f,0,w-1),qy=clamp(y-dy*f,0,h-1);
        const u=clamp(qx+sample(D,w,h,qx,qy,2,0),0,w-1)-x;
        const v=clamp(qy+sample(D,w,h,qx,qy,2,1),0,h-1)-y;
        T[i]=u;T[i+1]=v;changed=true;
      }
      if(changed){
        for(let y=y0;y<=y1;y++){const a=(y*w+x0)*2,b=(y*w+x1+1)*2;D.set(T.subarray(a,b),a)}
        this.revision++;
        if(this.stroke){const s=this.stroke;s.changed=true;const m=s.rect;s.rect=m?[Math.min(m[0],x0),Math.min(m[1],y0),Math.max(m[2],x1),Math.max(m[3],y1)]:[x0,y0,x1,y1]}
      }
      return changed;
    }
    end(){
      const s=this.stroke;if(!s)return false;
      if(s.left>1e-5)this._step(...s.previous);
      this.stroke=null;
      if(!s.changed||!s.rect)return false;
      const [x0,y0,x1,y1]=s.rect,rw=x1-x0+1,rh=y1-y0+1;
      const before=new Float32Array(rw*rh*2),after=new Float32Array(before.length);
      for(let y=0;y<rh;y++){const i=((y+y0)*this.w+x0)*2;before.set(s.before.subarray(i,i+rw*2),y*rw*2);after.set(this.data.subarray(i,i+rw*2),y*rw*2)}
      for(const a of this.redo)this.historyBytes-=a.before.byteLength+a.after.byteLength;
      this.redo=[];const a={x0,y0,rw,rh,before,after};this.undo.push(a);this.historyBytes+=before.byteLength+after.byteLength;
      while(this.undo.length>1&&(this.historyBytes>64*1024*1024||this.undo.length>40)){
        const old=this.undo.shift();this.baseDirty=true;this.historyBytes-=old.before.byteLength+old.after.byteLength;
      }
      return true;
    }
    _restore(a,part){for(let y=0;y<a.rh;y++){const start=y*a.rw*2;this.data.set(a[part].subarray(start,start+a.rw*2),((a.y0+y)*this.w+a.x0)*2)}this.revision++}
    back(){if(this.stroke)this.end();const a=this.undo.pop();if(!a)return false;this._restore(a,'before');this.redo.push(a);return true}
    forward(){if(this.stroke)this.end();const a=this.redo.pop();if(!a)return false;this._restore(a,'after');this.undo.push(a);return true}
    reset(){this.data.fill(0);this.stroke=null;this.undo=[];this.redo=[];this.historyBytes=0;this.baseDirty=false;this.revision++}
  }
  root.LiquifyEngine={Field,dimensions,diameter,sample,clamp};
  if(typeof module!=='undefined')module.exports=root.LiquifyEngine;
})(typeof globalThis!=='undefined'?globalThis:this);
