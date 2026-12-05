// WebCrypto 的 AES-CTR 按大端递增且无 ECB 可借用，而 WinZip AES 用 128 位小端计数器（从 1 起），故查表实现 AES 加密。

const SBOX = new Uint8Array(256);
const TE0 = new Uint32Array(256),
  TE1 = new Uint32Array(256),
  TE2 = new Uint32Array(256),
  TE3 = new Uint32Array(256);

const xtime = (a: number): number => ((a << 1) ^ (a & 0x80 ? 0x11b : 0)) & 0xff;
function mul(a: number, b: number): number {
  let r = 0;
  for (; b; b >>= 1, a = xtime(a)) if (b & 1) r ^= a;
  return r;
}
(function init(): void {
  // S 盒：GF(2^8) 上的乘法逆元再做仿射变换。
  const inv = new Uint8Array(256);
  for (let a = 1; a < 256; a++)
    for (let b = 1; b < 256; b++)
      if (mul(a, b) === 1) {
        inv[a] = b;
        break;
      }
  const rotl8 = (x: number, n: number): number => ((x << n) | (x >> (8 - n))) & 0xff;
  for (let i = 0; i < 256; i++) {
    const x = inv[i];
    const s = x ^ rotl8(x, 1) ^ rotl8(x, 2) ^ rotl8(x, 3) ^ rotl8(x, 4) ^ 0x63;
    SBOX[i] = s;
    const t = ((xtime(s) << 24) | (s << 16) | (s << 8) | (xtime(s) ^ s)) >>> 0;
    TE0[i] = t;
    TE1[i] = ((t >>> 8) | (t << 24)) >>> 0;
    TE2[i] = ((t >>> 16) | (t << 16)) >>> 0;
    TE3[i] = ((t >>> 24) | (t << 8)) >>> 0;
  }
})();

export interface AesKey {
  readonly rk: Uint32Array;
  readonly rounds: number;
}
export function aesKey(key: Uint8Array): AesKey {
  const nk = key.length / 4;
  if (![4, 6, 8].includes(nk)) throw new RangeError('AES key must be 16, 24 or 32 bytes');
  const rounds = nk + 6,
    rk = new Uint32Array(4 * (rounds + 1));
  for (let i = 0; i < nk; i++)
    rk[i] = ((key[4 * i] << 24) | (key[4 * i + 1] << 16) | (key[4 * i + 2] << 8) | key[4 * i + 3]) >>> 0;
  const sub = (w: number): number =>
    ((SBOX[w >>> 24] << 24) | (SBOX[(w >>> 16) & 255] << 16) | (SBOX[(w >>> 8) & 255] << 8) | SBOX[w & 255]) >>> 0;
  for (let i = nk, rcon = 1; i < rk.length; i++) {
    let t = rk[i - 1];
    if (i % nk === 0) {
      t = (sub(((t << 8) | (t >>> 24)) >>> 0) ^ (rcon << 24)) >>> 0;
      rcon = xtime(rcon);
    } else if (nk > 6 && i % nk === 4) t = sub(t);
    rk[i] = (rk[i - nk] ^ t) >>> 0;
  }
  return { rk, rounds };
}

function encrypt(k: AesKey, a0: number, a1: number, a2: number, a3: number, out: Uint8Array, o: number): void {
  const rk = k.rk;
  let s0 = a0 ^ rk[0],
    s1 = a1 ^ rk[1],
    s2 = a2 ^ rk[2],
    s3 = a3 ^ rk[3],
    j = 4;
  for (let r = 1; r < k.rounds; r++, j += 4) {
    const t0 = TE0[s0 >>> 24] ^ TE1[(s1 >>> 16) & 255] ^ TE2[(s2 >>> 8) & 255] ^ TE3[s3 & 255] ^ rk[j];
    const t1 = TE0[s1 >>> 24] ^ TE1[(s2 >>> 16) & 255] ^ TE2[(s3 >>> 8) & 255] ^ TE3[s0 & 255] ^ rk[j + 1];
    const t2 = TE0[s2 >>> 24] ^ TE1[(s3 >>> 16) & 255] ^ TE2[(s0 >>> 8) & 255] ^ TE3[s1 & 255] ^ rk[j + 2];
    const t3 = TE0[s3 >>> 24] ^ TE1[(s0 >>> 16) & 255] ^ TE2[(s1 >>> 8) & 255] ^ TE3[s2 & 255] ^ rk[j + 3];
    s0 = t0;
    s1 = t1;
    s2 = t2;
    s3 = t3;
  }
  const S = SBOX;
  put(out, o, ((S[s0 >>> 24] << 24) | (S[(s1 >>> 16) & 255] << 16) | (S[(s2 >>> 8) & 255] << 8) | S[s3 & 255]) ^ rk[j]);
  put(
    out,
    o + 4,
    ((S[s1 >>> 24] << 24) | (S[(s2 >>> 16) & 255] << 16) | (S[(s3 >>> 8) & 255] << 8) | S[s0 & 255]) ^ rk[j + 1],
  );
  put(
    out,
    o + 8,
    ((S[s2 >>> 24] << 24) | (S[(s3 >>> 16) & 255] << 16) | (S[(s0 >>> 8) & 255] << 8) | S[s1 & 255]) ^ rk[j + 2],
  );
  put(
    out,
    o + 12,
    ((S[s3 >>> 24] << 24) | (S[(s0 >>> 16) & 255] << 16) | (S[(s1 >>> 8) & 255] << 8) | S[s2 & 255]) ^ rk[j + 3],
  );
}
function put(out: Uint8Array, o: number, x: number): void {
  out[o] = x >>> 24;
  out[o + 1] = (x >>> 16) & 255;
  out[o + 2] = (x >>> 8) & 255;
  out[o + 3] = x & 255;
}

export function encryptBlock(k: AesKey, block: Uint8Array): Uint8Array {
  const out = new Uint8Array(16),
    be = (i: number): number => ((block[i] << 24) | (block[i + 1] << 16) | (block[i + 2] << 8) | block[i + 3]) >>> 0;
  encrypt(k, be(0), be(4), be(8), be(12), out, 0);
  return out;
}

const bswap = (x: number): number =>
  (((x & 255) << 24) | (((x >>> 8) & 255) << 16) | (((x >>> 16) & 255) << 8) | (x >>> 24)) >>> 0;
const ks = new Uint8Array(16);
/**
 * WinZip AES 的 CTR：把 data 与「从明文偏移 pos 起」的密钥流异或（就地）。第 n 个 16 字节块（从 0 数）的计数器为 n + 1，128 位小端。
 * pos 可以不按块对齐，所以顺序解（分块到达）与随机读共用这一个函数。
 */
export function ctrXor(k: AesKey, pos: number, data: Uint8Array): void {
  let i = 0;
  while (i < data.length) {
    const at = pos + i,
      n = Math.floor(at / 16) + 1,
      lo = n >>> 0,
      hi = Math.floor(n / 0x100000000) >>> 0;
    encrypt(k, bswap(lo), bswap(hi), 0, 0, ks, 0);
    for (let b = at % 16; b < 16 && i < data.length; b++, i++) data[i] ^= ks[b];
  }
}
