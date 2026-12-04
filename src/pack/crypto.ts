// ZIP 的两种加密：传统 ZipCrypto（流密码，状态随明文推进，只能从头顺序解）与 WinZip AES（PBKDF2-HMAC-SHA1 派生密钥，CTR 模式见 aes.ts）。
// 密码按 UTF-8 编码（现代压缩工具的默认）。只做解密与密码校验，不校验 AES 尾部的 HMAC（随机读时无从校验）。
// 另有 CRC-32（可增量计算）：读时校验 Unicode 路径字段，写包（zipwrite.ts）时边写边算。
import type { AesKey } from './aes.ts';
import { aesKey } from './aes.ts';

const CRC = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC[n] = c >>> 0;
}
const crcByte = (crc: number, b: number): number => (CRC[(crc ^ b) & 255] ^ (crc >>> 8)) >>> 0;
// 按 8 字节一组查表（slicing-by-8）：T[k][n] 为字节 n 之后再跟 k 个零字节的 CRC 贡献。导出写包时要对整个文件算，比逐字节快数倍。
const T8: Uint32Array[] = [CRC];
for (let k = 1; k < 8; k++) {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) t[n] = (CRC[T8[k - 1][n] & 255] ^ (T8[k - 1][n] >>> 8)) >>> 0;
  T8.push(t);
}
/**
 * CRC-32（Info-ZIP Unicode 路径扩展字段的校验、写 ZIP 条目）。增量计算：crc 传上一段的结果（缺省 0 即从头），
 * crc32(b, crc32(a)) === crc32(a + b)。
 */
export function crc32(data: Uint8Array, crc = 0): number {
  const [t0, t1, t2, t3, t4, t5, t6, t7] = T8,
    n = data.length,
    end = n - (n & 7);
  let c = (crc ^ 0xffffffff) >>> 0,
    i = 0;
  for (; i < end; i += 8) {
    const lo = (c ^ (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24))) >>> 0;
    c =
      t7[lo & 255] ^
      t6[(lo >>> 8) & 255] ^
      t5[(lo >>> 16) & 255] ^
      t4[lo >>> 24] ^
      t3[data[i + 4]] ^
      t2[data[i + 5]] ^
      t1[data[i + 6]] ^
      t0[data[i + 7]];
  }
  for (; i < n; i++) c = crcByte(c, data[i]);
  return (c ^ 0xffffffff) >>> 0;
}

export const passBytes = (password: string): Uint8Array => new TextEncoder().encode(password);

/** ZipCrypto 的三个密钥；clone() 复制当前状态（跳过 12 字节头之后存一份，每次从头重解时复用）。 */
export class ZipCrypto {
  k0 = 0x12345678;
  k1 = 0x23456789;
  k2 = 0x34567890;
  static of(password: string): ZipCrypto {
    const z = new ZipCrypto();
    for (const b of passBytes(password)) z.update(b);
    return z;
  }
  update(b: number): void {
    this.k0 = crcByte(this.k0, b);
    this.k1 = (Math.imul((this.k1 + (this.k0 & 255)) >>> 0, 134775813) + 1) >>> 0;
    this.k2 = crcByte(this.k2, this.k1 >>> 24);
  }
  /** 就地解密。 */
  decrypt(buf: Uint8Array): void {
    for (let i = 0; i < buf.length; i++) {
      const t = (this.k2 | 2) & 0xffff,
        c = buf[i] ^ ((Math.imul(t, t ^ 1) >>> 8) & 255);
      this.update(c);
      buf[i] = c;
    }
  }
  clone(): ZipCrypto {
    const z = new ZipCrypto();
    z.k0 = this.k0;
    z.k1 = this.k1;
    z.k2 = this.k2;
    return z;
  }
}

/** WinZip AES 的强度（1 / 2 / 3）→ 密钥字节数；盐长为它的一半。 */
export const aesKeyBytes = (strength: number): number => 8 + strength * 8;
/** 由密码与盐派生加密密钥与 2 字节校验值（PBKDF2-HMAC-SHA1，1000 轮）；verifier 与包里的对上才算密码正确。 */
export async function aesDerive(
  password: string,
  salt: Uint8Array,
  strength: number,
): Promise<{ key: AesKey; verifier: Uint8Array }> {
  const n = aesKeyBytes(strength);
  const base = await crypto.subtle.importKey('raw', passBytes(password) as BufferSource, 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: salt as BufferSource, iterations: 1000, hash: 'SHA-1' },
      base,
      (2 * n + 2) * 8,
    ),
  );
  return { key: aesKey(bits.subarray(0, n)), verifier: bits.subarray(2 * n, 2 * n + 2) };
}
