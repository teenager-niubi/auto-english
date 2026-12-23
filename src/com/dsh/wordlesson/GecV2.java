package com.dsh.wordlesson;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.HashMap;

/**
 * Sec-MS-GEC v2 令牌（Edge 在线语音用）。
 * 这是把 edge-tts 的 drm.py 逐行移植过来的纯 Java 版本，
 * 用固定时间戳跟 Python 版做对拍，保证算法一致。
 */
public final class GecV2 {

    private static final String TRUSTED_CLIENT_TOKEN = "6A5AA1D4EAFF4E9FB37E23D68491D6F4";
    private static final long WIN_EPOCH = 11644473600L;

    private static final int[] SHA256_INITIAL = {
        0x6A09E667, 0xBB67AE85, 0x3C6EF372, 0xA54FF53A, 0x510E527F, 0x9B05688C, 0x1F83D9AB, 0x5BE0CD19,
    };
    private static final int[] SHA256_STATE = {
        0xFD9FBEA2, 0x91243CE7, 0xBE499094, 0xCD2E1E0A, 0x6C006F49, 0x04BD35AB, 0xFEB0A7E4, 0x03EFFBD2,
    };
    private static final int[] SHA256_SCHEDULE = {
        0xEB24BF9E, 0x1558691F, 0xA0C09EE2, 0x0CFA32BA, 0xA622EE8C, 0xD1DD9491, 0xC0DD25A0, 0xF9E70AB6,
        0xF0C31573, 0x7058CE4E, 0x7188E606, 0x00E5AB33, 0xD258B060, 0x72766564,
    };
    private static final int[] SHA256_ROUND_CONSTANTS = {
        0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1,
        0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3,
        0x72BE5D74, 0x80DEB1FE, 0x9BDC06A7, 0xC19BF174, 0xE49B69C1, 0xEFBE4786,
        0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
        0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147,
        0x06CA6351, 0x14292967, 0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13,
        0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B,
        0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
        0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A,
        0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208,
        0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
    };
    private static final int[] SHA256_BLOCK_CONSTANTS = {
        0x428A2F98, 0x71374491, 0xB5C0FBCF, 0xE9B5DBA5, 0x3956C25B, 0x59F111F1,
        0x923F82A4, 0xAB1C5ED5, 0xD807AA98, 0x12835B01, 0x243185BE, 0x550C7DC3,
        0x72BE5D74, 0x80DEB1FE, 0xC9DC06A7, 0xC19BF174, 0xE49B69C1, 0xEFBE4786,
        0x0FC19DC6, 0x240CA1CC, 0x2DE92C6F, 0x4A7484AA, 0x5CB0A9DC, 0x76F988DA,
        0x983E5152, 0xA831C66D, 0xB00327C8, 0xBF597FC7, 0xC6E00BF3, 0xD5A79147,
        0x06CA6351, 0x14292967, 0x27B70A85, 0x2E1B2138, 0x4D2C6DFC, 0x53380D13,
        0x650A7354, 0x766A0ABB, 0x81C2C92E, 0x92722C85, 0xA2BFE8A1, 0xA81A664B,
        0xC24B8B70, 0xC76C51A3, 0xD192E819, 0xD6990624, 0xF40E3585, 0x106AA070,
        0x19A4C116, 0x1E376C08, 0x2748774C, 0x34B0BCB5, 0x391C0CB3, 0x4ED8AA4A,
        0x5B9CCA4F, 0x682E6FF3, 0x748F82EE, 0x78A5636F, 0x84C87814, 0x8CC70208,
        0x90BEFFFA, 0xA4506CEB, 0xBEF9A3F7, 0xC67178F2,
    };
    private static final int[] CS64_COEFF_KEYS = {
        0xE82E91B1, 0x44DE24C6, 0x3BEB65BC, 0xC89C5933, 0x8D1EC211, 0x314EF5D5, 0xE92491B1, 0xF0A5B9D5,
        0x06064CF3, 0xDA79FA60, 0xBED20560, 0x89F9C9F8, 0x35FA38C6, 0xCB49E3C6,
    };
    private static final int[] CS64_COEFF_OFFSETS = {
        0xB32700D0, 0x88DFF51D, 0x29514038, 0xB328CBDF, 0xD405B4D5, 0x26E55F3C, 0x607801C6, 0x82B2C1FB,
        0xFA51A3DA, 0x207CC464, 0x3C3C74F3, 0xD2D14B61, 0xBB04A2C1, 0xC5626167,
    };
    private static final int SHA256_SIGMA0_ADJUSTMENT = 0x059C0B80;
    private static final int SHA256_SIGMA1_ADJUSTMENT = 0x000B92C0;
    private static final int SHA256_ADJUSTMENT = 0xC9DC06A7;
    private static final int CS64_FACTOR0 = 0x82893933;
    private static final int CS64_FACTOR1 = 0xEF0569FB;
    private static final int CS64_FACTOR2 = 0xC31713DB;
    private static final int CS64_ADJUSTMENT0 = 0xF2F90B1A;
    private static final int CS64_ADJUSTMENT1 = 0x0B1A0000;

    private static final int MASK = -1; // 用 long 做 32 位无符号运算

    private GecV2() {
    }

    /** 生成当前时间的 Sec-MS-GEC v2 令牌。 */
    public static String token() {
        return token(System.currentTimeMillis() / 1000.0);
    }

    /** @param unixSeconds 秒级时间戳（可带小数），仅测试用固定值 */
    public static String token(double unixSeconds) {
        long ticks = (long) Math.floor(unixSeconds) + WIN_EPOCH;
        ticks -= ticks % 300;
        long nanos = ticks * 10000000L; // 秒 → 100ns 单位（S_TO_NS/100）
        String raw = nanos + TRUSTED_CLIENT_TOKEN;
        byte[] data = raw.getBytes(StandardCharsets.US_ASCII);
        byte[] digest = sha256Digest(data);
        int[] cs = cs64Digest(data, digest);
        // 与 Python 的 struct.pack("<II", a, b).hex().upper() 对齐：两个 32 位字各自小端
        return leHex(cs[0]) + leHex(cs[1]) + "-" + hexBytes(digest);
    }

    static String hex8(int value) {
        return String.format("%08X", value);
    }

    static String leHex(int value) {
        return String.format("%02X%02X%02X%02X", value & 0xFF, (value >>> 8) & 0xFF, (value >>> 16) & 0xFF, (value >>> 24) & 0xFF);
    }

    static String hexBytes(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(String.format("%02X", value));
        return out.toString();
    }

    /* ------------------------------ SHA-256 变体 ------------------------------ */

    static byte[] sha256Digest(byte[] data) {
        if (data.length < 7) throw new IllegalArgumentException("需要至少 7 字节");
        int length = 57 + data.length;
        int padZero = (55 - length) % 64;
        if (padZero < 0) padZero += 64;
        byte[] padded = new byte[data.length - 7 + 1 + padZero + 8];
        System.arraycopy(data, 7, padded, 0, data.length - 7);
        padded[data.length - 7] = (byte) 0x80;
        long bits = ((long) length) * 8L;
        int pos = padded.length - 8;
        for (int index = 7; index >= 0; index -= 1) {
            padded[pos + index] = (byte) (bits & 0xFF);
            bits >>>= 8;
        }
        int[] state = sha256Init(data);
        for (int offset = 0; offset < padded.length; offset += 64) {
            int[] words = new int[64];
            for (int index = 0; index < 16; index += 1) {
                int at = offset + index * 4;
                words[index] = ((padded[at] & 0xFF) << 24) | ((padded[at + 1] & 0xFF) << 16)
                    | ((padded[at + 2] & 0xFF) << 8) | (padded[at + 3] & 0xFF);
            }
            expand(words, 16);
            int[] working = rounds(state, words, 0);
            for (int index = 0; index < 8; index += 1) state[index] = state[index] + working[index];
        }
        byte[] out = new byte[32];
        for (int index = 0; index < 8; index += 1) {
            out[index * 4] = (byte) (state[index] >>> 24);
            out[index * 4 + 1] = (byte) (state[index] >>> 16);
            out[index * 4 + 2] = (byte) (state[index] >>> 8);
            out[index * 4 + 3] = (byte) state[index];
        }
        return out;
    }

    static int[] sha256Init(byte[] data) {
        int[] words = new int[64];
        words[14] = ((data[0] & 0xFF) << 16) | ((data[1] & 0xFF) << 8) | (data[2] & 0xFF);
        words[15] = ((data[3] & 0xFF) << 24) | ((data[4] & 0xFF) << 16) | ((data[5] & 0xFF) << 8) | (data[6] & 0xFF);
        for (int index = 16; index < 30; index += 1) {
            int value = SHA256_SCHEDULE[index - 16];
            if (index - 2 >= 14) {
                value += (index == 16) ? (sigma1(words[index - 2]) ^ SHA256_SIGMA1_ADJUSTMENT) : sigma1(words[index - 2]);
            }
            if (index - 7 >= 14) value += words[index - 7];
            if (index - 15 >= 14) {
                value += (index == 29) ? (sigma0(words[index - 15]) ^ SHA256_SIGMA0_ADJUSTMENT) : sigma0(words[index - 15]);
            }
            words[index] = value;
        }
        words[30] = sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14]
            + SHA256_ADJUSTMENT - SHA256_ROUND_CONSTANTS[14];
        expand(words, 31);
        int[] working = rounds(SHA256_STATE, words, 14);
        int[] out = new int[8];
        for (int index = 0; index < 8; index += 1) out[index] = SHA256_INITIAL[index] + working[index];
        return out;
    }

    static void expand(int[] words, int firstWord) {
        for (int index = firstWord; index < 64; index += 1) {
            int x = words[index - 2];
            int y = words[index - 15];
            int s1 = (x >>> 17) ^ (x << 15) ^ (x >>> 19) ^ (x << 13) ^ (x >>> 10);
            int s0 = (y >>> 7) ^ (y << 25) ^ (y >>> 18) ^ (y << 14) ^ (y >>> 3);
            words[index] = s1 + words[index - 7] + s0 + words[index - 16];
        }
    }

    static int[] rounds(int[] state, int[] words, int firstRound) {
        int a = state[0], b = state[1], c = state[2], d = state[3];
        int e = state[4], f = state[5], g = state[6], h = state[7];
        int[] constants = firstRound == 14 ? SHA256_BLOCK_CONSTANTS : SHA256_ROUND_CONSTANTS;
        for (int index = firstRound; index < 64; index += 1) {
            int sum1 = Integer.rotateRight(e, 6) ^ Integer.rotateRight(e, 11) ^ Integer.rotateRight(e, 25);
            int ch = g ^ (e & (f ^ g));
            int t1 = h + sum1 + ch + constants[index] + words[index];
            int sum0 = Integer.rotateRight(a, 2) ^ Integer.rotateRight(a, 13) ^ Integer.rotateRight(a, 22);
            int maj = (a & b) | (c & (a | b));
            int t2 = sum0 + maj;
            h = g; g = f; f = e;
            e = d + t1;
            d = c; c = b; b = a;
            a = t1 + t2;
        }
        return new int[]{a, b, c, d, e, f, g, h};
    }

    static int sigma0(int value) {
        return (value >>> 7) ^ (value << 25) ^ (value >>> 18) ^ (value << 14) ^ (value >>> 3);
    }

    static int sigma1(int value) {
        return (value >>> 17) ^ (value << 15) ^ (value >>> 19) ^ (value << 13) ^ (value >>> 10);
    }

    /* ------------------------------ CS64 ------------------------------ */

    static int rol16(int value) {
        return (value << 16) | (value >>> 16);
    }

    static int[] wordsLe4Even(byte[] data) {
        int pad = (4 - (data.length % 4)) % 4;
        int length = data.length + pad;
        int count = length / 4;
        int paddedCount = count + (count % 2);
        int[] words = new int[paddedCount];
        for (int index = 0; index < count; index += 1) {
            int at = index * 4;
            int b0 = at < data.length ? data[at] & 0xFF : 0;
            int b1 = at + 1 < data.length ? data[at + 1] & 0xFF : 0;
            int b2 = at + 2 < data.length ? data[at + 2] & 0xFF : 0;
            int b3 = at + 3 < data.length ? data[at + 3] & 0xFF : 0;
            words[index] = b0 | (b1 << 8) | (b2 << 16) | (b3 << 24);
        }
        return words;
    }

    static int[] cs64Digest(byte[] data, byte[] digest) {
        int keyA = ((digest[0] & 0xFF) | ((digest[1] & 0xFF) << 8) | ((digest[2] & 0xFF) << 16) | ((digest[3] & 0xFF) << 24)) | 1;
        int keyB = ((digest[4] & 0xFF) | ((digest[5] & 0xFF) << 8) | ((digest[6] & 0xFF) << 16) | ((digest[7] & 0xFF) << 24)) | 1;
        int factorA = (int) (((long) keyA * CS64_FACTOR0) & 0xFFFFFFFFL);
        int factorB = (int) (((long) keyB * CS64_FACTOR0) & 0xFFFFFFFFL);
        int[] factors = new int[]{factorA, factorB};

        java.util.ArrayList<Integer> terms = new java.util.ArrayList<Integer>();
        java.util.ArrayList<Integer> offsets = new java.util.ArrayList<Integer>();
        for (int index = 0; index < CS64_COEFF_KEYS.length; index += 1) {
            terms.add((int) (((long) CS64_COEFF_KEYS[index] * factors[index % 2]) & 0xFFFFFFFFL));
            offsets.add(CS64_COEFF_OFFSETS[index]);
        }
        byte[] prefixed = new byte[data.length + 1];
        prefixed[0] = 0;
        System.arraycopy(data, 0, prefixed, 1, data.length);
        int[] words = wordsLe4Even(prefixed);
        for (int index = 0; index < words.length; index += 1) {
            int word = words[index];
            int term = (int) (((long) word * (index % 2 == 0 ? keyA : keyB)) & 0xFFFFFFFFL);
            int offset = (int) (((long) rol16(word) * (index % 2 == 0 ? CS64_FACTOR1 : CS64_FACTOR2)) & 0xFFFFFFFFL);
            if (index == 0) {
                term += (int) (((long) CS64_ADJUSTMENT0 * factors[0]) & 0xFFFFFFFFL);
                offset += CS64_ADJUSTMENT1;
            }
            terms.add(term);
            offsets.add(offset);
        }
        int swapAcc = 0, swapLast = 0, state = 0, acc = 0;
        for (int index = 0; index < terms.size(); index += 2) {
            int x = terms.get(index), y = terms.get(index + 1);
            int t = rol16(offsets.get(index) + x);
            int q = (int) (((long) t * 0x76F50F34L) & 0xFFFFFFFFL);
            swapAcc += (int) (((long) rol16(q) * 0xC3EFEA97L + q) & 0xFFFFFFFFL);
            t = rol16(offsets.get(index + 1) + y);
            q = (int) (((long) t * 0x1881CE3CL) & 0xFFFFFFFFL);
            swapLast = (int) (((long) rol16(q) * 0x35BD1EC9L + q) & 0xFFFFFFFFL);
            swapAcc += swapLast;

            state = (int) (((long) state * keyA + x) & 0xFFFFFFFFL);
            state = (int) (((long) rol16(state) * 0xCF98B111L) & 0xFFFFFFFFL);
            state = (int) (((long) rol16(state) * 0x87085B9FL) & 0xFFFFFFFFL);
            state = (int) (((long) rol16(state) * 0x12CEB96DL) & 0xFFFFFFFFL);
            state = (int) (((long) rol16(state) * 0x257E1D83L) & 0xFFFFFFFFL);
            acc += state;
            t = (int) (((long) state * keyB + y) & 0xFFFFFFFFL);
            t = (int) (((long) rol16(t) * 0xA27416F5L) & 0xFFFFFFFFL);
            t = (int) (((long) rol16(t) * 0xD38396FFL) & 0xFFFFFFFFL);
            state = (int) (((long) rol16((int) (((long) rol16(t) * 0x7C932B89L) & 0xFFFFFFFFL)) * 0xBFA49F69L) & 0xFFFFFFFFL);
            acc = (int) (((long) acc + state) & 0xFFFFFFFFL);
        }
        return new int[]{swapLast ^ state, swapAcc ^ acc};
    }
}
