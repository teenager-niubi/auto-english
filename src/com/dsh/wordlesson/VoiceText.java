package com.dsh.wordlesson;

/**
 * 备用音源（公共词典发音接口）只适合英文词条，这里集中判定「这段文本能不能交给它」。
 * 手机上的主音源是 Edge 神经网络音色；它不通时只有英文单词/短语能退回备用音源，
 * 中文释义和逐字母拼读（"b u s y"）那边的接口接不了，硬试只会白等重试。
 * 纯逻辑，可在电脑上直接测。
 */
public final class VoiceText {

    private static final int MAX_LENGTH = 40;

    private VoiceText() {
    }

    /** 单词、短语、带连字符或撇号的词：busy / look up / well-known / don't，最长 40 字符。 */
    public static boolean canUseHttpFallback(String text) {
        if (text == null) return false;
        String value = text.trim();
        if (value.isEmpty() || value.length() > MAX_LENGTH) return false;
        if (!value.matches("[A-Za-z0-9 ,.'\\-]+")) return false;
        if (!value.matches(".*[A-Za-z].*")) return false;
        // 逐字母拼读是「b u s y」这种单字母串，备用接口读不出来，直接放弃免得白等重试
        if (value.matches("[A-Za-z]( [A-Za-z])+")) return false;
        return true;
    }

    /** 备用音源有没有可能读出一段音频（中文释义、空串、超长句都判否）。 */
    public static boolean isChinese(String text) {
        if (text == null) return false;
        for (int index = 0; index < text.length(); index += 1) {
            char ch = text.charAt(index);
            if (ch >= 0x4E00 && ch <= 0x9FFF) return true;
        }
        return false;
    }
}
