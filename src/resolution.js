// Physical drawing-buffer dimensions. Keep the 3D view independent of HUD scale.
export function renderSize(width,height,ratio,mobile,mode,scale,limit) {
  const adaptive = mode === 'auto';
  const ultra = mode === 'ultra';
  const budget = mobile ? (ultra ? 3100000 : adaptive ? 1050000 : 2400000)
                        : (ultra ? 8294400 : adaptive ? 2073600 : 4608000);
  const requested = ultra ? Math.max(1.5,ratio) : adaptive ? Math.min(ratio,mobile ? 1.8 : 1.25) : Math.max(1.25,ratio);
  const dpr = Math.min(requested, mobile ? 3 : 2, Math.sqrt(budget/Math.max(1,width*height)),
    limit/Math.max(width,height)) * (adaptive ? scale : 1);
  return [width,height].map(n=>Math.max(2,Math.round(n*dpr)));
}

// Prefer 60 Hz. Require sustained headroom before increasing cost.
export function adaptiveScale(scale,ms,seconds) {
  const levels=[0.60,0.70,0.80,0.90,1];
  const i=levels.indexOf(scale);
  if(ms>35 && seconds>=0.55) return levels[Math.max(0,i-2)];
  if(ms>20.5 && seconds>=1) return levels[Math.max(0,i-1)];
  if(ms<17.4 && seconds>=9) return levels[Math.min(4,i+1)];
  return scale;
}
