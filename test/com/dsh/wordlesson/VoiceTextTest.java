package com.dsh.wordlesson;

/**
 * VoiceText 的电脑端单元测试（不需要 Android、不需要联网）。
 * 这里钉住的是「哪些文本可以交给备用音源」的边界：手机主音源不通时，只有英文单词/短语能退回词典发音。
 */
public class VoiceTextTest {

    private static int passed = 0;
    private static int failed = 0;

    public static void main(String[] args) {
        yes("单词 busy", "busy");
        yes("首字母大写", "Busy");
        yes("首尾空格", "  busy  ");
        yes("短语 look up", "look up");
        yes("带连字符 well-known", "well-known");
        yes("带撇号 don't", "don't");
        yes("带逗号 sit down, please", "sit, down");
        yes("单个字母 a", "a");

        no("逐字母拼读 b u s y", "b u s y");
        no("逐字母拼读 s o u n d", "s o u n d");
        no("中文释义", "声音");
        no("中英混排", "busy；忙的");
        no("空串", "");
        no("全空格", "   ");
        no("null", null);
        no("超长（41 字符）", "abcdefghijklmnopqrstuvwxyzabcdefghijklmno");
        no("纯数字", "12345");
        no("纯标点", "...");

        chinese("声音", true);
        chinese("busy", false);
        chinese("busy；忙的", true);
        chinese(null, false);

        System.out.println("\nVoiceText：通过 " + passed + "，失败 " + failed);
        if (failed > 0) System.exit(1);
    }

    private static void yes(String name, String text) {
        check(name, VoiceText.canUseHttpFallback(text), true);
    }

    private static void no(String name, String text) {
        check(name, VoiceText.canUseHttpFallback(text), false);
    }

    private static void chinese(String text, boolean expect) {
        check("中文判定 [" + text + "]", VoiceText.isChinese(text), expect);
    }

    private static void check(String name, boolean actual, boolean expect) {
        boolean ok = actual == expect;
        System.out.println((ok ? "  ✓ " : "  ✗ ") + name + "（期望 " + expect + "，实际 " + actual + "）");
        if (ok) passed += 1;
        else failed += 1;
    }
}
