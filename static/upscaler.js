// High-Impact GPU-Accelerated WebGL2 Real-Time Video Super-Resolution Engine
// Modes: "off" | "cas_std" (标准超分) | "cas_high" (强力超清) | "anime" (动漫线条重建)
(function (global) {
  const VERT_SRC = `#version 300 es
    in vec2 a_pos;
    out vec2 v_uv;
    void main() {
      v_uv = a_pos * 0.5 + 0.5;
      v_uv.y = 1.0 - v_uv.y;
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  const FRAG_SRC = `#version 300 es
    precision highp float;
    uniform sampler2D u_tex;
    uniform vec2 u_texSize;
    uniform int u_mode;   // 1=cas_std, 2=cas_high, 3=anime
    uniform int u_split;  // 0=full, 1=50/50 compare
    in vec2 v_uv;
    out vec4 outColor;

    float luma(vec3 c) {
      return dot(c, vec3(0.299, 0.587, 0.114));
    }

    // Edge-preserving bilateral blur at radius r (returns soft local mean without crossing hard edges)
    vec3 edgePreservingMean(vec2 uv, vec2 px, float r, float edgeThresh) {
      vec3 c0 = texture(u_tex, uv).rgb;
      float l0 = luma(c0);
      vec3 acc = c0 * 2.0;
      float wsum = 2.0;

      vec2 offs[8] = vec2[8](
        vec2(-1.0,  0.0), vec2( 1.0,  0.0),
        vec2( 0.0, -1.0), vec2( 0.0,  1.0),
        vec2(-0.7, -0.7), vec2( 0.7, -0.7),
        vec2(-0.7,  0.7), vec2( 0.7,  0.7)
      );

      for (int i = 0; i < 8; i++) {
        vec3 s = texture(u_tex, uv + offs[i] * px * r).rgb;
        float diff = abs(luma(s) - l0);
        float w = exp(-(diff * diff) / (edgeThresh * edgeThresh));
        acc += s * w;
        wsum += w;
      }
      return acc / wsum;
    }

    // Multi-scale super-resolution detail reconstruction + anti-ringing clamp
    vec3 multiScaleSR(vec2 uv, vec2 px, float fineAmt, float midAmt, float clarityAmt, float vibrance) {
      vec3 c = texture(u_tex, uv).rgb;

      // 3x3 neighborhood for soft anti-ringing bounds
      vec3 n1 = texture(u_tex, uv + vec2(-px.x, 0.0)).rgb;
      vec3 n2 = texture(u_tex, uv + vec2( px.x, 0.0)).rgb;
      vec3 n3 = texture(u_tex, uv + vec2(0.0, -px.y)).rgb;
      vec3 n4 = texture(u_tex, uv + vec2(0.0,  px.y)).rgb;
      vec3 mn = min(c, min(min(n1, n2), min(n3, n4)));
      vec3 mx = max(c, max(max(n1, n2), max(n3, n4)));

      // Fine-scale (1.0px) and mid-scale (2.2px) detail extraction
      vec3 blurFine = (n1 + n2 + n3 + n4 + c * 2.0) / 6.0;
      vec3 blurMid = edgePreservingMean(uv, px, 2.2, 0.16);
      vec3 blurBroad = edgePreservingMean(uv, px, 4.5, 0.24);

      vec3 fineDetail = c - blurFine;
      vec3 midDetail = c - blurMid;
      vec3 clarityDetail = c - blurBroad;

      // Noise gate: suppress boosting tiny flat-area compression grain
      float localVar = length(mx - mn);
      float gate = smoothstep(0.015, 0.08, localVar);

      vec3 sharp = c
        + fineDetail * fineAmt * gate
        + midDetail * midAmt * gate
        + clarityDetail * clarityAmt;

      // Soft anti-ringing clamp (allows crisp overshoot without harsh white halos)
      vec3 pad = (mx - mn) * 0.35 + vec3(0.03);
      sharp = clamp(sharp, mn - pad, mx + pad);

      // Subtle HDR-like micro S-curve & vibrance pop
      vec3 sCurve = sharp * sharp * (3.0 - 2.0 * sharp);
      sharp = mix(sharp, sCurve, 0.14);

      float avg = (sharp.r + sharp.g + sharp.b) / 3.0;
      sharp = mix(vec3(avg), sharp, vibrance);

      return clamp(sharp, 0.0, 1.0);
    }

    // Anime4K-inspired directional line thinning + crisp edge reconstruction
    vec3 animeSR(vec2 uv, vec2 px) {
      vec3 c = texture(u_tex, uv).rgb;
      float tl = luma(texture(u_tex, uv + vec2(-px.x, -px.y)).rgb);
      float tc = luma(texture(u_tex, uv + vec2(  0.0, -px.y)).rgb);
      float tr = luma(texture(u_tex, uv + vec2( px.x, -px.y)).rgb);
      float ml = luma(texture(u_tex, uv + vec2(-px.x,   0.0)).rgb);
      float mc = luma(c);
      float mr = luma(texture(u_tex, uv + vec2( px.x,   0.0)).rgb);
      float bl = luma(texture(u_tex, uv + vec2(-px.x,  px.y)).rgb);
      float bc = luma(texture(u_tex, uv + vec2(  0.0,  px.y)).rgb);
      float br = luma(texture(u_tex, uv + vec2( px.x,  px.y)).rgb);

      // Sobel gradient direction (perpendicular to cartoon line)
      float gx = -tl - 2.0 * ml - bl + tr + 2.0 * mr + br;
      float gy = -tl - 2.0 * tc - tr + bl + 2.0 * bc + br;
      float grad = length(vec2(gx, gy));
      vec2 dir = grad > 1e-4 ? normalize(vec2(gx, gy)) : vec2(0.0);

      // Push pixels along gradient to thin blurry anime outlines
      vec3 sPlus  = texture(u_tex, uv + dir * px * 0.85).rgb;
      vec3 sMinus = texture(u_tex, uv - dir * px * 0.85).rgb;
      vec3 lighter = luma(sPlus) > luma(sMinus) ? sPlus : sMinus;
      float thinMask = smoothstep(0.10, 0.45, grad) * smoothstep(0.22, 0.62, mc);
      vec3 thinned = mix(c, lighter, thinMask * 0.42);

      // Apply crisp multi-scale sharpening on top
      vec3 enhanced = multiScaleSR(uv, px, 2.2, 0.85, 0.20, 1.14);
      vec3 res = mix(enhanced, thinned, thinMask * 0.35);

      // Deepen dark cartoon outlines cleanly
      float darkLine = smoothstep(0.16, 0.55, grad) * (1.0 - smoothstep(0.18, 0.52, mc));
      res *= (1.0 - darkLine * 0.28);

      return clamp(res, 0.0, 1.0);
    }

    void main() {
      vec3 orig = texture(u_tex, v_uv).rgb;

      if (u_split == 1) {
        if (abs(v_uv.x - 0.5) < 0.0022) {
          outColor = vec4(1.0, 0.365, 0.56, 1.0);
          return;
        }
        if (v_uv.x < 0.5) {
          outColor = vec4(orig, 1.0);
          return;
        }
      }

      // Use effective display-aware texel step so sharpening stays clearly visible at all resolutions
      vec2 px = 1.0 / max(min(u_texSize, vec2(1280.0, 720.0)), vec2(1.0));
      vec3 outC = orig;

      if (u_mode == 1) {
        // Standard SR: crisp & natural, removes compression haze
        outC = multiScaleSR(v_uv, px, 1.65, 0.65, 0.16, 1.06);
      } else if (u_mode == 2) {
        // High SR: dramatic detail pop, strong edge reconstruction & clarity
        outC = multiScaleSR(v_uv, px, 2.85, 1.15, 0.28, 1.12);
      } else if (u_mode == 3) {
        // Anime SR: directional outline thinning + vibrant anime reconstruction
        outC = animeSR(v_uv, px);
      }

      outColor = vec4(outC, 1.0);
    }
  `;

  class VideoUpscaler {
    constructor(canvas, video) {
      this.canvas = canvas;
      this.video = video;
      this.mode = "off";
      this.split = false;
      this.rafId = null;
      this.gl = null;
      this.program = null;
      this.texture = null;
      this.supported = false;

      this._initGL();
      window.addEventListener("resize", () => this.resize());
    }

    _initGL() {
      const gl = this.canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: "high-performance",
      });
      if (!gl) return;
      this.gl = gl;

      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          console.error("[Upscaler shader error]", gl.getShaderInfoLog(s));
          gl.deleteShader(s);
          return null;
        }
        return s;
      };

      const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
      const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
      if (!vs || !fs) return;

      const prog = gl.createProgram();
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;
      this.program = prog;

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
        gl.STATIC_DRAW
      );
      const loc = gl.getAttribLocation(prog, "a_pos");
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

      this.uTexSize = gl.getUniformLocation(prog, "u_texSize");
      this.uMode = gl.getUniformLocation(prog, "u_mode");
      this.uSplit = gl.getUniformLocation(prog, "u_split");

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this.texture = tex;
      this.supported = true;
    }

    setMode(mode, split = this.split) {
      this.mode = mode || "off";
      this.split = Boolean(split);
      if (!this.supported || this.mode === "off") {
        this.canvas.classList.add("hidden");
        if (this.rafId) {
          cancelAnimationFrame(this.rafId);
          this.rafId = null;
        }
        return;
      }
      // Stay hidden until the first real video frame is ready and uploaded (prevents black box while loading)
      if (this.video.readyState < 2 || !this.video.videoWidth) {
        this.canvas.classList.add("hidden");
      }
      if (!this.rafId) this._loop();
    }

    resize() {
      if (!this.gl || this.mode === "off") return;
      const parent = this.video.parentElement;
      if (!parent) return;
      const vw = this.video.videoWidth;
      const vh = this.video.videoHeight;
      if (!vw || !vh) return;

      const rect = parent.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      const videoAspect = vw / vh;
      const boxAspect = rect.width / rect.height;
      let drawW = rect.width;
      let drawH = rect.height;
      if (videoAspect > boxAspect) {
        drawH = rect.width / videoAspect;
      } else {
        drawW = rect.height * videoAspect;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const targetW = Math.max(1, Math.round(drawW * dpr));
      const targetH = Math.max(1, Math.round(drawH * dpr));

      this.canvas.style.width = `${drawW}px`;
      this.canvas.style.height = `${drawH}px`;
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
      this.gl.viewport(0, 0, targetW, targetH);
    }

    _loop() {
      const render = () => {
        if (this.mode === "off") {
          this.rafId = null;
          return;
        }
        this.rafId = requestAnimationFrame(render);

        const v = this.video;
        if (v.readyState < 2 || !v.videoWidth || !v.videoHeight) {
          this.canvas.classList.add("hidden");
          return;
        }
        this.resize();

        const gl = this.gl;
        gl.useProgram(this.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texture);
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
        } catch {
          this.canvas.classList.add("hidden");
          return;
        }

        const modeInt = this.mode === "cas_std" ? 1 : this.mode === "cas_high" ? 2 : 3;
        gl.uniform2f(this.uTexSize, v.videoWidth, v.videoHeight);
        gl.uniform1i(this.uMode, modeInt);
        gl.uniform1i(this.uSplit, this.split ? 1 : 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        this.canvas.classList.remove("hidden");
      };
      this.rafId = requestAnimationFrame(render);
    }
  }

  global.VideoUpscaler = VideoUpscaler;
})(window);
