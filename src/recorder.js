// Video recording, as in Sunwell: whatever you fly from the moment Record is pressed until you stop it, then the file saves itself.
// The film is the 3D view with the gunsight, the health bar and the score laid over it, plus the game's own sound.
const TYPES = ['video/mp4;codecs=avc1.640033', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];

export class Recorder {
  constructor({ canvas, hud, sound, combat, note, onChange }) {
    Object.assign(this, { canvas, hud, sound, combat, note, onChange });
    this.rec = null; this.last = null;
    this.ok = !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream);
    this.mp4 = this.ok && TYPES.slice(0, 2).some((m) => MediaRecorder.isTypeSupported(m));
  }
  get on() { return !!this.rec; }
  toggle() { if (this.rec) this.stop(); else this.start(); }

  start(from = 0) {
    if (this.rec || !this.ok) return;
    const ti = TYPES.findIndex((m, i) => i >= from && MediaRecorder.isTypeSupported(m));
    if (ti < 0) { this.note('This browser could not start a recording.'); return; }
    const type = TYPES[ti], parts = [], t0 = performance.now();
    // encoders refuse frames past about 4K and want even sizes
    const c = this.canvas, k = Math.min(1, 3840 / c.width, 2160 / c.height);
    const film = document.createElement('canvas');
    film.width = Math.max(2, Math.floor(c.width * k / 2) * 2); film.height = Math.max(2, Math.floor(c.height * k / 2) * 2);
    film.g = film.getContext('2d');
    film.g.fillStyle = '#000'; film.g.fillRect(0, 0, film.width, film.height);
    const stream = film.captureStream(60);
    // the game's sound goes in too, where the audio is running
    let tap = null;
    const s = this.sound;
    if (s && s.ok && s.c && s.master && s.c.createMediaStreamDestination) {
      try { tap = s.c.createMediaStreamDestination(); s.master.connect(tap); for (const t of tap.stream.getAudioTracks()) stream.addTrack(t); } catch (e) { tap = null; }
    }
    const untap = () => { if (tap) { try { s.master.disconnect(tap); } catch (e) { /* already gone */ } tap = null; } };
    let r, why = '';
    const bits = Math.min(40e6, Math.max(8e6, film.width * film.height * 6));
    try { r = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bits, audioBitsPerSecond: 192000 }); } catch (e) { untap(); this.start(ti + 1); return; }
    r.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    r.onerror = (e) => { why = e.error?.name || e.error?.message || 'encoder error'; };
    r.onstop = () => {
      untap(); for (const t of stream.getTracks()) t.stop();
      if (this.rec === r) { // it stopped by itself: try the next format if it failed at once, else say why
        this.rec = null; this.onChange(false);
        if (performance.now() - t0 < 3000 && TYPES.some((m, i) => i > ti && MediaRecorder.isTypeSupported(m))) { this.start(ti + 1); return; }
        this.note(`Recording stopped by itself (${why || 'no reason given'}).`);
      }
      const blob = new Blob(parts, { type: type.split(';')[0] });
      if (!blob.size) { this.note('Nothing was recorded.'); return; }
      const d = new Date(), z = (n) => String(n).padStart(2, '0');
      this.last = { blob, name: `khamsin-${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}.${type.includes('mp4') ? 'mp4' : 'webm'}` };
      this.onChange(false, true);
      this.save();
    };
    try { r.start(1000); } catch (e) { untap(); this.start(ti + 1); return; }
    r.film = film; r.t0 = t0; this.rec = r; this.note(''); this.onChange(true);
  }

  stop() { if (!this.rec) return; const r = this.rec; this.rec = null; this.onChange(false); if (r.state !== 'inactive') r.stop(); }

  // call right after the frame is drawn, in the same animation frame, so the WebGL canvas still holds it
  frame() {
    const r = this.rec; if (!r) return;
    const f = r.film, g = f.g, W = f.width, H = f.height;
    g.drawImage(this.canvas, 0, 0, W, H);
    if (this.hud.width) g.drawImage(this.hud, 0, 0, W, H);
    const cb = this.combat; if (!cb || !cb.started) return;
    // Mirror the segmented hull indicator. The objective clock is in the HUD.
    const u=W/innerWidth, objective=cb.sortie && cb.sortie.id!=='endless';
    const w=innerWidth<=600?(objective?48:62):100;
    const hp=Math.min(1,Math.max(0,cb.health/100));
    g.save();g.scale(u,u);g.translate(16,14);
    g.shadowColor='#100c08';g.shadowBlur=4*u;
    g.fillStyle='#fff2d9';g.font='10px Arial,sans-serif';
    g.fillText('H U L L',0,9);
    for(let i=0;i<10;i++){
      g.fillStyle='#19130cb3';g.fillRect(i*w/10,17,w*.08,5);
      g.fillStyle=hp<.3?'#ff7750':'#fff2d9';
      g.fillRect(i*w/10,17,w*.08*Math.min(1,Math.max(0,hp*10-i)),5);
    }
    if(!objective){
      g.fillStyle='#fff2d9';g.font='11px monospace';
      g.fillText(`W${Math.max(1,cb.wave)}  ·  ${cb.kills} DOWN`,w+8,14);
    }
    g.restore();
  }

  // hand the video to whoever can save it: the page's host where it has one, else the browser's own download
  async save() {
    const L = this.last; if (!L) return;
    let dl = null;
    try { dl = await Promise.race([window.claude?.use?.('downloads'), new Promise((r) => setTimeout(() => r(null), 1500))]); } catch (e) { dl = null; }
    if (dl) {
      try { this.note('Saving ' + L.name + ' …'); await dl.save({ filename: L.name, data: L.blob }); this.note('Saved ' + L.name); }
      catch (e) { this.note(e?.code === 'declined' ? 'Not saved. Press Save last video to try again.' : 'Could not save. Press Save last video to try again.'); }
      return;
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(L.blob); a.download = L.name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    this.note('Saved ' + L.name);
  }
}
