/**
 * BiliPC Browser-Native Acoustic Music Fingerprinting (Shazam Signature Engine)
 * - Zero ffmpeg / zero external binaries: decodes DASH audio or captures live stream via Web Audio API.
 * - Computes exact 16kHz constellation fingerprint (2048-pt Hanning FFT + peak spreading + CRC32 TLV).
 */
(() => {
  "use strict";

  const SAMPLE_RATE = 16000;
  const FFT_SIZE = 2048;
  const HALF_FFT = 1025;
  const CHUNK_SIZE = 128;
  const RING_FFT_SIZE = 256;

  // Precompute Hanning window matching np.hanning(2050)[1:-1]
  const HANNING = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    HANNING[i] = 0.5 * (1 - Math.cos((2 * Math.PI * (i + 1)) / (FFT_SIZE + 1)));
  }

  // Precompute bit-reversal table and twiddle factors for radix-2 2048-pt FFT
  const BIT_REV = new Uint16Array(FFT_SIZE);
  const LOG2_N = 11; // 2^11 = 2048
  for (let i = 0; i < FFT_SIZE; i++) {
    let x = i;
    let r = 0;
    for (let b = 0; b < LOG2_N; b++) {
      r = (r << 1) | (x & 1);
      x >>= 1;
    }
    BIT_REV[i] = r;
  }
  const COS_TBL = new Float64Array(FFT_SIZE >> 1);
  const SIN_TBL = new Float64Array(FFT_SIZE >> 1);
  for (let i = 0; i < (FFT_SIZE >> 1); i++) {
    const ang = (-2 * Math.PI * i) / FFT_SIZE;
    COS_TBL[i] = Math.cos(ang);
    SIN_TBL[i] = Math.sin(ang);
  }

  // Standard IEEE CRC-32 table
  const CRC_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
  }

  function crc32(bytes, start = 0) {
    let c = 0xffffffff;
    for (let i = start; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function radix2Fft2048(re, im) {
    for (let i = 0; i < FFT_SIZE; i++) {
      const j = BIT_REV[i];
      if (j > i) {
        let t = re[i]; re[i] = re[j]; re[j] = t;
        t = im[i]; im[i] = im[j]; im[j] = t;
      }
    }
    for (let len = 2; len <= FFT_SIZE; len <<= 1) {
      const half = len >> 1;
      const step = FFT_SIZE / len;
      for (let i = 0; i < FFT_SIZE; i += len) {
        let tw = 0;
        for (let j = 0; j < half; j++) {
          const wr = COS_TBL[tw];
          const wi = SIN_TBL[tw];
          const uRe = re[i + j];
          const uIm = im[i + j];
          const vRe = re[i + j + half];
          const vIm = im[i + j + half];
          const tRe = wr * vRe - wi * vIm;
          const tIm = wr * vIm + wi * vRe;
          re[i + j] = uRe + tRe;
          im[i + j] = uIm + tIm;
          re[i + j + half] = uRe - tRe;
          im[i + j + half] = uIm - tIm;
          tw += step;
        }
      }
    }
  }

  const FREQ_NEIGHBORS = [-10, -7, -4, -3, 1, 2, 5, 8];
  const TIME_NEIGHBORS = [-53, -45, 165, 172, 179, 186, 193, 200, 214, 221, 228, 235, 242, 249];

  /**
   * Generate a Shazam signature URI (`data:audio/vnd.shazam.sig;base64,...`)
   * from 16000 Hz mono Int16Array PCM samples.
   */
  function generateSignature(pcmInt16) {
    const sampleRing = new Int16Array(FFT_SIZE);
    let samplePos = 0;

    const fftOutputs = new Array(RING_FFT_SIZE);
    const spreadOutputs = new Array(RING_FFT_SIZE);
    for (let i = 0; i < RING_FFT_SIZE; i++) {
      fftOutputs[i] = new Float64Array(HALF_FFT);
      spreadOutputs[i] = new Float64Array(HALF_FFT);
    }
    let fftPos = 0;
    let spreadPos = 0;
    let spreadWritten = 0;

    const re = new Float64Array(FFT_SIZE);
    const im = new Float64Array(FFT_SIZE);

    // 3 legacy Shazam bands: 0 (250-520Hz), 1 (520-1450Hz), 2 (1450-3500Hz)
    const bandPeaks = [[], [], []];
    let totalPeaks = 0;
    let numSamples = 0;

    const maxSamples = Math.min(pcmInt16.length, Math.floor(SAMPLE_RATE * 10));
    for (let offset = 0; offset + CHUNK_SIZE <= maxSamples; offset += CHUNK_SIZE) {
      // Feed 128 samples into 2048-sample ring buffer
      for (let i = 0; i < CHUNK_SIZE; i++) {
        sampleRing[samplePos] = pcmInt16[offset + i];
        samplePos = (samplePos + 1) & (FFT_SIZE - 1);
      }
      numSamples += CHUNK_SIZE;

      // Apply Hanning window in chronological order
      for (let i = 0; i < FFT_SIZE; i++) {
        re[i] = sampleRing[(samplePos + i) & (FFT_SIZE - 1)] * HANNING[i];
        im[i] = 0;
      }

      radix2Fft2048(re, im);

      // Compute scaled power spectrum into fftOutputs ring
      const curFft = fftOutputs[fftPos];
      const scale = 1.0 / 131072.0; // 1 / (1 << 17)
      for (let b = 0; b < HALF_FFT; b++) {
        const p = (re[b] * re[b] + im[b] * im[b]) * scale;
        curFft[b] = p > 1e-10 ? p : 1e-10;
      }
      fftPos = (fftPos + 1) & (RING_FFT_SIZE - 1);

      // Peak spreading (frequency width 3 + time offsets -1, -3, -6)
      const spreadArr = spreadOutputs[spreadPos];
      for (let b = 0; b < HALF_FFT - 3; b++) {
        let m = curFft[b];
        if (curFft[b + 1] > m) m = curFft[b + 1];
        if (curFft[b + 2] > m) m = curFft[b + 2];
        spreadArr[b] = m;
      }
      spreadArr[HALF_FFT - 3] = curFft[HALF_FFT - 3];
      spreadArr[HALF_FFT - 2] = curFft[HALF_FFT - 2];
      spreadArr[HALF_FFT - 1] = curFft[HALF_FFT - 1];

      const s1 = spreadOutputs[(spreadPos - 1 + RING_FFT_SIZE) & (RING_FFT_SIZE - 1)];
      const s2 = spreadOutputs[(spreadPos - 3 + RING_FFT_SIZE) & (RING_FFT_SIZE - 1)];
      const s3 = spreadOutputs[(spreadPos - 6 + RING_FFT_SIZE) & (RING_FFT_SIZE - 1)];
      for (let b = 0; b < HALF_FFT; b++) {
        const v0 = spreadArr[b];
        const v1 = v0 > s1[b] ? v0 : s1[b];
        const v2 = v1 > s2[b] ? v1 : s2[b];
        const v3 = v2 > s3[b] ? v2 : s3[b];
        s1[b] = v1;
        s2[b] = v2;
        s3[b] = v3;
      }

      spreadPos = (spreadPos + 1) & (RING_FFT_SIZE - 1);
      spreadWritten++;

      // Peak recognition once 46 frames accumulated
      if (spreadWritten >= 46) {
        const fftM46 = fftOutputs[(fftPos - 46 + RING_FFT_SIZE) & (RING_FFT_SIZE - 1)];
        const sprM49 = spreadOutputs[(spreadPos - 49 + RING_FFT_SIZE) & (RING_FFT_SIZE - 1)];
        const fftPass = spreadWritten - 46;

        for (let bin = 10; bin < 1015; bin++) {
          const val = fftM46[bin];
          if (val < 1 / 64 || val < sprM49[bin - 1]) continue;

          let maxNb = 0;
          for (let k = 0; k < FREQ_NEIGHBORS.length; k++) {
            const v = sprM49[bin + FREQ_NEIGHBORS[k]];
            if (v > maxNb) maxNb = v;
          }
          if (val <= maxNb) continue;

          let maxTimeNb = maxNb;
          for (let k = 0; k < TIME_NEIGHBORS.length; k++) {
            const idx = (spreadPos + TIME_NEIGHBORS[k] + RING_FFT_SIZE) & (RING_FFT_SIZE - 1);
            const v = spreadOutputs[idx][bin - 1];
            if (v > maxTimeNb) maxTimeNb = v;
          }
          if (val <= maxTimeNb) continue;

          const pMag = Math.log(Math.max(1 / 64, val)) * 1477.3 + 6144;
          const pBefore = Math.log(Math.max(1 / 64, fftM46[bin - 1])) * 1477.3 + 6144;
          const pAfter = Math.log(Math.max(1 / 64, fftM46[bin + 1])) * 1477.3 + 6144;
          const var1 = pMag * 2 - pBefore - pAfter;
          if (var1 <= 0) continue;

          const var2 = ((pAfter - pBefore) * 32) / var1;
          const correctedBin = Math.trunc(bin * 64 + var2);
          const freqHz = correctedBin * (SAMPLE_RATE / 2 / 1024 / 64);

          let band = -1;
          if (freqHz > 250 && freqHz < 520) band = 0;
          else if (freqHz >= 520 && freqHz < 1450) band = 1;
          else if (freqHz >= 1450 && freqHz < 3500) band = 2;
          else continue;

          bandPeaks[band].push({
            pass: fftPass,
            mag: Math.max(0, Math.min(65535, Math.trunc(pMag))),
            bin: Math.max(0, Math.min(65535, correctedBin)),
          });
          totalPeaks++;
        }
      }

      if (numSamples / SAMPLE_RATE >= 6.0 && totalPeaks >= 255) {
        break;
      }
    }

    if (totalPeaks < 8) {
      return null;
    }

    // Encode band TLV chunks
    const bandChunks = [];
    let contentsLen = 0;
    for (let band = 0; band < 3; band++) {
      const peaks = bandPeaks[band];
      if (!peaks.length) continue;

      const tmp = [];
      let prevPass = 0;
      for (let i = 0; i < peaks.length; i++) {
        const pk = peaks[i];
        let diff = pk.pass - prevPass;
        if (diff >= 255) {
          tmp.push(0xff);
          tmp.push(pk.pass & 0xff, (pk.pass >>> 8) & 0xff, (pk.pass >>> 16) & 0xff, (pk.pass >>> 24) & 0xff);
          prevPass = pk.pass;
          diff = 0;
        }
        tmp.push(diff & 0xff);
        tmp.push(pk.mag & 0xff, (pk.mag >>> 8) & 0xff);
        tmp.push(pk.bin & 0xff, (pk.bin >>> 8) & 0xff);
        prevPass = pk.pass;
      }

      const rawLen = tmp.length;
      const padLen = (4 - (rawLen % 4)) % 4;
      const chunk = new Uint8Array(8 + rawLen + padLen);
      const dv = new DataView(chunk.buffer);
      dv.setUint32(0, 0x60030040 + band, true);
      dv.setUint32(4, rawLen, true);
      chunk.set(tmp, 8);
      bandChunks.push(chunk);
      contentsLen += chunk.length;
    }

    const totalLen = 48 + 8 + contentsLen;
    const out = new Uint8Array(totalLen);
    const hdr = new DataView(out.buffer);
    hdr.setUint32(0, 0xcafe2580, true);
    hdr.setUint32(4, 0, true); // crc32 placeholder
    hdr.setUint32(8, contentsLen + 8, true); // size_minus_header
    hdr.setUint32(12, 0x94119c00, true);
    hdr.setUint32(28, 3 << 27, true); // 16000 Hz
    hdr.setUint32(40, Math.trunc(numSamples + SAMPLE_RATE * 0.24), true);
    hdr.setUint32(44, (15 << 19) + 0x40000, true);

    // First TLV marker (0x40000000, size_minus_header)
    hdr.setUint32(48, 0x40000000, true);
    hdr.setUint32(52, contentsLen + 8, true);

    let pos = 56;
    for (const c of bandChunks) {
      out.set(c, pos);
      pos += c.length;
    }

    hdr.setUint32(4, crc32(out, 8), true);

    // Base64 encode
    let binStr = "";
    for (let i = 0; i < out.length; i++) binStr += String.fromCharCode(out[i]);
    return {
      uri: "data:audio/vnd.shazam.sig;base64," + btoa(binStr),
      samplems: Math.round((numSamples / SAMPLE_RATE) * 1000),
      peaks: totalPeaks,
    };
  }

  /**
   * Resample an AudioBuffer to 16000 Hz mono Int16Array, selecting either:
   * - a 6-second slice centered around targetTimeSec (if >= 0), or
   * - the loudest 6-second musical window (skipping quiet intros).
   */
  async function extractBestWindowPcm16(audioBuffer, targetTimeSec = -1) {
    const dur = audioBuffer.duration || 0;
    if (dur < 1.2) return null;

    const winSec = Math.min(7.5, dur);
    let startSec = 0;

    if (targetTimeSec >= 0 && dur > winSec) {
      startSec = Math.max(0, Math.min(dur - winSec, targetTimeSec - 1.5));
    } else if (dur > winSec + 1.5) {
      // Find the loudest 1-second-stepped window so quiet intros / speech don't hurt recognition
      const ch0 = audioBuffer.getChannelData(0);
      const sr = audioBuffer.sampleRate;
      const stepSamples = Math.floor(sr);
      const winSamples = Math.floor(winSec * sr);
      const maxSearchDur = Math.min(dur, 45);
      const maxStartIdx = Math.max(0, Math.floor((maxSearchDur - winSec) * sr));

      let bestScore = -1;
      let bestStart = 0;
      for (let s = 0; s <= maxStartIdx; s += stepSamples) {
        let energy = 0;
        const stride = 64;
        const end = Math.min(ch0.length, s + winSamples);
        for (let k = s; k < end; k += stride) {
          const v = ch0[k];
          energy += v * v;
        }
        if (energy > bestScore) {
          bestScore = energy;
          bestStart = s;
        }
      }
      startSec = bestStart / sr;
    }

    const outFrames = Math.max(16000, Math.floor(winSec * SAMPLE_RATE));
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const offline = new OfflineCtx(1, outFrames, SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = audioBuffer;
    src.connect(offline.destination);
    src.start(0, startSec, winSec);
    const rendered = await offline.startRendering();
    const f32 = rendered.getChannelData(0);

    const pcm = new Int16Array(f32.length);
    for (let i = 0; i < f32.length; i++) {
      const clamped = Math.max(-1, Math.min(1, f32[i]));
      pcm[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    }
    return pcm;
  }

  /**
   * Fetch audio bytes from local proxy URL, decode via Web Audio API, and compute Shazam signature.
   * When targetTimeSec < 0 on clips >= 14s, also returns an alternate non-overlapping signature
   * from the same decoded AudioBuffer (zero extra network) to boost match rate on speech intros.
   */
  async function fingerprintFromUrl(audioUrl, targetTimeSec = -1, signal = null) {
    const fetchOpts = { cache: "no-store" };
    if (signal) fetchOpts.signal = signal;

    let resp = await fetch(audioUrl, {
      ...fetchOpts,
      headers: { Range: "bytes=0-2621439" },
    });
    if (!resp.ok && resp.status !== 206) {
      resp = await fetch(audioUrl, fetchOpts);
    }
    if (!resp.ok && resp.status !== 206) {
      throw new Error(`音频拉取失败 (${resp.status})`);
    }
    const buf = await resp.arrayBuffer();
    if (!buf || buf.byteLength < 2048) {
      throw new Error("音频数据过短");
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const decoded = await ctx.decodeAudioData(buf.slice(0));
      const pcm = await extractBestWindowPcm16(decoded, targetTimeSec);
      if (!pcm) return null;
      const primary = generateSignature(pcm);
      if (!primary) return null;

      if (targetTimeSec < 0 && decoded.duration >= 14) {
        const alts = [];
        const probePoints = decoded.duration >= 24
          ? [Math.max(2.0, decoded.duration * 0.22), Math.min(decoded.duration - 7.5, decoded.duration * 0.68)]
          : [Math.min(decoded.duration - 7.5, Math.max(7.0, decoded.duration * 0.52))];
        for (const pt of probePoints) {
          if (pt < 0 || pt + 3 > decoded.duration) continue;
          const altPcm = await extractBestWindowPcm16(decoded, pt);
          if (altPcm) {
            const altSig = generateSignature(altPcm);
            if (altSig && altSig.uri && altSig.uri !== primary.uri) {
              alts.push(altSig);
            }
          }
        }
        if (alts.length) primary.alts = alts;
      }
      return primary;
    } finally {
      ctx.close().catch(() => {});
    }
  }

  /**
   * Fallback: Capture ~4.8 seconds of live audio from a playing <video> element via captureStream().
   */
  function fingerprintFromLiveVideo(videoEl, durationMs = 4800, signal = null) {
    return new Promise((resolve, reject) => {
      if (!videoEl || typeof videoEl.captureStream !== "function") {
        resolve(null);
        return;
      }
      let stream;
      try {
        stream = videoEl.captureStream();
      } catch (e) {
        resolve(null);
        return;
      }
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks || !audioTracks.length) {
        resolve(null);
        return;
      }

      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const mediaStream = new MediaStream(audioTracks);
      const source = ctx.createMediaStreamSource(mediaStream);
      const processor = ctx.createScriptProcessor(4096, 1, 1);
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      const chunks = [];
      let totalLen = 0;
      let done = false;

      const cleanup = () => {
        try { processor.disconnect(); } catch {}
        try { source.disconnect(); } catch {}
        try { silentGain.disconnect(); } catch {}
        ctx.close().catch(() => {});
      };

      const finish = async () => {
        if (done) return;
        done = true;
        const srcSr = ctx.sampleRate || 48000;
        cleanup();
        if (!totalLen) {
          resolve(null);
          return;
        }
        try {
          const merged = new Float32Array(totalLen);
          let off = 0;
          for (const ch of chunks) {
            merged.set(ch, off);
            off += ch.length;
          }
          // Linear resample to 16kHz Int16
          const ratio = srcSr / SAMPLE_RATE;
          const outLen = Math.floor(merged.length / ratio);
          const pcm = new Int16Array(outLen);
          for (let i = 0; i < outLen; i++) {
            const idx = i * ratio;
            const i0 = Math.floor(idx);
            const i1 = Math.min(merged.length - 1, i0 + 1);
            const frac = idx - i0;
            const v = merged[i0] * (1 - frac) + merged[i1] * frac;
            const clamped = Math.max(-1, Math.min(1, v));
            pcm[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
          }
          resolve(generateSignature(pcm));
        } catch (err) {
          reject(err);
        }
      };

      if (signal) {
        signal.addEventListener("abort", () => {
          if (!done) {
            done = true;
            cleanup();
            resolve(null);
          }
        }, { once: true });
      }

      processor.onaudioprocess = (ev) => {
        if (done) return;
        const input = ev.inputBuffer.getChannelData(0);
        chunks.push(new Float32Array(input));
        totalLen += input.length;
      };

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      setTimeout(finish, durationMs);
    });
  }

  window.BiliMusicRecognizer = {
    generateSignature,
    fingerprintFromUrl,
    fingerprintFromLiveVideo,
  };
})();
