// Software point renderer, used when the browser has no WebGL (hardware
// acceleration off, GPU blocklisted, ...). Same scene, same sway, drawn into a
// 2D canvas with a tiny z-buffer. Lighter than the GPU path but still moving.
//   add(buf)          opaque points (depth tested + written)
//   add(buf, 'soft')  translucent points (depth tested, alpha blended)
//   add(buf, 'lines') pairs of points drawn as faint strokes behind everything
function makeCpuRenderer(canvas, amp) {
  const ctx = canvas.getContext('2d');
  const off = document.createElement('canvas'), octx = off.getContext('2d');
  let img, px, bytes, depth, W = 0, H = 0;
  const meshes = [];
  const pack = c => (255 << 24) | ((Math.min(255, c[2] * 255) | 0) << 16) | ((Math.min(255, c[1] * 255) | 0) << 8) | (Math.min(255, c[0] * 255) | 0);
  return {
    resize(w, h) {
      // cap the internal resolution so the per-pixel work stays affordable
      const s = Math.min(1, 1000 / w);
      W = canvas.width = off.width = Math.max(1, Math.round(w * s));
      H = canvas.height = off.height = Math.max(1, Math.round(h * s));
      img = octx.createImageData(W, H);
      px = new Uint32Array(img.data.buffer);
      bytes = img.data;
      depth = new Float32Array(W * H);
    },
    add(buf, kind = 'solid') {
      const n = buf.n, col = new Uint32Array(n), alpha = new Float32Array(n), c = buf.col;
      for (let i = 0; i < n; i++) {
        col[i] = pack([c[4 * i], c[4 * i + 1], c[4 * i + 2]]);
        alpha[i] = c[4 * i + 3] ?? 1;
      }
      meshes.push({ kind, n, col, alpha, rgba: c.slice ? Float32Array.from(c) : c,
        pos: Float32Array.from(buf.pos), flex: Float32Array.from(buf.flex), size: Float32Array.from(buf.size) });
      meshes.sort((a, b) => ['lines', 'solid', 'soft'].indexOf(a.kind) - ['lines', 'solid', 'soft'].indexOf(b.kind));
    },
    draw(m, t, grow, fov) {
      px.fill(0);
      depth.fill(Infinity);
      const sc = H / (2 * Math.tan(fov / 2));
      const wind = Math.sin(t * 0.47) * 0.6 + Math.sin(t * 1.13 + 1.7) * 0.25 + Math.sin(t * 2.3) * 0.08;
      const gx = amp.gx * wind, gz = amp.gz * Math.sin(t * 0.37 + 0.8);
      const sway = new Map();           // phases are shared per flower: cache the trig
      const out = [0, 0, 0, 0];         // sx, sy, depth, w
      const project = (P, F, i) => {
        let x = P[3 * i], y = P[3 * i + 1], z = P[3 * i + 2];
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
        if (cw < 0.1) return false;
        out[0] = ((m[0] * x + m[4] * y + m[8] * z + m[12]) / cw * 0.5 + 0.5) * W;
        out[1] = (0.5 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / cw * 0.5) * H;
        out[2] = (m[2] * x + m[6] * y + m[10] * z + m[14]) / cw;
        out[3] = cw;
        return true;
      };

      ctx.clearRect(0, 0, W, H);
      for (const M of meshes) {
        const P = M.pos, F = M.flex, S = M.size, C = M.col, A = M.alpha;
        if (M.kind === 'lines') {
          // faint threads, drawn first so the flowers sit in front of them
          ctx.lineWidth = 0.5;
          ctx.strokeStyle = 'rgba(215,215,225,0.1)';
          ctx.beginPath();
          for (let i = 0; i + 1 < M.n; i += 2) {
            if (P[3 * i + 1] - 0.3 > grow) continue;
            if (!project(P, F, i)) continue;
            const ax = out[0], ay = out[1];
            if (!project(P, F, i + 1)) continue;
            ctx.moveTo(ax, ay); ctx.lineTo(out[0], out[1]);
          }
          ctx.stroke();
          continue;
        }
        const soft = M.kind === 'soft';
        for (let i = 0; i < M.n; i++) {
          if (P[3 * i + 1] - 0.15 > grow) continue;
          if (!project(P, F, i)) continue;
          const sx = out[0], sy = out[1], d = out[2];
          const r = soft ? 0.5 : Math.min(4, Math.max(0.5, S[i] * sc / out[3] * 0.5));
          const x0 = Math.max(0, Math.round(sx - r)), x1 = Math.min(W, Math.max(x0 + 1, Math.round(sx + r)));
          const y0 = Math.max(0, Math.round(sy - r)), y1 = Math.min(H, Math.max(y0 + 1, Math.round(sy + r)));
          if (!soft) {
            const c = C[i];
            for (let yy = y0; yy < y1; yy++) {
              let k = yy * W + x0;
              for (let xx = x0; xx < x1; xx++, k++) if (d < depth[k]) { depth[k] = d; px[k] = c; }
            }
          } else {
            const a = A[i] * 0.55, R = M.rgba[4 * i] * 255, G = M.rgba[4 * i + 1] * 255, B = M.rgba[4 * i + 2] * 255;
            for (let yy = y0; yy < y1; yy++) {
              let k = yy * W + x0;
              for (let xx = x0; xx < x1; xx++, k++) {
                if (d >= depth[k]) continue;
                const o = k * 4, pa = bytes[o + 3] / 255, na = a + pa * (1 - a);
                bytes[o] = (R * a + bytes[o] * pa * (1 - a)) / na;
                bytes[o + 1] = (G * a + bytes[o + 1] * pa * (1 - a)) / na;
                bytes[o + 2] = (B * a + bytes[o + 2] * pa * (1 - a)) / na;
                bytes[o + 3] = na * 255;
              }
            }
          }
        }
      }
      octx.putImageData(img, 0, 0);
      ctx.drawImage(off, 0, 0);
    },
  };
}
