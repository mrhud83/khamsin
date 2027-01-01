import * as THREE from 'three';
import { causeway } from './causeway.js';
import { loadTerrain, terrainTiles } from './terrain.js';
import { SURFACE_SAMPLING } from './surface-sampling.js';
import { loadCitadel, HM_HALF, HM_CX, HM_CZ } from './citadel.js';

export const TIME_OF_DAY = {
  dawn: { direction: [0.94, 0.22, 0.27], color: [4.3, 2.74, 1.63], daylight: 0.09 },
  noon: { direction: [-0.57, 0.81, 0.17], color: [3.65, 3.29, 2.80], daylight: 1.0 },
  afternoon: { direction: [-0.71, 0.59, 0.38], color: [3.91, 3.14, 2.18], daylight: 0.45 },
  // Cross-light the south facade from the west, above the canyon rim.
  rim: { direction: [-0.83, 0.34, 0.44], color: [4.55, 3.30, 2.13], daylight: 0.19 },
  // Fixed low sun over the east lip of the keep as seen from the spawn.
  sunset: { direction: [-0.515, 0.115, -1], color: [5.05, 2.68, 1.03], daylight: 0 },
  dusk: { direction: [0.18, -0.043, -0.982], color: [0, 0, 0], daylight: -1 },
};

const ATMO = /* glsl */`
uniform vec3 uSunDir;
uniform float uTime;
uniform vec3 uSunColor;
uniform float uDaylight;
uniform float uDust;
uniform vec3 uFront; // wind-axis position, half width and extinction per metre
uniform float uCover;
float cloudTransmission(vec3 p) {
  vec2 intercept = p.xz + uSunDir.xz * (1850.0-p.y)/max(0.1,uSunDir.y);
  vec2 q = (intercept - uTime*vec2(24.0,-8.0))/vec2(580.0,350.0);
  float layer = 0.5 + 0.32*sin(q.x+0.6*sin(q.y)) + 0.18*sin(q.y*1.71-q.x*0.56);
  return 1.0-uCover*smoothstep(0.48,0.91,layer);
}
// Clip to the front, then integrate density and altitude together. A ray
// parallel to the wind sheet sees the same belt from either side.
float airborneSand(vec3 d, float distanceToSurface){
  if (uFront.z <= 0.0) return 0.0;
  float t = min(distanceToSurface,4500.0);
  float a = (dot(cameraPosition.xz,vec2(0.96,-0.28))-uFront.x)/uFront.y;
  float delta = dot(d.xz,vec2(0.96,-0.28))*t/uFront.y;
  float inv = (delta < 0.0 ? -1.0 : 1.0)/max(abs(delta),1e-6);
  vec2 ends = clamp((vec2(-1.0,1.0)-a)*inv,0.0,1.0);
  float span = abs(ends.y-ends.x);
  if (span <= 0.0) return 0.0;
  // Three-point Gauss-Legendre quadrature over the visible segment.
  vec3 u = 0.5*(ends.x+ends.y) + span*vec3(-0.387298335,0.0,0.387298335);
  vec3 x = a + delta*u;
  vec3 belt = 1.0-smoothstep(110.0,500.0,cameraPosition.y+d.y*t*u);
  vec3 density = 0.75*max(vec3(0.0),1.0-x*x);
  return t*span*uFront.z*dot(density*belt,vec3(5.0,8.0,5.0)/18.0);
}
float hash11(float p){ p = fract(p*0.1031); p *= p+33.33; p *= p+p; return fract(p); }
float hash21(vec2 p){ vec3 p3 = fract(vec3(p.xyx)*0.1031); p3 += dot(p3, p3.yzx+33.33); return fract((p3.x+p3.y)*p3.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash21(i),hash21(i+vec2(1,0)),f.x), mix(hash21(i+vec2(0,1)),hash21(i+vec2(1,1)),f.x), f.y); }
vec3 skyBase(vec3 d){
  float mu = max(dot(d, uSunDir), 0.0);
  float h = max(d.y, 0.0);
  vec3 zen = vec3(0.153, 0.144, 0.123);
  vec3 mid = vec3(0.46, 0.408, 0.329);
  vec3 hor = vec3(1.015, 0.833, 0.575);
  vec3 c = mix(zen, mid, exp(-h*3.2));
  c = mix(c, hor, exp(-h*13.0));
  float day = max(uDaylight, 0.0), dusk = max(-uDaylight, 0.0);
  vec3 clearSky = mix(vec3(0.21, 0.36, 0.54), vec3(0.82, 0.84, 0.81), exp(-h*4.0));
  c = mix(c, clearSky, day*0.27);
  vec3 duskSky = mix(vec3(0.050, 0.061, 0.087), vec3(0.16, 0.109, 0.089), exp(-h*10.0));
  c = mix(c, duskSky, dusk);
  c += vec3(1.0, 0.68, 0.38) * mix(1.0, 0.44, abs(uDaylight)) * (0.13*pow(mu, 7.0) + 1.38*pow(mu, 160.0)) * (0.20 + 0.80*exp(-h*5.0));
  c += vec3(1.0, 0.53, 0.23) * pow(mu, 430.0) * (1.0 - abs(uDaylight))*1.09;
  return c;
}
vec3 fogColor(vec3 d){
  float mu = max(dot(d, uSunDir), 0.0);
  vec3 ambient = vec3(0.34, 0.287, 0.225);
  ambient = mix(ambient, vec3(0.67, 0.70, 0.71), max(uDaylight, 0.0));
  ambient = mix(ambient, vec3(0.091, 0.089, 0.105), max(-uDaylight, 0.0));
  ambient = mix(ambient,vec3(0.43,0.387,0.33),0.65*(1.0-abs(uDaylight)));
  return ambient + vec3(0.33,0.245,0.15)*pow(mu, 28.0)*(1.0-abs(uDaylight)*0.78);
}
float windDust(vec3 p){
  // Broad sheets of grit drift along the basin. Wind stretches the density
  // field and carries the finer streaks across it at a different speed.
  vec2 drift = p.xz - uTime*vec2(18.0, -6.0) + p.y*vec2(0.55, -0.24);
  vec2 q = vec2(dot(drift, vec2(0.95, -0.31)), dot(drift, vec2(0.31, 0.95)));
  float bank = vnoise(q / vec2(860.0, 195.0) + vec2(0.0, p.y/190.0));
  float strands = vnoise(q / vec2(325.0, 57.0) + vec2(p.y/106.0 - uTime*0.022, 13.7));
  float cover = smoothstep(0.26, 0.72, 0.70*bank + 0.30*strands);
  float suspended = (0.17 + 1.52*cover) * exp(-max(0.0, p.y - 54.0)/262.0);
  float skirt = (0.20 + 0.75*strands) * exp(-abs(p.y - 21.0 - 25.0*bank)/55.0);
  return suspended + skirt;
}
#ifdef TERRACE_FOG
// Eight depth planes share one atlas. Sample at the visible surface depth
// so a bright shaft behind a wall cannot bleed over its silhouette.
uniform sampler2D uAirAtlas;
uniform vec2 uAirPixel;
vec3 airLayer(float layer, vec2 uv){
  vec2 size = vec2(textureSize(uAirAtlas,0))/vec2(4,2);
  vec2 cell = vec2(mod(layer,4.0),floor(layer*0.25));
  vec2 coord = (cell+clamp(uv,1.25/size,1.0-1.25/size))/vec2(4,2);
  vec2 tap = 0.65/(size*vec2(4,2));
  return 0.25*(textureLod(uAirAtlas,coord+tap,0.0).rgb
    +textureLod(uAirAtlas,coord-tap,0.0).rgb
    +textureLod(uAirAtlas,coord+vec2(tap.x,-tap.y),0.0).rgb
    +textureLod(uAirAtlas,coord+vec2(-tap.x,tap.y),0.0).rgb);
}
vec3 airAt(float dist){
  float plane = clamp(sqrt(dist/64.0)-1.0,0.0,7.0);
  float base = min(floor(plane),6.0);
  vec2 uv = gl_FragCoord.xy*uAirPixel;
  return mix(airLayer(base,uv),airLayer(base+1.0,uv),plane-base);
}
#endif
vec3 applyFog(vec3 col, vec3 wp){
  vec3 ray = wp - cameraPosition;
  float dist = max(length(ray), 1e-3);
  vec3 dir = ray/dist;
  float lowY = max(0.0, min(cameraPosition.y, wp.y));
  float dy = abs(ray.y);
  float air = dy > 1.0 ? 1200.0 * (1.0 - exp(-dy/1200.0))/dy : 1.0;
  // Leave the near deck clear. Build a cooler veil between successive ridges.
  float haze = dist * (2.0e-5 + 9.8e-5*exp(-lowY/1200.0)*air);
  haze *= mix(0.28,1.0,smoothstep(90.0,1550.0,dist));

  // Sample along the actual sightline so foreground rocks occlude the dust.
  // Fade the variation at the horizon where the individual sheets overlap.
  #ifdef TERRACE_FOG
  vec3 volume = uDust > 0.0 ? airAt(dist) : vec3(0.0);
  #endif
  // The last atlas plane ends at 64 * 8^2 metres. Beyond it, only
  // large-scale atmospheric haze accumulates, never another copy of the dust.
  float pathLength = min(dist,4096.0);
  float dust = 0.0;
  if (uDust > 0.0 && dist > 18.0) {
    #ifdef TERRACE_FOG
    float density = volume.r;
    #else
    vec3 segment = dir*pathLength;
    float density = (windDust(cameraPosition + segment*0.21)
      + windDust(cameraPosition + segment*0.54)
      + windDust(cameraPosition + segment*0.86)) / 3.0;
    #endif
    dust = pathLength * 0.000132 * smoothstep(18.0,90.0,dist) * density * uDust;
  }
  // Use one forward lobe. A backlit bank should not amplify its own radiance.
  float mu = max(dot(dir, uSunDir), 0.0);
  vec3 airLight = fogColor(dir);
  vec3 dustLight = airLight*vec3(0.88,0.78,0.66) + uSunColor*(0.014+0.080*pow(mu,32.0));
  dust += airborneSand(dir,dist);
  // Fine airborne silt accumulates across the valley below the high keep.
  float basin = exp(-max(0.0,wp.y)*0.0045);
  float veil = smoothstep(100.0,1550.0,dist)*basin*uDust;
  // Side-lit sheets of dust separate the terrace shoulders from the valley.
  float backlight = pow(mu, 5.0);
  dustLight += uSunColor * (0.027 + 0.062*backlight);
  dust += veil * 0.38 + 0.085*uDust*smoothstep(240.0,1700.0,dist);
  // Let the illuminated banks carry the forward glow. Avoid adding
  // the same warm veil to the stone in the shadow of the keep.
  float lowSun = (1.0-smoothstep(0.13,0.21,uSunDir.y))*smoothstep(0.0,0.05,uSunDir.y);
  dust *= 1.0-0.60*lowSun*backlight*(1.0-smoothstep(850.0,2100.0,dist));
  float total = haze + dust;
  vec3 scatter = mix(airLight, dustLight, dust/max(total, 1e-4));
  float transmittance = exp(-total);
  vec3 hazed = col*transmittance + scatter*(1.0 - transmittance);
  #ifdef TERRACE_FOG
  if (uDust > 0.0 && dist > 28.0 && uSunDir.y > 0.0) {
    float scatterAngle = 0.67 + 0.56*smoothstep(0.36, 0.95, mu);
    vec2 bank = volume.gb*uDust*scatterAngle*smoothstep(28.0, 110.0, dist);
    float transmission = exp(-bank.x);
    // Sky-lit shadow bands stay cooler than the light piercing the terraces.
    vec3 unlitDust = dustLight*vec3(0.26,0.34,0.46);
    vec3 sunlitDust = uSunColor*(0.134 + 0.18*pow(mu, 32.0)
        + lowSun*(0.15*pow(mu,10.0)+0.39*pow(mu,75.0)));
    unlitDust *= 1.0 - 0.51*lowSun;
    vec3 layered = mix(unlitDust, sunlitDust, bank.y / max(bank.x, 0.001));
    hazed = hazed*transmission + layered*(1.0 - transmission);
  }
  #endif
  return mix(hazed, skyBase(dir), smoothstep(12000.0, 47000.0, dist));
}
`;

const SHADOW = /* glsl */`
uniform sampler2D uShFar; uniform mat4 uShFarM; uniform sampler2D uShNear; uniform mat4 uShNearM;
uniform vec2 uShRes;
uniform sampler2D uHM; uniform float uHMHalf; uniform vec2 uHMC;
float hmAt(vec2 xz){ return texture(uHM, (xz - uHMC)/(uHMHalf*2.0) + 0.5).r; }
uniform vec3 uCraftP; uniform vec3 uCraftF;
uniform vec3 uRaidP[4]; uniform vec3 uRaidF[4];
float shadowOf(vec3 P, vec3 cp, vec3 cf, float back, float front){
  vec3 d = P - cp; float along = dot(d, uSunDir);
  if (along > -0.5 || along < -900.0) return 1.0;
  vec3 perp = d - uSunDir*along;
  vec3 f = cf - uSunDir*dot(cf, uSunDir);
  float fl = max(length(f), 1e-3); vec3 fn = f/fl;
  float t = clamp(dot(perp, fn), -back*fl, front*fl);
  float dist = length(perp - fn*t);
  float pen = 0.25 - along*0.012;
  float body = 1.0 - smoothstep(1.1, 1.1 + pen*2.0, dist);
  float wing = (1.0 - smoothstep(7.0, 10.0 + pen, length(perp + fn*1.0*fl))) * 0.22;
  return 1.0 - clamp(body*0.85 + wing, 0.0, 0.9) * clamp(1.0 + along/900.0, 0.0, 1.0);
}
float craftShadow(vec3 P){
  float s = shadowOf(P, uCraftP, uCraftF, 7.5, 3.4);
  for (int i = 0; i < 4; i++) s *= shadowOf(P, uRaidP[i], uRaidF[i], 4.4, 4.4);
  return s;
}
float pcf(sampler2D sm, vec3 c, float res){
  vec2 p = c.xy*res - 0.5; vec2 f = fract(p); vec2 b = (floor(p) + 0.5)/res; float ts = 1.0/res;
  float s = 0.0;
  for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++){
    float d = texture(sm, b + vec2(float(i), float(j))*ts).r;
    float wx = i == -1 ? 1.0 - f.x : (i == 2 ? f.x : 1.0);
    float wy = j == -1 ? 1.0 - f.y : (j == 2 ? f.y : 1.0);
    s += step(c.z, d) * wx * wy;
  }
  return s/9.0;
}
float citadelShadow(vec3 P, vec3 N){
  vec4 cn = uShNearM * vec4(P + N*0.22, 1.0);
  vec4 cf = uShFarM * vec4(P + N*2.45, 1.0);
  float sf = 1.0;
  if (cf.x > 0.002 && cf.x < 0.998 && cf.y > 0.002 && cf.y < 0.998 && cf.z < 1.0) sf = pcf(uShFar, vec3(cf.xy, cf.z - 0.0007), uShRes.x);
  vec2 e = min(cn.xy, 1.0 - cn.xy);
  float w = clamp(min(e.x, e.y)*14.0, 0.0, 1.0) * step(cn.z, 1.0) * step(0.0, cn.z);
  if (w > 0.0) { float sn = pcf(uShNear, vec3(cn.xy, cn.z - 0.00013), uShRes.y); sf = mix(sf, sn, w); }
  return sf;
}
float heightAO(vec3 P, vec3 N){
  vec3 Q = P + N*1.2;
  vec2 uv0 = (Q.xz - uHMC)/(uHMHalf*2.0) + 0.5;
  if (uv0.x < 0.01 || uv0.x > 0.99 || uv0.y < 0.01 || uv0.y > 0.99) return 1.0;
  vec2 nh = length(N.xz) > 0.01 ? normalize(N.xz) : vec2(0.0);
  float up = N.y*N.y*step(0.0, N.y);
  float occ = 0.0, wsum = 0.0;
  for (int i = 0; i < 12; i++){
    float a = float(i)*2.399963;
    float r = i < 4 ? 5.0 : (i < 8 ? 16.0 : 48.0);
    vec2 d = vec2(cos(a), sin(a));
    float w = mix(max(dot(d, nh), 0.0)*2.0, 1.0, up) + 0.001;
    float h = hmAt(Q.xz + d*r);
    float e = max(h - Q.y, 0.0)/r;
    occ += w * e/sqrt(1.0 + e*e); wsum += w;
  }
  return clamp(1.0 - 1.05*occ/wsum, 0.0, 1.0);
}
`;

// Integrate the airborne grit at the actual terrace elevations. A single far
// shadow lookup per sample keeps the shafts attached to the stone silhouette.
const TERRACE_FOG = /* glsl */`
vec2 terraceDust(vec3 direction, float distanceToSurface) {
  vec2 density = vec2(0.0);
  float stepSize = distanceToSurface / float(FOG_STEPS);
  // Coherent sampling offsets follow the wind field across the terraces.
  float phase = 0.48 + 0.34*(vnoise(direction.xz*18.0+direction.yy*13.0)-0.5);
  for (int i = 0; i < FOG_STEPS; i++) {
    vec3 p = cameraPosition + direction*(float(i) + phase)*stepSize;
    float enclosure = 1.0 - smoothstep(840.0, 1630.0, length((p.xz + vec2(0.0, 75.0))*vec2(1.0, 0.89)));
    if (enclosure <= 0.0) continue;
    float surface = hmAt(p.xz);
    float above = p.y - surface;
    if (above < -2.0 || above > 215.0) continue;
    vec2 wind = vec2(p.x + 0.31*p.z - uTime*13.0, p.z - 0.23*p.x + uTime*3.0);
    float sheet = vnoise(wind/vec2(225.0, 63.0) + vec2(p.y/130.0, p.y/170.0));
    float wisp = vnoise(wind/vec2(85.0,32.0) + vec2(above*0.011, uTime*0.04));
    float belt = exp(-abs(above - (8.0 + sheet*34.0))/54.0);
    belt *= smoothstep(-2.0, 10.0, above) * (1.0 - smoothstep(130.0, 215.0, above));
    float amount = enclosure * belt * smoothstep(0.17, 0.75, sheet*0.74+wisp*0.26) * stepSize * 0.0038;
    vec3 sc = (uShFarM * vec4(p, 1.0)).xyz;
    float sun = smoothstep(sc.z - 0.0019, sc.z + 0.0014, texture(uShFar, sc.xy).r);
    // Use the higher resolution atlas near the camera as well.
    #if FOG_STEPS > 6
      vec3 nearP = (uShNearM * vec4(p,1.0)).xyz;
      vec2 edge = min(nearP.xy,1.0-nearP.xy);
      float blend = smoothstep(0.0,0.10,min(edge.x,edge.y));
      float depth = textureLod(uShNear,nearP.xy,0.0).r;
      sun = mix(sun,smoothstep(nearP.z-0.0006,nearP.z+0.0003,depth),blend);
    #endif
    density += vec2(amount, amount*sun);
  }
  return density;
}
`;

// One low-resolution pass for both ground and architecture. Depth planes
// are quadratic in distance to concentrate samples along the approach.
const AIR_FRAG = /* glsl */`
precision highp float;
uniform mat4 uRayMatrix;
in vec2 vScreen; out vec4 outColor;
${ATMO}${SHADOW}${TERRACE_FOG}
void main(){
  vec2 tile = vScreen*vec2(4,2);
  vec4 ray = uRayMatrix*vec4(fract(tile)*2.0-1.0,1.0,1.0);
  vec3 dir = normalize(ray.xyz);
  float layer = 1.0+dot(floor(tile),vec2(1,4));
  float dist = 64.0*layer*layer;
  vec3 delta = dir*dist;
  float wind = (windDust(cameraPosition+delta*0.21)
    +windDust(cameraPosition+delta*0.54)+windDust(cameraPosition+delta*0.86))/3.0;
  vec2 shafts = vec2(0.0);
  if (uSunDir.y>0.0) shafts=terraceDust(dir,min(dist,2700.0));
  outColor=vec4(wind,shafts,1.0);
}`;

const TRI = /* glsl */`
${SURFACE_SAMPLING}
vec3 triW(vec3 n){ vec3 w = pow(abs(n), vec3(5.0)); return w/(w.x+w.y+w.z); }
vec3 triC(sampler2D t, vec3 p, vec3 w){
  // Nearly planar walls, roofs and flats need only one projection.
  // Retain both scan scales and the original blend on that projection.
  if(max(max(w.x,w.y),w.z)>0.995){
    vec2 uv = w.y>0.995 ? p.xz : w.x>0.995 ? p.zy : p.xy;
    return sampleSurface(t,uv).rgb;
  }
  return sampleSurface(t,p.zy).rgb*w.x + sampleSurface(t,p.xz).rgb*w.y + sampleSurface(t,p.xy).rgb*w.z;
}
vec3 triN(sampler2D t, vec3 p, vec3 n, vec3 w, float k){
  // Keep the warp on the normal maps as well. One fetch per axis is sufficient
  // for the fine microrelief, which is already mixed at several physical scales.
  if(w.y>0.995){
    vec3 ts = texture(t,surfaceWarp(p.xz)).xyz*2.0-1.0;
    return normalize(vec3(ts.xy*k+n.xz,abs(ts.z)*n.y).xzy);
  }
  if(w.z>0.995){
    vec3 ts = texture(t,surfaceWarp(p.xy)).xyz*2.0-1.0;
    return normalize(vec3(ts.xy*k+n.xy,abs(ts.z)*n.z));
  }
  if(w.x>0.995){
    vec3 ts = texture(t,surfaceWarp(p.zy)).xyz*2.0-1.0;
    return normalize(vec3(ts.xy*k+n.zy,abs(ts.z)*n.x).zyx);
  }
  vec3 tx = texture(t,surfaceWarp(p.zy)).xyz*2.0-1.0;
  vec3 ty = texture(t,surfaceWarp(p.xz)).xyz*2.0-1.0;
  vec3 tz = texture(t,surfaceWarp(p.xy)).xyz*2.0-1.0;
  tx.xy *= k; ty.xy *= k; tz.xy *= k;
  tx = vec3(tx.xy + n.zy, abs(tx.z)*n.x); ty = vec3(ty.xy + n.xz, abs(ty.z)*n.y); tz = vec3(tz.xy + n.xy, abs(tz.z)*n.z);
  return normalize(tx.zyx*w.x + ty.xzy*w.y + tz.xyz*w.z);
}
vec3 ambient(vec3 N, float ao, vec3 bounceAlb){
  vec3 sky = mix(vec3(0.152,0.19,0.255), vec3(0.22,0.266,0.32), clamp(N.y,0.0,1.0)) * 0.67;
  sky = mix(sky, vec3(0.30, 0.38, 0.48), max(uDaylight, 0.0));
  sky = mix(sky, vec3(0.097, 0.106, 0.136), max(-uDaylight, 0.0));
  vec3 gnd = bounceAlb * (uSunColor + max(-uDaylight, 0.0)*0.30) * 0.063;
  return (sky*(0.5+0.5*N.y) + gnd*(1.0 - 0.5*N.y)) * ao + gnd*(1.0-ao)*0.5;
}
`;

const VERT = /* glsl */`
in float aRelief;
out vec3 vW; out vec3 vGroundN; out float vRelief;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  vGroundN = aRelief > 0.0 ? normal : vec3(0.0,1.0,0.0);
  vRelief = aRelief;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const CIT_VERT = /* glsl */`
in vec2 aInfo; in vec3 aA; in vec3 aB;
out vec3 vW; out vec3 vV; flat out vec2 vInfo; out vec3 vA; out vec3 vB;
void main(){
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz; vInfo = aInfo; vA = aA; vB = aB;
  vec4 v = viewMatrix * w; vV = v.xyz;
  gl_Position = projectionMatrix * v;
}`;

// light from explosions and burning wrecks, falling off with distance
const BOOM = /* glsl */`
uniform vec4 uBoom0; uniform vec3 uBoomC0; uniform vec4 uBoom1; uniform vec3 uBoomC1;
vec3 boomOne(vec4 b, vec3 c, vec3 p, vec3 N){
  if (b.w <= 0.0) return vec3(0.0);
  vec3 L = b.xyz - p; float d2 = max(dot(L, L), 16.0);
  return c * (b.w/(3.14159*d2)) * max(dot(N, L*inversesqrt(d2)), 0.0) * 0.6;
}
vec3 boomLight(vec3 p, vec3 N){ return boomOne(uBoom0, uBoomC0, p, N) + boomOne(uBoom1, uBoomC1, p, N); }
`;
const TERRAIN_FRAG = /* glsl */`
precision highp float;
in vec3 vW; in vec3 vGroundN; in float vRelief; out vec4 outColor;
${BOOM}
uniform sampler2D uTN; uniform sampler2D uLM, uRelief, uSandC, uSandN, uRippleN, uRockC, uRockN, uRock2C, uCliffC, uCliffN;
uniform float uTerrainHalf;
#define TERRACE_FOG
${ATMO}${SHADOW}${TRI}
void main(){
  vec2 tuv = vW.xz/(uTerrainHalf*2.0) + 0.5;
  vec4 tn = texture(uTN, tuv);
  vec2 nxz = tn.rg*2.0 - 1.0;
  float edgeK = 1.0 - smoothstep(0.8, 1.0, max(abs(vW.x), abs(vW.z))/uTerrainHalf)*0.9;
  nxz *= edgeK * step(max(abs(tuv.x - 0.5), abs(tuv.y - 0.5)), 0.5);
  vec3 Ng = normalize(vec3(nxz.x, sqrt(max(1.0 - dot(nxz, nxz), 0.02)), nxz.y));
  float dist = length(vW - cameraPosition);
  vec4 lm = texture(uLM, tuv);
  vec4 relief = texture(uRelief, tuv);
  vec2 revised = relief.ba*2.0 - 1.0;
  float outerLand = smoothstep(3400.0, 6750.0, length(vW.xz));
  vec3 realSlope = normalize(vec3(revised.x, sqrt(max(1.0 - dot(revised, revised), 0.015)), revised.y));
  Ng = normalize(mix(Ng, realSlope, outerLand));
  if (max(abs(tuv.x - 0.5), abs(tuv.y - 0.5)) > 0.5) {
    lm = vec4(1.0); tn.b = 1.0; relief = vec4(1.0, 0.5, 0.5, 0.5); Ng = vec3(0.0,1.0,0.0);
  }
  Ng = normalize(mix(Ng, normalize(vGroundN), vRelief));
  float slope = 1.0 - Ng.y;
  // The far field keeps the original silhouettes, erosion, sun and
  // occlusion. Individual grain, ripples and multi-scale normal maps
  // are below a pixel here. Crossfade as the pilot closes in.
  // Keep the broad shadow and mineral values continuous through the LOD blend.
  // Folded beds continue across adjacent faces. Talus collects at the toe,
  // while wind-polished ridges expose lighter, more resistant sandstone.
  float fold = vnoise(vW.xz / 475.0);
  float bedHeight = vW.y + dot(vW.xz, vec2(0.059, -0.034)) + 42.0 * fold;
  float hardBed = smoothstep(0.30, 0.73, vnoise(vec2(bedHeight/28.0, fold*2.6)));
  float rockFace = smoothstep(0.045, 0.36, slope);
  vec3 deposit = mix(vec3(0.76,0.70,0.65), vec3(1.12,1.08,1.03), hardBed);
  float highRock = smoothstep(95.0, 355.0, vW.y);
  vec3 ridgeTint = mix(vec3(1.0),vec3(0.68,0.72,0.79),outerLand*highRock*(1.0-vRelief));
  ridgeTint *= mix(vec3(1.0),vec3(0.77,0.73,0.69),highRock);
  ridgeTint *= mix(vec3(1.0), deposit, rockFace*0.82);
  vec3 farColor = vec3(0.0);
  float distant = smoothstep(1750.0,3000.0,dist);
  if (distant>0.0) {
    float stone = smoothstep(0.04,0.42,slope+vRelief+smoothstep(90.0,370.0,vW.y));
    vec2 bed = vec2((vW.x-vW.z)*0.0017, vW.y*0.008+dot(vW.xz,vec2(0.001,-0.00068)));
    float wash = vnoise(vW.xz/117.0 + vW.y/253.0);
    bed += vec2(fold*0.72 + wash*0.21,fold*0.21 + wash*0.44);
    bed.y *= 0.57;
    float mip = clamp(log2(max(1.0,dist/360.0)),2.5,7.5);
    float grain = textureLod(uRockC,bed,mip).g;
    vec3 rock = vec3(0.37,0.308,0.231)*(0.71+grain*0.66)*(1.12-0.34*relief.g);
    float channel = smoothstep(0.52,0.84,relief.g)*highRock*(1.0-vRelief);
    rock *= (1.0-0.26*channel) * mix(1.0,0.80+0.45*smoothstep(0.14,0.52,grain),highRock);
    vec3 sand = textureLod(uSandC,vW.xz/320.0,5.0).rgb*vec3(1.12,1.03,0.93);
    // Resolve broken strata in silhouette shadows with a broad rock normal.
    vec2 facets = textureLod(uRockN,bed,mip).xy*2.0-1.0;
    vec3 along = normalize(vec3(Ng.z + 0.0001,0.0,-Ng.x));
    vec3 face = normalize(Ng + (along*facets.x + cross(Ng,along)*facets.y)*rockFace*0.52);
    float facing = max(0.0,dot(face,uSunDir))*smoothstep(-0.16,0.15,dot(Ng,uSunDir));
    // The DEM lighting texture only contains the original basin. The near
    // massifs cast into the sun atlas alongside the temple.
    float ridgeSun = relief.r;
    if (vRelief > 0.0) ridgeSun = mix(relief.r,citadelShadow(vW,Ng),vRelief);
    float ravine = smoothstep(0.0,0.52,-dot(Ng,uSunDir))*rockFace;
    rock *= 1.0 - 0.27*ravine + 0.22*wash;
    vec3 direct = uSunColor*facing*ridgeSun*cloudTransmission(vW);
    farColor = mix(sand,rock,stone)*ridgeTint*(direct+ambient(face,lm.g*(1.0-0.25*channel),vec3(0.67,0.525,0.34)));
    if(dist>=3000.0){ outColor=vec4(applyFog(farColor,vW),1.0); return; }
  }
  vec3 w = triW(Ng);
  // rock: scanned strata, grey source recoloured to the desert's iron sandstone
  float nearK = 1.0 - smoothstep(250.0, 1400.0, dist);
  vec3 rA = triC(uRockC, vW/41.0, w), rB = triC(uRockC, vW/397.0 + 0.37, w), rD = triC(uRock2C, vW/9.0, w);
  float rl = dot(mix(rA, rD*1.25, nearK*0.5), vec3(0.34)) * (0.45 + 1.5*dot(rB, vec3(0.34)));
  float band = sampleSurface(uRockC, vec2(vW.y/260.0 + 0.02*sin(vW.x/900.0), (vW.x + vW.z)/5200.0)).g;
  // Inclined bedding and broad unwrapped changes across entire mountain faces.
  float strike = (vW.y + dot(vW.xz, vec2(0.11, -0.068))) / 57.0;
  float layers = vnoise(vec2(strike, dot(vW.xz, vec2(0.0016, 0.0011))));
  float outcrop = vnoise(vW.xz/680.0 + vW.y*0.0017);
  vec3 rockCol = mix(vec3(0.92, 0.75, 0.56), vec3(1.21, 1.01, 0.73), smoothstep(0.18, 0.55, band));
  vec3 rock = rockCol * pow(max(rl*2.6, 0.0), 1.06) * (0.23 + 0.14*layers + 0.12*outcrop);
  float upland = smoothstep(115.0, 320.0, vW.y) * (1.0 - vRelief);
  float gully = smoothstep(0.52, 0.84, relief.g);
  float crest = 1.0 - smoothstep(0.24, 0.48, relief.g);
  // The eroded faces expose pale bedding at the crests, with darker material
  // accumulating in the runoff channels. Give these shapes room to read at distance.
  vec3 uplandStone = mix(vec3(0.28, 0.238, 0.184), vec3(0.48, 0.421, 0.328), smoothstep(0.15, 0.77, 0.65*layers + 0.35*outcrop));
  uplandStone *= (0.83 + 0.41*smoothstep(0.17, 0.53, rl)) * (1.0 + 0.17*crest - 0.34*gully);
  rock = mix(rock, uplandStone, upland*0.82);
  // Mineral beds follow altitude and bow across individual cliff faces.
  float bow = vnoise(vW.xz/190.0);
  float strata = (vW.y + dot(vW.xz, vec2(-0.016, 0.048)) + bow*13.0) / 18.0;
  float striation = vnoise(vec2(strata, bow*1.4));
  float bed = smoothstep(0.28, 0.67, striation);
  float fissure = 1.0 - smoothstep(0.10, 0.4, abs(vnoise(vec2((vW.x + vW.z*0.44)/12.0, vW.y/74.0)) - 0.49) * 2.0);
  float fracture = vnoise(vW.xz/37.0 + vW.y*0.041);
  // Bind the close sandstone surface to world-space bedding, so it follows
  // the stepped rock body instead of sliding or repeating across the view.
  vec3 cliffUV = vW / vec3(37.0, 31.0, 41.0) + vec3(bow*0.28, outcrop*0.41, fracture*0.13);
  float sandstone = smoothstep(0.07, 0.79, vRelief);
  if (sandstone > 0.001) {
    vec3 bedAlbedo = triC(uCliffC, cliffUV, w);
    float flake = vnoise(vec2(vW.x + 0.40*vW.z, vW.y + 0.69*vW.z)/13.0);
    float exfoliation = smoothstep(0.18, 0.78, flake);
    float mineralTint = 0.57 + outcrop*0.28 + bed*0.24 + exfoliation*0.18 - fissure*fracture*slope*0.23;
    vec3 exposed = bedAlbedo * mineralTint * vec3(0.98, 0.88, 0.74);
    // Dark desert varnish on exposed ribs, pale sandstone in fresh cuts.
    float flank = smoothstep(0.08,0.55,slope);
    float mineral = smoothstep(0.22,0.8,0.50*layers+0.30*striation+0.2*fracture);
    exposed *= mix(vec3(0.87,0.86,0.85),vec3(0.50,0.42,0.39),flank*mineral);
    exposed *= 1.0-0.28*fissure*flank;
    // Iron-rich seams undercut the lighter beds, including on shaded faces.
    float seam = 1.0-smoothstep(0.015,0.095,abs(striation-0.46));
    exposed *= mix(vec3(0.79,0.69,0.63),vec3(1.19,1.12,1.01),bed);
    exposed *= 1.0 - flank*(0.32*seam + 0.18*fissure)*nearK;
    rock = mix(rock, exposed, sandstone*0.88);
  }
  // sand: scanned, at three scales
  vec3 sA = sampleSurface(uSandC, vW.xz/7.0).rgb, sB = sampleSurface(uSandC, vW.xz/83.0 + 0.21).rgb, sC = sampleSurface(uSandC, vW.xz/1100.0 + 0.6).rgb;
  vec3 sand = mix(sB, sA, nearK*0.6) * (0.62 + 0.9*dot(sC, vec3(0.34))) * vec3(1.15, 1.06, 0.91);
  // Dry washes and scree use the existing rock and sand scans at different scales.
  float wash = 1.0 - smoothstep(0.02,0.12,abs(outcrop + 0.23*(bow-0.5) - 0.47));
  float gravel = smoothstep(0.43,0.72,0.52*fracture + 0.23*bow + 0.4*wash + slope);
  sand = mix(sand, rD*vec3(0.79,0.60,0.43), gravel*nearK*0.43);
  sand *= 1.0 - nearK*(0.19*wash + 0.09*fracture);
  float rockAmt = smoothstep(0.04, 0.25, slope + (rl - 0.3)*0.35 + (outcrop - 0.5)*0.18);
  rockAmt *= smoothstep(8.0, 60.0, vW.y + 40.0*(rl-0.3));
  rockAmt *= 1.0 - 0.8*smoothstep(0.45, 0.95, tn.b + (rl - 0.3)*0.6);
  rockAmt = max(rockAmt, upland*(0.61 + 0.39*smoothstep(0.03, 0.32, slope))*(1.0 - 0.25*tn.b*gully));
  rockAmt = max(rockAmt, smoothstep(0.02,0.91,vRelief) * (0.64 + 0.34*smoothstep(0.04, 0.66, slope)));
  sand *= mix(vec3(1.0), vec3(1.20, 1.13, 1.02), smoothstep(150.0, 5300.0, dist));
  vec3 alb = mix(sand, rock, rockAmt);
  float compactedSand = (1.0 - smoothstep(1500.0, 2300.0, length(vW.xz*vec2(1.0, 1.05)))) * (0.55 + 0.45*dot(sC, vec3(0.34)));
  alb *= mix(1.0, 0.86, compactedSand);
  // normals
  vec3 nBig = triN(uRockN, vW/397.0 + 0.37, Ng, w, 1.28);
  vec3 nRock = triN(uRockN, vW/41.0, nBig, w, 1.25);
  if(nearK>0.0) nRock = normalize(mix(nRock, triN(uRockN, vW/9.0, Ng, w, 1.0), nearK*0.5));
  if (sandstone > 0.001) {
    vec3 cliffNormal = triN(uCliffN, cliffUV, Ng, w, 1.22 + nearK*0.51);
    if (dist < 620.0) {
      // Finer broken edges have their own normal scale, distinct from the large beds.
      vec3 freshFace = triN(uCliffN, cliffUV*3.75 + vec3(0.32, 0.72, 0.17), Ng, w, 0.77);
      cliffNormal = normalize(cliffNormal + (freshFace - Ng)*0.53*(1.0 - smoothstep(160.0, 620.0, dist)));
    }
    nRock = normalize(mix(nRock, cliffNormal, sandstone*0.82));
  }
  vec3 ts = texture(uSandN, surfaceWarp(vW.xz/7.0)).xyz*2.0-1.0;
  vec3 tr = texture(uRippleN, surfaceWarp(vW.xz/31.0)).xyz*2.0-1.0;
  vec3 tr2 = texture(uRippleN, surfaceWarp(vW.xz/190.0 + 0.4)).xyz*2.0-1.0;
  vec3 nSand = normalize(Ng + vec3(ts.x, 0.0, -ts.y)*0.5*nearK + vec3(tr.x, 0.0, -tr.y)*0.16*(1.0 - smoothstep(600.0, 3000.0, dist)) + vec3(tr2.x, 0.0, -tr2.y)*0.30);
  float beddingEdge = (vnoise(vec2(strata - 0.09, bow*1.4)) - vnoise(vec2(strata + 0.09, bow*1.4)));
  vec3 bedNormal = vec3(0.0, 1.0, 0.0) - Ng*Ng.y;
  nRock = normalize(nRock + bedNormal*beddingEdge*vRelief*0.71);
  float brokenBeds = (0.16 + 0.29*crest) * outerLand * upland;
  nRock = normalize(mix(nRock, Ng, upland * 0.32) + bedNormal*beddingEdge*brokenBeds);
  alb *= 1.0 - outerLand*upland*(0.10 + 0.13*gully)*(0.40 + 0.60*striation);
  vec3 N = normalize(mix(nSand, nRock, rockAmt));
  float ndl = max(dot(N, uSunDir), 0.0);
  float sh = mix(relief.r, 1.0, vRelief) * citadelShadow(vW, Ng) * craftShadow(vW) * cloudTransmission(vW);
  float ao = mix(lm.g, max(lm.g, 0.7), vRelief) * heightAO(vW, Ng);
  ao *= (1.0 - vRelief*slope*(0.11 + 0.19*fracture)) * (1.0 - upland*gully*0.26);
  float litFace = smoothstep(-0.19, 0.14, dot(Ng, uSunDir));
  // Reduce chalky highlights on distant slopes, retaining the large rock planes.
  alb *= ridgeTint;
  vec3 direct = uSunColor * ndl * sh * mix(1.0, litFace, max(sandstone*0.82,outerLand*upland));
  vec3 fill = ambient(N, ao, vec3(0.67, 0.525, 0.34));
  fill *= 1.0 + sandstone*0.24;
  vec3 col = alb * (direct + fill * mix(1.0, 0.72, sandstone));
  // Unresolved sand grains contribute a broad sheen at flight distance.
  vec3 V = normalize(cameraPosition - vW);
  vec3 sandReflection = normalize(mix(Ng, N, 0.28 + 0.72*nearK));
  float spec = pow(max(dot(reflect(-uSunDir, sandReflection), V), 0.0), mix(10.0, 20.0, nearK))
    * (1.0 - rockAmt) * sh * mix(0.027, 0.066, nearK);
  col += uSunColor * spec;
  col += alb * boomLight(vW, N);
  outColor = vec4(applyFog(mix(col,farColor,distant), vW), 1.0);
}`;

const CITADEL_FRAG = /* glsl */`
precision highp float;
in vec3 vW; in vec3 vV; flat in vec2 vInfo; in vec3 vA; in vec3 vB; out vec4 outColor;
${BOOM}
uniform sampler2D uConC, uConN, uConM, uSandC, uStoneC, uStoneN;
uniform float uAScale;
#define TERRACE_FOG
${ATMO}${SHADOW}${TRI}
// Convert relief in meters to a geometric slope using the screen derivatives
// of the world surface. It reacts to diffuse fill and both sun directions.
vec3 stoneNormal(vec3 position, vec3 n, float relief) {
  vec3 dx = dFdx(position), dy = dFdy(position);
  vec3 across = cross(dy, n), up = cross(n, dx);
  float det = dot(dx, across);
  vec3 slope = sign(det) * (dFdx(relief)*across + dFdy(relief)*up);
  return normalize(max(abs(det), 1e-6)*n - slope);
}
float lineAA(float x, float w){
  // Integrate joint coverage across the pixel rather than growing distant seams.
  float fw = max(fwidth(x), 0.0005);
  float d = min(x, 1.0-x);
  return clamp((w + 0.5*fw - d)/fw,0.0,min(1.0,2.0*w/fw));
}
void main(){
  // true face normal from the surface itself
  vec3 Ng = normalize(normalize(cross(dFdx(vV), dFdy(vV))) * mat3(viewMatrix));
  float type = vInfo.x, rnd = vInfo.y/255.0;
  float dist = length(vW - cameraPosition);
  vec3 w = triW(Ng);
  float isRoof = smoothstep(0.75, 0.9, Ng.y);
  float isTown = step(2.5, type) * step(type, 3.5);
  float isFin = step(1.5, type) * step(type, 2.5);
  float isPave = step(6.5, type)*step(type, 7.5);
  vec3 face = vW / 7.3;
  vec3 base = triC(uConC, face, w);
  vec3 base2 = triC(uConC, face.zxy * vec3(0.91, 1.17, 1.05) + 0.43, w.zxy);
  vec3 weatheredStone = triC(uStoneC, vW/24.0 + 0.79, w);
  vec3 macro = triC(uConM, vW/97.0, w);
  vec3 macro2 = triC(uConM, vW/431.0 + 0.3, w);
  float m1 = dot(macro, vec3(0.33)), m2 = dot(macro2, vec3(0.33));
  float nearK = 1.0 - smoothstep(60.0, 320.0, dist);
  vec3 alb = mix(base, base2, 0.38) * (0.69 + 0.88*m1) * (0.76 + 0.49*m2);
  alb *= mix(vec3(1.18, 1.10, 0.94), vec3(1.03, 0.96, 0.84), isTown) * (0.88 + 0.23*rnd);
  alb *= mix(1.0, 0.91, isFin);
  alb = mix(alb, weatheredStone*vec3(0.89, 0.81, 0.70), 0.43 - isTown*0.13 - isFin*0.22);
  // baked light: sky (with its interreflections) and sunlight bounced off sand and stone
  vec3 A = vA * uAScale, B = vB * vB;
  float open = clamp(dot(A, vec3(0.3, 0.5, 0.2)), 0.0, 1.0);
  // wall coordinates
  vec3 T = normalize(cross(vec3(0.0, 1.0, 0.0), Ng) + vec3(1e-4, 0.0, 0.0));
  float u = dot(vW, T), y = vW.y;
  float lodFar = 1.0 - smoothstep(700.0, 2200.0, dist);
  // megalithic coursing on walls, paving on roofs
  float ch = mix(7.4, 1.6, isTown);
  float course = y/ch;
  float row = floor(course);
  float cw = mix(15.0 + 13.0*hash11(row + 3.0), 2.6 + 1.9*hash11(row + 8.0), isTown);
  // Authentic joints continue across a course; the block widths, stains and
  // worn edges vary independently along that course and from one district to the next.
  float wear = vnoise(vec2(u/13.0, y/17.0) + vec2(31.6, 0.0));
  float along = u/cw + hash11(row)*7.0 + 0.46*vnoise(vec2(u/16.0, row*0.17));
  vec2 pavers = vW.xz/mix(vec2(7.3, 5.7), vec2(3.8, 2.9), isPave);
  pavers.x += 0.52*hash11(floor(pavers.y) + 2.4);
  vec2 st = mix(vec2(along, course), pavers, isRoof);
  vec2 cid = floor(st), cf = fract(st);
  float joint = max(lineAA(cf.x, 0.009)*(0.16 + isTown*0.56), lineAA(cf.y, 0.013)) * lodFar;
  joint *= mix(0.32, 0.76, isRoof) * (1.0 - 0.78*isFin) * (0.32 + 0.68*wear);
  float stone = hash21(cid + rnd*31.0);
  float jn = 1.0 - smoothstep(420.0, 1550.0, dist);
  float quarryStone = (1.0 - isFin*0.86) * (1.0 - smoothstep(4.0, 4.5, type) + isPave);
  vec2 surf = mix(vec2(u, y), vW.xz, isRoof);
  vec2 broken = (surf + 0.95*vec2(vnoise(surf/7.4),vnoise(surf/9.8 + 23.7)));
  float skin = vnoise(broken / vec2(5.7, 3.1));
  float stoneRifts = 1.0 - smoothstep(0.026, 0.122, abs(vnoise(broken / vec2(8.7, 2.89)) - 0.48));
  float cavities = smoothstep(0.44, 0.84, vnoise(broken / vec2(2.6, 1.9)));
  float spall = stoneRifts*smoothstep(0.34, 0.68, skin);
  vec2 seamDistance = min(cf, 1.0-cf);
  vec2 seamRelief = 1.0 - smoothstep(vec2(0.004), vec2(0.046, 0.058), seamDistance);
  float groove = max(seamRelief.x*(0.19 + isRoof*0.62), seamRelief.y);
  float pixelSpan = max(length(dFdx(vW)),length(dFdy(vW)));
  float fineStone = 1.0-smoothstep(0.18,1.25,pixelSpan);
  // Long rain tracks and mineral bands read from the approach. Smaller
  // pits and tool marks fall away once their footprint is below a pixel.
  float runoff = vnoise(vec2(u/9.0 + 0.33*wear, y/85.0));
  float sediment = vnoise(vec2(u/94.0, (y+0.052*u+5.0*wear)/19.0));
  float weathering = quarryStone*(1.0-isRoof);
  // Broad calcium blooms and darker iron-rich beds weather together on
  // each face. Use world metres for their scale on the sloping aprons.
  vec2 quarry = surf + 13.0 * vec2(sediment,runoff) + vec2(0.31*y,0.09*u);
  float crust = sampleSurface(uStoneC,quarry/76.0).g;
  float mottling = vnoise(quarry/vec2(15.0,9.0))*0.62 + crust*0.38;
  float lime = vnoise(quarry/6.5 + 1.7*crust);
  float chalk = smoothstep(0.45,0.63,mottling*0.69+lime*0.31)*weathering;
  float cutStone = (sediment-0.5)*0.39 + (crust-0.28)*0.41;
  float blockRelief = (-0.09*groove - 0.085*spall - 0.08*cavities)*fineStone
    + 0.11*(skin-0.4) + weathering*(cutStone + 0.14*runoff);
  alb *= mix(vec3(1.0),mix(vec3(0.63,0.59,0.53),vec3(1.05,1.03,1.0),
    smoothstep(0.16,0.84,sediment*0.66+runoff*0.34)),weathering);
  vec3 shaped = stoneNormal(vW, Ng, blockRelief*quarryStone*jn);
  alb *= 1.0 - quarryStone*(cavities*0.18 + spall*0.22 + max(0.0, 0.48 - skin)*0.15)*jn*fineStone;
  alb *= 0.97 + 0.065*stone*lodFar;
  alb *= 1.0 - 0.34*joint*jn;
  // Chalky surface loss spreads in irregular patches across the large slabs.
  float mineral = vnoise(vec2(u/21.0, y/14.0)) * 0.66 + m1*0.34;
  float patina = smoothstep(0.43, 0.68, mineral + (base2.r - 0.5)*0.19);
  alb = mix(alb, alb*0.42 + vec3(0.30, 0.285, 0.247), patina*(0.29 - isTown*0.23)*(1.0 - isFin*0.62));
  alb = mix(alb,alb*0.62+vec3(0.245,0.237,0.21),chalk*0.61);
  alb *= 1.0 - 0.13*weathering*(1.0-smoothstep(0.14,0.42,mottling));
  // Pale limestone faces with a dry broken crust. Keep exposed expanses
  // largely quiet so that the deep reveals carry the contrast.
  float shield = weathering*smoothstep(0.29,0.56,Ng.y);
  vec3 limeBody = vec3(0.386,0.35,0.276)*(0.87+0.19*runoff+0.12*crust);
  alb = mix(alb, limeBody, shield*0.42);
  alb *= 1.0 + shield*(0.19*(skin-0.5)+0.24*(crust-0.34)-0.14*spall*jn);
  // grime: dark runs down the walls, heaviest where the sky is hidden
  float sn = sampleSurface(uConM, vec2(u/19.0, y/310.0 + rnd)).r;
  float sn2 = sampleSurface(uConM, vec2(u/3.7, y/120.0)).g;
  float sn3 = sampleSurface(uConM, vec2(u/61.0, y/900.0 + 0.4)).b;
  float streak = smoothstep(0.40, 0.72, sn*0.7 + sn2*0.4) * (0.35 + 0.65*(1.0 - smoothstep(0.2, 0.75, open))) * (1.0 - isRoof);
  alb *= mix(vec3(1.0), vec3(0.68, 0.65, 0.61), streak*0.72);
  alb *= mix(1.0, 0.80, smoothstep(0.45, 0.75, sn3) * (1.0 - isRoof));
  // wind-blown sand: drifts on roofs, banked against the foot of walls, settled in sheltered corners
  vec3 sandC = sampleSurface(uSandC, vW.xz/6.0).rgb * vec3(1.15, 1.06, 0.91) * 0.95;
  vec2 wind = vec2(dot(vW.xz, vec2(0.91, 0.42)), dot(vW.xz, vec2(-0.42, 0.91)));
  float sandBank = vnoise(wind/vec2(73.0, 22.0) + m1*0.6);
  float drift = smoothstep(0.39, 0.72, sandBank*0.67 + m1*0.28 + 0.27*(1.0 - smoothstep(0.35, 0.8, open)));
  vec2 outw = normalize(Ng.xz + vec2(1e-4));
  float hg = min(hmAt(vW.xz + outw*5.0), hmAt(vW.xz + outw*10.0));
  float above = y - hg;
  float foot = (1.0 - smoothstep(0.5, 4.0 + 7.0*sn2, above)) * smoothstep(-2.5, 0.0, above) * (1.0 - isRoof);
  float sandAmt = clamp(drift*isRoof*0.65 + foot*0.72, 0.0, 1.0);
  alb = mix(alb, sandC, sandAmt);
  alb *= 1.0 - 0.22*(1.0 - smoothstep(0.0, 14.0, above + 6.0*sn2)) * smoothstep(-2.5, 0.0, above) * (1.0 - isRoof) * (1.0 - foot);
  if (type > 3.5 && type < 4.5) { // landing deck
    vec2 q = vW.xz - vec2(520.0, -790.0);
    float ring = 0.0;
    for (int i = 0; i < 2; i++){ vec2 c = q - vec2(i == 0 ? -115.0 : 115.0, 0.0); float r = length(c);
      ring = max(ring, smoothstep(1.4, 0.7, abs(r - 62.0)) + smoothstep(1.0, 0.5, abs(r - 18.0)) + step(r, 62.0)*smoothstep(0.9, 0.4, min(abs(c.x), abs(c.y)))*step(18.0, r)); }
    alb = mix(alb*0.60, vec3(0.80, 0.74, 0.60), clamp(ring, 0.0, 1.0)*0.5*(0.4 + 0.6*sn2)*isRoof);
    // scorch and oil where craft set down
    alb *= 1.0 - 0.35*smoothstep(0.5, 0.8, sampleSurface(uConM, vW.xz/53.0).r)*isRoof;
  }
  if (type > 4.5 && type < 5.5) { // heavy cloth, sun-bleached
    float weave = sampleSurface(uConM, vec2(u/0.9, y/0.9)).r;
    alb = vec3(0.30, 0.085, 0.055) * (0.6 + 0.8*weave) * (0.8 + 0.4*sn);
    alb = mix(alb, sandC*0.7, 0.25*sn2);
  }
  if (type > 5.5 && type < 6.5) alb = vec3(0.016, 0.014, 0.012);
  // Bronze screens and iron straps use the same relief and directional light.
  if (type > 7.5) alb = vec3(0.15, 0.095, 0.055) * (0.54 + 0.79*m1);
  float chiselled = vnoise(vec2(u*1.34, y*0.96) + vec2(base2.r*0.35, m1));
  alb *= 1.0 - (0.13 + 0.10*joint)*jn*fineStone*smoothstep(0.46, 0.82, chiselled);
  vec3 N = triN(uConN, face, shaped, w, mix(0.46,1.13,fineStone)*(1.0 - sandAmt*0.82));
  vec3 fractureNormal = triN(uStoneN, vW/24.0 + 0.79, shaped, w, 0.96);
  N = normalize(mix(N, fractureNormal, quarryStone*(1.0-sandAmt)*0.40));
  if(nearK>0.0) N = normalize(mix(N, triN(uConN, vW/1.9, Ng, w, 0.84), nearK*0.48*(1.0-sandAmt)));
  // Broader mineral strata persist when individual pores become subpixel.
  float bedY = y + 0.025*vW.x - 0.011*vW.z + 1.8*wear;
  float veins = vnoise(vec2(u/37.0,bedY*0.31));
  float flakes = smoothstep(0.48,0.78,veins*0.66 + mineral*0.34);
  float stain = flakes*(1.0-isRoof)*quarryStone*lodFar;
  alb *= mix(vec3(1.0),vec3(0.74,0.70,0.67),stain);
  float ndl = max(dot(N, uSunDir), 0.0) * smoothstep(-0.02, 0.06, dot(Ng, uSunDir));
  float sh = citadelShadow(vW, Ng) * craftShadow(vW) * cloudTransmission(vW);
  vec3 fill = mix(vec3(0.48, 0.448, 0.383), vec3(0.62, 0.71, 0.82), max(uDaylight, 0.0));
  fill = mix(fill, vec3(0.19, 0.22, 0.29), max(-uDaylight, 0.0));
  // Estimate a sunlit patch of paving outside the wall. The height and
  // shadow atlases respond to changing sun angles, even in deep shade.
  // Warm reflected energy should not fill every shaded recess equally.
  float recess = smoothstep(0.08,0.79,open);
  vec3 amb = A * fill * vec3(0.47,0.49,0.51) + B*uSunColor*mix(0.18,0.33,recess);
  amb *= mix(0.68,1.0,recess);
  // Fade fine slats towards a common luminance at their aliasing limit.
  float farGrille = smoothstep(0.52,2.6,pixelSpan);
  if(type>5.5 && type<6.5) alb += vec3(0.17,0.139,0.108)*farGrille;
  alb *= 1.0-0.30*isFin*farGrille;
  if(dist<1450.0) {
    float courtAO = heightAO(vW,Ng);
    float sheltered = (1.0-courtAO)*(1.0-smoothstep(800.0,1450.0,dist));
    amb *= 1.0 - 0.73*sheltered;
    alb *= 1.0 - 0.19*sheltered;
  }
  if (dist < 850.0 && abs(Ng.y) < 0.75 && uSunDir.y > 0.0) {
    vec2 foot = vW.xz + Ng.xz * 12.0;
    float level = hmAt(foot);
    float gap = vW.y - level;
    vec3 samplePos = vec3(foot.x,level+1.5,foot.y);
    vec3 stLight = (uShFarM*vec4(samplePos,1.0)).xyz;
    float lit = smoothstep(stLight.z-0.0016,stLight.z+0.0004,texture(uShFar,stLight.xy).r);
    float falloff = smoothstep(-1.0,2.0,gap)*(1.0-smoothstep(5.0,55.0,gap));
    float facing = clamp(0.48 - 0.47*N.y,0.0,1.0);
    amb += vec3(0.23,0.133,0.064)*uSunColor*lit*falloff*facing
      *(1.0-smoothstep(480.0,850.0,dist))*mix(0.38,1.0,open);
  }
  // a little directionality for the sky term so relief reads in shade
  vec3 skyDirection = normalize(Ng*0.34 + vec3(-0.46, 0.82, 0.18));
  float brokenShade = 1.0 - quarryStone*(joint*0.45 + spall*0.16 + cavities*0.22)*jn*(1.0 - sandAmt*0.7);
  float skyFacing = max(0.05, dot(N, skyDirection));
  amb *= (0.46 + skyFacing*0.66)*brokenShade;
  amb += vec3(0.067, 0.051, 0.037)*open*(0.33 + 0.67*skyFacing)*(1.0 - abs(uDaylight)*0.68);
  // Warm light reflected off the basin strikes the exposed, shaded
  // limestone planes. Preserve occlusion in the joints and deep slots.
  float sunsetFill = (1.0-smoothstep(0.13,0.21,uSunDir.y))*smoothstep(0.0,0.05,uSunDir.y);
  vec3 bounceDir = normalize(vec3(0.93,0.33,0.37));
  float rake = max(0.0,dot(N,bounceDir));
  if (sunsetFill > 0.0) {
    vec2 source = normalize(bounceDir.xz);
    float lip = hmAt(vW.xz + source*9.0) - y;
    float shoulder = hmAt(vW.xz + source*37.0) - y;
    float access = smoothstep(-3.0,4.0,3.0-lip)*smoothstep(-10.0,10.0,12.0-shoulder);
    float relief = mix(0.16,1.0,access)*mix(0.52,1.0,recess);
    amb += sunsetFill*vec3(1.48,1.12,0.72)*(0.13+1.06*rake)
      *relief*brokenShade*(1.0-0.56*isFin)*(1.0-0.46*isRoof);
  }
  float wornEdge = smoothstep(0.48, 0.80, base2.r)*0.10 + 0.05;
  vec3 eye = normalize(cameraPosition - vW);
  float sheen = pow(max(dot(normalize(uSunDir + eye), N), 0.0), 28.0)
    * wornEdge * sh * smoothstep(0.0, 0.17, dot(Ng,uSunDir)) * (1.0 - sandAmt*0.8);
  vec3 col = alb * (uSunColor * ndl * sh + amb * mix(0.78,1.0,sh)) + uSunColor * sheen * mix(0.14, 0.42, step(7.5,type));
  // Diffuse skylight softens subpixel openings without filling the portal.
  float screen = max(isFin, step(5.5,type)*step(type,6.5));
  float aperture = smoothstep(65.0,100.0,abs(vW.x+90.0));
  col += vec3(0.125,0.102,0.082)*screen*farGrille*aperture;
  col += alb * boomLight(vW, N);
  outColor = vec4(applyFog(col, vW), 1.0);
}`;

const SKY_FRAG = /* glsl */`
precision highp float;
in vec3 vDir; out vec4 outColor;
${ATMO}
uniform float uDisc;
float fbmS(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++){ s += a*vnoise(p); p = p*2.07 + 13.1; a *= 0.5; } return s; }
void main(){
  vec3 d = normalize(vDir);
  vec3 c = skyBase(d);
  if (d.y > 0.0) {
    // thin high cirrus, drawn out by the jet stream
    vec2 p = d.xz/(d.y + 0.12);
    float cl = fbmS(vec2(p.x*0.55 + p.y*0.2, p.y*2.6) + uTime*0.002);
    cl = smoothstep(0.52, 0.86, cl) * smoothstep(0.02, 0.22, d.y) * 0.20;
    float mu = max(dot(d, uSunDir), 0.0);
    c = mix(c, vec3(0.32, 0.293, 0.243)*(0.9 + 1.6*pow(mu, 18.0)), cl*(1.0 + min(uDaylight, 0.0)*0.85));
    // sun disc with limb darkening
    float ang = acos(clamp(dot(d, uSunDir), -1.0, 1.0));
    float solarTransmission = cloudTransmission(cameraPosition);
    float apparent = ang*mix(0.68,1.0,smoothstep(0.10,0.21,uSunDir.y));
    float disc = (1.0-smoothstep(0.0054,0.0082,apparent))*solarTransmission;
    // Forward scattering in dusty air still lights the sky just off camera.
    float aureole = 0.19*exp(-ang*9.0)+0.036*exp(-ang*3.4);
    c += uSunColor*vec3(1.0,0.79,0.52)*aureole*solarTransmission*smoothstep(0.0,0.06,d.y);
    c += uDisc * uSunColor * 60.0 * disc * (0.6 + 0.4*sqrt(max(1.0 - apparent*apparent/0.000156, 0.0)));
  }
  float wall = airborneSand(d,4500.0)*(1.0-smoothstep(0.015,0.55,d.y));
  c = mix(c, fogColor(d)*vec3(1.28,1.06,0.87), 1.0-exp(-wall));
  outColor = vec4(c, 1.0);
}`;

function loadTex(loader, name, srgb, aniso, extension) {
  return new Promise((resolve, reject) => {
    loader.load(`tex/${name}.${extension}`, (t) => {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.anisotropy = aniso;
      resolve(t);
    }, undefined, reject);
  });
}

export async function buildWorld(renderer, quality, progress, initialSun = TIME_OF_DAY.rim) {
  const scene = new THREE.Scene();
  const loader = new THREE.TextureLoader();
  const an = Math.min(renderer.capabilities.getMaxAnisotropy(), quality.aniso);
  const names = [['Ground054_c', 1], ['Ground054_n', 0], ['Ground080_n', 0], ['Rock051_c', 1], ['Rock051_n', 0], ['Rock030_c', 1], ['Concrete012_c', 1], ['Concrete012_n', 0], ['Concrete036_c', 1], ['canyon_sandstone_c', 1, 'webp'], ['canyon_sandstone_n', 0, 'webp']];
  const T = {};
  let done = 0;
  await Promise.all(names.map(async ([n, s, extension = 'jpg']) => { T[n] = await loadTex(loader, n, !!s, an, extension); progress('materials', ++done / names.length); }));

  await progress('terrain', 0);
  const sunDirection = new THREE.Vector3().fromArray(initialSun.direction).normalize();
  const sunColor = new THREE.Vector3().fromArray(initialSun.color);
  const land = await loadTerrain(sunDirection);
  const tgeo = land.geometry(quality.terrainN);
  await progress('citadel', 0);
  const cit = await loadCitadel(renderer, land);
  await progress('light', 0);

  // shadow maps for the citadel: one fixed far map, one near map that follows the view
  const mkShadowRT = (res) => {
    const rt = new THREE.WebGLRenderTarget(res, res, { depthBuffer: true });
    rt.depthTexture = new THREE.DepthTexture(res, res, THREE.UnsignedIntType);
    rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.NearestFilter;
    rt.texture.minFilter = rt.texture.magFilter = THREE.NearestFilter;
    return rt;
  };
  const shFar = mkShadowRT(quality.shadowRes), shNear = mkShadowRT(quality.shadowRes);
  const atmosphere = {
    uSunDir: { value: sunDirection }, uSunColor: { value: sunColor },
    uFront: { value: new THREE.Vector3(0,1,0) }, uCover: { value: 0 },
    uDaylight: { value: initialSun.daylight }, uDust: { value: 1 }, uTime: { value: 0 },
  };
  const shared = {
    ...atmosphere,
    uShFar: { value: shFar.depthTexture }, uShFarM: { value: new THREE.Matrix4() },
    uShNear: { value: shNear.depthTexture }, uShNearM: { value: new THREE.Matrix4() },
    uShRes: { value: new THREE.Vector2(quality.shadowRes, quality.shadowRes) },
    uHM: { value: cit.heightTex }, uHMHalf: { value: HM_HALF }, uHMC: { value: new THREE.Vector2(HM_CX, HM_CZ) },
    uCraftP: { value: new THREE.Vector3(0, 1e6, 0) }, uCraftF: { value: new THREE.Vector3(0, 0, -1) },
    uRaidP: { value: [0, 1, 2, 3].map(() => new THREE.Vector3(0, 1e6, 0)) }, uRaidF: { value: [0, 1, 2, 3].map(() => new THREE.Vector3(0, 0, -1)) },
    uBoom0: { value: new THREE.Vector4() }, uBoomC0: { value: new THREE.Vector3() }, uBoom1: { value: new THREE.Vector4() }, uBoomC1: { value: new THREE.Vector3() },
  };

  const airWidth = quality.mobile ? 112 : 176;
  const airHeight = quality.mobile ? 80 : 104;
  const airRT = new THREE.WebGLRenderTarget(airWidth*4,airHeight*2,{
    type:THREE.HalfFloatType,depthBuffer:false,minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter
  });
  const rayMatrix = new THREE.Matrix4();
  const airScene = new THREE.Scene();
  const airQuad = new THREE.Mesh(new THREE.PlaneGeometry(2,2),new THREE.ShaderMaterial({
    glslVersion:THREE.GLSL3, defines:{FOG_STEPS:quality.mobile?8:10},
    uniforms:{...shared,uRayMatrix:{value:rayMatrix}},
    depthTest:false,depthWrite:false,
    vertexShader:'out vec2 vScreen; void main(){ vScreen=uv; gl_Position=vec4(position.xy,0.0,1.0); }',
    fragmentShader:AIR_FRAG
  }));
  airQuad.frustumCulled=false;
  airScene.add(airQuad);
  shared.uAirAtlas = {value:airRT.texture};
  shared.uAirPixel = {value:new THREE.Vector2()};
  function renderAir(camera,w,h){
    if(shared.uDust.value<=0) return;
    shared.uAirPixel.value.set(1/w,1/h);
    rayMatrix.copy(camera.matrixWorld).setPosition(0,0,0).multiply(camera.projectionMatrixInverse);
    renderer.setRenderTarget(airRT);
    renderer.render(airScene,camera);
  }

  const terrainMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: TERRAIN_FRAG,
    uniforms: { ...shared, uLM: { value: land.lTex }, uRelief: { value: land.reliefTex }, uTN: { value: land.nTex }, uTerrainHalf: { value: land.half },
      uSandC: { value: T.Ground054_c }, uSandN: { value: T.Ground054_n }, uRippleN: { value: T.Ground080_n },
      uRockC: { value: T.Rock051_c }, uRockN: { value: T.Rock051_n }, uRock2C: { value: T.Rock030_c },
      uCliffC: { value: T.canyon_sandstone_c }, uCliffN: { value: T.canyon_sandstone_n } },
  });
  // Share vertex buffers and smooth normals across tile boundaries. Only
  // indices are split, so neighbouring tiles match even at grazing angles.
  const ridges = [...terrainTiles(tgeo.patch), ...terrainTiles(tgeo.ridgeMesh)];
  for (const tile of [...terrainTiles(tgeo.basin),...ridges]){
    const mesh = new THREE.Mesh(tile,terrainMat);
    mesh.renderOrder=2;
    scene.add(mesh);
  }
  // far skirt so the dune sea runs to the haze
  const skirt = new THREE.Mesh(new THREE.RingGeometry(land.half * 0.985 * Math.SQRT2, 90000, 4, 1, Math.PI / 4).rotateX(-Math.PI / 2), terrainMat);
  skirt.renderOrder=3; skirt.position.y = 2; skirt.frustumCulled = false; scene.add(skirt);

  const citadelMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, vertexShader: CIT_VERT, fragmentShader: CITADEL_FRAG, side: THREE.DoubleSide,
    uniforms: { ...shared, uConC: { value: T.Concrete012_c }, uConN: { value: T.Concrete012_n }, uConM: { value: T.Concrete036_c }, uSandC: { value: T.Ground054_c }, uStoneC: { value: T.canyon_sandstone_c }, uStoneN: { value: T.canyon_sandstone_n }, uAScale: { value: cit.aScale } },
  });
  const course = causeway((x,z)=>cit.sampleHM(x,z));
  scene.add(new THREE.Mesh(course.geometry,citadelMat));
  for (const cg of cit.chunks) scene.add(new THREE.Mesh(cg, citadelMat));

  // sky
  const skyMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthWrite: false, depthTest: true, side: THREE.BackSide,
    uniforms: { ...atmosphere, uDisc: { value: 1 } },
    vertexShader: `out vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * vec4(mat3(viewMatrix)*position, 1.0); gl_Position = p.xyww; }`,
    fragmentShader: SKY_FRAG,
  });
  const sky = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), skyMat);
  sky.frustumCulled = false; sky.renderOrder = 10;
  scene.add(sky);

  // beacons
  const bGeo = new THREE.SphereGeometry(0.9, 8, 6);
  const bMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.70, 0.23, 0.075) });
  const beacons = new THREE.InstancedMesh(bGeo, bMat, cit.beacons.length);
  const m4 = new THREE.Matrix4();
  cit.beacons.forEach((p, i) => { m4.makeTranslation(p.x, p.y, p.z); beacons.setMatrixAt(i, m4); });
  beacons.frustumCulled = false;
  scene.add(beacons);

  // distant traffic: heavy carriers on slow circuits, there to give the eye a yardstick
  const shipMat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: atmosphere,
    vertexShader: `out vec3 vW; out vec3 vN; void main(){ vec4 w = modelMatrix*instanceMatrix*vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix*instanceMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `precision highp float; in vec3 vW; in vec3 vN; out vec4 o; ${ATMO}
      void main(){ vec3 N = normalize(vN); vec3 c = vec3(0.075, 0.068, 0.06)*(uSunColor*max(dot(N, uSunDir), 0.0) + vec3(0.45, 0.5, 0.58)*(0.6 + 0.4*N.y)); o = vec4(applyFog(c, vW), 1.0); }`,
  });
  const shipGeo = new THREE.SphereGeometry(1, 10, 6); shipGeo.scale(11, 7, 46);
  const SHIPS = [[1900, 620, 0.011, 0.0], [2600, 880, -0.008, 2.1], [3400, 1150, 0.006, 4.0], [1500, 420, -0.014, 5.2], [4600, 1500, 0.005, 1.0]];
  const ships = new THREE.InstancedMesh(shipGeo, shipMat, SHIPS.length); ships.frustumCulled = false; scene.add(ships);
  const sm = new THREE.Matrix4(), sq = new THREE.Quaternion(), sp = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), yAxis = new THREE.Vector3(0, 1, 0);
  function updateTraffic(t) {
    SHIPS.forEach(([r, y, w, ph], i) => {
      const a = ph + t * w; sp.set(Math.cos(a) * r, y + Math.sin(t * 0.05 + i) * 20, -200 + Math.sin(a) * r * 0.8);
      sq.setFromAxisAngle(yAxis, -a + (w > 0 ? Math.PI : 0)); sm.compose(sp, sq, one); ships.setMatrixAt(i, sm);
    });
    ships.instanceMatrix.needsUpdate = true;
  }
  updateTraffic(0);

  // shadow rendering
  const depthMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false });
  const shScene = new THREE.Scene();
  for(const geo of [...ridges,course.geometry,...cit.chunks]) shScene.add(new THREE.Mesh(geo,depthMat));
  const shCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 6000);
  const bias = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const tmp = new THREE.Vector3(), right = new THREE.Vector3(), upv = new THREE.Vector3();
  function renderShadow(rt, centre, half, mat) {
    shCam.left = -half; shCam.right = half; shCam.top = half; shCam.bottom = -half; shCam.near = 10; shCam.far = 9000;
    shCam.updateProjectionMatrix();
    // snap the centre to the texel grid so the near map does not crawl
    shCam.position.copy(sunDirection).multiplyScalar(4500).add(centre);
    shCam.up.set(0, 1, 0); shCam.lookAt(centre); shCam.updateMatrixWorld(true);
    right.setFromMatrixColumn(shCam.matrixWorld, 0); upv.setFromMatrixColumn(shCam.matrixWorld, 1);
    const texel = (half * 2) / rt.width;
    const dx = centre.dot(right), dy = centre.dot(upv);
    tmp.copy(centre).addScaledVector(right, Math.round(dx / texel) * texel - dx).addScaledVector(upv, Math.round(dy / texel) * texel - dy);
    shCam.position.copy(sunDirection).multiplyScalar(4500).add(tmp); shCam.lookAt(tmp); shCam.updateMatrixWorld(true);
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(shScene, shCam); renderer.setRenderTarget(prev);
    mat.multiplyMatrices(bias, shCam.projectionMatrix).multiply(shCam.matrixWorldInverse);
  }
  const shadowCentre = new THREE.Vector3(0, 150, 540);
  const updateFarShadow = () => renderShadow(shFar, shadowCentre, 4300, shared.uShFarM.value);
  updateFarShadow();
  const nearC = new THREE.Vector3(1e9, 0, 0);
  const NEAR_HALF = quality.nearShadowHalf;
  function updateNearShadow(focus) {
    if (sunDirection.y <= 0) return;
    if (focus.distanceTo(nearC) < NEAR_HALF * 0.22) return;
    nearC.copy(focus);
    renderShadow(shNear, nearC, NEAR_HALF, shared.uShNearM.value);
  }

  // Keep the cockpit, the sky and the stone under the same cloud deck.
  function weatherAt(p, mode, time) {
    const f = shared.uFront.value;
    const storm = mode === 2;
    const strength = mode ? Math.min(shared.uDust.value, 1.8) : 0;
    // Rotate through a distant, faded-out reset to avoid a visible jump.
    const phase = (time*(storm ? 0.013 : 0.008) + (storm ? 0.49 : 0.36)) % 1;
    const fade = THREE.MathUtils.smoothstep(Math.min(phase,1-phase),0,0.13);
    f.set((phase-0.5)*6400-460, storm ? 820 : 370, (storm ? 0.0055 : 0.00065)*strength*fade);
    const a = (p.x*0.96-p.z*0.28-f.x)/f.y;
    const grit = Math.min(1, 0.75*Math.max(0,1-a*a)*f.z*240*(1-THREE.MathUtils.smoothstep(p.y,110,500)));
    const cover = shared.uCover.value = mode ? (storm ? 0.54 : 0.31) : 0;
    const h = (1850-p.y)/Math.max(0.1,sunDirection.y);
    const x = (p.x+sunDirection.x*h-time*24)/580, y = (p.z+sunDirection.z*h+time*8)/350;
    const layer = 0.5+0.32*Math.sin(x+0.6*Math.sin(y))+0.18*Math.sin(y*1.71-x*0.56);
    return { grit, light: (1-cover*THREE.MathUtils.smoothstep(layer,0.48,0.91))*(1-0.66*grit) };
  }
  // CPU queries
  const groundHeight = (x, z) => {
    const h = cit.sampleHM(x, z);
    return h > -1e8 ? h : land.height(x, z);
  };
  // fraction of direct sun reaching a point (terrain bake + citadel march), for lighting the aircraft
  const sunAt = (p) => {
    if (sunDirection.y <= 0) return 0;
    let s = 1;
    let t = 6;
    for (let i = 0; i < 26; i++) {
      const x = p.x + sunDirection.x * t, z = p.z + sunDirection.z * t, y = p.y + sunDirection.y * t;
      const h = groundHeight(x, z);
      // At sunset the roof should eclipse the solar disc over its apparent
      // radius, instead of fading the source a full terrace too soon.
      const pen = (y - h) / (t * (sunDirection.y < 0.13 ? 0.012 : 0.05));
      if (pen < s) s = pen;
      if (s <= 0) return 0;
      t *= 1.24; if (y > 1700) break;
    }
    return Math.max(0, Math.min(1, s));
  };

  function setTimeOfDay(preset) {
    sunDirection.fromArray(preset.direction).normalize();
    sunColor.fromArray(preset.color);
    shared.uDaylight.value = preset.daylight;
    land.setSun(sunDirection);
    nearC.set(1e9, 0, 0);
    if (sunDirection.y > 0) updateFarShadow();
  }

  // Refresh one azimuth at a time. A visible patch receives direct sun
  // plus sky fill and returns a cosine-weighted contribution to the cabin.
  const lobes = new Float32Array(8), obstruction = new Float32Array(8);
  const indirect = { energy: 0, side: 0, sky: 1 };
  const point = new THREE.Vector3();
  let lobe = 0;
  function cabinLight(p,heading,transmission,dt) {
    const i = lobe++ % 8, a = i*Math.PI/4, dx = Math.cos(a), dz = Math.sin(a);
    let value = 0, blocked = 0;
    for (const radius of [13,40,110]) {
      const x = p.x + radius*dx, z = p.z + radius*dz;
      const h = groundHeight(x,z);
      const gap = p.y-h;
      const wall = gap < 0;
      const incidence = wall ? Math.max(0,-dx*sunDirection.x-dz*sunDirection.z) :
        Math.max(0,sunDirection.y);
      point.set(x-(wall?5*dx:0),Math.min(p.y,h)+2,z-(wall?5*dz:0));
      const weight = 1/(1+Math.max(0,gap)/radius);
      value = Math.max(value,weight*(0.12+incidence*sunAt(point)*transmission));
      if (wall) { blocked = Math.atan(-gap/radius)*0.637; break; }
    }
    lobes[i] = value; obstruction[i] = blocked;
    let energy=0, side=0, occlusion=0;
    for(let j=0;j<8;++j) {
      energy += lobes[j]; side += lobes[j]*Math.cos(j*Math.PI/4+heading);
      occlusion += obstruction[j];
    }
    const k = 1-Math.exp(-dt*7);
    indirect.energy += k*(energy/8-indirect.energy);
    indirect.side += k*(Math.max(-1,Math.min(1,side*0.6))-indirect.side);
    indirect.sky += k*(1-occlusion/8-indirect.sky);
    return indirect;
  }
  return { scene, course, renderAir, shared, sunDirection, sunColor, setTimeOfDay, cabinLight, weatherAt, groundHeight, sunAt, updateNearShadow, updateTraffic, skyMat, sky, triCount: cit.triCount, solids: cit.solids, ATMO };
}

export { ATMO };

