package com.dsh.wordlesson;

import java.io.File;
import java.io.FileInputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * 备用音源（公共词典发音）的电脑端验证，需要联网。
 * 跑法：bash test/run-tests.sh（离线时自动跳过）
 *
 * 只验证 App 真的会送过来的文本：英文单词、短语。
 * 中文释义和「b u s y」这种逐字母串由 VoiceText 提前挡掉，所以这里断言它们失败。
 */
public class HttpTtsProbe {

    private static int passed = 0;
    private static int failed = 0;

    public static void main(String[] args) throws Exception {
        File dir = new File(System.getProperty("java.io.tmpdir"), "http-tts-probe");
        if (!dir.exists()) dir.mkdirs();

        File uk = new File(dir, "busy-uk.mp3");
        boolean okUk = HttpTts.fetch("busy", 1, false, uk);
        tally("英式单词 busy", okUk && isMp3(uk), size(uk));

        Thread.sleep(900);
        File us = new File(dir, "busy-us.mp3");
        boolean okUs = HttpTts.fetch("busy", 2, false, us);
        tally("美式单词 busy", okUs && isMp3(us), size(us));

        Thread.sleep(900);
        File phrase = new File(dir, "phrase.mp3");
        boolean okPhrase = HttpTts.fetch("look up", 1, false, phrase);
        tally("短语 look up", okPhrase && isMp3(phrase), size(phrase));

        Thread.sleep(900);
        File zh = new File(dir, "zh.mp3");
        boolean okZh = HttpTts.fetch("声音；听起来", 2, true, zh);
        tally("中文释义不作为备用音源（预期失败）", !okZh, okZh ? "居然成功了" : "按设计失败");

        List<File> parts = new ArrayList<File>();
        if (okUk) parts.add(uk);
        if (okUs) parts.add(us);
        if (okPhrase) parts.add(phrase);
        File merged = new File(dir, "merged.mp3");
        boolean okMerge = HttpTts.concat(parts, merged, 200);
        // 拼接会去掉后面几段的 ID3 头，所以长度只保证「比任何单段都长」，不是几段之和
        long longest = Math.max(uk.length(), Math.max(us.length(), phrase.length()));
        tally("三段拼成一条", okMerge && isMp3(merged) && merged.length() > longest,
            size(merged) + "，最长单段 " + longest + " 字节");
        if (okMerge) {
            int id3Later = countId3(readAll(merged));
            tally("拼接后中间没有多余 ID3 头", id3Later <= 1, "ID3 头 " + id3Later + " 个");
        }

        tally("空文本直接失败", !HttpTts.fetch("   ", 1, false, new File(dir, "empty.mp3")), "");

        System.out.println("\n通过 " + passed + "，失败 " + failed);
        if (failed > 0) System.exit(1);
    }

    private static int countId3(byte[] data) {
        int count = 0;
        for (int index = 0; index + 2 < data.length; index += 1) {
            if (data[index] == 'I' && data[index + 1] == 'D' && data[index + 2] == '3') count += 1;
        }
        return count;
    }

    private static String size(File file) {
        return file == null || !file.exists() ? "无文件" : file.length() + " 字节";
    }

    private static void tally(String name, boolean ok, String detail) {
        System.out.println((ok ? "  ✓ " : "  ✗ ") + name + (detail == null || detail.isEmpty() ? "" : "（" + detail + "）"));
        if (ok) passed += 1;
        else failed += 1;
    }

    private static boolean isMp3(File file) {
        if (file == null || !file.exists() || file.length() < 1000) return false;
        try {
            FileInputStream input = new FileInputStream(file);
            byte[] head = new byte[3];
            int read = input.read(head);
            input.close();
            return read == 3 && HttpTts.looksLikeMp3(head);
        } catch (Throwable error) {
            return false;
        }
    }

    private static byte[] readAll(File file) throws Exception {
        java.io.RandomAccessFile input = new java.io.RandomAccessFile(file, "r");
        byte[] data = new byte[(int) file.length()];
        input.readFully(data);
        input.close();
        return data;
    }
}
