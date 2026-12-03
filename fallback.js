// Software point renderer, used when the browser has no WebGL (hardware
// acceleration off, GPU blocklisted, ...). Same scene, same sway, drawn into a
// 2D canvas with a tiny z-buffer. Lighter than the GPU path but still moving.
function makeCpuRenderer(canvas, amp) {
  const ctx = canvas.getContext('2d');
  let img, px, depth, W = 0, H = 0;
  const meshes = [];
  return {
    resize(w, h) {
      // cap the internal resolution so the per-pixel work stays affordable
      const s = Math.min(1, 1000 / w);
      W = canvas.width = Math.max(1, Math.round(w * s));
      H = canvas.height = Math.max(1, Math.round(h * s));
      img = ctx.createImageData(W, H);
      px = new Uint32Array(img.data.buffer);
      depth = new Float32Array(W * H);
    },
    add(buf) {
      const n = buf.n, col = new Uint32Array(n), c = buf.col;
      for (let i = 0; i < n; i++) {
        const r = Math.min(255, c[4 * i] * 255) | 0, g = Math.min(255, c[4 * i + 1] * 255) | 0,
              b = Math.min(255, c[4 * i + 2] * 255) | 0;
        col[i] = (255 << 24) | (b << 16) | (g << 8) | r;
      }
      meshes.push({ n, col, pos: Float32Array.from(buf.pos), flex: Float32Array.from(buf.flex), size: Float32Array.from(buf.size) });
    },
    draw(m, t, grow, fov) {
      px.fill(0xFF000000);
      depth.fill(Infinity);
      const sc = H / (2 * Math.tan(fov / 2));
      const wind = Math.sin(t * 0.47) * 0.6 + Math.sin(t * 1.13 + 1.7) * 0.25 + Math.sin(t * 2.3) * 0.08;
      const gx = amp.gx * wind, gz = amp.gz * Math.sin(t * 0.37 + 0.8);
      const sway = new Map();           // phases are shared per flower: cache the trig
      for (const M of meshes) {
        const P = M.pos, F = M.flex, S = M.size, C = M.col;
        for (let i = 0; i < M.n; i++) {
          let y = P[3 * i + 1];
          if (y - 0.175 > grow) continue;
          let x = P[3 * i], z = P[3 * i + 2];
          const g = F[4 * i], w = F[4 * i + 1], ph = F[4 * i + 2];
          x += g * gx; z += g * gz;
          if (w) {
            let s = sway.get(ph);
            if (!s) {
              s = [amp.wx * Math.sin(t * 0.9 + ph) + amp.wx2 * Math.sin(t * 2.1 + ph * 1.7),
                   amp.wy * Math.sin(t * 1.1 + ph), amp.wz * Math.cos(t * 0.7 + ph * 1.3)];
              sway.set(ph, s);
            }
            x += w * s[0]; y += w * s[1]; z += w * s[2];
          }
          const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
          if (cw < 0.1) continue;
          const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
          const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
          const d = (m[2] * x + m[6] * y + m[10] * z + m[14]) / cw;
          const sx = (cx / cw * 0.5 + 0.5) * W, sy = (0.5 - cy / cw * 0.5) * H;
          const r = Math.min(4, Math.max(0.5, S[i] * sc / cw * 0.5));
          const x0 = Math.max(0, Math.round(sx - r)), x1 = Math.min(W, Math.max(x0 + 1, Math.round(sx + r)));
          const y0 = Math.max(0, Math.round(sy - r)), y1 = Math.min(H, Math.max(y0 + 1, Math.round(sy + r)));
          const c = C[i];
          for (let yy = y0; yy < y1; yy++) {
            let k = yy * W + x0;
            for (let xx = x0; xx < x1; xx++, k++) if (d < depth[k]) { depth[k] = d; px[k] = c; }
          }
        }
      }
      ctx.putImageData(img, 0, 0);
    },
  };
}
