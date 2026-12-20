(function(root){
  const E=root.LiquifyEngine;
  const vertex=`#version 300 es
  void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));gl_Position=vec4(p*2.-1.,0.,1.);}`;
  const fragment=`#version 300 es
  precision highp float;
  precision highp sampler2D;
  uniform sampler2D uImage;
  uniform highp sampler2D uField,uMask;
  uniform vec2 uOutput,uGrid;
  uniform bool uBefore,uShowMask;
  out vec4 color;
  vec4 smoothSample(sampler2D tex,vec2 uv){
    vec2 p=clamp(uv*uGrid-.5,vec2(0),uGrid-1.);
    ivec2 a=ivec2(floor(p)),b=min(a+1,ivec2(uGrid)-1);vec2 f=fract(p);
    return mix(mix(texelFetch(tex,a,0),texelFetch(tex,ivec2(b.x,a.y),0),f.x),
               mix(texelFetch(tex,ivec2(a.x,b.y),0),texelFetch(tex,b,0),f.x),f.y);
  }
  void main(){
    vec2 uv=vec2(gl_FragCoord.x/uOutput.x,1.-gl_FragCoord.y/uOutput.y);
    vec2 source=clamp(uv+(uBefore?vec2(0):smoothSample(uField,uv).rg/uGrid),vec2(0),vec2(1));
    color=texture(uImage,source);
    if(uShowMask&&!uBefore){
      float m=smoothSample(uMask,source).r;
      color.rgb=mix(color.rgb*.27,mix(color.rgb,vec3(.945,1.,.47)*color.a,.28),m);
    }
  }`;
  class GPU{
    constructor(canvas){
      this.canvas=canvas;
      const gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:true,preserveDrawingBuffer:true,antialias:false});
      if(!gl)throw Error('WebGL2 unavailable');
      this.gl=gl;this.kind='WebGL2';
      const compile=(type,source)=>{const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));return s};
      const vs=compile(gl.VERTEX_SHADER,vertex),fs=compile(gl.FRAGMENT_SHADER,fragment);
      const program=gl.createProgram();gl.attachShader(program,vs);gl.attachShader(program,fs);gl.linkProgram(program);
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
      gl.deleteShader(vs);gl.deleteShader(fs);gl.useProgram(program);this.program=program;
      this.u=Object.fromEntries(['uImage','uField','uMask','uOutput','uGrid','uBefore','uShowMask'].map(k=>[k,gl.getUniformLocation(program,k)]));
      this.tex=[0,1,2].map((n)=>{
        const t=gl.createTexture();gl.activeTexture(gl.TEXTURE0+n);gl.bindTexture(gl.TEXTURE_2D,t);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,n===0?gl.LINEAR:gl.NEAREST);gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,n===0?gl.LINEAR:gl.NEAREST);return t
      });
      gl.uniform1i(this.u.uImage,0);gl.uniform1i(this.u.uField,1);gl.uniform1i(this.u.uMask,2);
      this.maxSide=Math.min(8192,gl.getParameter(gl.MAX_TEXTURE_SIZE),gl.getParameter(gl.MAX_RENDERBUFFER_SIZE),...gl.getParameter(gl.MAX_VIEWPORT_DIMS));
      this.maxPixels=32e6;
      this.revision=-1;this.mask=null;
    }
    bind(n){const gl=this.gl;gl.activeTexture(gl.TEXTURE0+n);gl.bindTexture(gl.TEXTURE_2D,this.tex[n]);}
    load(source,field){
      const gl=this.gl;this.field=field;this.bind(0);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
      this.bind(1);gl.texImage2D(gl.TEXTURE_2D,0,gl.RG32F,field.w,field.h,0,gl.RG,gl.FLOAT,field.data);
      this.bind(2);gl.texImage2D(gl.TEXTURE_2D,0,gl.R32F,field.w,field.h,0,gl.RED,gl.FLOAT,new Float32Array(field.w*field.h));
      gl.uniform2f(this.u.uGrid,field.w,field.h);this.revision=field.revision;this.mask=null;
      const err=gl.getError();if(err!==gl.NO_ERROR)throw Error('GPU could not allocate image textures ('+err+')');
    }
    draw(w,h,before=false,mask=null){
      const gl=this.gl,f=this.field;if(!f)return;
      if(gl.isContextLost())throw Error('Graphics context lost. Reload the page to continue.');
      if(this.canvas.width!==w)this.canvas.width=w;if(this.canvas.height!==h)this.canvas.height=h;
      if(f.revision!==this.revision){this.bind(1);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,f.w,f.h,gl.RG,gl.FLOAT,f.data);this.revision=f.revision}
      if(mask&&mask!==this.mask){this.bind(2);gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,f.w,f.h,gl.RED,gl.FLOAT,mask);this.mask=mask}
      gl.viewport(0,0,w,h);gl.uniform2f(this.u.uOutput,w,h);gl.uniform1i(this.u.uBefore,before?1:0);gl.uniform1i(this.u.uShowMask,mask?1:0);
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
    async export(w,h){
      this.draw(w,h,false,null);
      return new Promise((resolve,reject)=>this.canvas.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed')),'image/png'));
    }
  }
  function cpuPixels(src,sw,sh,f,w,h,before,mask,start,end,out){
    const sample=E.sample,clamp=E.clamp,fw=f.w,fh=f.h,D=f.data;
    for(let y=start;y<end;y++)for(let x=0;x<w;x++){
      const u=(x+.5)/w,v=(y+.5)/h,gx=u*fw-.5,gy=v*fh-.5;
      const ox=before?0:sample(D,fw,fh,gx,gy,2,0),oy=before?0:sample(D,fw,fh,gx,gy,2,1);
      const sx=clamp((u+ox/fw)*sw-.5,0,sw-1),sy=clamp((v+oy/fh)*sh-.5,0,sh-1);
      const ix=Math.floor(sx),iy=Math.floor(sy),fx=sx-ix,fy=sy-iy;
      const a=(iy*sw+ix)*4,b=(iy*sw+Math.min(sw-1,ix+1))*4,c=(Math.min(sh-1,iy+1)*sw+ix)*4,d=(Math.min(sh-1,iy+1)*sw+Math.min(sw-1,ix+1))*4;
      const wa=(1-fx)*(1-fy)*src[a+3],wb=fx*(1-fy)*src[b+3],wc=(1-fx)*fy*src[c+3],wd=fx*fy*src[d+3],alpha=wa+wb+wc+wd;
      const i=(y*w+x)*4;out[i+3]=alpha;
      if(alpha){
        for(let k=0;k<3;k++)out[i+k]=(src[a+k]*wa+src[b+k]*wb+src[c+k]*wc+src[d+k]*wd)/alpha;
        if(mask&&!before){const m=sample(mask,fw,fh,gx+ox,gy+oy),tint=[241,255,120];for(let k=0;k<3;k++)out[i+k]=out[i+k]*.27*(1-m)+(out[i+k]*.72+tint[k]*.28)*m}
      }
    }
  }
  class CPU{
    constructor(canvas){this.canvas=canvas;this.ctx=canvas.getContext('2d',{alpha:true});if(!this.ctx)throw Error('Canvas unavailable');this.kind='Canvas2D';this.maxSide=8192;this.maxPixels=20e6}
    load(source,field){this.field=field;this.source=source;this.preview=null}
    imageData(w,h){
      const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(this.source,0,0,w,h);return ctx.getImageData(0,0,w,h).data
    }
    draw(w,h,before=false,mask=null){
      if(this.canvas.width!==w)this.canvas.width=w;if(this.canvas.height!==h)this.canvas.height=h;
      if(before){this.ctx.clearRect(0,0,w,h);this.ctx.drawImage(this.source,0,0,w,h);return}
      if(!this.preview||this.preview.w!==w||this.preview.h!==h)this.preview={w,h,data:this.imageData(w,h)};
      const out=this.ctx.createImageData(w,h);cpuPixels(this.preview.data,w,h,this.field,w,h,false,mask,0,h,out.data);this.ctx.putImageData(out,0,0)
    }
    async export(w,h){
      const c=document.createElement('canvas');c.width=w;c.height=h;const ctx=c.getContext('2d');const src=this.imageData(w,h),out=ctx.createImageData(w,h);
      for(let y=0;y<h;y+=32){cpuPixels(src,w,h,this.field,w,h,false,null,y,Math.min(h,y+32),out.data);await new Promise(r=>setTimeout(r,0))}
      ctx.putImageData(out,0,0);return new Promise((resolve,reject)=>c.toBlob(b=>b?resolve(b):reject(Error('PNG encoding failed')),'image/png'));
    }
  }
  function create(canvas){
    try{return new GPU(canvas)}catch(error){
      console.info('Liquify: Canvas2D fallback',error.message);
      const next=canvas.cloneNode(false);canvas.replaceWith(next);return new CPU(next);
    }
  }
  root.LiquifyRenderer={create,cpuPixels};
})(globalThis);
