package com.dsh.wordlesson;

import java.io.File;
import java.io.FileOutputStream;
import java.io.RandomAccessFile;
import java.nio.file.Files;

/**
 * WavConcat 的电脑端单元测试（不需要 Android）。
 * 跑法：bash test/java-test.sh
 */
public class WavConcatTest {

    private static int passed = 0;
    private static int failed = 0;

    public static void main(String[] args) throws Exception {
        File dir = Files.createTempDirectory("wl-wav-").toFile();

        File a = new File(dir, "a.wav");
        File b = new File(dir, "b.wav");
        File out = new File(dir, "out.wav");
        File bad = new File(dir, "bad.wav");
        writeWav(a, 24000, 1, 500, 0x11);
        writeWav(b, 24000, 1, 400, 0x22);
        writeWav(bad, 24000, 1, 100, 0x33);
        byte[] raw = readAll(bad);
        raw[0] = 'X';
        writeRaw(bad, raw);

        check("两段 16-bit PCM 能拼成一条", WavConcat.concat(a, b, out, 300));
        byte[] merged = readAll(out);
        check("输出是 RIFF/WAVE", merged[0] == 'R' && merged[8] == 'W');
        int rate = WavConcat.intAt(merged, WavConcat.chunk(merged, "fmt ") + 12);
        check("采样率沿用第一段（24000），实际 " + rate, rate == 24000);
        int expected = 500 * 48 + 300 * 48 + 400 * 48; // 500ms + 300ms 空 + 400ms，24kHz 单声道 2 字节
        int dataSize = WavConcat.intAt(merged, WavConcat.chunk(merged, "data") + 4);
        check("数据长度 = 两段 + 300ms 静音（" + expected + " 字节），实际 " + dataSize, dataSize == expected);
        check("文件头声明长度与真实长度一致", WavConcat.intAt(merged, 4) == merged.length - 8);

        check("只有第一段也能导出", WavConcat.concat(a, null, out, 300));
        check("第二段不存在时按单段处理", WavConcat.concat(a, new File(dir, "nope.wav"), out, 300));

        File mono8 = new File(dir, "mono8.wav");
        writeWav(mono8, 16000, 1, 100, 0x44);
        byte[] mono8raw = readAll(mono8);
        mono8raw[WavConcat.chunk(mono8raw, "fmt ") + 22] = 8; // bits = 8
        writeRaw(mono8, mono8raw);
        check("非 16-bit 拒绝并返回 false", !WavConcat.concat(mono8, null, out, 300));
        check("非 WAV 文件拒绝", !WavConcat.concat(bad, null, out, 300));
        check("采样率不同时不会崩溃（按第一段头写）", WavConcat.concat(a, writeWavReturn(dir, "c.wav", 16000, 1, 200, 0x55), out, 300));

        deleteTree(dir);
        System.out.println("\n" + (failed == 0 ? "全部通过：" : "有失败：") + passed + " 通过 / " + failed + " 失败");
        if (failed > 0) System.exit(1);
    }

    private static File writeWavReturn(File dir, String name, int rate, int channels, int ms, int fill) throws Exception {
        File file = new File(dir, name);
        writeWav(file, rate, channels, ms, fill);
        return file;
    }

    private static void writeWav(File file, int rate, int channels, int ms, int fill) throws Exception {
        int frames = rate * ms / 1000;
        int dataSize = frames * channels * 2;
        FileOutputStream out = new FileOutputStream(file, false);
        out.write("RIFF".getBytes("US-ASCII"));
        out.write(intBytes(36 + dataSize));
        out.write("WAVEfmt ".getBytes("US-ASCII"));
        out.write(intBytes(16));
        out.write(shortBytes(1));
        out.write(shortBytes(channels));
        out.write(intBytes(rate));
        out.write(intBytes(rate * channels * 2));
        out.write(shortBytes(channels * 2));
        out.write(shortBytes(16));
        out.write("data".getBytes("US-ASCII"));
        out.write(intBytes(dataSize));
        byte[] payload = new byte[dataSize];
        for (int index = 0; index < payload.length; index += 1) payload[index] = (byte) (fill + (index % 7));
        out.write(payload);
        out.close();
    }

    private static byte[] intBytes(int value) {
        return new byte[]{(byte) (value & 0xff), (byte) ((value >> 8) & 0xff), (byte) ((value >> 16) & 0xff), (byte) ((value >> 24) & 0xff)};
    }

    private static byte[] shortBytes(int value) {
        return new byte[]{(byte) (value & 0xff), (byte) ((value >> 8) & 0xff)};
    }

    private static byte[] readAll(File file) throws Exception {
        RandomAccessFile input = new RandomAccessFile(file, "r");
        byte[] data = new byte[(int) input.length()];
        input.readFully(data);
        input.close();
        return data;
    }

    private static void writeRaw(File file, byte[] data) throws Exception {
        FileOutputStream out = new FileOutputStream(file, false);
        out.write(data);
        out.close();
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }

    private static void check(String name, boolean ok) {
        if (ok) {
            passed += 1;
            System.out.println("  ✓ " + name);
        } else {
            failed += 1;
            System.out.println("  ✗ " + name);
        }
    }
}
