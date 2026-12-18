// Physical drawing-buffer dimensions. Keep the 3D view independent of HUD scale.
export function renderSize(width,height,ratio,mobile,mode,scale,limit) {
  const adaptive = mode === 'auto';
  const ultra = mode === 'ultra';
  const budget = mobile ? (ultra ? 3100000 : adaptive ? 1800000 : 2400000)
                        : (ultra ? 8294400 : adaptive ? 3600000 : 4608000);
  const requested = ultra ? Math.max(1.5,ratio) : adaptive ? Math.min(ratio,mobile ? 2.5 : 1.5) : Math.max(1.25,ratio);
  const dpr = Math.min(requested, mobile ? 3 : 2, Math.sqrt(budget/Math.max(1,width*height)),
    limit/Math.max(width,height)) * (adaptive ? scale : 1);
  return [width,height].map(n=>Math.max(2,Math.round(n*dpr)));
}
