'use strict';

// Minimal spec-compliant QR Code generator (Byte mode, ECC Level L, Versions 1-6)
// Produces clean crisp SVG strings with zero external dependencies.

const VERSION_DATA_BYTES_L = [0, 19, 34, 55, 80, 108, 136];
const VERSION_ECC_BYTES_L = [0, 7, 10, 15, 20, 26, 18]; // Note: V5 is 1 block(108+26), V6 is 2 blocks(68+18 each)
const VERSION_BLOCKS_L = [0, 1, 1, 1, 1, 1, 2];
const ALIGNMENT_POS = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
};

// GF(256) tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(function initGF() {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = [1];
  for (let i = 0; i < degree; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsEncode(dataBytes, eccLen) {
  const gen = rsGeneratorPoly(eccLen);
  const res = new Uint8Array(eccLen);
  for (let i = 0; i < dataBytes.length; i++) {
    const factor = dataBytes[i] ^ res[0];
    res.copyWithin(0, 1);
    res[eccLen - 1] = 0;
    for (let j = 0; j < eccLen; j++) {
      res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

function encodeBits(text) {
  const bytes = Buffer.from(String(text), 'utf8');
  let version = 0;
  for (let v = 1; v <= 6; v++) {
    // 4 bits mode + 8 bits length + payload + 4 bits terminator
    const capacityBits = VERSION_DATA_BYTES_L[v] * 8;
    const neededBits = 12 + bytes.length * 8;
    if (neededBits <= capacityBits) {
      version = v;
      break;
    }
  }
  if (!version) {
    throw new Error('Text too long for compact QR (max ~134 bytes)');
  }

  const totalDataBytes = VERSION_DATA_BYTES_L[version];
  const bits = [];
  const pushBits = (val, count) => {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((val >> i) & 1);
    }
  };

  // Mode: Byte (0100)
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }
  // Terminator up to 4 bits
  const maxBits = totalDataBytes * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);
  // Pad bytes 0xEC, 0x11
  let padIdx = 0;
  while (bits.length < maxBits) {
    pushBits(padIdx % 2 === 0 ? 0xec : 0x11, 8);
    padIdx++;
  }

  const dataBytes = new Uint8Array(totalDataBytes);
  for (let i = 0; i < totalDataBytes; i++) {
    let b = 0;
    for (let j = 0; j < 8; j++) {
      b = (b << 1) | bits[i * 8 + j];
    }
    dataBytes[i] = b;
  }

  const numBlocks = VERSION_BLOCKS_L[version];
  const eccPerBlock = VERSION_ECC_BYTES_L[version];
  const blockLen = Math.floor(totalDataBytes / numBlocks);
  const dataBlocks = [];
  const eccBlocks = [];
  for (let b = 0; b < numBlocks; b++) {
    const slice = dataBytes.subarray(b * blockLen, (b + 1) * blockLen);
    dataBlocks.push(slice);
    eccBlocks.push(rsEncode(slice, eccPerBlock));
  }

  const interleaved = [];
  for (let i = 0; i < blockLen; i++) {
    for (let b = 0; b < numBlocks; b++) interleaved.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < eccPerBlock; i++) {
    for (let b = 0; b < numBlocks; b++) interleaved.push(eccBlocks[b][i]);
  }

  const finalBits = [];
  for (const byte of interleaved) {
    for (let j = 7; j >= 0; j--) finalBits.push((byte >> j) & 1);
  }
  // Remainder bits (0 for V1, 7 for V2..V6)
  const rem = version === 1 ? 0 : 7;
  for (let i = 0; i < rem; i++) finalBits.push(0);

  return { version, bits: finalBits };
}

function buildMatrix(version, dataBits) {
  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));

  const setModule = (r, c, val, isFunc) => {
    if (r < 0 || r >= size || c < 0 || c >= size) return;
    grid[r][c] = val ? 1 : 0;
    if (isFunc) reserved[r][c] = 1;
  };

  const drawFinder = (top, left) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const inBorder = r === -1 || r === 7 || c === -1 || c === 7;
        const dark =
          !inBorder &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
        setModule(rr, cc, dark ? 1 : 0, true);
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    setModule(6, i, i % 2 === 0 ? 1 : 0, true);
    setModule(i, 6, i % 2 === 0 ? 1 : 0, true);
  }

  // Alignment patterns
  const pos = ALIGNMENT_POS[version];
  for (const r of pos) {
    for (const c of pos) {
      if (reserved[r][c]) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
          setModule(r + dr, c + dc, dark ? 1 : 0, true);
        }
      }
    }
  }

  // Dark module
  setModule(4 * version + 9, 8, 1, true);

  // Reserve format info spots
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = 1;
    reserved[size - 1 - i][8] = 1;
  }

  // Place data bits in zigzag
  let bitIdx = 0;
  let up = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--;
    for (let rowStep = 0; rowStep < size; rowStep++) {
      const r = up ? size - 1 - rowStep : rowStep;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (!reserved[r][c]) {
          grid[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : 0;
        }
      }
    }
    up = !up;
  }

  // Evaluate 8 masks and pick lowest penalty
  const maskFn = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (_, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
  ];

  // Format bits for ECC L (01) + mask 0..7 (precomputed BCH + 0x5412 mask)
  const FORMAT_INFO_L = [
    0x77c4, 0x72f3, 0x7daa, 0x789d, 0x662f, 0x6318, 0x6c41, 0x6976,
  ];

  let bestPenalty = Infinity;
  let bestGrid = null;

  for (let m = 0; m < 8; m++) {
    const cand = grid.map((row) => Int8Array.from(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && maskFn[m](r, c)) {
          cand[r][c] ^= 1;
        }
      }
    }

    const fmt = FORMAT_INFO_L[m];
    for (let i = 0; i <= 5; i++) {
      cand[8][i] = (fmt >> (14 - i)) & 1;
      cand[size - 1 - i][8] = (fmt >> i) & 1;
    }
    cand[8][7] = (fmt >> 8) & 1;
    cand[8][8] = (fmt >> 7) & 1;
    cand[7][8] = (fmt >> 6) & 1;
    for (let i = 9; i < 15; i++) {
      cand[14 - i][8] = (fmt >> (14 - i)) & 1;
    }
    for (let i = 0; i < 8; i++) {
      cand[8][size - 8 + i] = (fmt >> (7 - i)) & 1;
    }
    cand[size - 7][8] = (fmt >> 6) & 1;

    // Simple penalty score (runs + 2x2 blocks + dark ratio)
    let penalty = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (cand[r][c] === cand[r][c - 1]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (cand[r][c] === cand[r - 1][c]) {
          run++;
          if (run === 5) penalty += 3;
          else if (run > 5) penalty += 1;
        } else {
          run = 1;
        }
      }
    }
    let darkCount = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (cand[r][c]) darkCount++;
        if (
          r < size - 1 &&
          c < size - 1 &&
          cand[r][c] === cand[r + 1][c] &&
          cand[r][c] === cand[r][c + 1] &&
          cand[r][c] === cand[r + 1][c + 1]
        ) {
          penalty += 3;
        }
      }
    }
    const ratioDiff = Math.abs((darkCount * 100) / (size * size) - 50);
    penalty += Math.floor(ratioDiff / 5) * 10;

    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestGrid = cand;
    }
  }

  return bestGrid;
}

function generateQRMatrix(text) {
  const { version, bits } = encodeBits(text);
  return buildMatrix(version, bits);
}

function generateQRSvg(text, { margin = 2, dark = '#111827', light = '#ffffff' } = {}) {
  const matrix = generateQRMatrix(text);
  const size = matrix.length;
  const full = size + margin * 2;
  let paths = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c] === 1) {
        paths += `M${c + margin},${r + margin}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="${light}"/><path d="${paths}" fill="${dark}"/></svg>`;
}

module.exports = {
  generateQRMatrix,
  generateQRSvg,
};
