// Minimal self-contained QR Code SVG generator (Byte mode, ECC Level L, Versions 1..10)
// Runs 100% locally in the browser so auth URLs never leave the machine.
(function (global) {
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  }

  function gfMul(a, b) {
    return a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]];
  }

  function polyMul(p, q) {
    const out = new Uint8Array(p.length + q.length - 1);
    for (let i = 0; i < p.length; i++) {
      for (let j = 0; j < q.length; j++) {
        out[i + j] ^= gfMul(p[i], q[j]);
      }
    }
    return out;
  }

  function rsGenerator(degree) {
    let g = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) {
      g = polyMul(g, new Uint8Array([1, EXP[i]]));
    }
    return g;
  }

  function rsEncode(data, ecLen) {
    const gen = rsGenerator(ecLen);
    const res = new Uint8Array(data.length + ecLen);
    res.set(data);
    for (let i = 0; i < data.length; i++) {
      const factor = res[i];
      if (factor !== 0) {
        for (let j = 0; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], factor);
        }
      }
    }
    return res.slice(data.length);
  }

  // Version table for ECC Level L: [totalCodewords, ecPerBlock, numBlocksGroup1, dataPerBlock1, numBlocksGroup2, dataPerBlock2, alignCoords]
  const VERSIONS = [
    null,
    [26, 7, 1, 19, 0, 0, []],
    [44, 10, 1, 34, 0, 0, [6, 18]],
    [70, 15, 1, 55, 0, 0, [6, 22]],
    [100, 20, 1, 80, 0, 0, [6, 26]],
    [134, 26, 1, 108, 0, 0, [6, 30]],
    [172, 18, 2, 68, 0, 0, [6, 34]],
    [196, 20, 2, 78, 0, 0, [6, 22, 38]],
    [242, 24, 2, 97, 0, 0, [6, 24, 42]],
    [292, 30, 2, 116, 0, 0, [6, 26, 46]],
    [346, 18, 2, 68, 2, 69, [6, 28, 50]],
  ];

  // Format info strings for ECC L (01) and masks 0..7 (pre-computed with BCH & XOR 0x5412)
  const FORMAT_BITS_L = [
    0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
  ];

  // Version info bits for versions 7..10
  const VERSION_BITS = {
    7: 0x07c94,
    8: 0x085bc,
    9: 0x09a99,
    10: 0x0a4d3,
  };

  function encodeData(text) {
    const bytes = new TextEncoder().encode(text);
    let ver = 1;
    for (; ver <= 10; ver++) {
      const v = VERSIONS[ver];
      const dataCap = v[2] * v[3] + v[4] * v[5];
      const headerBits = 4 + (ver <= 9 ? 8 : 16);
      if (Math.ceil((headerBits + bytes.length * 8) / 8) <= dataCap) break;
    }
    if (ver > 10) throw new Error("QR text too long");

    const v = VERSIONS[ver];
    const dataCap = v[2] * v[3] + v[4] * v[5];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(bytes.length, ver <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);
    // Terminator
    const maxBits = dataCap * 8;
    for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let val = 0;
      for (let j = 0; j < 8; j++) val = (val << 1) | bits[i + j];
      codewords.push(val);
    }
    const pads = [0xec, 0x11];
    let pi = 0;
    while (codewords.length < dataCap) {
      codewords.push(pads[pi++ & 1]);
    }

    // Split into blocks and compute RS ECC
    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    const ecLen = v[1];
    for (let i = 0; i < v[2]; i++) {
      const blk = new Uint8Array(codewords.slice(offset, offset + v[3]));
      offset += v[3];
      blocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecLen));
    }
    for (let i = 0; i < v[4]; i++) {
      const blk = new Uint8Array(codewords.slice(offset, offset + v[5]));
      offset += v[5];
      blocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecLen));
    }

    // Interleave data then EC codewords
    const finalBytes = [];
    const maxDataLen = Math.max(v[3], v[5]);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of blocks) {
        if (i < blk.length) finalBytes.push(blk[i]);
      }
    }
    for (let i = 0; i < ecLen; i++) {
      for (const ec of ecBlocks) {
        finalBytes.push(ec[i]);
      }
    }
    return { ver, finalBytes };
  }

  function buildMatrix(text) {
    const { ver, finalBytes } = encodeData(text);
    const size = ver * 4 + 17;
    const grid = Array.from({ length: size }, () => new Int8Array(size)); // 0=empty, 1=white, 2=black
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setMod = (r, c, dark, func = true) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      grid[r][c] = dark ? 2 : 1;
      if (func) isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr, c = c0 + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const dark =
            (dr >= 0 && dr <= 6 && (dc === 0 || dc === 6)) ||
            (dc >= 0 && dc <= 6 && (dr === 0 || dr === 6)) ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4);
          setMod(r, c, dark, true);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const coords = VERSIONS[ver][6];
    for (const r0 of coords) {
      for (const c0 of coords) {
        if (isFunc[r0][c0]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark =
              Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setMod(r0 + dr, c0 + dc, dark, true);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!isFunc[6][i]) setMod(6, i, i % 2 === 0, true);
      if (!isFunc[i][6]) setMod(i, 6, i % 2 === 0, true);
    }

    // Dark module
    setMod(size - 8, 8, true, true);

    // Reserve format info areas
    for (let i = 0; i < 9; i++) {
      if (!isFunc[8][i]) isFunc[8][i] = 1;
      if (!isFunc[i][8]) isFunc[i][8] = 1;
    }
    for (let i = size - 8; i < size; i++) {
      if (!isFunc[8][i]) isFunc[8][i] = 1;
      if (!isFunc[i][8]) isFunc[i][8] = 1;
    }

    // Version info for ver >= 7
    if (ver >= 7) {
      const vbits = VERSION_BITS[ver];
      for (let i = 0; i < 18; i++) {
        const dark = ((vbits >>> i) & 1) === 1;
        const r = Math.floor(i / 3);
        const c = size - 11 + (i % 3);
        setMod(r, c, dark, true);
        setMod(c, r, dark, true);
      }
    }

    // Place data bits with mask 0 ((r + c) % 2 === 0)
    const maskId = 0;
    let bitIdx = 0;
    const totalBits = finalBytes.length * 8;
    let upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = upward ? size - 1 - i : i;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (isFunc[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (finalBytes[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          if ((r + c) % 2 === 0) bit ^= 1;
          setMod(r, c, bit === 1, false);
        }
      }
      upward = !upward;
    }

    // Write format info for ECC L + mask 0
    const fmt = FORMAT_BITS_L[maskId];
    for (let i = 0; i <= 5; i++) setMod(8, i, ((fmt >>> (14 - i)) & 1) === 1, true);
    setMod(8, 7, ((fmt >>> 8) & 1) === 1, true);
    setMod(8, 8, ((fmt >>> 7) & 1) === 1, true);
    setMod(7, 8, ((fmt >>> 6) & 1) === 1, true);
    for (let i = 0; i <= 5; i++) setMod(5 - i, 8, ((fmt >>> (5 - i)) & 1) === 1, true);

    for (let i = 0; i < 8; i++) setMod(8, size - 1 - i, ((fmt >>> i) & 1) === 1, true);
    for (let i = 0; i < 7; i++) setMod(size - 7 + i, 8, ((fmt >>> (14 - i)) & 1) === 1, true);

    return { size, grid };
  }

  global.renderQRCodeSVG = function (text, pixelSize = 220) {
    const { size, grid } = buildMatrix(text);
    const margin = 3;
    const total = size + margin * 2;
    let paths = "";
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c] === 2) {
          paths += `M${c + margin},${r + margin}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths}" fill="#111111"/></svg>`;
  };
})(window);
