import * as THREE from 'three';

const FS_VERT = `out vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

function pass(frag, uniforms) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FS_VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
}

export const daylightExposure = (sun) => 0.56 + 0.065 * (1 - sun);

export class Post {
  constructor(renderer, quality) {
    this.r = renderer; this.q = quality;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene(); this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.exposure = daylightExposure(1);
    // Limit isolated HDR samples before both the film curve and bloom extraction.
    // Continuous highlights on rails, gauges and the solar disc retain their energy.
    this.resolve = pass(`precision highp float; in vec2 vUv; out vec4 o;
      uniform sampler2D t; uniform vec2 px; uniform float edgeAA;
      float peak(vec3 c) { return max(c.r, max(c.g, c.b)); }
      void main() {
        vec3 c = texture(t, vUv).rgb;
        float energy = peak(c);
        if (energy > 0.0625) {
          vec2 x = vec2(px.x, 0.0), y = vec2(0.0, px.y);
          vec3 east = texture(t,vUv+x).rgb, west = texture(t,vUv-x).rgb;
          vec3 north = texture(t,vUv+y).rgb, south = texture(t,vUv-y).rgb;
          vec3 hi = max(max(east,west),max(north,south));
          vec3 lo = min(min(east,west),min(north,south));
          float support = peak(hi);
          if (energy > support*1.14 + 0.012) {
            // A diagonal rail can miss all four cardinal taps. Preserve it when
            // there is support on both sides along either diagonal.
            float diagonal = max(min(peak(texture(t,vUv+x+y).rgb), peak(texture(t,vUv-x-y).rgb)),
                                 min(peak(texture(t,vUv+x-y).rgb), peak(texture(t,vUv-x+y).rgb)));
            float ceiling = 0.012 + max(support, diagonal)*1.14;
            c *= min(1.0, ceiling/energy);
          } else {
            // Reuse the anti-sparkle taps. Limit enhancement to mid-contrast
            // details, never amplify an isolated bright sample or a silhouette.
            vec3 detail = c - 0.25*(east+west+north+south);
            float localRange = peak(hi-lo)/(0.04+support);
            float gain = 0.36*(1.0-smoothstep(0.24,0.76,localRange));
            c = clamp(c+gain*detail,min(lo,c),max(hi,c));
            // Small edge blend using taps already in registers.
            c -= edgeAA*detail*smoothstep(0.46,0.96,localRange)*0.31;
          }
        }
        o = vec4(c, 1.0);
      }`, { edgeAA:{value:0}, t: { value: null }, px: { value: new THREE.Vector2() } });
    this.down = pass(`precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D t; uniform vec2 px; uniform float first;
      vec3 highlights(vec3 rgb) {
        rgb = min(rgb, vec3(28.0));
        float energy = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
        return rgb * smoothstep(0.74, 1.55, energy);
      }
      void main(){
        vec3 a = texture(t, vUv + px*vec2(-1,-1)).rgb, b = texture(t, vUv + px*vec2(1,-1)).rgb, c = texture(t, vUv + px*vec2(-1,1)).rgb, d = texture(t, vUv + px*vec2(1,1)).rgb;
        if (first > 0.5) { // soft knee + firefly clamp on the first downsample
          a = highlights(a); b = highlights(b); c = highlights(c); d = highlights(d);
          float wa = 1.0/(1.0+dot(a,vec3(.3))), wb = 1.0/(1.0+dot(b,vec3(.3))), wc = 1.0/(1.0+dot(c,vec3(.3))), wd = 1.0/(1.0+dot(d,vec3(.3)));
          o = vec4((a*wa+b*wb+c*wc+d*wd)/(wa+wb+wc+wd), 1.0);
        } else o = vec4((a+b+c+d)*0.25, 1.0);
      }`, { t: { value: null }, px: { value: new THREE.Vector2() }, first: { value: 0 } });
    this.up = pass(`precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D t; uniform sampler2D base; uniform vec2 px; uniform float mixk;
      void main(){
        vec3 s = texture(t, vUv).rgb*4.0;
        s += (texture(t, vUv+px*vec2(2,0)).rgb + texture(t, vUv-px*vec2(2,0)).rgb + texture(t, vUv+px*vec2(0,2)).rgb + texture(t, vUv-px*vec2(0,2)).rgb)*2.0;
        s += texture(t, vUv+px*vec2(1.5,1.5)).rgb + texture(t, vUv+px*vec2(-1.5,1.5)).rgb + texture(t, vUv+px*vec2(1.5,-1.5)).rgb + texture(t, vUv+px*vec2(-1.5,-1.5)).rgb;
        o = vec4(mix(texture(base, vUv).rgb, s/16.0, mixk), 1.0);
      }`, { t: { value: null }, base: { value: null }, px: { value: new THREE.Vector2() }, mixk: { value: 0.6 } });
    this.final = pass(`precision highp float; in vec2 vUv; out vec4 o;
      uniform sampler2D t; uniform sampler2D bloom; uniform sampler2D halation; uniform float exposure; uniform vec2 res; uniform vec2 sunUv; uniform float sunVis;
      vec3 film(vec3 x){ return clamp(x*(2.51*x+0.03)/(x*(2.43*x+0.59)+0.14), 0.0, 1.0); }
      float h(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
      void main(){
        vec2 c = vUv - 0.5; float r2 = dot(c, c);
        // Keep RGB registered to the physical pixel grid, including gauge faces.
        vec2 uv = vUv;
        vec3 col = texelFetch(t,ivec2(gl_FragCoord.xy),0).rgb;
        vec3 bl = texture(bloom, uv).rgb;
        vec3 halo = texture(halation, uv).rgb;
        col += bl * vec3(0.275, 0.248, 0.207);
        col += max(halo - bl*0.48, 0.0) * vec3(0.14, 0.075, 0.039);
        // The flare responds to actual bright pixels at the projected sun,
        // so architecture and canopy frames cut the source as it moves.
        vec2 aspect = vec2(res.x/res.y, 1.0);
        vec2 sd = (uv - sunUv)*aspect;
        float source = dot(texture(bloom, clamp(sunUv, vec2(0.0), vec2(1.0))).rgb, vec3(0.25, 0.61, 0.14));
        float flare = sunVis * smoothstep(0.085, 1.7, source);
        vec2 core = (uv - 0.5)*aspect;
        vec2 opticalAxis = (sunUv - 0.5)*aspect;
        vec2 ghost = core + opticalAxis*0.70;
        float orb = exp(-dot(ghost, ghost)*260.0);
        vec2 ringUv = core - opticalAxis*0.39;
        float ringRadius = (length(ringUv) - 0.073)*82.0;
        float ring = exp(-ringRadius*ringRadius);
        // Warm lens scatter and a narrow anamorphic glint. The bloom
        // sample at the sun gates both when a strut crosses the disc.
        float d2 = dot(sd,sd);
        float streak = exp(-abs(sd.y)*315.0 - abs(sd.x)*6.4);
        float veil = exp(-abs(sd.y)*75.0 - abs(sd.x)*10.0);
        float aureole = 0.36/(1.0+245.0*d2)+0.055*exp(-32.0*d2);
        col += flare * (vec3(0.82,0.48,0.20)*streak+vec3(0.21,0.105,0.038)*veil);
        col += vec3(1.0,0.60,0.265)*flare*aureole;
        col += vec3(1.0,0.72,0.40)*flare*(0.055*orb+0.019*ring);
        col *= exposure;
        col *= 1.0 - 0.24*smoothstep(0.12, 0.85, r2*2.0);
        // Compress highlights together to preserve gold in the sky and bright stone.
        float peak = max(col.r,max(col.g,col.b));
        float shoulderMix = 0.23*smoothstep(0.65,3.7,peak);
        col = mix(film(col), col*(film(vec3(peak)).r/max(peak,0.0001)), shoulderMix);
        float l0 = dot(col, vec3(0.2126, 0.7152, 0.0722));
        // A longer toe gives the cabin weight while the sunlit haze retains a soft shoulder.
        float shadowContrast = mix(0.77, 1.0, smoothstep(0.008, 0.46, l0));
        col *= shadowContrast;
        l0 *= shadowContrast;
        float shoulder = smoothstep(0.55, 0.96, l0);
        col = mix(col, vec3(l0), 0.22 + shoulder*0.42);
        col *= mix(vec3(0.968, 0.979, 1.016), vec3(1.015, 1.0, 0.982), smoothstep(0.025, 0.51, l0));
        col = pow(max(col,vec3(0.0)), vec3(1.0/2.2));
        float lum = dot(col, vec3(0.3, 0.59, 0.11));
        col += (h(gl_FragCoord.xy) - 0.5)*0.0035*(1.0 - 0.7*lum);
        o = vec4(col, 1.0);
      }`, { t: { value: null }, bloom: { value: null }, halation: { value: null }, exposure: { value: 1 }, res: { value: new THREE.Vector2() }, sunUv: { value: new THREE.Vector2(0.5, 0.5) }, sunVis: { value: 0 } });
    // Exterior history only. The cockpit, warning lamps and sight never enter it.
    this.temporal = pass(`precision highp float;
      in vec2 vUv; out vec4 o;
      uniform sampler2D frameTex, depthTex, historyTex;
      uniform mat4 previousFromCurrent;
      uniform vec2 texel;
      uniform float valid;
      void main(){
        vec3 now = texture(frameTex,vUv).rgb;
        float z = texture(depthTex,vUv).r;
        vec4 prev = previousFromCurrent*vec4(vec3(vUv,z)*2.0-1.0,1.0);
        vec3 q = prev.xyz/max(0.0001,prev.w)*0.5+0.5;
        vec4 old = texture(historyTex,q.xy);
        vec2 x = vec2(texel.x,0.0), y = vec2(0.0,texel.y);
        vec3 a = texture(frameTex,vUv-x).rgb, b = texture(frameTex,vUv+x).rgb;
        vec3 c = texture(frameTex,vUv-y).rgb, d = texture(frameTex,vUv+y).rgb;
        vec3 lo = min(now,min(min(a,b),min(c,d)));
        vec3 hi = max(now,max(max(a,b),max(c,d)));
        // Alpha stores square-root reversed depth for precision at long range.
        float error = abs(old.a-sqrt(max(0.0,1.0-q.z)));
        float keep = valid*(1.0-smoothstep(0.0008,0.006,error));
        if(prev.w<=0.0 || any(lessThan(q,vec3(0))) || any(greaterThan(q,vec3(1.00001)))) keep=0.0;
        vec3 safe = clamp(old.rgb,lo,hi);
        float change = length(now-safe)/(0.15+length(now));
        keep *= mix(0.79,0.08,smoothstep(0.12,0.72,change));
        o = vec4(mix(now,safe,keep),sqrt(max(0.0,1.0-z)));
      }`, {frameTex:{value:null},depthTex:{value:null},historyTex:{value:null},
        previousFromCurrent:{value:new THREE.Matrix4()},texel:{value:new THREE.Vector2()},valid:{value:0}});
    this.present = pass(`precision highp float; in vec2 vUv; out vec4 o; uniform sampler2D t;
      void main(){ o=vec4(texture(t,vUv).rgb,1.0); }`,{t:{value:null}});
    this.previous = new THREE.Matrix4();
    this.current = new THREE.Matrix4();
    this.resize(1, 1);
  }
  resize(w, h, adaptive = false) {
    this.adaptive = adaptive;
    this.releaseHistory();
    this.w = w; this.h = h;
    if (this.main) { this.main.dispose(); this.resolved.dispose(); this.chain.forEach((c) => c.dispose()); this.ups.forEach((c) => c.dispose()); }
    const opt = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
    this.main = new THREE.WebGLRenderTarget(w, h, { ...opt, depthBuffer: true, samples: adaptive ? 0 : w*h > 4800000 ? 2 : this.q.msaa });
    this.resolved = new THREE.WebGLRenderTarget(w, h, opt);
    this.resolve.uniforms.edgeAA.value = adaptive ? 1 : 0;
    this.resolve.uniforms.px.value.set(1 / w, 1 / h);
    this.chain = []; this.ups = [];
    // Start bloom at quarter resolution on adaptive, leaving the base image sharp.
    let cw = adaptive ? w>>1 : w, chh = adaptive ? h>>1 : h;
    for (let i = 0; i < (adaptive || this.q.msaa <= 2 ? 5 : 6); i++) {
      cw = Math.max(2, cw >> 1); chh = Math.max(2, chh >> 1);
      this.chain.push(new THREE.WebGLRenderTarget(cw, chh, opt));
      if (i > 0) this.ups.push(new THREE.WebGLRenderTarget(this.chain[i-1].width, this.chain[i-1].height, opt));
    }
    this.final.uniforms.res.value.set(w, h);
  }
  releaseHistory() {
    if (this.history) {
      this.history.forEach(t=>t.dispose());
      this.layer.dispose();
      this.history = this.layer = null;
    }
    this.temporal.uniforms.valid.value = 0;
    this.jitter = 0;
  }
  beginExterior(cam) {
    if (!this.history) {
      const opt = {type:THREE.HalfFloatType,depthBuffer:false};
      this.history = [0,1].map(()=>new THREE.WebGLRenderTarget(this.w,this.h,opt));
      this.layer = new THREE.WebGLRenderTarget(this.w,this.h,{...opt,depthBuffer:true,
        depthTexture:new THREE.DepthTexture(this.w,this.h,THREE.UnsignedIntType)});
    }
    const i = this.jitter++ & 3;
    cam.projectionMatrix.elements[8] += [-0.25,0.75,-0.75,0.25][i]/this.w;
    cam.projectionMatrix.elements[9] += [-0.75,-0.25,0.25,0.75][i]/this.h;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    this.current.multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse);
    return this.layer;
  }
  endExterior(cam) {
    const u = this.temporal.uniforms;
    u.previousFromCurrent.value.copy(this.current).invert().premultiply(this.previous);
    this.previous.copy(this.current);
    u.texel.value.set(1/this.w,1/this.h);
    u.frameTex.value = this.layer.texture;
    u.depthTex.value = this.layer.depthTexture;
    u.historyTex.value = this.history[0].texture;
    this.blit(this.temporal,this.history[1]);
    this.history.reverse();
    u.valid.value = 1;
    this.present.uniforms.t.value = this.history[0].texture;
    this.blit(this.present,this.main);
    cam.updateProjectionMatrix();
  }
  blit(mat, target) { this.quad.material = mat; this.r.setRenderTarget(target); this.r.render(this.scene, this.cam); }
  render() {
    const r = this.r;
    this.resolve.uniforms.t.value = this.main.texture;
    this.blit(this.resolve, this.resolved);
    let src = this.resolved.texture, sw = this.chain[0].width*2, sh = this.chain[0].height*2;
    for (let i = 0; i < this.chain.length; i++) {
      const u = this.down.uniforms; u.t.value = src; u.px.value.set(0.5 / sw, 0.5 / sh); u.first.value = i === 0 ? 1 : 0;
      this.blit(this.down, this.chain[i]);
      src = this.chain[i].texture; sw = this.chain[i].width; sh = this.chain[i].height;
    }
    let low = this.chain[this.chain.length - 1].texture;
    for (let i = this.chain.length - 2; i >= 0; i--) {
      const u = this.up.uniforms; u.t.value = low; u.base.value = this.chain[i].texture;
      u.px.value.set(1 / this.chain[i + 1].width, 1 / this.chain[i + 1].height);
      this.blit(this.up, this.ups[i]); low = this.ups[i].texture;
    }
    const f = this.final.uniforms; f.t.value = this.resolved.texture; f.bloom.value = low; f.halation.value = this.ups[3].texture; f.exposure.value = this.exposure;
    this.blit(this.final, null);
    r.setRenderTarget(null);
  }
}

