package com.dsh.wordlesson;

import java.io.File;
import java.io.FileInputStream;

/**
 * 内置在线语音的电脑端验证：真的连一次服务，检查拿回来的 mp3 是否可播。
 * 跑法：bash test/edge-tts-test.sh
 */
public class EdgeTtsProbe {

    public static void main(String[] args) throws Exception {
        File dir = new File(System.getProperty("java.io.tmpdir"), "edge-tts-probe");
        if (!dir.exists()) dir.mkdirs();
        int passed = 0;
        int failed = 0;

        long started = System.currentTimeMillis();
        File english = new File(dir, "hello.mp3");
        boolean okEnglish = EdgeTts.synthesize("hello world. h e l l o w o r l d", "en-GB-SoniaNeural", "+0%", english);
        long cost = System.currentTimeMillis() - started;
        passed += report("英式音色合成 hello world", okEnglish && isMp3(english) && english.length() > 3000,
            english.length() + " 字节 / " + cost + "ms" + (okEnglish ? "" : " / " + EdgeTts.lastError));
        if (!okEnglish) failed += 1;

        File chinese = new File(dir, "zh.mp3");
        boolean okChinese = EdgeTts.synthesize("声音；听起来", "zh-CN-XiaoxiaoNeural", "+0%", chinese);
        passed += report("中文音色合成释义", okChinese && isMp3(chinese) && chinese.length() > 2000, chinese.length() + " 字节");
        if (!okChinese) failed += 1;

        File fast = new File(dir, "fast.mp3");
        boolean okFast = EdgeTts.synthesize("roommate", "en-GB-SoniaNeural", "+35%", fast);
        passed += report("语速 +35% 也能出音频", okFast && isMp3(fast), fast.length() + " 字节");
        if (!okFast) failed += 1;

        System.out.println("\n通过 " + passed + "，失败 " + failed);
        if (failed > 0) System.exit(1);
    }

    private static int report(String name, boolean ok, String detail) {
        System.out.println((ok ? "  ✓ " : "  ✗ ") + name + (detail == null ? "" : "（" + detail + "）"));
        return ok ? 1 : 0;
    }

    private static boolean isMp3(File file) {
        if (file == null || !file.exists() || file.length() < 1000) return false;
        try {
            FileInputStream input = new FileInputStream(file);
            byte[] head = new byte[3];
            int read = input.read(head);
            input.close();
            if (read < 3) return false;
            boolean id3 = head[0] == 'I' && head[1] == 'D' && head[2] == '3';
            boolean frame = (head[0] & 0xff) == 0xff && (head[1] & 0xe0) == 0xe0;
            return id3 || frame;
        } catch (Throwable error) {
            return false;
        }
    }
}
