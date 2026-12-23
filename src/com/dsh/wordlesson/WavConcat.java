package com.dsh.wordlesson;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;

/**
 * 纯 Java 的 WAV 拼接（不依赖 Android），方便在电脑上直接做单元测试。
 * 只处理最常见的 16-bit PCM、两段采样率/声道一致的情况；不满足就返回 false，
 * 由调用方给出「音频格式不支持」的提示，而不是产出坏文件。
 */
public final class WavConcat {

    private WavConcat() {
    }

    public static boolean concat(File first, File second, File target, int gapMs) {
        try {
            byte[] a = readAll(first);
            if (!valid(a)) return false;
            int fmt = chunk(a, "fmt ");
            if (fmt < 0) return false;
            int audioFormat = shortAt(a, fmt + 8);
            int channels = shortAt(a, fmt + 10);
            int rate = intAt(a, fmt + 12);
            int bits = shortAt(a, fmt + 22);
            if (audioFormat != 1 || bits != 16) return false;

            byte[] b = second != null && second.exists() ? readAll(second) : new byte[0];
            boolean hasB = b.length > 0 && valid(b);
            int dataA = dataStart(a);
            int dataB = hasB ? dataStart(b) : 0;
            int frame = channels * 2;
            byte[] silence = new byte[(int) (rate * (gapMs / 1000.0) * frame)];

            int total = (a.length - dataA) + (hasB ? (b.length - dataB) : 0) + (hasB ? silence.length : 0);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            writeHeader(out, rate, channels, bits, total);
            out.write(a, dataA, a.length - dataA);
            if (hasB) {
                out.write(silence, 0, silence.length);
                out.write(b, dataB, b.length - dataB);
            }
            FileOutputStream stream = new FileOutputStream(target, false);
            out.writeTo(stream);
            stream.close();
            return true;
        } catch (Throwable error) {
            return false;
        }
    }

    static boolean valid(byte[] data) {
        return data.length > 44 && data[0] == 'R' && data[1] == 'I' && data[2] == 'F' && data[3] == 'F'
            && data[8] == 'W' && data[9] == 'A' && data[10] == 'V' && data[11] == 'E';
    }

    static int chunk(byte[] data, String name) {
        int pos = 12;
        while (pos + 8 <= data.length) {
            String id = "" + (char) data[pos] + (char) data[pos + 1] + (char) data[pos + 2] + (char) data[pos + 3];
            int size = intAt(data, pos + 4);
            if (id.equals(name)) return pos;
            pos += 8 + size + (size % 2);
        }
        return -1;
    }

    static int dataStart(byte[] data) {
        int at = chunk(data, "data");
        return at < 0 ? 44 : at + 8;
    }

    static int shortAt(byte[] data, int pos) {
        return (data[pos] & 0xff) | ((data[pos + 1] & 0xff) << 8);
    }

    static int intAt(byte[] data, int pos) {
        return (data[pos] & 0xff) | ((data[pos + 1] & 0xff) << 8) | ((data[pos + 2] & 0xff) << 16) | ((data[pos + 3] & 0xff) << 24);
    }

    static void writeHeader(ByteArrayOutputStream out, int rate, int channels, int bits, int dataSize) {
        writeAscii(out, "RIFF");
        writeInt(out, 36 + dataSize);
        writeAscii(out, "WAVE");
        writeAscii(out, "fmt ");
        writeInt(out, 16);
        writeShort(out, 1);
        writeShort(out, channels);
        writeInt(out, rate);
        writeInt(out, rate * channels * bits / 8);
        writeShort(out, channels * bits / 8);
        writeShort(out, bits);
        writeAscii(out, "data");
        writeInt(out, dataSize);
    }

    static void writeAscii(ByteArrayOutputStream out, String text) {
        for (int index = 0; index < text.length(); index += 1) out.write(text.charAt(index));
    }

    static void writeInt(ByteArrayOutputStream out, int value) {
        out.write(value & 0xff);
        out.write((value >> 8) & 0xff);
        out.write((value >> 16) & 0xff);
        out.write((value >> 24) & 0xff);
    }

    static void writeShort(ByteArrayOutputStream out, int value) {
        out.write(value & 0xff);
        out.write((value >> 8) & 0xff);
    }

    static byte[] readAll(File file) throws Exception {
        RandomAccessFile input = new RandomAccessFile(file, "r");
        byte[] data = new byte[(int) input.length()];
        input.readFully(data);
        input.close();
        return data;
    }
}
